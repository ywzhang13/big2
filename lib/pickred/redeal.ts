// 撿紅點的重洗條件（規格 10.1）。純函式。
//   強制（系統直接重洗）：初始海底有三張以上同點的 5、10、J、Q、K；海底同時有 ♥5♦5；海底同時有 ♠5♣5。
//   自願（有資格的人選「重新洗牌」或「繼續遊戲」）：起手無分（六張計分都是 0，黑 A 有分所以不算）、起手鐵支（手上四張同點）、
//   莊家四同（莊家手牌＋切到的牌＋初始海底四張，合計有四張同點）。

import { points, type Card } from "./cards";
import type { Seat } from "./score";

export type ForcedReason = "seaTriple" | "seaRedFives" | "seaBlackFives";
export type RedealReason = "allBlank" | "fourKind" | "dealerFour";

const TRIPLE_RANKS = [5, 10, 11, 12, 13];
const has = (cards: readonly Card[], id: string) => cards.some((c) => c.id === id);
const maxSameRank = (cards: readonly Card[]) => {
  const n = new Map<number, number>();
  for (const c of cards) n.set(c.rank, (n.get(c.rank) ?? 0) + 1);
  return Math.max(0, ...n.values());
};

/** 初始海底要不要強制重洗；不用就回 null */
export function forcedRedeal(sea: readonly Card[]): ForcedReason | null {
  if (TRIPLE_RANKS.some((r) => sea.filter((c) => c.rank === r).length >= 3)) return "seaTriple";
  if (has(sea, "H5") && has(sea, "D5")) return "seaRedFives";
  if (has(sea, "S5") && has(sea, "C5")) return "seaBlackFives";
  return null;
}

/** 這一家可以自願重洗的原因（沒有就是空陣列） */
export function redealReasons(seat: Seat, dealer: Seat, hand: readonly Card[], cutCard: Card, sea: readonly Card[]): RedealReason[] {
  const out: RedealReason[] = [];
  if (hand.every((c) => points(c) === 0)) out.push("allBlank");
  if (maxSameRank(hand) >= 4) out.push("fourKind");
  if (seat === dealer && maxSameRank([...hand, cutCard, ...sea]) >= 4) out.push("dealerFour");
  return out;
}
