// 撿紅點聊天紀錄：GET /api/pickred/chat/history?roomId=（照抄 /api/thirteen/chat/history）。斷線重連回來用這支補回聊天。
//   ・同桌玩家（含訪客）可以讀；其他人 403 not_allowed（撿紅點第一版沒有觀戰）；沒登入 401；房間不在 404（關房時紀錄一起刪掉）
//   回 { roomId, limit, role: "player", messages }
import { getAuthUser } from "@/lib/auth";
import { CHAT_HISTORY_LIMIT } from "@/lib/mahjong/chat/rules";
import { loadPickredHistory } from "@/lib/pickred/chat";
import { chatMembers, fail, json } from "@/lib/pickred/server";

export async function GET(request: Request) {
  try {
    const roomId = new URL(request.url).searchParams.get("roomId");
    if (!roomId) return fail(400, "bad_request");
    const user = await getAuthUser(request);
    if (!user) return fail(401, "not_logged_in");
    const room = await chatMembers(roomId);
    if (room instanceof Response) return room;
    if (!room.members.some((m) => m.userId && m.userId === user.id)) return fail(403, "not_allowed");
    return json({ roomId: room.id, limit: CHAT_HISTORY_LIMIT, role: "player", messages: await loadPickredHistory(room.id) });
  } catch (err) {
    console.error("[pr-chat] history", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
