import type { Card } from "./constants";
import { getCardRank } from "./card";

/**
 * 大老二底分＝剩一張牌扣幾分（決策 126，老闆 2026-12-13：建房時可以選）。1～100 的整數，存在 big2_rooms.base_score，整場不變。
 * 建房沒帶、欄位加上去之前建的房＝5（和原本固定的分數一樣）
 */
export const BIG2_BASE_SCORE_DEFAULT = 5;
export const BIG2_BASE_SCORE_MIN = 1, BIG2_BASE_SCORE_MAX = 100;
export const isBig2BaseScore = (x: unknown): x is number =>
  typeof x === "number" && Number.isInteger(x) && x >= BIG2_BASE_SCORE_MIN && x <= BIG2_BASE_SCORE_MAX;
/** 房間那一列的底分；資料庫還沒有這個欄位時＝5 */
export const big2RoomBaseScore = (room: { base_score?: number | null }): number => room.base_score ?? BIG2_BASE_SCORE_DEFAULT;

/**
 * Calculate penalty score for remaining hand.
 *
 * Rules:
 * - Base: cardCount × (-baseScore)；baseScore 沒給＝5
 * - Each "2" rank card in hand: ×2
 * - 7+ cards remaining: ×2
 * - 10+ cards remaining: ×2 more (stacks with 7+)
 * - All multipliers stack multiplicatively
 * - Winner (0 cards) gets 0
 */
export function calculateScore(hand: Card[], baseScore = BIG2_BASE_SCORE_DEFAULT): number {
  if (hand.length === 0) return 0;

  const base = hand.length * -baseScore;

  // Count 2s
  const twos = hand.filter((c) => getCardRank(c) === "2").length;

  // Calculate multiplier
  let multiplier = 1;
  if (twos > 0) multiplier *= Math.pow(2, twos);
  if (hand.length >= 7) multiplier *= 2;
  if (hand.length >= 10) multiplier *= 2;

  return base * multiplier;
}

/**
 * Format score breakdown for display
 */
export function scoreBreakdown(hand: Card[], baseScore = BIG2_BASE_SCORE_DEFAULT): { base: number; multiplier: number; total: number; reasons: string[] } {
  if (hand.length === 0) return { base: 0, multiplier: 1, total: 0, reasons: ["出完所有牌"] };

  const base = hand.length * -baseScore;
  const twos = hand.filter((c) => getCardRank(c) === "2").length;
  const reasons: string[] = [`${hand.length} 張 × (-${baseScore}) = ${base}`];

  let multiplier = 1;
  if (twos > 0) {
    multiplier *= Math.pow(2, twos);
    reasons.push(`${twos} 張 2 → ×${Math.pow(2, twos)}`);
  }
  if (hand.length >= 10) {
    multiplier *= 4; // 7+ (×2) and 10+ (×2) = ×4
    reasons.push(`${hand.length} 張 → ×4`);
  } else if (hand.length >= 7) {
    multiplier *= 2;
    reasons.push(`${hand.length} 張 → ×2`);
  }

  return { base, multiplier, total: base * multiplier, reasons };
}

/**
 * 大老二一局的分數：沒出完的人照手牌算負分，出完的人（0 分）拿走其他三家負分的總和。
 * /api/game/continue 和對局紀錄共用。
 */
export function big2RoundScores(
  players: { player_id: string; hand: Card[] }[],
  baseScore = BIG2_BASE_SCORE_DEFAULT
): Record<string, number> {
  const round: Record<string, number> = {};
  let loserTotal = 0;
  let winnerId: string | null = null;
  for (const p of players) {
    const score = calculateScore(p.hand, baseScore);
    round[p.player_id] = score;
    if (score === 0) winnerId = p.player_id;
    else loserTotal += score;
  }
  if (winnerId) round[winnerId] = Math.abs(loserTotal);
  return round;
}
