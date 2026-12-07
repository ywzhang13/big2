// 十三支文字聊天：POST { roomId, playerId?, text } 或 { roomId, phrase }。規則和麻將 /api/mahjong/chat 一樣：
//   ・只有這一桌、LINE 登入的玩家能送（訪客 403 guest_not_allowed）；發送者、名字、座位都用伺服器的；發太快 429
//   ・送到同桌四人各自的座位頻道（事件 mj_chat，格式見 lib/social/events.ts）＋已同意觀戰者各自的觀戰頻道；公開頻道 th-<房號> 收不到
//   ・不在這桌（含觀戰者）403 not_in_room；送出當下房間剛好關掉 410 room_closed；房間不在 404
//   ・整場最後一局亮牌就關房：到比牌動畫播完（伺服器的 settleAt＋3 秒）之前照樣能送（老闆 2026-12-07 選 B，規則同 /api/thirteen/effect）。
//     擋人、冷卻、頻道都一樣，只是不存進聊天紀錄（房間已經不在，SQL 不寫；關房前的紀錄也已刪掉，/chat/history 照舊 404）；時間過了、解散等其他關房照舊 404／410
import { getAuthUser } from "@/lib/auth";
import { cleanText, isPhrase, PHRASES } from "@/lib/mahjong/chat/rules";
import { approvedSpectators, buildMessage } from "@/lib/mahjong/chat/send";
import { postThirteenText, ROOM_CLOSED, takeThirteenTextRate } from "@/lib/thirteen/chat";
import { chatMembers, fail, json, lastHandMembers, sendChat } from "@/lib/thirteen/server";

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
    const [posted, spectators] = await Promise.all([closed ? ROOM_CLOSED : postThirteenText(room.id, user.id, message), approvedSpectators(room.id)]);
    let wait = posted;
    if (wait === ROOM_CLOSED) {
      // 最後一局寬限內：只算冷卻、照樣廣播，不存紀錄；送到一半房間剛好關掉也一樣（解散、過了時間 → 410）
      if (!closed && !(await lastHandMembers(room.id))) return fail(410, "room_closed");
      wait = await takeThirteenTextRate(room.id, user.id);
    }
    if (wait > 0) return fail(429, "rate_limited", undefined, { retryAfterMs: wait, retryAfterSec: Math.ceil(wait / 1000) });
    await sendChat(room, spectators, message);
    return json({ ok: true, message });
  } catch (err) {
    console.error("[th-chat]", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
