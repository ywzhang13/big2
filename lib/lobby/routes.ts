// 等人階段七支 API 的共用處理（共用合併 C1、C2，老柯 2026-12-16）：踢人 kick、離開 leave、找回房間 my-room、取消開局 start-cancel、
// 加入 join、開始 start、同意開局 start-confirm。
// 撿紅點、十三支的路由檔只給一個 LobbyTable；規則和回應照合併前兩款各自的路由，一字不改，只換事件開頭（pr_／th_）。
// 判斷和寫入都在各款自己的資料庫函式（pr_lobby_*／th_lobby_*），這裡不合、不改。
// 開局確認（發起、同意、取消）交給各款的 beginConfirm／agree／cancelByPlayer（lib/{pickred,thirteen}/startConfirm.ts，C3 才合）：
// 開局後做的事和扣房卡都在那裡面，兩款時機不同（十三支開局就扣；撿紅點切牌、重洗都過、正式開打才扣），這裡不碰。
//   kick         POST { roomId, targetPlayerId } → { ok, hostId, playerCount }，廣播 <prefix>_player_left（kicked: true）；收回觀戰者對他的同意（B3）
//   leave        POST { roomId }                 → { ok, hostId, closed }，廣播 <prefix>_player_left（開局確認中再加 <prefix>_start_cancelled）；收回觀戰者對他的同意（B3）
//   my-room      GET                             → { room: { roomId, code, status, seat, playerId } | null }（遊客 null）
//   start-cancel POST { roomId, playerId, confirmId } → 交給 cancelByPlayer
//   join         POST { code, playerId, name }   → { roomId, seat, playerId, channel[, rejoined] }，廣播 <prefix>_player_joined；
//                坐下（含重新坐下）後把頭像寫進 <prefix>_players.avatar_url（saveSeatAvatar，失敗不擋）
//   start        POST { roomId, playerId }（房主）→ 交給 beginConfirm
//   start-confirm POST { roomId, playerId, confirmId } → 交給 agree；已經開局 → { ok, started: true, handNo }
// 只有十三支有的「暫停開新局」：paused 有給才擋 start、start-confirm（503 paused）
import { getAuthUser, type AuthUser } from "@/lib/auth";
import { startBlockedError, suspendedError } from "@/lib/roomCard/guard";
import { NAME_MESSAGE, normalizeName } from "@/lib/account/playerName";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { revokeDeparted } from "@/lib/spectate/waiting";

// 大廳（K2、K3，老柯 2026-12-18）：開房的公開／私人、座位的頭像。欄位見 supabase/migrations/20261218_lobby_k1.sql。
// 兩個都是「建房／入座成功之後另外寫一筆」：寫失敗只記錯誤，不擋開房、不擋坐下（欄位還沒加的資料庫照常能開房，房間留在私人）

/** 開房的 isPublic：沒帶＝公開（舊版前端照舊）；true／false 照用；其他型別 null（呼叫端回 400 bad_is_public） */
export function parseIsPublic(body: unknown): boolean | null {
  if (!body || typeof body !== "object" || !("isPublic" in body)) return true;
  const v = (body as { isPublic?: unknown }).isPublic;
  return typeof v === "boolean" ? v : null;
}
export const BAD_IS_PUBLIC = { error: "bad_is_public", message: "公開設定只能是 true 或 false" };

/** 房間設成公開（is_public 預設 false，私人房不用寫）；失敗只記錯誤 */
export async function markRoomPublic(table: "mj_rooms" | "th_rooms" | "pr_rooms" | "big2_rooms", roomId: string, isPublic: boolean): Promise<void> {
  if (!isPublic) return;
  try {
    const { error } = await getSupabaseAdmin().from(table).update({ is_public: true }).eq("id", roomId);
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(`[lobby] ${table} ${roomId} 設成公開失敗（房間已建好，留在私人）：`, err instanceof Error ? err.message : err);
  }
}

