// 撿紅點文字聊天：POST { roomId, playerId?, text } 或 { roomId, phrase }（照抄 /api/thirteen/chat，規則同麻將）：
//   ・只有這一桌、LINE 登入的玩家能送（訪客 403 guest_not_allowed）；發送者、名字、座位都用伺服器的；發太快 429 rate_limited（附 retryAfterMs）
//   ・送到同桌四人各自的座位頻道（事件 mj_chat，格式見 lib/social/events.ts）；公開頻道 pr-<房號> 收不到；撿紅點第一版沒有觀戰
//   ・不在這桌 403 not_in_room；送出當下房間剛好關掉 410 room_closed；房間不在 404
//   ・整場最後一局打完就關房：關房後 3 秒內同桌照樣能送（老闆決策 23，同 /api/thirteen/chat 丙案）。擋人、冷卻、頻道都一樣，
//     只是不存進聊天紀錄（房間已經不在；關房前的紀錄也已刪掉，/chat/history 照舊 404）；時間過了、解散、閒置清除等其他關房照舊 404／410
//   回 { ok, message }
import { socialTable } from "@/lib/pickred/server";
import { chatPost } from "@/lib/social/roomRoutes";

export const POST = chatPost(socialTable);
