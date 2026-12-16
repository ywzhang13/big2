"use client";
// 撿紅點音效（小宜〈音效和配音規格〉第二版、老闆決策 39～41、48）：播放走十三支的 Web Audio（thAudio.ts），
//   音量、靜音跟著三款共用設定（≡ →「設定」→ 聲音：互動音效），這裡不另外做開關。
//   新檔 5 個在 public/tiles/pickred/sfx/（Kenney Casino Audio，CC0）；其他沿用十三支、麻將的現有檔（同一個網址，不複製）。
//   配音：紅 A、黑桃 A、梅花 A、雙紅五用老闆錄的（public/tiles/pickred/voice/）；吃牌用麻將的「吃」；通殺、拚零分不配音（決策 50）。
//   結算不播鑼聲和落袋聲（決策 54）。
//   純函式（landingCues、這些表）測試直接用；play／cue 只在瀏覽器裡有作用。
import { points, type Card } from "@/lib/pickred";
import { loadBuffer, playBuffer } from "@/components/gameTable/thAudio";

export const SFX = {
  shuffle: "/tiles/pickred/sfx/pr-sfx-shuffle-a.v1.mp3",
  cut: "/tiles/pickred/sfx/pr-sfx-cut-a.v1.mp3",
  deal: "/tiles/pickred/sfx/pr-sfx-deal-a.v1.mp3",
  flip: "/tiles/pickred/sfx/pr-sfx-flip-a.v1.mp3",
  collect: "/tiles/pickred/sfx/pr-sfx-collect-a.v1.mp3", // 收牌回去的「咻」
  coin1: "/mahjong-fx/s/coin-1.v2.mp3",                  // 小金幣（一手 10～19 分）
  coin20: "/tiles/pickred/sfx/pr-sfx-coin20-b.v1.mp3",  // 爆金幣（一手 20 分以上，決策 63：選 B、不接收銀機）
  chi: "/mahjong-fx/voice/mjv-chi.v1.mp3",               // 麻將的「吃」（決策 55）
  chiAgain: "/mahjong-fx/voice/mjv-chi.v1.mp3",          // 「再吃」也播麻將的「吃」（決策 69：不另錄）
  vRed5: "/tiles/pickred/voice/pr-v-red5.v1.mp3",        // 老闆錄的配音（決策 62，從 8 秒那一檔切出來）
  vARed: "/tiles/pickred/voice/pr-v-a-red.v1.mp3",
  vASpade: "/tiles/pickred/voice/pr-v-a-spade.v1.mp3",
  vAClub: "/tiles/pickred/voice/pr-v-a-club.v1.mp3",
  // 通殺丙組（決策 64）、拚零分甲組（決策 65）：Freesound CC0，授權在 public/tiles/pickred/sfx/Freesound-CC0-License.txt
  tsOpen: "/tiles/pickred/sfx/pr-sfx-tongsha-c-open.v1.mp3",     // 重擊
  tsReveal: "/tiles/pickred/sfx/pr-sfx-tongsha-c-reveal.v1.mp3", // 勝利號角
  tsWord: "/tiles/pickred/sfx/pr-sfx-tongsha-c-word.v1.mp3",     // 金幣
  zOpen: "/tiles/pickred/sfx/pr-sfx-zero-a-open.v1.mp3",         // 卡通旋風
  zReveal: "/tiles/pickred/sfx/pr-sfx-zero-a-reveal.v1.mp3",     // 咻
  zCoins: "/tiles/pickred/sfx/pr-sfx-zero-a-coins.v1.mp3",       // 金幣掃走
  thud: "/tiles/thirteen/sfx/th-sfx-ihrthud-b.v1.mp3",           // 十三支場內全壘打的「咚」（拚零分字樣落地）
  remind: "/mahjong-fx/s/turn-remind.mp3",                       // 輪到自己太久沒出牌的「滴滴」：麻將同一檔（決策 115，turnRemind.ts）
} as const;
export type SfxName = keyof typeof SFX;

/** 一個聲音：at＝從起點（例如牌疊上去那一刻）起算幾毫秒；vol＝這個聲音自己的音量（再乘共用設定） */
export interface Cue { s: SfxName; at: number; vol: number }

