// 大老二整場：局數、每局結果、總結算（決策 135、136、139，老柯 2026-12-14）。純函式，前端也能直接 import。
//   ・開房選 4／8／16 局，沒帶當 8，開好不能改；存在 big2_rooms.total_hands。舊版程式開的房沒有局數（null）：照舊規則一直打、不扣卡、沒有總結算
//   ・每局打完記一筆進 big2_rooms.history；總分、名次、統計都從這裡算，中途解散也能用已經打完的局出總結算
import { big2RoundScores, scoreBreakdown } from "@/lib/big2/scoring";
import type { Card } from "@/lib/big2/constants";

export const BIG2_TOTAL_HANDS = [4, 8, 16] as const;
export const BIG2_TOTAL_HANDS_DEFAULT = 8;
export const isBig2TotalHands = (x: unknown): x is number => (BIG2_TOTAL_HANDS as readonly unknown[]).includes(x);

/** 一局的結果；scores、doubled 的第 i 格＝座位 i */
export interface Big2HandResult {
  handNo: number;
  winner: number;     // 贏家座位
  scores: number[];   // 這一局的分數（已乘底分）
  doubled: boolean[]; // 這一局有沒有被加倍扣分（手上留 2、剩 7 張以上、剩 10 張以上）
}

/** 剛打完的一局：四家剩牌 → 結果（分數算法和 /api/game/continue 同一支） */
export function big2HandResult(handNo: number, players: { player_id: string; seat: number; hand: Card[] }[], baseScore: number): Big2HandResult {
  const bySeat = [...players].sort((a, b) => a.seat - b.seat);
  const round = big2RoundScores(bySeat, baseScore);
  return {
    handNo,
    winner: bySeat.find((p) => p.hand.length === 0)!.seat,
    scores: bySeat.map((p) => round[p.player_id]),
    doubled: bySeat.map((p) => scoreBreakdown(p.hand, baseScore).multiplier > 1),
  };
}

export const big2Totals = (history: Big2HandResult[]): number[] =>
  history.reduce((t, h) => t.map((x, i) => x + h.scores[i]), [0, 0, 0, 0]);

/** 最後一局已經打完（有局數的房） */
export const isBig2MatchOver = (room: { status: string; total_hands?: number | null; hand_no?: number }): boolean =>
  room.total_hands != null && room.status === "finished" && (room.hand_no ?? 0) >= room.total_hands;

export interface Big2FinalRow { seat: number; playerName: string; totalScore: number; rank: number; wins: number; doubled: number }
export interface Big2Final { totalHands: number; handsPlayed: number; baseScore: number; rows: Big2FinalRow[] }

/** 總結算：總分高到低，同分名次並列（1、1、3、4）、照座位順序排 */
export function big2Final(players: { seat: number; playerName: string }[], s: { totalHands: number; baseScore: number; history: Big2HandResult[] }): Big2Final {
  const totals = big2Totals(s.history);
  const rows = players.map(({ seat, playerName }) => ({
    seat, playerName, totalScore: totals[seat],
    rank: 1 + totals.filter((t) => t > totals[seat]).length,
    wins: s.history.filter((h) => h.winner === seat).length,
    doubled: s.history.filter((h) => h.doubled[seat]).length,
  })).sort((a, b) => a.rank - b.rank || a.seat - b.seat);
  return { totalHands: s.totalHands, handsPlayed: s.history.length, baseScore: s.baseScore, rows };
}

/** 從對局紀錄（match_records.settings）還原總結算；舊房的紀錄沒有局數＝undefined */
export function big2FinalOfRecord(settings: unknown, players: { seat: number; playerName: string }[]): Big2Final | undefined {
  const s = settings as { totalHands?: number; baseScore?: number; history?: Big2HandResult[] } | null;
  return s?.totalHands && s.baseScore && s.history ? big2Final(players, { totalHands: s.totalHands, baseScore: s.baseScore, history: s.history }) : undefined;
}
