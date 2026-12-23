"use client";
// 開局動畫（擲骰、抓牌、補花、理牌、換三張）的音效（決策 344：老闆說豹子像被打、整組要順一次）。
//   播放走十三支同一套 Web Audio（components/gameTable/thAudio.ts）：跟著共用的「互動音效」音量和靜音；
//   請求後 250ms 還沒載好就不播（不會畫面過了才補一聲）。頁面一打開就把 openingSfxSrcs() 全部先載好。
//   對照表、挑選理由、音量怎麼配見 public/mahjong-opening/LICENSE.txt 和決策 344 回報。
import { playBuffer, type PlayResult } from "@/components/gameTable/thAudio";
import { REMIND_SINGLE_SEC, REMIND_SRC } from "@/components/thirteen/sfx";
import type { DiceSfx } from "./diceScript";
import type { SwapSound } from "./MjSwap";

export type OpeningSfx = DiceSfx | SwapSound | "flip";

const TILE = "/mahjong-fx/s/tile.mp3";
/** 每個聲音：檔案、音量（以麻將落牌聲 tile×0.6 的響度為基準配）、只播前幾秒 */
export const OPENING_SFX: Record<Exclude<OpeningSfx, "flip">, { src: string; volume: number; duration?: number }> = {
  roll: { src: "/mahjong-opening/mjo-dice-roll.v1.mp3", volume: 0.45 }, // 骰子滾動：Kenney 一把骰子丟上木桌
  land: { src: "/mahjong-opening/mjo-die-land.v1.mp3", volume: 0.8 }, // 每顆停住：同一包的單顆骰子落桌
  clash: { src: "/mahjong-opening/mjo-dice-clash.v1.mp3", volume: 1 }, // 豹子三顆相撞：同一包的骰子互撞（取代原本的拳擊聲）
  hintSmall: { src: "/tiles/thirteen/sfx/th-sfx-score-a.v1.mp3", volume: 0.5 }, // 膠囊彈出、「再換一次」：十三支分數出現的玻璃叮
  hintBig: { src: "/tiles/pickred/sfx/pr-sfx-coin20-b.v1.mp3", volume: 0.9 }, // 「×2」砸下：撿紅點的金幣灑落（翻倍＝錢變多）
  tile: { src: TILE, volume: 0.6 },
  tileSoft: { src: TILE, volume: 0.3 },
  turn: { src: "/mahjong-fx/s/turn-remind.mp3", volume: 0.6 },
  remind: { src: REMIND_SRC, volume: 1, duration: REMIND_SINGLE_SEC }, // 倒數剩 3、2、1 秒：十三支理牌倒數同一聲「滴」
  remind2: { src: REMIND_SRC, volume: 1 }, // 倒數剩 10 秒：十三支同一個「滴滴」
};
/** 理牌蓋下去：落牌聲連三下（一串很短的喀） */
const FLIP_GAP_MS = 35, FLIP_VOLUME = 0.4;

/** 開局用到的全部聲音檔（頁面一打開就先載） */
export const openingSfxSrcs = (): string[] => [...new Set(Object.values(OPENING_SFX).map((x) => x.src))];

export function playOpeningSfx(k: OpeningSfx): Promise<PlayResult> {
  if (k === "flip") {
    for (let i = 1; i < 3; i++) window.setTimeout(() => void playBuffer(TILE, { volume: FLIP_VOLUME }), i * FLIP_GAP_MS);
    return playBuffer(TILE, { volume: FLIP_VOLUME });
  }
  const { src, volume, duration } = OPENING_SFX[k];
  return playBuffer(src, { volume, duration });
}
