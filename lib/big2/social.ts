// 大老二的聊天和互動（決策 167，老柯 2026-12-15）：路由、冷卻、紀錄、最後一局寬限都用三款共用的 lib/social，這裡只給「誰在這桌」。規則同撿紅點。
//   ・等人、出牌中、局間都可以；整場最後一局打完關房後 3 秒內同桌照樣能送（聊天不存紀錄）
//   ・只有有帳號的座位能送、能被丟。LINE 登入上線前入座的舊座位沒有帳號 → 403 not_in_room，打牌不受影響
//   ・送到各自的座位頻道 big2-<房號>-p-…，名稱從通行票 /api/realtime/ticket 的 topics 第二個拿；公開頻道 big2-<房號> 收不到
//   ・觀戰（決策 167 B4）：已同意的觀戰者各自的觀戰頻道也收一份（每次送都重查，收回後下一則就不送）；觀戰者不在同桌名單，送出一律 403 not_in_room
import { loadRoomPlayers, loadRoomState } from "@/lib/big2/roomStore";
import { approvedSpectators } from "@/lib/mahjong/chat/send";
import type { SocialTable } from "@/lib/social/roomRoutes";
import { findCompletedRoom, lastHandOpen, seatChannel } from "@/lib/social/seats";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const big2SeatChannel = (roomId: string, code: string, playerId: string, userId: string): string => seatChannel("big2", roomId, code, playerId, userId);

export const big2SocialTable: SocialTable = {
  prefix: "big2",
  members: async (roomId) => {
    if (typeof roomId !== "string" || !UUID.test(roomId)) return Response.json({ error: "bad_request" }, { status: 400 });
    const room = await loadRoomState(roomId);
    if (!room) return Response.json({ error: "room_not_found" }, { status: 404 });
    const players = await loadRoomPlayers(roomId);
    if (!players) throw new Error("查詢大老二座位失敗");
    return { id: room.id, code: room.code, members: players.map((p) => ({ playerId: p.player_id, name: p.name, seat: p.seat, userId: p.user_id ?? null })) };
  },
  lastHand: async (roomId) => {
    const t = await findCompletedRoom("big2", "大老二", roomId);
    return t && lastHandOpen(t.settings?.closedAt, Date.now()) ? { id: roomId, code: t.code, members: t.members } : null;
  },
  spectators: approvedSpectators,
};
