"use client";
// 開局動畫（擲骰、抓牌、補花、理牌、換三張）的音效（決策 344：老闆說豹子像被打、整組要順一次）。
//   播放走十三支同一套 Web Audio（components/gameTable/thAudio.ts）：跟著共用的「互動音效」音量和靜音；
//   請求後 250ms 還沒載好就不播（不會畫面過了才補一聲）。進麻將大廳、等人畫面就在背景先下載（./preload.ts），牌桌掛上再解碼。
//   檔案都在長期快取的資料夾（lib/staticCache.ts）；來源、加工見 public/mahjong-fx/LICENSE-2026-12-24-opening-sfx.txt 和決策 344 回報。
import { loadBuffer, playBuffer, type PlayResult } from "@/components/gameTable/thAudio";
import { REMIND_SINGLE_SEC, REMIND_SRC } from "@/components/thirteen/sfx";
import type { DiceSfx } from "./diceScript";
import type { SwapSound } from "./MjSwap";

export type OpeningSfx = DiceSfx | SwapSound | "flip";

const TILE = "/mahjong-fx/s/tile.mp3";
/** 每個聲音：檔案、音量（以麻將落牌聲 tile×0.6 的響度為基準配）、只播前幾秒 */
export const OPENING_SFX: Record<Exclude<OpeningSfx, "flip">, { src: string; volume: number; duration?: number }> = {
  roll: { src: "/mahjong-fx/s/mjo-dice-roll.v1.mp3", volume: 0.45 }, // 骰子滾動：Kenney 一把骰子丟上木桌
  land: { src: "/mahjong-fx/s/mjo-die-land.v1.mp3", volume: 0.8 }, // 每顆停住：同一包的單顆骰子落桌
  clash: { src: "/mahjong-fx/s/mjo-dice-clash.v1.mp3", volume: 1 }, // 豹子三顆相撞：同一包的骰子互撞（取代原本的拳擊聲）
  hintSmall: { src: "/tiles/thirteen/sfx/th-sfx-score-a.v1.mp3", volume: 0.5 }, // 膠囊彈出、「再換一次」：十三支分數出現的玻璃叮
  hintBig: { src: "/tiles/pickred/sfx/pr-sfx-coin20-b.v1.mp3", volume: 0.9 }, // 「×2」砸下：撿紅點的金幣灑落（翻倍＝錢變多）
  tile: { src: TILE, volume: 0.6 },
  tileSoft: { src: TILE, volume: 0.3 },
  turn: { src: "/mahjong-fx/s/turn-remind.mp3", volume: 0.6 },
  remind: { src: REMIND_SRC, volume: 1, duration: REMIND_SINGLE_SEC }, // 倒數剩 3、2、1 秒：十三支理牌倒數同一聲「滴」
  remind2: { src: REMIND_SRC, volume: 1 }, // 倒數剩 10 秒：十三支同一個「滴滴」
};
/** 理牌蓋下去：落牌聲小聲一下；時間表排三下，對到第一張、中間、最後一張蓋平（dealSfxCues）。原本是播放時自己連三下、間隔 35ms，三下都在牌還沒蓋下去時就響完 */
const FLIP_VOLUME = 0.4;

const srcOf = (k: OpeningSfx) => (k === "flip" ? TILE : OPENING_SFX[k].src);
/** 開局用到的全部聲音檔（頁面一打開就先載） */
export const openingSfxSrcs = (): string[] => [...new Set(Object.values(OPENING_SFX).map((x) => x.src))];

/** 音檔開頭的空白（毫秒）：解碼後第一個超過最大音量 1% 的取樣點。各瀏覽器解碼 mp3 時前面補的空白不一樣（Safari 不一定扣掉編碼器延遲），所以載好之後在本機量 */
export function leadMs(buf: { sampleRate: number; numberOfChannels: number; length: number; getChannelData: (c: number) => Float32Array }): number {
  let peak = 0;
  const chs = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  for (const d of chs) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const th = peak * 0.01;
  for (let i = 0; i < buf.length; i++) if (chs.some((d) => Math.abs(d[i]) >= th)) return (i / buf.sampleRate) * 1000;
  return 0;
}
const leads = new Map<string, number>();
/** 載好一個開局音檔並量開頭空白（預覽頁先載時呼叫） */
export function loadOpeningSfx(src: string): Promise<void> {
  return loadBuffer(src).then((b) => { if (b) leads.set(src, leadMs(b)); });
}
/** 這個聲音要提早幾毫秒播，聽到的那一刻才會對到畫面（還沒載好＝0） */
export const sfxLeadMs = (k: OpeningSfx): number => leads.get(srcOf(k)) ?? 0;

export function playOpeningSfx(k: OpeningSfx): Promise<PlayResult> {
  if (k === "flip") return playBuffer(TILE, { volume: FLIP_VOLUME });
  const { src, volume, duration } = OPENING_SFX[k];
  return playBuffer(src, { volume, duration });
}
