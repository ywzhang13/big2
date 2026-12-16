// 純函式：從房間現況組出一筆對局紀錄；不該記的情況回 null
import type { HandStats, MahjongGameState } from "../mahjong/gameState";
import type { Card } from "../big2/constants";
import { big2RoomBaseScore, big2RoundScores } from "../big2/scoring";
import { big2Totals, type Big2HandResult } from "../big2/match";
import type { EndReason, MatchRecordInput } from "./types";

/**
 * 麻將：只記「這次上線後開局、而且至少打完一局」的場次。
 * handsCompleted 只有新版開局才會有（上線前開局的房間沒有這個欄位 → 不補記）。
 */
export function buildMahjongRecord(
  roomId: string,
  roomCode: string,
  s: MahjongGameState,
  endReason: EndReason
): MatchRecordInput | null {
  if (s.handsCompleted === undefined || s.handsCompleted < 1) return null;
  const scores = s.playerScores ?? [0, 0, 0, 0];
  return {
    game: "mahjong",
    roomId,
    roomCode,
    startedAt: s.startedAt ?? null,
    endReason,
    totalRounds: s.roomSettings?.totalRounds ?? null,
    basePoints: s.roomSettings?.basePoints ?? null,
    fanPoints: s.roomSettings?.fanPoints ?? null,
    settings: s.handStats ? { handStats: s.handStats } : {}, // 整場胡、放槍、自摸次數（觀戰者關房後的總積分榜用）；舊房沒有就不存
    handsPlayed: s.handsCompleted,
    players: s.players.map((p) => ({
      seat: p.seat,
      playerName: p.name,
      playerId: p.id,
      userId: p.userId ?? null,
      totalScore: scores[p.seat] ?? 0,
    })),
  };
}

/** 讀紀錄時：麻將 settings 裡的整場統計。三個都要是長度 4 的非負整數陣列，不對就當沒有（不帶出去） */
export function handStatsOfRecord(settings: unknown): HandStats | undefined {
  const h = (settings as { handStats?: unknown } | null | undefined)?.handStats as Record<string, unknown> | undefined;
  if (!h || typeof h !== "object") return undefined;
  const ok = (a: unknown): a is number[] => Array.isArray(a) && a.length === 4 && a.every((n) => Number.isInteger(n) && n >= 0);
  if (!ok(h.wins) || !ok(h.dealIns) || !ok(h.selfDraws)) return undefined;
  return { wins: [...h.wins], dealIns: [...h.dealIns], selfDraws: [...h.selfDraws] };
}

export interface Big2RoomRow {
  id: string;
  code: string;
  status: string;
  created_at: string;
  records_enabled?: boolean; // 新版程式建房時寫 true；上線前建的房沒有／false → 不補記
  scores: Record<string, number> | null;
  base_score?: number; // 底分；欄位還沒加時沒有＝5
  total_hands?: number | null; // 共幾局；null＝舊版開的房，沒有局數
  hand_no?: number;
  history?: Big2HandResult[]; // 打完的每一局（有局數的房才記）
}
export interface Big2PlayerRow {
  player_id: string;
  name: string;
  seat: number;
  hand: Card[];
  user_id?: string | null;
}

/**
 * 大老二：分數平常在「四家同意下一局」時才加進總分；房間停在剛打完（status=finished）時，
 * 把這一局也算進去。有局數的房（total_hands）不用這樣算：每局打完就記進 history，總分從那裡加總，中途解散也一樣。
 * 只記「新版程式建的房間」（records_enabled）而且至少打完一局。
 */
export function buildBig2Record(
  room: Big2RoomRow,
  players: Big2PlayerRow[],
  endReason: EndReason
): MatchRecordInput | null {
  if (room.records_enabled !== true) return null;
  const baseScore = big2RoomBaseScore(room);
  if (room.total_hands != null) {
    const history = room.history ?? [];
    if (history.length === 0) return null;
    const scores = big2Totals(history);
    return {
      game: "big2", roomId: room.id, roomCode: room.code, startedAt: room.created_at, endReason,
      totalRounds: null, basePoints: null, fanPoints: null,
      settings: { baseScore, totalHands: room.total_hands, history },
      handsPlayed: history.length,
      players: [...players].sort((a, b) => a.seat - b.seat)
        .map((p) => ({ seat: p.seat, playerName: p.name, playerId: p.player_id, userId: p.user_id ?? null, totalScore: scores[p.seat] })),
    };
  }
  const totals: Record<string, number> = { ...(room.scores ?? {}) };
  const playedBefore = Object.keys(totals).length > 0;
  const justFinished = room.status === "finished" && players.length === 4;
  if (!playedBefore && !justFinished) return null;
  if (justFinished) {
    const round = big2RoundScores(players, baseScore);
    for (const p of players) totals[p.player_id] = (totals[p.player_id] ?? 0) + (round[p.player_id] ?? 0);
  }
  return {
    game: "big2",
    roomId: room.id,
    roomCode: room.code,
    startedAt: room.created_at,
    endReason,
    totalRounds: null,
    basePoints: null,
    fanPoints: null,
    settings: { baseScore },
    handsPlayed: null,
    players: [...players]
      .sort((a, b) => a.seat - b.seat)
      .map((p) => ({ seat: p.seat, playerName: p.name, playerId: p.player_id, totalScore: totals[p.player_id] ?? 0 })),
  };
}
