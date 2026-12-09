// 撿紅點房間的資料存取（只在伺服器用 service role 金鑰；資料表見 supabase/migrations/20261209_pickred_rooms.sql）。
// 寫法照十三支 lib/thirteen/db.ts：整包狀態放 pr_rooms.game_state，用 stateVersion 做樂觀鎖；入座、離開、踢人走資料庫函式 pr_lobby_*；
// 關房＋寫對局紀錄走共用的 close_room_with_record（pickred 分支）。
import type { StartConfirm } from "@/lib/lobby/startConfirm";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { Member } from "@/lib/mahjong/effects/members";
import type { HandState } from "./hand";
import type { PrLeaveRequest } from "./leave";
import type { MatchState, PrSettings } from "./match";
import type { Seat } from "./score";

export interface PrSeatPlayer {
  id: string;               // 玩家 id（入座時前端給的）
  name: string;
  seat: Seat;               // 0～3，就是規則引擎的座位（座位 +1＝下一家）
  userId: string | null;
  avatarUrl?: string | null;
}

export interface PickredGameState {
  stateVersion: number;              // 樂觀鎖：每次存檔 +1（入座、離開、踢人的資料庫函式也會 +1）
  settings: PrSettings;              // 輪數、底分、130 加倍（開房時定，整場不變）
  hostUserId: string | null;         // 開房的帳號：房主座位只有這個帳號能坐、只有他能開局
  startedAt: string | null;          // 這場開局時間（寫紀錄用）
  players: PrSeatPlayer[];           // 開局後才有，依座位排
  match: MatchState | null;          // 整場：局號、莊家、累計
  hand: HandState | null;            // 進行中（或剛結算）的這一局；機密（整副牌、牌堆、切到的牌、各家手牌）只在這裡，給前端一律走 viewFor
  nextReady?: string[];              // 這局結算後按了「下一局」的玩家 id；四家都按才開下一局（不託管，不會自動開）
  startConfirm?: StartConfirm | null;
  lastStartConfirm?: { reason: "host" | "timeout" | "seats_changed" | "suspended" | "cancelled"; missingIds: string[]; at: number; by?: string } | null;
  kickedUserIds?: string[];          // pr_lobby_kick 寫的
  lastActionAt?: number;             // 最後一次有效牌局動作的時間（毫秒）：開場、切牌、重洗回覆、出牌、選牌、按下一局；解散投票判斷卡住用（lib/pickred/leave.ts）
  leaveRequest?: PrLeaveRequest | null; // 進行中的解散投票
}

export interface PrRoom {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  host_id: string | null;
  game_state: PickredGameState | null;
}

export interface PrPlayer { id: string; room_id: string; player_id: string; name: string; seat: number; user_id: string | null }

export function newRoomState(settings: PrSettings, hostUserId: string | null): PickredGameState {
  return { stateVersion: 0, settings, hostUserId, startedAt: null, players: [], match: null, hand: null };
}

/** 條件寫入失敗：讀出後已經有人先寫了，呼叫端要重新讀取再做一次 */
export class StateConflictError extends Error {
  constructor() { super("撿紅點牌局狀態已被其他動作更新"); }
}

const db = () => getSupabaseAdmin();
const COLS = "id, code, status, host_id, game_state";

/** 開房：房號重複回 "duplicate"（呼叫端換一個再試） */
export async function insertRoom(row: { code: string; host_id: string; host_user_id: string; settings: PrSettings }): Promise<{ id: string } | "duplicate"> {
  const { data, error } = await db().from("pr_rooms")
    .insert({ code: row.code, status: "waiting", host_id: row.host_id, game_state: newRoomState(row.settings, row.host_user_id) })
    .select("id").single();
  if (error) {
    if (error.code === "23505") return "duplicate";
    throw new Error(`建立撿紅點房間失敗：${error.message}`);
  }
  return { id: data.id };
}

export async function loadRoom(roomId: string): Promise<PrRoom | null> {
  const { data, error } = await db().from("pr_rooms").select(COLS).eq("id", roomId).maybeSingle();
  if (error) throw new Error(`讀取撿紅點房間失敗：${error.message}`);
  return (data as PrRoom | null) ?? null;
}

export async function loadRoomByCode(code: string): Promise<PrRoom | null> {
  const { data, error } = await db().from("pr_rooms").select(COLS).eq("code", code).maybeSingle();
  if (error) throw new Error(`讀取撿紅點房間失敗：${error.message}`);
  return (data as PrRoom | null) ?? null;
}

/** 房裡的座位，依座位排（查詢失敗丟出，不當成空房） */
export async function loadPlayers(roomId: string): Promise<PrPlayer[]> {
  const { data, error } = await db().from("pr_players").select("id, room_id, player_id, name, seat, user_id").eq("room_id", roomId).order("seat", { ascending: true });
  if (error) throw new Error(`查詢撿紅點玩家失敗：${error.message}`);
  return (data ?? []) as PrPlayer[];
}

