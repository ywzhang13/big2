// 記憶體版 db：模擬 Postgres 的樂觀鎖。讀、寫都會 await 一段時間，讓同時送出的請求真的交錯。
import type { MahjongGameState } from "../../lib/mahjong/gameState";
import { deleted } from "./stub-records-store"; // 刪房記在同一份清單（互相 import：只在函式裡用到，沒有載入順序問題）
import { afterSave as replayAfter, beforeSave as replayBefore } from "../../lib/mahjong/replay/record";
export const rooms: Record<string, { id: string; code: string; game_state: MahjongGameState; status?: string; host_id?: string | null; updated_at?: string }> = {};
export const stats = { conflicts: 0, writes: 0 };
/** 存檔成功後的掛鉤（真的 db.ts 存檔後會呼叫 recordZimoWins）；flow-donate 設成同一個函式，其他測試不設 */
export const hooks: { onSaved?: (id: string, s: MahjongGameState) => Promise<void> } = {};
export const opts = {
  unsafe: false, // true：模擬修之前「讀完整筆蓋回去」
  delayMs: 5,
  // true（預設）：沒綁帳號的座位自動綁「u:<玩家id>」——給不專門測登入的流程測試用（搭配 stub-auth 的 asSeat）；
  // flow-auth 關掉，才測得到「上線前沒綁帳號的舊房」
  autoBind: true,
};
const wait = () => new Promise((r) => setTimeout(r, opts.delayMs));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
export class StateConflictError extends Error {}
export async function loadRoom(id: string) {
  await wait();
  const r = rooms[id];
  if (!r) return null;
  const gs = clone(r.game_state);
  if (opts.autoBind) for (const p of gs?.players ?? []) p.userId ??= `u:${p.id}`;
  return { ...r, game_state: gs };
}
export async function saveGameState(id: string, s: MahjongGameState, status?: string) {
  await wait();
  s.stateVersion = (s.stateVersion ?? 0) + 1;
  const replay = replayBefore(s); // 和真的 db.ts 一樣：存檔前更新回放紀錄、存檔後寫整局回放
  rooms[id].game_state = clone(s); stats.writes++;
  if (status) rooms[id].status = status;
  await Promise.all([hooks.onSaved?.(id, s), replayAfter(id, replay)]);
}
export async function saveGameStateIfUnchanged(id: string, base: number | undefined, s: MahjongGameState, status?: string) {
  await wait();
  if (!opts.unsafe && rooms[id].game_state.stateVersion !== base) { stats.conflicts++; throw new StateConflictError(); }
  s.stateVersion = (base ?? 0) + 1;
  const replay = replayBefore(s);
  rooms[id].game_state = clone(s); stats.writes++;
  if (status) rooms[id].status = status;
  await Promise.all([hooks.onSaved?.(id, s), replayAfter(id, replay)]);
  return s.stateVersion; // 和真的 saveGameStateIfUnchanged 一樣：回傳存好的版本號
}
export function findSeatByPlayerId(s: MahjongGameState, pid: string) { const p = s.players.find((x) => x.id === pid); return p ? p.seat : -1; }
export async function retryOnConflict(handler: (fresh: boolean) => Promise<Response>): Promise<Response> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try { return await handler(attempt > 0); }
    catch (err) {
      if (err instanceof StateConflictError) continue;
      return Response.json({ error: err instanceof Error ? err.message : "伺服器錯誤" }, { status: 500 });
    }
  }
  return Response.json({ error: "同時有太多動作，請再試一次" }, { status: 409 });
}
/** 房間裡的座位（mj_players）；沒設定的房間 loadPlayers 照舊回 p0～p3、沒有綁登入 */
export const seats: Record<string, { player_id: string; name: string; seat: number; user_id: string | null }[]> = {};
export async function loadPlayers(_id: string) {
  if (seats[_id]) return seats[_id].map((p) => ({ id: "row" + p.seat, room_id: _id, ...p }));
  return [0, 1, 2, 3].map((seat) => ({ id: "row" + seat, room_id: _id, player_id: "p" + seat, name: "P" + seat, seat, user_id: opts.autoBind ? `u:p${seat}` : null }));
}
export async function loadRoomByCode(code: string) {
  await wait();
  const r = Object.values(rooms).find((x) => x.code === code);
  return r ? { ...r, status: r.status ?? "waiting", host_id: r.host_id ?? null, game_state: clone(r.game_state) } : null;
}
let nextRoom = 1;
export async function insertRoom(row: { code: string; status: string; host_id: string; game_state: Record<string, unknown> | null }) {
  await wait();
  if (Object.values(rooms).some((x) => x.code === row.code)) return "duplicate" as const;
  const id = "room-" + nextRoom++;
  rooms[id] = { id, code: row.code, status: row.status, host_id: row.host_id, game_state: row.game_state as unknown as MahjongGameState };
  return { id };
}
export async function loadSeats(roomId: string) {
  await wait();
  return (seats[roomId] ?? []).map(({ seat, player_id, user_id, name }) => ({ seat, player_id, user_id, name })).sort((a, b) => a.seat - b.seat);
}
export async function loadSeatsByUser(userId: string) {
  await wait();
  const out: { code: string; room_id: string; status: string; seat: number; updated_at: string }[] = [];
  for (const [roomId, list] of Object.entries(seats)) {
    const p = list.find((x) => x.user_id === userId);
    const r = rooms[roomId];
    const gameSeat = r?.game_state?.players?.find((x) => x.id === p?.player_id)?.seat; // 開局後以牌局座位為準
    if (p && r) out.push({ code: r.code, room_id: roomId, status: r.status ?? "waiting", seat: gameSeat ?? p.seat, updated_at: r.updated_at ?? "" });
  }
  return out.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}
