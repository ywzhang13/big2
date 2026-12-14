// 大老二聊天紀錄：GET /api/game/chat/history?roomId= → { roomId, limit, role: "player", messages }。重新整理、斷線回來用這支補回聊天；
// 只有同桌（含訪客）能讀，關房時紀錄一起刪掉。規則同 /api/pickred/chat/history
import { big2SocialTable } from "@/lib/big2/social";
import { chatHistoryGet } from "@/lib/social/roomRoutes";

export const GET = chatHistoryGet(big2SocialTable);
