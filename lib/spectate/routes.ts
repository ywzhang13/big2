// 觀戰六支 API 的共用處理（決策 167，老柯 2026-12-15）：各款的路由檔只給一個 SpectateTable。麻將有自己的一套，沒有走這裡。
// 規則、資料表、申請時效都沿用 lib/mahjong/spectate（mj_spectate 不分遊戲，房間 id 是 uuid 不會撞）。
//   room    GET  ?code=                              → 四位玩家和「我」對每位的申請狀態、status、觀戰區 viewers；等人中也回（B1，lib/spectate/waiting.ts）
//                                                     房主座位、設定、第幾局（決策 287，欄位見 waiting.ts roomScreenFields）
//   request POST { roomId, targetPlayerId }          → 申請；只通知被申請的人（他的座位頻道 <prefix>_spectate_request）；這桌已滿 10 位 409 spectate_full（K5）
//   manage  GET  ?roomId=&playerId=                  → 被觀戰者的申請清單和已同意清單
//   respond POST { roomId, playerId, requestId, approve } → 同意時這桌已滿 409 spectate_full（申請維持 pending）；同意寫入後他已離座 → 收回、403 not_your_seat
//   revoke  POST { roomId, playerId, requestId? }    → 沒帶 requestId＝收回全部。同意、拒絕、收回都廣播 <prefix>_spectators（各家人數＋觀戰區 viewers，B2）
//   view    GET  ?roomId=&target=[&sync=1]           → 觀戰畫面，同一人同一房每秒最多 10 次（只有開打後）
//   request／manage／respond／revoke 等人中也可以（B3，決策 283／285）：被申請的人從座位表找（tableOf），同意開打後照樣有效
// 防偷看（這裡統一把關，各款不用再檢查一次）：
//   ・觀戰者要 LINE 登入、不是遊客、不在這桌；看誰就要那一位同意，每次讀都重查，不留結果
//   ・檢查全過才會呼叫 view()；view() 只給同意的那一位的手牌，其他家只給張數
//   ・回應和公開廣播不放帳號編號、別人的座位頻道名稱
import { getAuthUser } from "@/lib/auth";
import { spectatorChannelName } from "@/lib/account/access";
import { isUuid, SPECTATE_WINDOW_MS, spectateStatus, takeView, viewerCounts } from "@/lib/spectate/rules";
import { fail, spectatorUser } from "@/lib/spectate/server";
import { loadRoomSpectate, nowMs, requestSpectate, respondSpectate, revokeSpectate } from "@/lib/spectate/store";
import { spectateFull, viewersOf } from "@/lib/lobby/spectateCap";
import { playingRoomFields, waitingRoomResponse, waitingSeats } from "@/lib/spectate/waiting";

export interface SpectateSeat { id: string; name: string; seat: number; userId?: string | null; avatarUrl?: string | null }
export interface SpectateEvent { event: string; payload: Record<string, unknown>; to?: { playerId: string; userId: string | null } }
interface SpectateRoom { id: string; code: string; status: string }

/** R＝這款的房間，S＝牌局（至少要有開局後的四個座位） */
export interface SpectateTable<R extends SpectateRoom, S extends { players: SpectateSeat[] }> {
  /** 事件名稱、公開頻道、錯誤紀錄的開頭 */
  prefix: "th" | "pr" | "big2";
  loadRoom: (roomId: string) => Promise<R | null>;
  loadRoomByCode: (code: string) => Promise<R | null>;
  /** 可以觀戰的牌局；房間不在 404 room_not_found、還沒開局 409 not_started、整場打完 410 room_ended */
  started: (room: R | null) => S | Response | Promise<S | Response>;
  /** 這個帳號在不在這桌（牌局座位、座位表任一個是他就算） */
  atTable: (room: R, s: S, userId: string) => Promise<boolean>;
  /** 廣播：有 to 送那個座位的頻道，沒有送公開頻道；送失敗自己記錄，不丟錯 */
  send: (room: R, events: SpectateEvent[]) => Promise<void>;
  /** 看畫面時房間已經關掉：有紀錄 410 附紀錄，沒有 404 */
  gone: (roomId: string) => Promise<Response>;
  /** 存檔版本，前端判斷要不要重抓 */
  sv: (room: R, s: S) => number;
  /** 觀戰者看到的牌局（這款自己的欄位）。只能從「公開畫面」往上加 target 那一位的手牌，不能拿玩家的畫面往下刪 */
  view: (room: R, s: S, target: string) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** 看畫面帶 sync=1 時要不要請被看的人補送什麼（十三支的即時排法；沒有就不給） */
  syncEvent?: (s: S, target: string) => SpectateEvent | null;
}

const GAME = { th: "thirteen", pr: "pickred", big2: "big2" } as const;
const ROOM_ID = /^[0-9a-f-]{36}$/i;
const isRoomId = (x: unknown): x is string => typeof x === "string" && ROOM_ID.test(x);

