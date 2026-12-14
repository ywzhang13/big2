// 十三支觀戰畫面：GET ?roomId=…&target=<playerId>[&sync=1]（要被那位玩家同意，每次都重新檢查；收回、房間結束後下一次就拿不到）。
// 只給同意者的牌、sync=1 的用途見 lib/spectate/thirteen.ts；同一位觀戰者、同一房每秒最多 10 次，超過 429 rate_limited。只讀，不推進牌局（推進由玩家的讀取、tick 負責）
import { thirteenSpectate } from "@/lib/spectate/thirteen";

export const GET = thirteenSpectate.view;
