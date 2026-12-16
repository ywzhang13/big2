// 測試用：lib/big2/dealStore.ts 的記憶體版本（大老二發牌）。房間和座位放在 stub-records-store 的 big2Rooms，
// 和 stub-big2-leave-store 共用（退出、發牌看同一份資料）。dealRoomIf 檢查之後沒有 await＝等同資料庫鎖住房間的同一個交易。
import { big2Rooms } from "./stub-records-store";
import { applyPatch } from "./stub-big2-leave-store";
import type { Card } from "../../lib/big2/constants";
/** 讀完座位之後、改房間狀態之前要插進來的事（模擬這段時間有人退出） */
export const dealHooks: { beforeStart?: (roomId: string) => Promise<void> } = {};
const wait = () => new Promise((r) => setTimeout(r, 2));
export async function loadRoomForDeal(roomId: string) {
  await wait();
  const b = big2Rooms[roomId];
  return b ? { row_version: b.room.row_version ?? 0, status: b.room.status, hand_no: b.room.hand_no ?? 0, total_hands: b.room.total_hands ?? null } : null;
}
export async function loadSeatedPlayers(roomId: string) {
  await wait();
  return [...(big2Rooms[roomId]?.players ?? [])].sort((a, b) => a.seat - b.seat).map((p) => ({ player_id: p.player_id, name: p.name, seat: p.seat, user_id: p.user_id ?? null }));
}
export async function dealRoomIf(roomId: string, rowVersion: number, statuses: string[], hands: Record<string, Card[]>, _starterSeat: number, scores?: Record<string, number>) {
  await dealHooks.beforeStart?.(roomId);
  await wait();
  const b = big2Rooms[roomId];
  if (!b || (b.room.row_version ?? 0) !== rowVersion || !statuses.includes(b.room.status)) return null;
  if (b.room.total_hands != null) {
    if ((b.room.hand_no ?? 0) >= b.room.total_hands) return null;
    b.room.hand_no = (b.room.hand_no ?? 0) + 1;
  }
  for (const p of b.players) p.hand = hands[p.player_id];
  applyPatch(roomId, { status: "playing", ready_players: [], start_confirm: null, last_start_confirm: null });
  if (scores) b.room.scores = scores;
  b.room.row_version = rowVersion + 1;
  return b.room.row_version;
}
