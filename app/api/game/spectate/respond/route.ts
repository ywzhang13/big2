// 大老二觀戰（決策 167 B3）：同意／拒絕 POST { roomId, playerId, requestId, approve }（座位主人登入；舊座位 403 not_your_seat），人數送公開頻道 big2_spectators。處理在 lib/spectate/routes.ts
import { big2Spectate } from "@/lib/spectate/big2";

export const POST = big2Spectate.respond;