/** 吃到哪一級 A（一手最多一張 A：A 只能配 9） */
export type AceKind = "a-red" | "a-spade" | "a-club";
export function aceOf(cards: readonly Card[]): AceKind | null {
  const a = cards.find((c) => c.rank === 14);
  return !a ? null : a.suit === "C" ? "a-club" : a.suit === "S" ? "a-spade" : "a-red";
}
const ACE_VOICE: Record<AceKind, SfxName> = { "a-red": "vARed", "a-spade": "vASpade", "a-club": "vAClub" };

/** 牌疊到目標牌上那一刻的聲音（決策 41、48、55、56、60）。起點 0＝疊上去那一刻。
 *  沒吃到（落到海底）：不出聲（出牌的咔咔聲拿掉）；雙紅五、吃到 A：只播配音，不疊別的；
 *  其他吃到：「吃」（翻開的牌又吃到＝「再吃」），這一手 20 分以上加爆金幣，10～19 分加小金幣。別家音量 ×0.7（十三支的作法） */
export function landingCues(played: Card, target: Card | null, opts: { mine: boolean; red5: boolean; again?: boolean }): Cue[] {
  if (!target) return [];
  const k = opts.mine ? 1 : 0.7;
  const v = (list: Cue[]) => list.map((c) => ({ ...c, vol: +(c.vol * k).toFixed(3) }));
  if (opts.red5) return v([{ s: "vRed5", at: 0, vol: 1 }]);
  const ace = aceOf([played, target]);
  if (ace) return v([{ s: ACE_VOICE[ace], at: 0, vol: 1 }]);
  const say: Cue = { s: opts.again ? "chiAgain" : "chi", at: 0, vol: 0.9 };
  const gain = points(played) + points(target);
  if (gain >= 20) return v([say, { s: "coin20", at: 0, vol: 0.9 }]);
  if (gain >= 10) return v([say, { s: "coin1", at: 0, vol: 0.5 }]);
  return v([say]);
}

/** 通殺、拚零分 5 秒演出的聲音（音效規格第三版 3C、fx README §5、§6）：只對三個大動作——開場 0、切到全景 2150、大字落地 2970；
 *  拚零分另在 2450（全景定位、金幣開始吸進碗）加金幣掃走。減少動態效果：只留字樣那一聲，對到簡化版字樣出現（200） */
export const FINALE_WORD_AT = 2970, FINALE_WORD_AT_RM = 200;
export function finaleCues(kind: "tongsha" | "zero", reduced = false): Cue[] {
  if (reduced) return [{ s: kind === "tongsha" ? "tsWord" : "thud", at: FINALE_WORD_AT_RM, vol: 0.8 }];
  return kind === "tongsha"
    ? [{ s: "tsOpen", at: 0, vol: 0.9 }, { s: "tsReveal", at: 2150, vol: 0.8 }, { s: "tsWord", at: FINALE_WORD_AT, vol: 0.8 }]
    : [{ s: "zOpen", at: 0, vol: 0.8 }, { s: "zReveal", at: 2150, vol: 0.8 }, { s: "zCoins", at: 2450, vol: 0.7 }, { s: "thud", at: FINALE_WORD_AT, vol: 0.8 }];
}

declare global { interface Window { __prSfxLog?: { s: string; t: number; r: string }[] } }

/** 播一個聲音（靜音、音量 0 時 thAudio 直接不播）。驗收腳本會先放 window.__prSfxLog，這裡記下要求的時間和結果 */
export function play(s: SfxName, vol: number): void {
  if (typeof window === "undefined") return;
  const t = performance.now(), log = window.__prSfxLog;
  void playBuffer(SFX[s], { volume: vol }).then((r) => { log?.push({ s, t, r }); });
}

/** 排一串聲音：scale＝試玩頁快轉的倍數（ms）；alive＝到點時這局還在（換局、重發就不播） */
export function cue(list: readonly Cue[], ms: (n: number) => number, alive: () => boolean = () => true): void {
  for (const c of list) {
    if (c.at <= 0) { play(c.s, c.vol); continue; }
    setTimeout(() => { if (alive()) play(c.s, c.vol); }, ms(c.at));
  }
}

/** 進牌桌就先載（合計約 0.2 MB；「吃」和「再吃」同一檔只載一次） */
export function preloadSfx(): void {
  if (typeof window === "undefined") return;
  for (const src of Object.values(SFX)) void loadBuffer(src);
}
