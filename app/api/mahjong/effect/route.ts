// 遊戲內互動特效：POST { roomId, effect: "heart"|"money"|"egg"|"water"|"punch"|"clap"|"dog"|"stamp", to: <同桌另一位的 playerId> }
// 只有同一桌、LINE 登入的玩家能送（訪客 403 guest_not_allowed，和前端「訪客點名牌沒反應」一致）；發送者由登入帳號認定，目標必須是同桌的另一位。
// 冷卻在伺服器擋（429）：發送者同組冷卻中 reason="cooldown"、目標在重組保護期 reason="target_protected"。
// 確認後走同桌四人各自的座位頻道和每位已同意觀戰者自己的觀戰頻道廣播 mj_effect（公開頻道 mj-<房號> 收不到）。不入庫。
// 觀戰者不在這桌 → 403 not_in_room（看得到、不能丟）。
import { randomUUID } from "node:crypto";
import { mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import { fail, resolveMember } from "@/lib/social/effects/members";
import { EFFECT_GROUP, GROUP_COOLDOWN_MS, isEffect } from "@/lib/social/effects/rules";
import { takeEffect } from "@/lib/social/effects/store";
import { approvedSpectators, socialEvents } from "@/lib/social/chat/send";

export async function POST(request: Request) {
  try {
    return await handle(request);
  } catch (err) {
    console.error("[mj-effect]", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}

async function handle(request: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 1000) return fail(413, "too_large");
    body = JSON.parse(raw);
    if (!body || typeof body !== "object") throw new Error();
  } catch {
    return fail(400, "bad_request");
  }

  const who = await resolveMember(request, body.roomId, body.playerId);
  if (who instanceof Response) return who;
  const { roomCode, roomId, me, members } = who;
  if (who.user.isGuest) return fail(403, "guest_not_allowed");

  if (!isEffect(body.effect)) return fail(400, "unknown_effect");
  if (body.to === undefined || body.to === null) return fail(400, "target_required");
  const target = typeof body.to === "string" ? members.find((m) => m.playerId === body.to) : undefined;
  if (!target) return fail(400, "bad_target");
  if (target.playerId === me.playerId) return fail(400, "cannot_target_self");

  // 目標一定是同桌、已綁帳號的玩家；沒綁帳號（上線前的舊座位）沒辦法記保護期，當成不在桌
  if (!target.userId) return fail(400, "bad_target");
  const took = await takeEffect(roomId, me.userId!, target.userId, body.effect);
  if (!took.ok) {
    return fail(429, took.reason, { reason: took.reason, retryAfterMs: took.retryAfterMs, retryAfterSec: Math.ceil(took.retryAfterMs / 1000) });
  }

  const effect = {
    id: randomUUID(),
    effect: body.effect,
    from: me.playerId, fromName: me.name, fromSeat: me.seat,
    to: target.playerId, toName: target.name, toSeat: target.seat,
    ts: Date.now(),
  };
  await mjBroadcastBatch(roomCode, socialEvents(roomCode, roomId, members, await approvedSpectators(roomId), "mj_effect", { effect }));
  return Response.json({ ok: true, effect, cooldownMs: GROUP_COOLDOWN_MS[EFFECT_GROUP[body.effect]] });
}
