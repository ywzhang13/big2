// 撿紅點觀戰（決策 167）：申請看某位玩家：POST { roomId, targetPlayerId }。30 秒沒回應失效、30 秒內不能重複申請；只通知被申請者（pr_spectate_request）。規則、錯誤碼同十三支，處理在 lib/spectate/routes.ts
import { pickredSpectate } from "@/lib/spectate/pickred";

export const POST = pickredSpectate.request;
