// 撿紅點觀戰（決策 167）：收回同意：POST { roomId, playerId, requestId? }（沒帶 requestId＝全部）；觀戰者下一次讀就是 403。規則、錯誤碼同十三支，處理在 lib/spectate/routes.ts
import { pickredSpectate } from "@/lib/spectate/pickred";

export const POST = pickredSpectate.revoke;
