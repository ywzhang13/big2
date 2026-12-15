// 撿紅點觀戰（決策 167）：房號查房：GET ?code=1234 → 四位玩家和「我」對每位的申請狀態（要 LINE 登入、不是遊客、不在這桌）。規則、錯誤碼同十三支，處理在 lib/spectate/routes.ts
import { pickredSpectate } from "@/lib/spectate/pickred";

export const GET = pickredSpectate.room;
