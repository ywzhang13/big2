// 大老二聊天紀錄：GET /api/game/chat/history?roomId= → { roomId, limit, role, messages }。重新整理、斷線回來、開始觀戰時用這支補回聊天；
// 同桌（含訪客）能讀；已同意的觀戰者（不含遊客）也能讀，另外回 spectatorChannel。關房時紀錄一起刪掉。規則同 /api/pickred/chat/history
import { big2SocialTable } from "@/lib/big2/social";
import { chatHistoryGet } from "@/lib/social/roomRoutes";

export const GET = chatHistoryGet(big2SocialTable);