/** 這個帳號坐著的撿紅點房間（新到舊；斷線、關掉網頁後找回房間用，同十三支 loadSeatsByUser） */
export async function loadSeatsByUser(userId: string): Promise<{ roomId: string; code: string; status: PrRoom["status"]; seat: number; playerId: string }[]> {
  const { data: mine, error } = await db().from("pr_players").select("room_id, player_id, seat").eq("user_id", userId);
  if (error) throw new Error(`查詢撿紅點座位失敗：${error.message}`);
  if (!mine?.length) return [];
  const { data: rooms, error: e2 } = await db().from("pr_rooms").select("id, code, status, updated_at, game_state").in("id", mine.map((p) => p.room_id));
  if (e2) throw new Error(`查詢撿紅點房間失敗：${e2.message}`);
  return (rooms ?? [])
    .map((r) => {
      const p = mine.find((x) => x.room_id === r.id)!;
      const seat = (r.game_state as PickredGameState | null)?.players?.find((x) => x.id === p.player_id)?.seat ?? p.seat;
      return { roomId: r.id as string, code: r.code as string, status: r.status as PrRoom["status"], seat, playerId: p.player_id as string, at: r.updated_at as string };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((x) => ({ roomId: x.roomId, code: x.code, status: x.status, seat: x.seat, playerId: x.playerId }));
}

export type LobbyJoinResult =
  | { ok: true; rejoined: boolean; renamed?: boolean; seat: number; player_id: string; state_version?: number }
  | { error: "room_not_found" | "started" | "full" | "player_taken" | "host_reserved" | "kicked" };
export async function lobbyJoin(roomId: string, playerId: string, name: string, userId: string): Promise<LobbyJoinResult> {
  const { data, error } = await db().rpc("pr_lobby_join", { p_room_id: roomId, p_player_id: playerId, p_name: name, p_user_id: userId });
  if (error) throw new Error(`加入撿紅點房間失敗：${error.message}`);
  return data as LobbyJoinResult;
}

export type LobbyLeaveResult =
  | { ok: true; closed: boolean; host_id: string | null; player_id: string; seat: number; player_count?: number; state_version?: number; missing_ids?: string[] | null }
  | { error: "not_in_room" | "game_in_progress" };
export async function lobbyLeave(roomId: string, userId: string): Promise<LobbyLeaveResult> {
  const { data, error } = await db().rpc("pr_lobby_leave", { p_room_id: roomId, p_user_id: userId });
  if (error) throw new Error(`離開撿紅點房間失敗：${error.message}`);
  return data as LobbyLeaveResult;
}

export type LobbyKickResult =
  | { ok: true; host_id: string | null; player_id: string; seat: number; player_count: number; state_version: number }
  | { error: "not_in_room" | "game_in_progress" | "not_host" | "start_confirming" | "cannot_kick_self" | "target_not_in_room" };
export async function lobbyKick(roomId: string, hostUserId: string, targetPlayerId: string): Promise<LobbyKickResult> {
  const { data, error } = await db().rpc("pr_lobby_kick", { p_room_id: roomId, p_host_user_id: hostUserId, p_target_player_id: targetPlayerId });
  if (error) throw new Error(`撿紅點踢人失敗：${error.message}`);
  return data as LobbyKickResult;
}

/** 樂觀鎖寫入：資料庫裡的 stateVersion 仍是 baseVersion 才寫，寫入時 +1；否則丟 StateConflictError。回傳存好的版本號 */
export async function saveGameStateIfUnchanged(roomId: string, baseVersion: number, state: PickredGameState, status?: PrRoom["status"]): Promise<number> {
  const next = { ...state, stateVersion: baseVersion + 1 };
  const update: Record<string, unknown> = { game_state: next };
  if (status) update.status = status;
  const { data, error } = await db().from("pr_rooms").update(update).eq("id", roomId).eq("game_state->>stateVersion", String(baseVersion)).select("id");
  if (error) throw new Error(`儲存撿紅點牌局失敗：${error.message}`);
  if (!data || data.length === 0) throw new StateConflictError();
  state.stateVersion = next.stateVersion;
  return next.stateVersion;
}

/** 對局紀錄（交給 close_room_with_record 的 pickred 分支）；一局都沒結算回 null（只關房、不記紀錄） */
export interface PickredRecord {
  room_code: string; started_at: string | null; end_reason: "completed" | "dissolved";
  total_rounds: null; base_points: null; fan_points: null;
  settings: Record<string, unknown>; hands_played: number;
  players: { seat: number; player_name: string; player_id: string; user_id: string | null; total_score: number }[];
}
export function buildPickredRecord(code: string, s: PickredGameState, endReason: "completed" | "dissolved"): PickredRecord | null {
  if (!s.match || s.match.history.length === 0) return null;
  return {
    room_code: code, started_at: s.startedAt, end_reason: endReason, total_rounds: null, base_points: null, fan_points: null,
    settings: { ...s.settings, totalHands: s.match.totalHands, history: s.match.history },
    hands_played: s.match.history.length,
    players: s.players.map((p) => ({ seat: p.seat, player_name: p.name, player_id: p.id, user_id: p.userId, total_score: s.match!.totals[p.seat] ?? 0 })),
  };
}

export type CloseResult = "closed" | "already_closed" | "changed" | "not_found";
/**
 * 寫對局紀錄＋刪房（同一個交易）：牌局版本不是 expectVersion 就不關（回 changed）。
 * 閒置清除改用 expectRowVersion（選中時的 row_version；中間有任何寫入就不關），這時 expectVersion 給 null（同十三支 closeThirteen）
 */
export async function closePickred(roomId: string, rec: PickredRecord | null, expectVersion: number | null, expectRowVersion: number | null = null): Promise<CloseResult> {
  const { data, error } = await db().rpc("close_room_with_record", {
    p_game: "pickred", p_room_id: roomId, p_record: rec, p_expected_row_version: expectRowVersion, p_expected_version: expectVersion,
  });
  if (error) throw new Error(`close_room_with_record 失敗：${error.message}`);
  return data as CloseResult;
}

/** 房間已經關掉時，用房間 id 找這場的紀錄（房號、結束原因、四家總分）；沒有回 null */
export async function findPickredRecord(roomId: string): Promise<{ roomCode: string; endReason: string; endedAt: string; players: { seat: number; playerName: string; totalScore: number }[] } | null> {
  const { data: m, error } = await db().from("match_records").select("id, room_code, end_reason, ended_at").eq("game", "pickred").eq("room_id", roomId).maybeSingle();
  if (error) throw new Error(`讀取撿紅點紀錄失敗：${error.message}`);
  if (!m) return null;
  const { data: ps, error: e2 } = await db().from("match_record_players").select("seat, player_name, total_score").eq("match_id", m.id).order("seat", { ascending: true });
  if (e2) throw new Error(`讀取撿紅點紀錄失敗：${e2.message}`);
  return { roomCode: m.room_code, endReason: m.end_reason, endedAt: m.ended_at, players: (ps ?? []).map((p) => ({ seat: p.seat, playerName: p.player_name, totalScore: p.total_score })) };
}

/** 閒置太久的房間（規則同十三支 listIdleThirteenRooms）：等人中 waitingBefore 之前、其他狀態 activeBefore 之前就沒更新過。row_version 給關房時比對 */
export async function listIdlePickredRooms(waitingBefore: string, activeBefore: string, limit: number): Promise<(PrRoom & { row_version: number })[]> {
  const cols = `${COLS}, row_version`;
  const [w, a] = await Promise.all([
    db().from("pr_rooms").select(cols).eq("status", "waiting").lt("updated_at", waitingBefore).order("updated_at", { ascending: true }).limit(limit),
    db().from("pr_rooms").select(cols).neq("status", "waiting").lt("updated_at", activeBefore).order("updated_at", { ascending: true }).limit(limit),
  ]);
  if (w.error || a.error) throw new Error(`查詢閒置撿紅點房間失敗：${(w.error ?? a.error)!.message}`);
  return [...(w.data ?? []), ...(a.data ?? [])].slice(0, limit).map((r) => ({ ...r, row_version: Number(r.row_version) })) as (PrRoom & { row_version: number })[];
}

/** 整場打完、房間已關：這場的房號、同桌四人（含帳號，只在伺服器用）、關房時間（settings.closedAt）；解散或沒有紀錄回 null（同十三支 findCompletedTable） */
export async function findCompletedPickredTable(roomId: string): Promise<{ code: string; closedAt: number | null; members: Member[] } | null> {
  const { data: m, error } = await db().from("match_records").select("id, room_code, settings")
    .eq("game", "pickred").eq("room_id", roomId).eq("end_reason", "completed").maybeSingle();
  if (error) throw new Error(`讀取撿紅點紀錄失敗：${error.message}`);
  if (!m) return null;
  const { data: ps, error: e2 } = await db().from("match_record_players").select("seat, player_name, player_id, user_id")
    .eq("match_id", m.id).order("seat", { ascending: true });
  if (e2) throw new Error(`讀取撿紅點紀錄失敗：${e2.message}`);
  const at = (m.settings as { closedAt?: unknown } | null)?.closedAt;
  return { code: m.room_code, closedAt: typeof at === "number" ? at : null,
    members: (ps ?? []).map((p) => ({ playerId: p.player_id, name: p.player_name, seat: p.seat, userId: p.user_id })) };
}
