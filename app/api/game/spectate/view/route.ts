// 大老二觀戰（決策 167 B3）：觀戰畫面 GET ?roomId=&target=<playerId>（要被那位玩家同意，每次都重查）；只有同意者的手牌，見 lib/big2/spectateView.ts。同一人同一房每秒最多 10 次。處理在 lib/spectate/routes.ts
import { big2Spectate } from "@/lib/spectate/big2";

export const GET = big2Spectate.view;
