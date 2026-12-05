// 十三支觀戰（只在伺服器）：申請、同意、收回的規則和資料表都沿用麻將（lib/mahjong/spectate：mj_spectate 表、30 秒有效、30 秒冷卻、
// 同意到房間結束、可以隨時收回；房間 id 是 uuid，十三支和麻將的列不會撞）。十三支和麻將不同的地方：
//   ・觀戰畫面理牌中只看得到「同意他的那位玩家」的牌（view 的 targetHand：整手牌＋送出後的三墩）和他即時的排列（th_draft，只送到
//     已同意看這位玩家的觀戰者頻道；2026-12-06 老闆定案），其他三家只看得到「送出了沒」；亮牌後才看得到四家三墩
//   ・申請通知只送到被申請那位玩家的座位頻道（th_spectate_request），人數變化送公開頻道（th_spectators）
//   ・同意後能讀聊天、收聊天（觀戰頻道），不能發言（/api/thirteen/chat 回 403 not_in_room）
import { viewerCounts } from "@/lib/mahjong/spectate/rules";
import { loadRoomSpectate } from "@/lib/mahjong/spectate/store";
import type { Card } from "./cards";
import { loadPlayers, type ThirteenGameState, type ThRoom } from "./db";
import { isOver } from "./flow";
import { fail } from "./server";

/** 房間要存在、已開局、整場還沒打完 */
export function startedThirteen(room: ThRoom | null): ThirteenGameState | Response {
  if (!room) return fail(404, "room_not_found");
  const s = room.game_state;
  if (!s || room.status === "waiting" || s.players?.length !== 4) return fail(409, "not_started");
  if (isOver(s)) return fail(410, "room_ended");
  return s;
}

/** 這個帳號在這桌有沒有座位（牌局座位或 th_players 任一個綁著他就算）：自己這桌不能申請觀戰 */
export async function atThirteenTable(roomId: string, s: ThirteenGameState, userId: string): Promise<boolean> {
  if (s.players.some((p) => p.userId === userId)) return true;
  return (await loadPlayers(roomId)).some((p) => p.user_id === userId);
}

/** 每位玩家的被觀戰人數（名牌旁的眼睛；同麻將 state）。查不到不擋讀狀態，前端等 th_spectators 廣播再補 */
export async function spectatorCounts(roomId: string, s: ThirteenGameState): Promise<Record<string, number> | undefined> {
  try {
    return viewerCounts(await loadRoomSpectate(roomId), s.players.map((p) => p.id));
  } catch (err) {
    console.error("[th-spectate] state counts", err instanceof Error ? err.message : err);
    return undefined;
  }
}

/** 觀戰理牌看牌（2026-12-06）：只在理牌中給同意者自己這局的牌（一般 13 張、加一色 16 張）和送出後的三墩；等人、亮牌後 null（亮牌後 reveal 已有四家） */
export function targetHandOf(s: ThirteenGameState, targetId: string): { seat: number; handNo: number; hand: Card[]; arrangement: { front: Card[]; middle: Card[]; back: Card[] } | null } | null {
  if (s.phase !== "arranging") return null;
  const p = s.players.find((x) => x.id === targetId);
  return p ? { seat: p.seat, handNo: s.handNo, hand: p.hand, arrangement: p.arrangement } : null;
}

/** 已同意看「這位玩家」的觀戰者帳號（不是全房：同意看別人的觀戰者不能收到這位的排列）；每次都重新查，收回後下一筆就不送 */
export async function approvedSpectatorsOf(roomId: string, playerId: string): Promise<string[]> {
  return [...new Set((await loadRoomSpectate(roomId)).filter((r) => r.status === "approved" && r.targetPlayerId === playerId).map((r) => r.spectatorId))];
}

export type DraftRows = { front: string[]; middle: string[]; back: string[] };
const DRAFT_MAX = { front: 3, middle: 5, back: 5 } as const;
/** 即時排列（POST /api/thirteen/draft）的內容檢查：只能是自己這局的牌、不重複、頭 ≤3、中 ≤5、尾 ≤5（還沒排滿也可以） */
export function validDraft(hand: Card[], rows: unknown): { ok: true; rows: DraftRows } | { ok: false; error: "bad_input" | "not_your_card" | "duplicate_card" | "bad_size" } {
  if (!rows || typeof rows !== "object") return { ok: false, error: "bad_input" };
  const r = rows as Record<string, unknown>;
  const out = {} as DraftRows;
  for (const k of ["front", "middle", "back"] as const) {
    const v = r[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return { ok: false, error: "bad_input" };
    if (v.length > DRAFT_MAX[k]) return { ok: false, error: "bad_size" };
    out[k] = v as string[];
  }
  const all = [...out.front, ...out.middle, ...out.back];
  const mine = new Set(hand.map((c) => c.id));
  if (!all.every((id) => mine.has(id))) return { ok: false, error: "not_your_card" };
  if (new Set(all).size !== all.length) return { ok: false, error: "duplicate_card" };
  return { ok: true, rows: out };
}

/** 即時排列限流：同一房同一位玩家每秒最多 5 次（做法同觀戰 view 的 takeView）；回傳要等幾 ms，0＝可以 */
export const DRAFT_LIMIT = 5;
const draftHits = new Map<string, number[]>();
export function takeDraft(roomId: string, playerId: string, now: number): number {
  const key = `${roomId}:${playerId}`;
  const recent = (draftHits.get(key) ?? []).filter((t) => t > now - 1000);
  if (recent.length >= DRAFT_LIMIT) { draftHits.set(key, recent); return recent[0] + 1000 - now; }
  recent.push(now);
  draftHits.set(key, recent);
  if (draftHits.size > 5000) draftHits.clear(); // 只是限流，清掉頂多讓人多送一秒
  return 0;
}
