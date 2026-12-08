// 撿紅點文字聊天：POST { roomId, playerId?, text } 或 { roomId, phrase }（照抄 /api/thirteen/chat，規則同麻將）：
//   ・只有這一桌、LINE 登入的玩家能送（訪客 403 guest_not_allowed）；發送者、名字、座位都用伺服器的；發太快 429 rate_limited（附 retryAfterMs）
//   ・送到同桌四人各自的座位頻道（事件 mj_chat，格式見 lib/social/events.ts）；公開頻道 pr-<房號> 收不到；撿紅點第一版沒有觀戰
//   ・不在這桌 403 not_in_room；送出當下房間剛好關掉 410 room_closed；房間不在 404
//   ・整場最後一局打完就關房：關房後 3 秒內同桌照樣能送（老闆決策 23，同 /api/thirteen/chat 丙案）。擋人、冷卻、頻道都一樣，
//     只是不存進聊天紀錄（房間已經不在；關房前的紀錄也已刪掉，/chat/history 照舊 404）；時間過了、解散、閒置清除等其他關房照舊 404／410
//   回 { ok, message }
import { getAuthUser } from "@/lib/auth";
import { cleanText, isPhrase, PHRASES } from "@/lib/mahjong/chat/rules";
import { buildMessage } from "@/lib/mahjong/chat/send";
import { postPickredText, ROOM_CLOSED, takePickredTextRate } from "@/lib/pickred/chat";
import { chatMembers, fail, json, lastHandMembers, sendToMembers } from "@/lib/pickred/server";

export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 2000) return fail(413, "too_large");
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); } catch { return fail(400, "bad_request"); }
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    let room = await chatMembers(body.roomId);
    let closed = false;
    if (room instanceof Response) {
      const last = room.status === 404 ? await lastHandMembers(body.roomId as string) : null;
      if (!last) return room;
      room = last; closed = true;
    }
    const me = room.members.find((m) => m.userId && m.userId === user.id);
    if (!me) return fail(403, "not_in_room");
    if (body.playerId !== undefined && body.playerId !== me.playerId) return fail(403, "not_your_seat");
    if (user.isGuest) return fail(403, "guest_not_allowed");
    let text: string, phrase: keyof typeof PHRASES | undefined;
    if (body.phrase !== undefined) {
      if (body.text !== undefined || !isPhrase(body.phrase)) return fail(400, "unknown_phrase");
      phrase = body.phrase; text = PHRASES[phrase];
    } else {
      const t = cleanText(body.text);
      if ("error" in t) return fail(400, t.error);
      text = t.text;
    }
    const message = buildMessage(me, { kind: "text", text, ...(phrase && { phrase }) });
    let wait = closed ? ROOM_CLOSED : await postPickredText(room.id, user.id, message);
    if (wait === ROOM_CLOSED) {
      // 最後一局寬限內：只算冷卻、照樣廣播，不存紀錄；送到一半房間剛好關掉也一樣（解散、過了時間 → 410）
      if (!closed && !(await lastHandMembers(room.id))) return fail(410, "room_closed");
      wait = await takePickredTextRate(room.id, user.id);
    }
    if (wait > 0) return fail(429, "rate_limited", undefined, { retryAfterMs: wait, retryAfterSec: Math.ceil(wait / 1000) });
    await sendToMembers(room, "mj_chat", { message });
    return json({ ok: true, message });
  } catch (err) {
    console.error("[pr-chat]", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