/** 出錯只回 server_error，原因記在伺服器 */
const guarded = (tag: string, fn: (request: Request) => Promise<Response>) => async (request: Request): Promise<Response> => {
  try {
    return await fn(request);
  } catch (err) {
    console.error(tag, err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
};

/** 六支路由；各款的路由檔只 export 自己那一支，例如 export const GET = spectateRoutes(xxx).view */
export function spectateRoutes<R extends SpectateRoom, S extends { players: SpectateSeat[] }>(t: SpectateTable<R, S>) {
  const route = (name: string, fn: (request: Request) => Promise<Response>) => guarded(`[${t.prefix}-spectate] ${name}`, fn);

  /** 申請、同意、收回時的座位：開打後用牌局（照舊）；本來要回 409 not_started、而且房間在等人中 → 用座位表（B3）。
   *  atTable：這個帳號在不在這桌（等人中＝座位表任一個是他） */
  const tableOf = async (room: R | null): Promise<{ room: R; players: SpectateSeat[]; atTable: (userId: string) => Promise<boolean> } | Response> => {
    const s = await t.started(room);
    if (!(s instanceof Response)) return { room: room!, players: s.players, atTable: (u) => t.atTable(room!, s, u) };
    const seats = s.status === 409 && room ? await waitingSeats(GAME[t.prefix], room.id) : null;
    if (!seats) return s;
    // 沒綁帳號的座位沒人能同意：不列（申請 400 bad_target），同大老二開打後
    return { room: room!, players: seats.filter((p) => p.userId).map((p) => ({ id: p.playerId, name: p.name, seat: p.seat, userId: p.userId, avatarUrl: p.avatarUrl })),
      atTable: async (u) => seats.some((p) => p.userId === u) };
  };
  /** 被觀戰者那幾支：房間可以觀戰（開打後或等人中），而且登入的人是這個座位的主人（沒綁帳號的舊座位一律不是） */
  const ownSeat = async (request: Request, roomId: string, playerId: string): Promise<{ room: R; players: SpectateSeat[] } | Response> => {
    const tb = await tableOf(await t.loadRoom(roomId));
    if (tb instanceof Response) return tb;
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    const owner = tb.players.find((p) => p.id === playerId)?.userId;
    if (!owner || owner !== user.id) return fail(403, "not_your_seat");
    return tb;
  };
  const sendCounts = async (room: R, players: SpectateSeat[]) => {
    const rows = await loadRoomSpectate(room.id);
    const counts = viewerCounts(rows, players.map((p) => p.id));
    await t.send(room, [{ event: `${t.prefix}_spectators`, payload: { counts, viewers: viewersOf(rows), serverNow: nowMs() } }]);
  };

  return {
    room: route("room", async (request) => {
      const user = await spectatorUser(request); // 先驗身分才看房號：沒資格的人查不到房間在不在
      if (user instanceof Response) return user;
      const code = new URL(request.url).searchParams.get("code") ?? "";
      if (!/^\d{4}$/.test(code)) return fail(400, "bad_request");
      const room = await t.loadRoomByCode(code);
      const s = await t.started(room);
      if (s instanceof Response) return (s.status === 409 && room && (await waitingRoomResponse(GAME[t.prefix], room, user.id))) || s;
      if (await t.atTable(room!, s, user.id)) return fail(403, "own_table");
      const rows = await loadRoomSpectate(room!.id);
      const now = nowMs();
      const counts = viewerCounts(rows, s.players.map((p) => p.id));
      const mine = rows.filter((r) => r.spectatorId === user.id);
      return Response.json({ roomId: room!.id, code: room!.code, serverNow: now, status: "playing", ...(await playingRoomFields(GAME[t.prefix], room!.id)), viewers: viewersOf(rows),
        players: s.players.map((p) => ({ playerId: p.id, name: p.name, avatarUrl: p.avatarUrl ?? null, seat: p.seat,
          ...spectateStatus(mine.find((r) => r.targetPlayerId === p.id), now), viewerCount: counts[p.id] })) });
    }),

    request: route("request", async (request) => {
      const body = await request.json().catch(() => null);
      const roomId = body?.roomId, targetPlayerId = body?.targetPlayerId;
      if (!isRoomId(roomId) || typeof targetPlayerId !== "string") return fail(400, "bad_request");
      const user = await spectatorUser(request);
      if (user instanceof Response) return user;
      const tb = await tableOf(await t.loadRoom(roomId));
      if (tb instanceof Response) return tb;
      const room = tb.room;
      if (await tb.atTable(user.id)) return fail(403, "own_table");
      const target = tb.players.find((p) => p.id === targetPlayerId);
      if (!target) return fail(400, "bad_target");
      const rows = await loadRoomSpectate(roomId);
      if (spectateFull(rows, user.id)) return fail(409, "spectate_full");
      const name = user.displayName ?? "LINE 使用者";
      const avatarUrl = user.pictureUrl?.startsWith("https://") ? user.pictureUrl : null;
      const r = await requestSpectate(roomId, user.id, targetPlayerId, name, avatarUrl);
      const serverNow = nowMs();
      if (!r.ok) {
        if (r.reason === "already_approved") return fail(409, "already_approved", { serverNow });
        if (r.reason === "already_pending") return fail(409, "already_pending", { expiresAt: r.until, serverNow });
        return fail(429, "cooldown", { cooldownUntil: r.until, serverNow });
      }
      await t.send(room, [{ event: `${t.prefix}_spectate_request`, payload: { playerId: targetPlayerId, requestId: r.requestId, name, avatarUrl, expiresAt: r.expiresAt, serverNow },
        to: { playerId: target.id, userId: target.userId ?? null } }]);
      return Response.json({ status: "pending", expiresAt: r.expiresAt, serverNow });
    }),

    manage: route("manage", async (request) => {
      const q = new URL(request.url).searchParams;
      const roomId = q.get("roomId"), playerId = q.get("playerId");
      if (!isRoomId(roomId) || !playerId) return fail(400, "bad_request");
      const own = await ownSeat(request, roomId, playerId);
      if (own instanceof Response) return own;
      const now = nowMs();
      const mine = (await loadRoomSpectate(roomId)).filter((r) => r.targetPlayerId === playerId).sort((a, b) => a.requestedAt - b.requestedAt);
      return Response.json({
        serverNow: now,
        pending: mine.filter((r) => r.status === "pending" && r.requestedAt + SPECTATE_WINDOW_MS > now)
          .map((r) => ({ requestId: r.requestId, name: r.name, avatarUrl: r.avatarUrl, expiresAt: r.requestedAt + SPECTATE_WINDOW_MS })),
        approved: mine.filter((r) => r.status === "approved").map((r) => ({ requestId: r.requestId, name: r.name, avatarUrl: r.avatarUrl })),
      });
    }),

    respond: route("respond", async (request) => {
      const { roomId, playerId, requestId, approve } = (await request.json().catch(() => null)) ?? {};
      if (!isRoomId(roomId) || typeof playerId !== "string" || typeof approve !== "boolean") return fail(400, "bad_request");
      const own = await ownSeat(request, roomId, playerId);
      if (own instanceof Response) return own;
      if (!isUuid(requestId)) return fail(409, "not_pending");
      const r = await respondSpectate(roomId, playerId, requestId, approve);
      if (r === "full") return fail(409, "spectate_full");
      if (r !== "ok") return fail(409, "not_pending");
      // 審伯 B3 R1：同意寫進去之後再查一次座位。座位檢查通過後、寫入之前這個人離開（或被踢）的話，離開那邊的收回已經跑完、
      // 收不到這筆；這裡一定看得到他已不在（座位先刪才收回），自己把剛寫的同意收回，不留下佔名額的同意
      if (approve) {
        const seated = await tableOf(await t.loadRoom(roomId));
        if (seated instanceof Response || !seated.players.some((p) => p.id === playerId)) {
          await revokeSpectate(roomId, playerId, requestId);
          return fail(403, "not_your_seat");
        }
      }
      await sendCounts(own.room, own.players);
      return Response.json({ status: approve ? "approved" : "rejected" });
    }),

    revoke: route("revoke", async (request) => {
      const { roomId, playerId, requestId } = (await request.json().catch(() => null)) ?? {};
      if (!isRoomId(roomId) || typeof playerId !== "string") return fail(400, "bad_request");
      if (requestId !== undefined && requestId !== null && !isUuid(requestId)) return fail(400, "bad_request");
      const own = await ownSeat(request, roomId, playerId);
      if (own instanceof Response) return own;
      const revoked = await revokeSpectate(roomId, playerId, requestId ?? null);
      await sendCounts(own.room, own.players);
      return Response.json({ revoked });
    }),

    view: route("view", async (request) => {
      const q = new URL(request.url).searchParams;
      const roomId = q.get("roomId"), target = q.get("target");
      if (!isRoomId(roomId) || !target) return fail(400, "bad_request");
      const user = await spectatorUser(request);
      if (user instanceof Response) return user;
      const wait = takeView(roomId, user.id, nowMs());
      if (wait > 0) return fail(429, "rate_limited", { retryAfterMs: wait });
      const room = await t.loadRoom(roomId);
      if (!room) return t.gone(roomId);
      const s = await t.started(room);
      if (s instanceof Response) return s;
      const seat = s.players.find((p) => p.id === target);
      const rows = await loadRoomSpectate(roomId);
      if (!seat || !rows.some((r) => r.spectatorId === user.id && r.targetPlayerId === target && r.status === "approved")) return fail(403, "not_approved");
      const sync = q.get("sync") === "1" ? t.syncEvent?.(s, target) : null;
      if (sync) await t.send(room, [sync]);
      return Response.json({ roomId: room.id, code: room.code, status: room.status, sv: t.sv(room, s),
        target: { playerId: seat.id, name: seat.name, seat: seat.seat },
        spectatorCounts: viewerCounts(rows, s.players.map((p) => p.id)),
        channels: { public: `${t.prefix}-${room.code}`, spectator: spectatorChannelName(room.code, room.id, user.id) },
        ...(await t.view(room, s, target)) });
    }),
  };
}
