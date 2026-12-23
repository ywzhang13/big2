// 開局動畫（決策 334）的伺服器部分：開局到莊家能打第一張要等多久、本人／觀戰那一家的原始發牌。
// 只在伺服器用（會用到 gameLogic）；前端要秒數請照 docs 的說明檔，不要 import 這個檔（會把整份規則程式帶進前端）。
import type { DealRecord, MahjongGameState } from "./gameState";
import { diceRuleBonus } from "./gameLogic";

// 時間表：設計規格 v2 第 4、5 節
export const OPENING_DICE_MS = { none: 1550, straight: 2650, all_red: 2650, triple: 3150, red_triple: 3450 } as const; // 擲骰：沒中或骰規沒開 1.55 秒；有骰型多播骰型演出
export const OPENING_GRAB_MS = 1800;          // 抓牌 4 輪 × 0.4 秒＋莊家第 17 張 0.2 秒
export const OPENING_FLOWER_MS = 900;         // 起手補花第一輪（四家同時）
export const OPENING_FLOWER_EXTRA_MS = 600;   // 補到又是花：第二輪多 0.6 秒；第三輪以後和第二輪併在一起播，不再加
export const OPENING_SORT_MS = 700;           // 理牌：蓋 0.25＋停 0.15＋開 0.3

/** 開局（含下一局）到莊家能打第一張要等多久：照這局的骰子、骰規、最多補了幾輪花算（四家同時播，取最多的那家） */
export function openingPaceMs(after: MahjongGameState): number {
  const bonus = after.roomSettings?.diceRule && after.dice ? diceRuleBonus(after.dice) : null;
  const dice = OPENING_DICE_MS[bonus?.kind ?? "none"];
  const rounds = Math.max(0, ...(after.deal ?? []).map((d) => d.flowerRounds.length));
  const flower = rounds === 0 ? 0 : OPENING_FLOWER_MS + (rounds >= 2 ? OPENING_FLOWER_EXTRA_MS : 0);
  return dice + OPENING_GRAB_MS + flower + OPENING_SORT_MS;
}

/** 這一家的原始發牌；只在剛發完牌、還沒有人打牌或吃碰槓時給（重新整理、觀戰進來時接得上動畫），之後就不給 */
export function openingDealOf(s: MahjongGameState, seat: number): DealRecord | undefined {
  const fresh = s.players.every((p) => p.discards.length === 0 && p.revealed.length === 0);
  return fresh ? s.deal?.[seat] : undefined;
}
