// 撿紅點觀戰（決策 167）：觀戰畫面：GET ?roomId=&target=<playerId>（要被那位玩家同意，每次都重查）；只有同意者的手牌，見 lib/pickred/spectateView.ts。同一人同一房每秒最多 10 次。規則、錯誤碼同十三支，處理在 lib/spectate/routes.ts
import { pickredSpectate } from "@/lib/spectate/pickred";

export const GET = pickredSpectate.view;
