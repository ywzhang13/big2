// 測試用：lib/big2/roomStore.ts 的記憶體版本（大老二加入房間、讀牌桌狀態）。房間和座位放在 stub-records-store 的 big2Rooms，
// 和退出、發牌的替身共用同一份資料；房主、準備名單看 stub-big2-leave-store 的 extra。
// 牌局欄位（current_turn 等）測試直接寫在 big2Rooms[id].room 上，沒寫就是 null。
import { big2Rooms } from "./stub-records-store";
import { extra } from "./stub-big2-leave-store";
import { seatKeyHashes } from "./stub-big2-start-confirm-store";
const wait = () => new Promise((r) => setTimeout(r, 2));
const byCode = (code: string) => Object.values(big2Rooms).find((b) => b.room.code === code);
export async function findRoomByCode(code: string) {
  await wait();
  const b = byCode(code);
  return b ? { id: b.room.id, code: b.room.code, status: b.room.status } : null;
}
/** big2_lobby_join 的記憶體版：await 之後沒有 await＝等同資料庫鎖住房間的同一個交易 */
export async function lobbyJoin(roomId: string, playerId: string, name: string, keyHash: string) {
  await wait();
  const b = big2Rooms[roomId];
  if (!b) return { error: "room_not_found" as const };
  const mine = b.players.find((p) => p.player_id === playerId);
  if (mine) return { ok: true as const, rejoined: true as const, seat: mine.seat };
  if (b.room.status !== "waiting") return { error: "started" as const };
  if (extra[roomId]?.kicked_ids?.includes(playerId)) return { error: "kicked" as const };
  if (b.players.length >= 4) return { error: "full" as const };
  seatKeyHashes[`${roomId}:${playerId}`] = keyHash;
  const seat = [0, 1, 2, 3].find((x) => !b.players.some((p) => p.seat === x))!;
  b.players.push({ player_id: playerId, name, seat, hand: [] });
  return { ok: true as const, rejoined: false as const, seat, player_count: b.players.length };
}
export async function loadRoomState(roomId: string) {
  await wait();
  const b = big2Rooms[roomId];
  if (!b) return null;
  const r = b.room as typeof b.room & Record<string, unknown>;
  return {
    id: r.id, code: r.code, status: r.status, host_id: extra[roomId]?.host_id ?? null,
    current_turn: r.current_turn ?? null, last_play: r.last_play ?? null, pass_count: r.pass_count ?? 0, round_starter: r.round_starter ?? null,
    scores: r.scores, ready_players: extra[roomId]?.ready_players ?? [],
    start_confirm: extra[roomId]?.start_confirm ?? null, last_start_confirm: extra[roomId]?.last_start_confirm ?? null,
    row_version: r.row_version ?? 0, base_score: r.base_score,
  };
}
export async function loadRoomPlayers(roomId: string) {
  await wait();
  const b = big2Rooms[roomId];
  if (!b) return null;
  return [...b.players].sort((x, y) => x.seat - y.seat).map((p) => ({
    player_id: p.player_id, name: p.name, seat: p.seat, card_count: p.hand.length, is_finished: false, finish_order: null, hand: p.hand,
  }));
}