/** 座位的頭像＝LINE 大頭照（https 開頭、不是遊客，同大老二 app/api/game/join），其他 null */
export const seatAvatarUrl = (user: AuthUser): string | null => (!user.isGuest && user.pictureUrl?.startsWith("https://") ? user.pictureUrl : null);

/** 入座（含重新入座）後把頭像寫進座位；失敗只記錯誤，不擋坐下 */
export async function saveSeatAvatar(table: "mj_players" | "th_players" | "pr_players", roomId: string, playerId: string, user: AuthUser): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin().from(table).update({ avatar_url: seatAvatarUrl(user) })
      .eq("room_id", roomId).eq("player_id", playerId).eq("user_id", user.id);
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(`[lobby] ${table} 房 ${roomId} 座位 ${playerId} 寫頭像失敗（坐下照常）：`, err instanceof Error ? err.message : err);
  }
}

interface LobbyRoom { id: string; code: string; status: string }
interface LobbySeat { player_id: string; user_id: string | null; name: string; seat: number }
interface LobbyLoaded { host_id: string | null; game_state: { hostUserId: string | null } }
type LobbyEvent = { event: string; payload: Record<string, unknown> };
type KickResult =
  | { ok: true; host_id: string | null; player_id: string; seat: number; player_count: number; state_version: number }
  | { error: string };
type JoinResult =
  | { ok: true; rejoined: boolean; renamed?: boolean; seat: number; player_id: string; state_version?: number }
  | { error: string };
type LeaveResult =
  | { ok: true; closed: boolean; host_id: string | null; player_id: string; seat: number; player_count?: number; state_version?: number; missing_ids?: string[] | null }
  | { error: string };

