// 十三支觀戰：被申請的玩家同意／拒絕。POST { roomId, playerId, requestId, approve }（要是那個座位本人）
// 成功後公開頻道廣播 th_spectators（每位玩家的被觀戰人數）
import { thirteenSpectate } from "@/lib/spectate/thirteen";

export const POST = thirteenSpectate.respond;