/** mj_lobby_join 的記憶體版：await 之後沒有 await＝等同資料庫鎖住房間的同一個交易 */
export async function lobbyJoin(roomId: string, playerId: string, name: string, userId: string) {
  await wait();
  const r = rooms[roomId];
  if (!r) return { error: "room_not_found" as const };
  const list = (seats[roomId] ??= []);
  const mine = list.find((p) => p.user_id === userId);
  if (mine) return { ok: true as const, rejoined: true, seat: mine.seat, player_id: mine.player_id };
  if (list.some((p) => p.player_id === playerId)) return { error: "player_taken" as const };
  if ((r.status ?? "waiting") !== "waiting") return { error: "started" as const };
  const gs = r.game_state as unknown as { kickedUserIds?: string[] } | null;
  if (gs?.kickedUserIds?.includes(userId)) return { error: "kicked" as const };
  if (list.length >= 4) return { error: "full" as const };
  const seat = [0, 1, 2, 3].find((x) => !list.some((p) => p.seat === x))!;
  list.push({ player_id: playerId, name, seat, user_id: userId });
  return { ok: true as const, rejoined: false, seat, player_id: playerId, player_count: list.length };
}
// 純函式（不連資料庫），沿用真的版本：state 路由、開局廣播用（公開資訊不能含手牌）
export { toPlayerGameState, toPublicGameState, toSpectatorGameState, hideConcealedKongs } from "../../lib/mahjong/db";
/** 離座的故障注入（審伯 2026-10-24 的補測）：claimError＞0 時丟一般錯誤；conflicts＞0 時丟衝突（資料庫搶鎖整筆取消；每次減 1） */
export const leaveFaults = { claimError: 0, conflicts: 0 };
/** mj_lobby_remove 的記憶體版（座位陣列順序＝加入先後）：await 之後沒有 await＝同一個交易，出錯就什麼都不改 */
export async function lobbyRemove(roomId: string, userId: string, target: string | null) {
  await wait();
  if (leaveFaults.claimError > 0) { leaveFaults.claimError--; throw new Error("模擬資料庫錯誤"); }
  if (leaveFaults.conflicts > 0) { leaveFaults.conflicts--; stats.conflicts++; throw new StateConflictError(); }
  const r = rooms[roomId], list = seats[roomId] ?? [];
  const me = list.find((p) => p.user_id === userId);
  if (!r || !me) return { error: "not_in_room" as const };
  if ((r.status ?? "waiting") !== "waiting") return { error: "game_in_progress" as const };
  const gs = { ...((r.game_state as unknown as Record<string, unknown> | null) ?? {}) };
  const sc = gs.startConfirm as { seatIds: string[]; readyIds: string[] } | null | undefined;
  let gone = me;
  if (target !== null) {
    if (r.host_id !== me.player_id) return { error: "not_host" as const };
    if (sc) return { error: "start_confirming" as const };
    if (target === me.player_id) return { error: "cannot_kick_self" as const };
    const t = list.find((p) => p.player_id === target);
    if (!t) return { error: "target_not_in_room" as const };
    gone = t;
  }
  list.splice(list.indexOf(gone), 1);
  if (!list.length) {
    delete rooms[roomId];
    deleted.push({ game: "mahjong", roomId });
    return { ok: true as const, closed: true as const, code: r.code, host_id: null, player_id: gone.player_id, seat: gone.seat };
  }
  if (r.host_id === gone.player_id) r.host_id = list[0].player_id;
  const missing = sc ? sc.seatIds.filter((id) => !sc.readyIds.includes(id)) : null;
  if (sc) { gs.startConfirm = null; gs.lastStartConfirm = { reason: "seats_changed", missingIds: missing, at: Date.now() }; }
  if (target !== null && gone.user_id) gs.kickedUserIds = [...new Set([...((gs.kickedUserIds as string[] | undefined) ?? []), gone.user_id])];
  gs.stateVersion = ((gs.stateVersion as number | undefined) ?? 0) + 1;
  r.game_state = clone(gs) as unknown as MahjongGameState; stats.writes++;
  return { ok: true as const, closed: false as const, code: r.code, host_id: r.host_id ?? null, player_id: gone.player_id, seat: gone.seat, player_count: list.length, missing_ids: missing, game_state: r.game_state };
}
/** 測試用（開局確認的交錯）：等人階段條件寫入判斷之前插進來的事（模擬另一台伺服器剛好寫入、時間經過） */
export const lobbyHooks: { beforeClaim?: (roomId: string, lobby: Record<string, unknown>) => Promise<void> | void } = {};
export async function claimLobbyForLeave(roomId: string, base: number | undefined, lobby: Record<string, unknown>) {
  await wait();
  await lobbyHooks.beforeClaim?.(roomId, lobby);
  const r = rooms[roomId];
  const cur = (r?.game_state as unknown as { stateVersion?: number } | null)?.stateVersion;
  if (!r || (r.status ?? "waiting") !== "waiting" || cur !== base) { stats.conflicts++; throw new StateConflictError(); }
  lobby.stateVersion = (base ?? 0) + 1;
  r.game_state = clone(lobby) as unknown as MahjongGameState; stats.writes++;
}
/** mj_lobby_rename 的記憶體版：await 之後沒有 await＝等同資料庫鎖住房間的同一個交易 */
export async function renameLobbyPlayer(roomId: string, playerId: string, name: string) {
  await wait();
  const r = rooms[roomId];
  if (!r) return "not_found";
  if ((r.status ?? "waiting") !== "waiting") return "started";
  const p = (seats[roomId] ?? []).find((x) => x.player_id === playerId);
  if (!p) return "not_seated";
  if (p.name === name) return "same";
  p.name = name;
  const gs = ((r.game_state as unknown as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
  r.game_state = { ...gs, stateVersion: ((gs.stateVersion as number | undefined) ?? 0) + 1 } as unknown as MahjongGameState;
  stats.writes++;
  return "renamed";
}
