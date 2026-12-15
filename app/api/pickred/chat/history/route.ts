// 撿紅點聊天紀錄：GET /api/pickred/chat/history?roomId=（照 /api/thirteen/chat/history）。斷線重連、開始觀戰時用這支補回聊天。
//   ・同桌玩家（含訪客）可以讀，回 { roomId, limit, role: "player", messages }（和改之前一樣）
//   ・觀戰者要在這房被至少一位玩家同意觀戰才能讀，另外回他自己的觀戰頻道；遊客就算表裡有同意也不行（同通行票）
//   ・其他人 403 not_allowed；沒登入 401；房間不在 404（關房時紀錄一起刪掉）
import { getAuthUser } from "@/lib/auth";
import { spectatorChannelName } from "@/lib/mahjong/access";
import { CHAT_HISTORY_LIMIT } from "@/lib/mahjong/chat/rules";
import { approvedSpectators } from "@/lib/mahjong/chat/send";
import { chatMembers, fail, json } from "@/lib/pickred/server";
import { loadRoomChat } from "@/lib/social/roomChat";

export async function GET(request: Request) {
  try {
    const roomId = new URL(request.url).searchParams.get("roomId");
    if (!roomId) return fail(400, "bad_request");
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    const room = await chatMembers(roomId);
    if (room instanceof Response) return room;
    const seated = room.members.some((m) => m.userId && m.userId === user.id);
    const spectator = !seated && !user.isGuest && (await approvedSpectators(room.id)).includes(user.id);
    if (!seated && !spectator) return fail(403, "not_allowed");
    return json({ roomId: room.id, limit: CHAT_HISTORY_LIMIT, role: seated ? "player" : "spectator", messages: await loadRoomChat(room.id),
      ...(spectator ? { spectatorChannel: spectatorChannelName(room.code, room.id, user.id) } : {}) });
  } catch (err) {
    console.error("[pr-chat history]", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
