// 對局總結算紀錄（只記整場總分，不記每局明細與手牌）
import type { Big2Final } from "../big2/match";
import type { HandStats } from "../mahjong/gameState";

export type GameKind = "mahjong" | "big2" | "thirteen";
export type EndReason = "completed" | "dissolved"; // 正常打完／中途解散

export interface MatchRecordPlayer {
  seat: number;
  playerName: string;
  playerId: string; // 原本的匿名玩家 id
  userId?: string | null; // LINE 登入的使用者（Supabase auth user id）；上線前的座位＝null
  totalScore: number;
}

export interface MatchRecordInput {
  game: GameKind;
  roomId: string; // 同一間房只會有一筆紀錄（重送不會重複）
  roomCode: string;
  startedAt: string | null;
  endReason: EndReason;
  totalRounds: number | null; // 麻將圈數；大老二沒有
  basePoints: number | null; // 麻將底
  fanPoints: number | null; // 麻將每台
  settings: Record<string, unknown>; // 各遊戲自己的設定（大老二：baseScore 底分；有局數的房再加 totalHands、history 每局結果）
  handsPlayed: number | null; // 打完幾局（沒有局數的舊大老二房無法精確算，填 null）
  players: MatchRecordPlayer[];
}

/** 結束後回給前端的摘要（不含玩家 id，避免外洩身分） */
export interface MatchRecordSummary {
  game: GameKind;
  roomCode: string;
  endReason: EndReason;
  endedAt: string;
  players: { seat: number; playerName: string; totalScore: number }[];
  final?: Big2Final; // 有局數的大老二房才有：總結算
  handStats?: HandStats; // 麻將才有：整場每家胡、放槍、自摸次數（座位 0～3）；舊紀錄、格式不對就沒有
}

/** 歷史紀錄列表的一場（只回「我」打過的；不含玩家 id／user id，用 isMe 標出自己） */
export interface MyMatch {
  id: string;
  roomCode: string;
  endedAt: string;
  endReason: EndReason;
  totalRounds: number | null;
  basePoints: number | null;
  fanPoints: number | null;
  handsPlayed: number | null;
  myScore: number;
  players: { seat: number; playerName: string; totalScore: number; isMe: boolean }[];
  /** 伺服器內部用（對自摸紀錄），路由回傳前拿掉：原房間 id、每個座位的帳號 id */
  roomId: string;
  seatUserIds: Record<number, string | null>;
}

/** 等待中閒置多久清掉、進行中閒置多久清掉 */
export const IDLE_WAITING_MS = 2 * 60 * 60 * 1000;
export const IDLE_ACTIVE_MS = 12 * 60 * 60 * 1000;
