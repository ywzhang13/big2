// 大老二觀戰（決策 167 B3）：申請 POST { roomId, targetPlayerId }，只通知被申請者（座位頻道 big2_spectate_request）；舊座位（沒綁帳號）400 bad_target。處理在 lib/spectate/routes.ts
import { big2Spectate } from "@/lib/spectate/big2";

export const POST = big2Spectate.request;
