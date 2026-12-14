// 撿紅點聊天紀錄：GET /api/pickred/chat/history?roomId=（照抄 /api/thirteen/chat/history）。斷線重連回來用這支補回聊天。
//   ・同桌玩家（含訪客）可以讀；其他人 403 not_allowed（撿紅點第一版沒有觀戰）；沒登入 401；房間不在 404（關房時紀錄一起刪掉）
//   回 { roomId, limit, role: "player", messages }
import { socialTable } from "@/lib/pickred/server";
import { chatHistoryGet } from "@/lib/social/roomRoutes";

export const GET = chatHistoryGet(socialTable);
