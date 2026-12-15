// 撿紅點觀戰（決策 167）：同意／拒絕：POST { roomId, playerId, requestId, approve }（要是那個座位本人）；成功後公開頻道廣播 pr_spectators。規則、錯誤碼同十三支，處理在 lib/spectate/routes.ts
import { pickredSpectate } from "@/lib/spectate/pickred";

export const POST = pickredSpectate.respond;
