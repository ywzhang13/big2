// 撿紅點互動道具（6 種）：POST { roomId, playerId?, effect: "heart"|"money"|"egg"|"water"|"punch"|"clap", to: <同桌另一位的 playerId> }。照抄 /api/thirteen/effect：
//   ・只有這一桌、LINE 登入的玩家能丟（沒登入 401、不在這桌 403 not_in_room、遊客 403 guest_not_allowed）
//   ・冷卻表 mj_effect_take 共用：發送者同組冷卻中 429 cooldown、目標在重組保護期 429 target_protected（附 retryAfterMs）
//   ・成功 → 廣播 mj_effect 到同桌四人各自的座位頻道（公開頻道收不到）；回 { ok, effect, cooldownMs }。不入庫
//   ・撿紅點沒有「理牌中不能丟」這種階段限制；房間不在 404 room_not_found
//   ・整場最後一局打完就關房：關房後 3 秒內同桌照樣能丟（老闆決策 23，同 /api/thirteen/effect），規則、冷卻、頻道都一樣；時間過了、解散等其他關房 → 404
import { socialTable } from "@/lib/pickred/server";
import { effectPost } from "@/lib/social/roomRoutes";

export const POST = effectPost(socialTable);
