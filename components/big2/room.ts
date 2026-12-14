// 大老二建房的局數（決策 135）、底分（決策 126）和一局的結算。純函式，畫面和測試共用。
import type { LobbySection } from "@/components/gameLobby/GameLobby";
import { compareCardsDisplay, getCardRank } from "@/lib/card";
import type { Card } from "@/lib/constants";
import type { GameState } from "@/lib/gameState";
import { BIG2_TOTAL_HANDS, BIG2_TOTAL_HANDS_DEFAULT } from "@/lib/big2/match";
import { BIG2_BASE_SCORE_DEFAULT, BIG2_BASE_SCORE_MAX, BIG2_BASE_SCORE_MIN, calculateScore } from "@/lib/scoring";

export const BIG2_SECTIONS: LobbySection[] = [
  { kind: "single", key: "hands", title: "局數", cols: 3, options: [...BIG2_TOTAL_HANDS], unit: "局", value: BIG2_TOTAL_HANDS_DEFAULT },
  { kind: "custom", key: "base", title: "底分", cols: 4, options: [1, 5, 10], value: BIG2_BASE_SCORE_DEFAULT, min: BIG2_BASE_SCORE_MIN, max: BIG2_BASE_SCORE_MAX },
];
/** POST /api/game/create 的內容：局數、底分都要送數字 */
export const createBody = (hostId: string, values: Record<string, number>) => ({ hostId, totalHands: values.hands, baseScore: values.base });
/** 等人畫面的設定摘要；舊房沒有局數就只有底分 */
export const waitingSummary = (s: { totalHands: number | null; baseScore: number }) => [...(s.totalHands === null ? [] : [`${s.totalHands}局`]), `底分 ${s.baseScore}`];
/** 建房失敗：有中文說明就顯示（底分不合規定、底分暫時不能選…），沒有才用舊的 error */
export const createError = (data: { message?: string; error?: string }) => data.message || data.error || "建立房間失敗";
/** 加入失敗要顯示的話（同撿紅點）：被請出、已經開打伺服器帶中文說明，直接顯示 */
export const joinError = (status: number, data: { message?: string; error?: string }) =>
  data.message ?? (data.error === "房間已滿" ? "這房已經坐滿了" : status === 404 ? "找不到這個房號" : "加入失敗");

/** 這一局四家的分數：輸家照剩牌和底分扣，贏家拿三家扣分的總和；score＝加上之前的累計。hand 沒有＝這家的剩牌還沒拿到 */
export function roundResults(s: Pick<GameState, "players" | "finishedHands" | "scores">, baseScore: number) {
  const hands = s.players.map((p) => s.finishedHands?.[p.id]);
  const lost = hands.map((h) => calculateScore(h ?? [], baseScore));
  const total = lost.reduce((a, b) => a + b, 0);
  return s.players.map((p, i) => {
    const win = hands[i] ? hands[i].length === 0 : p.finishOrder === 1; // 正在發下一局時伺服器先清名次（lib/big2/dealStore.ts），所以先看剩牌
    const roundScore = win ? -total : lost[i];
    return { id: p.id, seat: p.seat, name: p.name, hand: hands[i] && [...hands[i]].sort(compareCardsDisplay), win, roundScore, score: (s.scores[p.id] || 0) + roundScore };
  });
}

// 倍數同 lib/scoring.ts calculateScore（測試逐張數核對最後一行＝calculateScore）
const twosOf = (hand: readonly Card[]) => hand.filter((c) => getCardRank(c) === "2").length;
const countMark = (n: number): [string, number] | null => (n >= 10 ? ["10 張以上 ×4", 4] : n >= 7 ? ["7 張以上 ×2", 2] : null);
/** 「剩 N 張」後面的倍數膠囊 */
export function multiplierMarks(hand: readonly Card[]): string[] {
  const twos = twosOf(hand), big = countMark(hand.length);
  return [...(twos ? [`老二 ×${2 ** twos}`] : []), ...(big ? [big[0]] : [])];
}
/** 自己的扣分明細：一行一行乘下去，右邊是乘到這一步的小計 */
export function lossSteps(hand: readonly Card[], baseScore: number): { label: string; value: number }[] {
  const twos = twosOf(hand), big = countMark(hand.length);
  let v = -hand.length * baseScore;
  const out = [{ label: `剩 ${hand.length} 張 × ${baseScore}`, value: v }];
  if (twos) out.push({ label: `老二 ${twos} 張 ×${2 ** twos}`, value: (v *= 2 ** twos) });
  if (big) out.push({ label: big[0], value: (v *= big[1]) });
  return out;
}
