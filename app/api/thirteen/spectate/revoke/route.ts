// 十三支觀戰：被觀戰者收回同意。POST { roomId, playerId, requestId? }（沒帶 requestId＝收回全部；要是那個座位本人）
// 收回當下生效：觀戰者下一次讀觀戰畫面、聊天紀錄就是 403。成功後廣播 th_spectators
import { thirteenSpectate } from "@/lib/spectate/thirteen";

export const POST = thirteenSpectate.revoke;
