// 撿紅點互動道具（6 種）：POST { roomId, playerId?, effect: "heart"|"money"|"egg"|"water"|"punch"|"clap", to: <同桌另一位的 playerId> }。照抄 /api/thirteen/effect：
//   ・只有這一桌、LINE 登入的玩家能丟（沒登入 401、不在這桌 403 not_in_room、遊客 403 guest_not_allowed）
//   ・冷卻表 mj_effect_take 共用：發送者同組冷卻中 429 cooldown、目標在重組保護期 429 target_protected（附 retryAfterMs）
//   ・成功 → 廣播 mj_effect 到同桌四人各自的座位頻道（公開頻道收不到）；回 { ok, effect, cooldownMs }。不入庫
//   ・撿紅點沒有「理牌中不能丟」這種階段限制；房間不在 404 room_not_found
//   ・整場最後一局打完就關房：關房後 3 秒內同桌照樣能丟（老闆決策 23，同 /api/thirteen/effect），規則、冷卻、頻道都一樣；時間過了、解散等其他關房 → 404
import { randomUUID } from "node:crypto";
import { getAuthUser } from "@/lib/auth";
import { EFFECT_GROUP, GROUP_COOLDOWN_MS, isEffect } from "@/lib/mahjong/effects/rules";
import { takeEffect } from "@/lib/mahjong/effects/store";
import { chatMembers, fail, json, lastHandMembers, sendToMembers } from "@/lib/pickred/server";

export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 1000) return fail(413, "too_large");
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); } catch { return fail(400, "bad_request"); }
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    let room = await chatMembers(body.roomId);
    if (room instanceof Response) {
      const last = room.status === 404 ? await lastHandMembers(body.roomId as string) : null;
      if (!last) return room;
      room = last;
    }
    const me = room.members.find((m) => m.userId && m.userId === user.id);
    if (!me) return fail(403, "not_in_room");
    if (body.playerId !== undefined && body.playerId !== me.playerId) return fail(403, "not_your_seat");
    if (user.isGuest) return fail(403, "guest_not_allowed");
    if (!isEffect(body.effect)) return fail(400, "unknown_effect");
    if (body.to === undefined || body.to === null) return fail(400, "target_required");
    const target = typeof body.to === "string" ? room.members.find((m) => m.playerId === body.to) : undefined;
    if (!target || !target.userId) return fail(400, "bad_target");
    if (target.playerId === me.playerId) return fail(400, "cannot_target_self");

    const took = await takeEffect(room.id, me.userId!, target.userId, body.effect);
    if (!took.ok) return fail(429, took.reason, undefined, { reason: took.reason, retryAfterMs: took.retryAfterMs, retryAfterSec: Math.ceil(took.retryAfterMs / 1000) });
    const effect = {
      id: randomUUID(), effect: body.effect,
      from: me.playerId, fromName: me.name, fromSeat: me.seat,
      to: target.playerId, toName: target.name, toSeat: target.seat,
      ts: Date.now(),
    };
    await sendToMembers(room, "mj_effect", { effect });
    return json({ ok: true, effect, cooldownMs: GROUP_COOLDOWN_MS[EFFECT_GROUP[body.effect]] });
  } catch (err) {
    console.error("[pr-effect]", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
