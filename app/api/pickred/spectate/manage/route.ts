// 撿紅點觀戰（決策 167）：被觀戰者的申請和已同意清單：GET ?roomId=&playerId=（要是那個座位本人）。規則、錯誤碼同十三支，處理在 lib/spectate/routes.ts
import { pickredSpectate } from "@/lib/spectate/pickred";

export const GET = pickredSpectate.manage;
