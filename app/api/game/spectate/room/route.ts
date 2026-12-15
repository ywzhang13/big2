// 大老二觀戰（決策 167 B3）：查房 GET ?code=<房號> → 可以觀戰的玩家（綁帳號的座位）和「我」對每位的申請狀態。規則、錯誤碼同十三支、撿紅點，處理在 lib/spectate/routes.ts
import { big2Spectate } from "@/lib/spectate/big2";

export const GET = big2Spectate.room;
