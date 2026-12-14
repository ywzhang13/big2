// 測試用：lib/big2/leaveStore.ts 的記憶體版本。房間和座位放在 stub-records-store 的 big2Rooms
// （關房 closeRoom 也看同一份），另外記 host_id、ready_players；座位陣列順序＝加入順序（created_at 先後）。
import { big2Rooms, deleted } from "./stub-records-store";
export const extra: Record<string, { host_id: string | null; ready_players: string[]; start_confirm?: unknown; last_start_confirm?: unknown; kicked_ids?: string[]; host_user_id?: string | null; kicked_user_ids?: string[] }> = {};
/** 把更新內容寫進房間（status 在 big2Rooms，其他在 extra）；開局確認、退出、發牌共用 */
export function applyPatch(roomId: string, patch: Record<string, unknown>) {
  const b = big2Rooms[roomId];
  const x = (extra[roomId] ??= { host_id: null, ready_players: [] });
  if (typeof patch.status === "string") b.room.status = patch.status;
  if (Array.isArray(patch.ready_players)) x.ready_players = patch.ready_players as string[];
  if (typeof patch.host_id === "string") x.host_id = patch.host_id;
  if ("start_confirm" in patch) x.start_confirm = patch.start_confirm;
  if ("last_start_confirm" in patch) x.last_start_confirm = patch.last_start_confirm;
  if (Array.isArray(patch.kicked_ids)) x.kicked_ids = patch.kicked_ids as string[];
}
const wait = () => new Promise((r) => setTimeout(r, 2));
/** big2_lobby_remove 的記憶體版：await 之後沒有 await＝等同資料庫鎖住房間的同一個交易 */
export async function lobbyRemove(roomId: string, actorId: string, targetId: string, kick: boolean) {
  await wait();
  const b = big2Rooms[roomId], x = (extra[roomId] ??= { host_id: null, ready_players: [] });
  if (!b?.players.some((p) => p.player_id === actorId)) return { error: "not_in_room" as const };
  const played = b.room.scores && Object.keys(b.room.scores).length > 0;
  if (!["waiting", "ready_check"].includes(b.room.status) || played) return { error: "game_in_progress" as const };
  const confirming = b.room.status === "ready_check";
  if (kick) {
    if (x.host_id !== actorId) return { error: "not_host" as const };
    if (confirming) return { error: "start_confirming" as const };
    if (targetId === actorId) return { error: "cannot_kick_self" as const };
  }
  const i = b.players.findIndex((p) => p.player_id === targetId);
  if (i < 0) return { error: "target_not_in_room" as const };
  const [gone] = b.players.splice(i, 1);
  if (!b.players.length) {
    delete big2Rooms[roomId];
    deleted.push({ game: "big2", roomId });
    return { ok: true as const, closed: true as const, code: b.room.code, host_id: null, player_id: targetId, seat: gone.seat };
  }
  const c = confirming ? (x.start_confirm as { seatIds: string[]; readyIds: string[] } | null | undefined) : null;
  if (x.host_id === targetId) x.host_user_id = b.players[0].user_id ?? null;
  if (kick && gone.user_id) x.kicked_user_ids = [...new Set([...(x.kicked_user_ids ?? []), gone.user_id])];
  applyPatch(roomId, {
    status: "waiting", ready_players: [], start_confirm: null, host_id: x.host_id === targetId ? b.players[0].player_id : x.host_id,
    ...(c ? { last_start_confirm: { reason: "seats_changed", missingIds: c.seatIds.filter((id) => !c.readyIds.includes(id)), at: Date.now() } } : {}),
    ...(kick ? { kicked_ids: [...new Set([...(x.kicked_ids ?? []), targetId])] } : {}),
  });
  b.room.row_version = (b.room.row_version ?? 0) + 1; // trigger：每次更新 +1
  return { ok: true as const, closed: false as const, code: b.room.code, host_id: x.host_id, player_id: targetId, seat: gone.seat, player_count: b.players.length, confirm_cancelled: confirming };
}
