// 等人階段四支 API 的共用處理（共用合併 C1，老柯 2026-12-16）：踢人 kick、離開 leave、找回房間 my-room、取消開局 start-cancel。
// 撿紅點、十三支的路由檔只給一個 LobbyTable；規則和回應照合併前兩款各自的路由，一字不改，只換事件開頭（pr_／th_）。
// 判斷和寫入都在各款自己的資料庫函式（pr_lobby_kick／th_lobby_kick、pr_lobby_leave／th_lobby_leave），這裡不合、不改。
// 開局確認要不要取消交給各款的 cancelByPlayer（lib/{pickred,thirteen}/startConfirm.ts，C3 才合）。
//   kick         POST { roomId, targetPlayerId } → { ok, hostId, playerCount }，廣播 <prefix>_player_left（kicked: true）
//   leave        POST { roomId }                 → { ok, hostId, closed }，廣播 <prefix>_player_left（開局確認中再加 <prefix>_start_cancelled）
//   my-room      GET                             → { room: { roomId, code, status, seat, playerId } | null }（遊客 null）
//   start-cancel POST { roomId, playerId, confirmId } → 交給 cancelByPlayer
import { getAuthUser } from "@/lib/auth";

interface LobbyRoom { id: string; code: string; status: string }
interface LobbySeat { player_id: string; user_id: string | null }
type LobbyEvent = { event: string; payload: Record<string, unknown> };
type KickResult =
  | { ok: true; host_id: string | null; player_id: string; seat: number; player_count: number; state_version: number }
  | { error: string };
type LeaveResult =
  | { ok: true; closed: boolean; host_id: string | null; player_id: string; seat: number; player_count?: number; state_version?: number; missing_ids?: string[] | null }
  | { error: string };

/** R＝這款的房間，W＝讀得到牌局的房間（withRoom 交出來的），P＝座位表的一列 */
export interface LobbyTable<R extends LobbyRoom, W extends R, P extends LobbySeat> {
  /** 事件名稱、錯誤紀錄的開頭 */
  prefix: "pr" | "th";
  loadRoom: (roomId: string) => Promise<R | null>;
  loadPlayers: (roomId: string) => Promise<P[]>;
  loadSeatsByUser: (userId: string) => Promise<unknown[]>;
  lobbyKick: (roomId: string, hostUserId: string, targetPlayerId: string) => Promise<KickResult>;
  lobbyLeave: (roomId: string, userId: string) => Promise<LeaveResult>;
  send: (room: R, events: LobbyEvent[], sv?: number) => Promise<void>;
  /** 最後一個人離開：關房（一局都沒打，不寫紀錄）、清資料 */
  emptyLobbyClosed: (room: R) => Promise<void>;
  withRoom: (roomId: unknown, handler: (room: W) => Promise<Response>) => Promise<Response>;
  cancelByPlayer: (room: W, seats: P[], playerId: string, confirmId: unknown) => Promise<Response>;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (status: number, error: string, message?: string) => json({ error, ...(message ? { message } : {}) }, status);
const ROOM_ID = /^[0-9a-f-]{36}$/i;

const KICK_ERRORS: Record<string, [number, string]> = {
  not_in_room: [404, "你不在這間房"],
  target_not_in_room: [404, "這位玩家已經不在房裡"],
  game_in_progress: [409, "已經開局，不能請人離開"],
  start_confirming: [409, "開局確認中，不能請人離開"],
  not_host: [403, "只有房主可以請人離開"],
  cannot_kick_self: [400, "不能請自己離開"],
};

export function lobbyRoutes<R extends LobbyRoom, W extends R, P extends LobbySeat>(t: LobbyTable<R, W, P>) {
  const p = t.prefix;

  async function kick(request: Request): Promise<Response> {
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    const body = await request.json().catch(() => null) as { roomId?: unknown; targetPlayerId?: unknown } | null;
    const roomId = body?.roomId, target = body?.targetPlayerId;
    if (typeof roomId !== "string" || !ROOM_ID.test(roomId) || typeof target !== "string" || !target || target.length > 64)
      return fail(400, "bad_request");
    try {
      const room = await t.loadRoom(roomId); // 只用來拿房號（廣播用）；踢人的判斷全在資料庫函式裡
      if (!room) return fail(404, "not_in_room");
      const r = await t.lobbyKick(roomId, user.id, target);
      if ("error" in r) { const [status, message] = KICK_ERRORS[r.error] ?? [500, "伺服器錯誤"]; return fail(status, r.error, message); }
      try {
        await t.send(room, [{ event: `${p}_player_left`, payload: { playerId: r.player_id, seat: r.seat, playerCount: r.player_count, hostId: r.host_id, kicked: true } }], r.state_version);
      } catch (err) {
        console.error(`[${p}-kick] 房 ${roomId} 踢人後廣播失敗（踢人已成立）：`, err instanceof Error ? err.message : err);
      }
      return json({ ok: true, hostId: r.host_id, playerCount: r.player_count });
    } catch (err) {
      return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
    }
  }

  async function leave(request: Request): Promise<Response> {
    const body = await request.json().catch(() => null) as { roomId?: unknown } | null;
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    const roomId = body?.roomId;
    if (typeof roomId !== "string" || !ROOM_ID.test(roomId)) return fail(400, "bad_request");
    try {
      const room = await t.loadRoom(roomId); // 只用來拿房號（廣播、清資料用）；離開的判斷全在資料庫函式裡
      if (!room) return fail(404, "not_in_room");
      const r = await t.lobbyLeave(roomId, user.id);
      if ("error" in r) return r.error === "game_in_progress" ? fail(409, r.error, "已經開局，請用解散投票") : fail(404, r.error);
      try {
        if (r.closed) await t.emptyLobbyClosed(room);
        else {
          // 開局確認期間有人離開：資料庫函式已經在同一個交易裡作廢這次確認，這裡通知同桌（回到等人、房主要重新按開始）
          await t.send(room, [
            { event: `${p}_player_left`, payload: { playerId: r.player_id, seat: r.seat, playerCount: r.player_count, hostId: r.host_id } },
            ...(r.missing_ids ? [{ event: `${p}_start_cancelled`, payload: { reason: "seats_changed", missingIds: r.missing_ids } }] : []),
          ], r.state_version);
        }
      } catch (err) {
        console.error(`[${p}-leave] 房 ${roomId} 離開後清資料／廣播失敗（離開已成立）：`, err instanceof Error ? err.message : err);
      }
      return json({ ok: true, hostId: r.host_id, closed: r.closed });
    } catch (err) {
      return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
    }
  }

  async function myRoom(request: Request): Promise<Response> {
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    if (user.isGuest) return json({ room: null });
    try {
      const [latest] = await t.loadSeatsByUser(user.id);
      return json({ room: latest ?? null });
    } catch (err) {
      return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
    }
  }

  async function startCancel(request: Request): Promise<Response> {
    const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown; confirmId?: unknown } | null;
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    return t.withRoom(body?.roomId, async (room) => {
      const seats = await t.loadPlayers(room.id);
      const me = seats.find((s) => s.player_id === body?.playerId);
      if (!me || me.user_id !== user.id) return fail(403, "not_your_seat");
      if (room.status !== "waiting") return fail(400, "started", "已經開始了");
      return t.cancelByPlayer(room, seats, me.player_id, body?.confirmId);
    });
  }

  return { kick, leave, myRoom, startCancel };
}
