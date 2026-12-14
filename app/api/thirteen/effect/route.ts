// 十三支互動道具：POST { roomId, effect: "heart"|"money"|"egg"|"water"|"punch"|"clap", to: <同桌另一位的 playerId> }（老柯 2026-11-20；
// 小宜〈十三支共用聊天互動 v1〉第 7 節）。照麻將 /api/mahjong/effect：
//   ・「這桌有誰」用十三支的 chatMembers；只有這一桌、LINE 登入的玩家能丟（沒登入 401、不在這桌含觀戰者 403 not_in_room、遊客 403 guest_not_allowed）
//   ・理牌中目標還沒送出 → 409 target_arranging（伺服器擋，不只靠前端不開選單）
//   ・冷卻表 mj_effect_take 直接共用（room_id 沒限定麻將房）：發送者同組冷卻中 429 cooldown、目標在重組保護期 429 target_protected（附 retryAfterMs）
//   ・成功 → 廣播 mj_effect 到同桌四人各自的座位頻道＋已同意觀戰者各自的觀戰頻道（和聊天一樣，公開頻道收不到）；回 { ok, effect, cooldownMs }。不入庫
//   ・整場最後一局亮牌就關房：到比牌動畫播完（伺服器的 settleAt＋3 秒）之前照樣能丟，規則、冷卻、頻道都一樣；時間過了、解散等其他關房 → 404 room_not_found
//   ・「關閉互動」只記在收件人自己的分頁、不通知伺服器（設計如此），由前端收到時不播
import { approvedSpectators } from "@/lib/mahjong/chat/send";
import { effectPost } from "@/lib/social/roomRoutes";
import { loadRoom } from "@/lib/thirteen/db";
import { chatMembers, fail, lastHandMembers } from "@/lib/thirteen/server";

export const POST = effectPost({
  prefix: "th", members: chatMembers, lastHand: lastHandMembers, spectators: approvedSpectators,
  // 理牌中：目標還沒送出三墩就不能丟（伺服器擋）
  blockEffect: async (roomId, target) => {
    const live = await loadRoom(roomId);
    if (!live && !(await lastHandMembers(roomId))) return fail(404, "room_not_found"); // 前面讀完之後才關的房也照同一個規則
    const gs = live?.game_state;
    return gs?.phase === "arranging" && !gs.players?.find((p) => p.id === target.playerId)?.arrangement
      ? fail(409, "target_arranging", undefined, { reason: "target_arranging" }) : null;
  },
});
