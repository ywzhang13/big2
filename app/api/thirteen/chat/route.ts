// 十三支文字聊天：POST { roomId, playerId?, text } 或 { roomId, phrase }。規則和麻將 /api/mahjong/chat 一樣：
//   ・只有這一桌、LINE 登入的玩家能送（訪客 403 guest_not_allowed）；發送者、名字、座位都用伺服器的；發太快 429
//   ・送到同桌四人各自的座位頻道（事件 mj_chat，格式見 lib/social/events.ts）＋已同意觀戰者各自的觀戰頻道；公開頻道 th-<房號> 收不到
//   ・不在這桌（含觀戰者）403 not_in_room；送出當下房間剛好關掉 410 room_closed；房間不在 404
//   ・整場最後一局亮牌就關房：到比牌動畫播完（伺服器的 settleAt＋3 秒）之前照樣能送（老闆 2026-12-07 選 B，規則同 /api/thirteen/effect）。
//     擋人、冷卻、頻道都一樣，只是不存進聊天紀錄（房間已經不在，SQL 不寫；關房前的紀錄也已刪掉，/chat/history 照舊 404）；時間過了、解散等其他關房照舊 404／410
import { approvedSpectators } from "@/lib/mahjong/chat/send";
import { chatPost } from "@/lib/social/roomRoutes";
import { chatMembers, lastHandMembers } from "@/lib/thirteen/server";

export const POST = chatPost({ prefix: "th", members: chatMembers, lastHand: lastHandMembers, spectators: approvedSpectators });
