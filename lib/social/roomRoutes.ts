// 大老二、十三支、撿紅點共用的聊天、互動路由（規則同麻將 /api/mahjong/chat、/api/mahjong/effect）。各款的路由檔只給一個 SocialTable。
//   聊天 POST { roomId, playerId?, text } 或 { roomId, phrase } → { ok, message }
//     ・只有這一桌、LINE 登入的玩家能送（訪客 403 guest_not_allowed）；發送者、名字、座位都用伺服器的；發太快 429 rate_limited（附 retryAfterMs）
//     ・不在這桌（含觀戰者）403 not_in_room；送出當下房間剛好關掉 410 room_closed；房間不在 404
//   互動 POST { roomId, playerId?, effect, to: <同桌另一位的 playerId> } → { ok, effect, cooldownMs }，不入庫
//     ・發送者同組冷卻中 429 cooldown、目標在重組保護期 429 target_protected（附 retryAfterMs）
//   最後一局：打完就關房，寬限內（各款 lastHand 決定）同桌照樣能送，擋人、冷卻、頻道都一樣，只是聊天不存紀錄（房間已經不在）
import { randomUUID } from "node:crypto";
import { getAuthUser } from "@/lib/auth";
import { spectatorChannelName } from "@/lib/mahjong/access";
import { CHAT_HISTORY_LIMIT, cleanText, isPhrase, PHRASES } from "@/lib/mahjong/chat/rules";
import { buildMessage } from "@/lib/mahjong/chat/send";
import type { Member } from "@/lib/mahjong/effects/members";
import { EFFECT_GROUP, GROUP_COOLDOWN_MS, isEffect } from "@/lib/mahjong/effects/rules";
import { takeEffect } from "@/lib/mahjong/effects/store";
import { loadRoomChat, postRoomText, ROOM_CLOSED, takeRoomTextRate } from "./roomChat";
import { sendToSeats, type SocialRoom } from "./seats";