/** R＝這款的房間，W＝讀得到牌局的房間（withRoom 交出來的），P＝座位表的一列 */
export interface LobbyTable<R extends LobbyRoom, W extends R & LobbyLoaded, P extends LobbySeat> {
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
  loadRoomByCode: (code: string) => Promise<R | null>;
  lobbyJoin: (roomId: string, playerId: string, name: string, userId: string) => Promise<JoinResult>;
  /** 這個座位專屬的頻道（手牌只送這裡） */
  privateChannel: (roomId: string, code: string, playerId: string, userId: string | null) => string;
  /** join 回 403 kicked 時的訊息（十三支多一句「可以等開局後申請觀戰」） */
  kickedMessage: string;
  beginConfirm: (room: W, seats: P[], hostId: string) => Promise<Response>;
  agree: (room: W, seats: P[], playerId: string, confirmId: unknown) => Promise<Response>;
  /** 已經開局時 start-confirm 回的局數（兩款牌局存法不同） */
  startedHandNo: (room: W) => number | null | undefined;
  /** 暫停開新局（只有十三支）：要擋就回 503 回應，不擋回 null */
  paused?: () => Response | null;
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

export function lobbyRoutes<R extends LobbyRoom, W extends R & LobbyLoaded, P extends LobbySeat>(t: LobbyTable<R, W, P>) {
  const p = t.prefix;
  /** 等人中有人離開或被踢（已成立）：收回所有觀戰者對他的同意、廣播觀戰區 <prefix>_spectators（B3，決策 283／285）。失敗只記錄 */
  const revokeSpectators = async (room: R, roomId: string, playerId: string) => {
    try {
      await revokeDeparted(p === "th" ? "thirteen" : "pickred", roomId, playerId, (payload) => t.send(room, [{ event: `${p}_spectators`, payload }]));
    } catch (err) {
      console.error(`[${p}-lobby] 房 ${roomId} 收回對 ${playerId} 的觀戰同意失敗（離開已成立）：`, err instanceof Error ? err.message : err);
    }
  };
  const joinMessages: Record<string, [number, string?]> = {
    room_not_found: [404], started: [400, "牌局已經開始，不能加入"], full: [400, "房間已滿"],
    player_taken: [409], host_reserved: [403, "這是房主的座位"], kicked: [403, t.kickedMessage],
  };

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
      await revokeSpectators(room, roomId, r.player_id);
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
      if (!r.closed) await revokeSpectators(room, roomId, r.player_id); // 最後一人離開：關房已清觀戰資料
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

  async function join(request: Request): Promise<Response> {
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    const body = await request.json().catch(() => null) as { code?: unknown; playerId?: unknown; name?: unknown } | null;
    const code = body?.code, playerId = body?.playerId;
    if (typeof code !== "string" || !/^\d{4}$/.test(code) || typeof playerId !== "string" || !playerId || playerId.length > 64)
      return fail(400, "bad_request");
    const name = normalizeName(body?.name);
    if (!name) return fail(400, "bad_name", NAME_MESSAGE);
    try {
      const room = await t.loadRoomByCode(code);
      if (!room) return fail(404, "room_not_found");
      // 房卡：被暫停的人不能加入新房（403 suspended）；已經坐在這房的人重新加入不擋，正在打的那一場照常打完
      if (!(await t.loadPlayers(room.id)).some((s) => s.user_id === user.id)) {
        const suspended = await suspendedError(user.id);
        if (suspended) return suspended;
      }
      const r = await t.lobbyJoin(room.id, playerId, name, user.id);
      if ("error" in r) { const [status, message] = joinMessages[r.error] ?? [500]; return fail(status, r.error, message); }
      const channel = t.privateChannel(room.id, room.code, r.player_id, user.id);
      await saveSeatAvatar(`${p}_players`, room.id, r.player_id, user);
      if (r.rejoined) {
        if (r.renamed) await t.send(room, [{ event: `${p}_player_joined`, payload: { seat: r.seat, name, renamed: true } }], r.state_version);
        return json({ roomId: room.id, seat: r.seat, playerId: r.player_id, rejoined: true, channel });
      }
      await t.send(room, [{ event: `${p}_player_joined`, payload: { seat: r.seat, name } }], r.state_version);
      return json({ roomId: room.id, seat: r.seat, playerId: r.player_id, channel });
    } catch (err) {
      return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
    }
  }

  async function start(request: Request): Promise<Response> {
    const paused = t.paused?.(); // 十三支：退回前排空用，已開好的房也不能開打
    if (paused) return paused;
    const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown } | null;
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    return t.withRoom(body?.roomId, async (room) => {
      const seats = await t.loadPlayers(room.id);
      const me = seats.find((s) => s.player_id === body?.playerId);
      if (!me || me.user_id !== user.id) return fail(403, "not_your_seat");
      if (room.host_id !== me.player_id || room.game_state.hostUserId !== user.id) return fail(403, "not_host", "只有房主可以開始");
      if (room.status !== "waiting") return fail(400, "started", "已經開始了");
      if (seats.length < 4) return fail(400, "not_full", "滿 4 人才能開始");
      // 房卡：房裡有人被暫停就不能開局（403 player_suspended，回那個人的座位和名字）
      const blocked = await startBlockedError(seats.map((s) => ({ userId: s.user_id, name: s.name, seat: s.seat })));
      if (blocked) return blocked;
      return t.beginConfirm(room, seats, me.player_id);
    });
  }

  async function startConfirm(request: Request): Promise<Response> {
    const paused = t.paused?.();
    if (paused) return paused;
    const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown; confirmId?: unknown } | null;
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    return t.withRoom(body?.roomId, async (room) => {
      const seats = await t.loadPlayers(room.id);
      const me = seats.find((s) => s.player_id === body?.playerId);
      if (!me || me.user_id !== user.id) return fail(403, "not_your_seat");
      if (room.status !== "waiting") return json({ ok: true, started: true, handNo: t.startedHandNo(room) });
      return t.agree(room, seats, me.player_id, body?.confirmId);
    });
  }

  return { kick, leave, myRoom, startCancel, join, start, startConfirm };
}
