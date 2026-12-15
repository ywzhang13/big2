// 大老二觀戰（決策 167 B3）：收回 POST { roomId, playerId, requestId? }（沒帶 requestId＝收回全部），人數送公開頻道 big2_spectators。處理在 lib/spectate/routes.ts
import { big2Spectate } from "@/lib/spectate/big2";

export const POST = big2Spectate.revoke;