export interface SocialTable {
  /** 座位頻道的開頭，也用在錯誤紀錄 */
  prefix: "big2" | "th" | "pr";
  /** 這房和同桌的人；房號格式不對 400、房間不在 404 */
  members: (roomId: unknown) => Promise<SocialRoom | Response>;
  /** 最後一局關房後的寬限內：同桌四人；過了、解散、沒有紀錄 → null */
  lastHand: (roomId: string) => Promise<SocialRoom | null>;
  /** 已同意的觀戰者（沒有觀戰的遊戲不給） */
  spectators?: (roomId: string) => Promise<string[]>;
  /** 這款自己的互動限制（例如十三支理牌中不能丟）；擋下回錯誤 */
  blockEffect?: (roomId: string, target: Member) => Promise<Response | null>;
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => Response.json({ error, ...extra }, { status });
const waitOf = (ms: number) => ({ retryAfterMs: ms, retryAfterSec: Math.ceil(ms / 1000) });

/** 出錯只回 server_error，原因記在伺服器 */
const guarded = (tag: string, fn: (request: Request) => Promise<Response>) => async (request: Request): Promise<Response> => {
  try {
    return await fn(request);
  } catch (err) {
    console.error(`[${tag}]`, err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
};

/** 讀內容、認人：登入 → 這房（或最後一局寬限內）→ 這桌的人 → 沒有冒用別人座位 → 不是訪客。closed＝房間已關、在寬限內 */
async function enter(t: SocialTable, request: Request, maxLength: number) {
  const raw = await request.text();
  if (raw.length > maxLength) return fail(413, "too_large");
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); } catch { return fail(400, "bad_request"); }
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  let room = await t.members(body.roomId);
  let closed = false;
  if (room instanceof Response) {
    const last = room.status === 404 ? await t.lastHand(body.roomId as string) : null;
    if (!last) return room;
    room = last; closed = true;
  }
  const me = room.members.find((m) => m.userId && m.userId === user.id);
  if (!me) return fail(403, "not_in_room");
  if (body.playerId !== undefined && body.playerId !== me.playerId) return fail(403, "not_your_seat");
  if (user.isGuest) return fail(403, "guest_not_allowed");
  return { body, user, room, me, closed };
}

export const chatPost = (t: SocialTable) => guarded(`${t.prefix}-chat`, async (request) => {
  const e = await enter(t, request, 2000);
  if (e instanceof Response) return e;
  const { body, user, room, me, closed } = e;
  let text: string, phrase: keyof typeof PHRASES | undefined;
  if (body.phrase !== undefined) {
    if (body.text !== undefined || !isPhrase(body.phrase)) return fail(400, "unknown_phrase");
    phrase = body.phrase; text = PHRASES[phrase];
  } else {
    const c = cleanText(body.text);
    if ("error" in c) return fail(400, c.error);
    text = c.text;
  }
  const message = buildMessage(me, { kind: "text", text, ...(phrase && { phrase }) });
  const [posted, spectators] = await Promise.all([closed ? ROOM_CLOSED : postRoomText(room.id, user.id, message), t.spectators?.(room.id) ?? []]);
  let wait = posted;
  if (wait === ROOM_CLOSED) {
    // 最後一局寬限內：只算冷卻、照樣廣播，不存紀錄；送到一半房間剛好關掉也一樣（解散、過了時間 → 410）
    if (!closed && !(await t.lastHand(room.id))) return fail(410, "room_closed");
    wait = await takeRoomTextRate(room.id, user.id);
  }
  if (wait > 0) return fail(429, "rate_limited", waitOf(wait));
  await sendToSeats(t.prefix, room, "mj_chat", { message }, spectators);
  return Response.json({ ok: true, message });
});

/** 聊天紀錄（現在只有大老二用；十三支、撿紅點各自一支，規則相同）：GET ?roomId= → { roomId, limit, role, messages }。
 *  同桌（含訪客）可以讀，回 role: "player"（和以前一樣）。有給 spectators 的：在這房被至少一位玩家同意觀戰的 LINE 使用者也能讀，
 *  回 role: "spectator" 和他自己的觀戰頻道；遊客就算表裡有同意也不行（同通行票）。其他人 403 not_allowed */
export const chatHistoryGet = (t: SocialTable) => guarded(`${t.prefix}-chat history`, async (request) => {
  const roomId = new URL(request.url).searchParams.get("roomId");
  if (!roomId) return fail(400, "bad_request");
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  const room = await t.members(roomId);
  if (room instanceof Response) return room;
  const seated = room.members.some((m) => m.userId && m.userId === user.id);
  const spectator = !seated && !user.isGuest && !!t.spectators && (await t.spectators(room.id)).includes(user.id);
  if (!seated && !spectator) return fail(403, "not_allowed");
  return Response.json({ roomId: room.id, limit: CHAT_HISTORY_LIMIT, role: seated ? "player" : "spectator", messages: await loadRoomChat(room.id),
    ...(spectator ? { spectatorChannel: spectatorChannelName(room.code, room.id, user.id) } : {}) });
});

export const effectPost = (t: SocialTable) => guarded(`${t.prefix}-effect`, async (request) => {
  const e = await enter(t, request, 1000);
  if (e instanceof Response) return e;
  const { body, user, room, me } = e;
  if (!isEffect(body.effect)) return fail(400, "unknown_effect");
  if (body.to === undefined || body.to === null) return fail(400, "target_required");
  const target = typeof body.to === "string" ? room.members.find((m) => m.playerId === body.to) : undefined;
  if (!target || !target.userId) return fail(400, "bad_target"); // 沒綁帳號的舊座位沒辦法記保護期，當成不在桌
  if (target.playerId === me.playerId) return fail(400, "cannot_target_self");
  const blocked = await t.blockEffect?.(room.id, target);
  if (blocked) return blocked;

  const took = await takeEffect(room.id, user.id, target.userId, body.effect);
  if (!took.ok) return fail(429, took.reason, { reason: took.reason, ...waitOf(took.retryAfterMs) });
  const effect = {
    id: randomUUID(), effect: body.effect,
    from: me.playerId, fromName: me.name, fromSeat: me.seat,
    to: target.playerId, toName: target.name, toSeat: target.seat,
    ts: Date.now(),
  };
  await sendToSeats(t.prefix, room, "mj_effect", { effect }, await t.spectators?.(room.id));
  return Response.json({ ok: true, effect, cooldownMs: GROUP_COOLDOWN_MS[EFFECT_GROUP[body.effect]] });
});
