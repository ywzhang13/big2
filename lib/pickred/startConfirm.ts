// 撿紅點的開局確認：規則用三款共用的 lib/lobby/startConfirm.ts，流程照十三支 lib/thirteen/startConfirm.ts（房主按開始、10 秒倒數、四家都同意才開局；
// 倒數完還沒到齊就繼續等，任何一家可以取消對戰；座位變了就作廢）。
// 四家都同意 → 排座位、建整場（首局莊家隨機）、洗好第一局的牌等莊家切。**這時還不扣房卡**：要等切牌、重洗確認都過、正式開打（引擎 start 事件）才扣。
// 廣播：pr_start_confirm（發起）、pr_start_ready（有人同意）、pr_start_cancelled（取消、座位變了、有人被暫停）、pr_match_start＋pr_hand_start（開局）。
import { getPictureUrls } from "@/lib/auth";
import { addStartReady, beginStartConfirm, isCurrentConfirm, START_CANCEL_ERRORS, startCancelBlock, startConfirmStatus, type StartConfirm } from "@/lib/lobby/startConfirm";
import { startBlockedError } from "@/lib/roomCard/guard";
import { loadPlayers, saveGameStateIfUnchanged, type PickredGameState, type PrPlayer, type PrRoom } from "./db";
import { createMatch, startHand } from "./match";
import type { Seat } from "./score";
import { handStartEvent, json, send } from "./server";

type Room = PrRoom & { game_state: PickredGameState };
type CancelReason = "host" | "timeout" | "seats_changed" | "suspended" | "cancelled";
/** 伺服器時間（測試可以換掉） */
export const clock = { now: () => Date.now() };

const seatIdsOf = (seats: PrPlayer[]) => [...seats].sort((a, b) => a.seat - b.seat).map((p) => p.player_id);
export const confirmView = (c: StartConfirm | null | undefined, now: number) =>
  c ? { id: c.id, startedBy: c.startedBy, readyIds: c.readyIds, seatIds: c.seatIds, deadline: c.deadline, serverNow: now } : null;

async function cancel(room: Room, reason: CancelReason, extra: Record<string, unknown> = {}): Promise<number> {
  const s = room.game_state;
  const base = s.stateVersion;
  const c = s.startConfirm;
  const missingIds = c ? c.seatIds.filter((id) => !c.readyIds.includes(id)) : [];
  s.startConfirm = null;
  s.lastStartConfirm = { reason, missingIds, at: clock.now(), ...(typeof extra.by === "string" ? { by: extra.by } : {}) };
  const sv = await saveGameStateIfUnchanged(room.id, base, s, "waiting");
  await send(room, [{ event: "pr_start_cancelled", payload: { reason, missingIds, ...extra } }], sv);
  return sv;
}

/** 等人階段讀狀態時的保底：座位變了就作廢。回傳處理後的確認（作廢＝null） */
export async function settleStartConfirm(room: Room, seats?: PrPlayer[]): Promise<StartConfirm | null> {
  const c = room.game_state.startConfirm;
  if (!c || room.status !== "waiting") return c ?? null;
  if (startConfirmStatus(c, seatIdsOf(seats ?? (await loadPlayers(room.id))), clock.now()) === "seats_changed") { await cancel(room, "seats_changed"); return null; }
  return c;
}

/** 房主按開始：發起確認（已經有一個還在進行的就回那一個） */
export async function beginConfirm(room: Room, seats: PrPlayer[], hostId: string): Promise<Response> {
  const now = clock.now();
  const current = await settleStartConfirm(room, seats);
  if (current) return json({ ok: true, confirm: confirmView(current, now) });
  const s = room.game_state;
  const base = s.stateVersion;
  s.startConfirm = beginStartConfirm(hostId, seatIdsOf(seats), now);
  s.lastStartConfirm = null;
  const sv = await saveGameStateIfUnchanged(room.id, base, s, "waiting");
  await send(room, [{ event: "pr_start_confirm", payload: confirmView(s.startConfirm, now)! }], sv);
  return json({ ok: true, confirm: confirmView(s.startConfirm, now), sv });
}

const staleConfirm = () => json({ error: "stale_confirm", message: "這是上一次的開始，請看目前的確認" }, 409);
const confirmIdRequired = () => json({ error: "confirm_id_required", message: "請重新整理後再按" }, 400);

/** 有人按同意；四家都同意 → 再檢查一次暫停，沒問題就開場（洗好第一局的牌，等莊家切） */
export async function agree(room: Room, seats: PrPlayer[], playerId: string, confirmId: unknown): Promise<Response> {
  const now = clock.now();
  const c = room.game_state.startConfirm;
  if (!c) return json({ error: "no_confirm", message: "房主還沒按開始，或這次開始已經取消" }, 409);
  if (typeof confirmId !== "string" || !confirmId) return confirmIdRequired();
  if (!isCurrentConfirm(c, confirmId)) return staleConfirm();
  if (startConfirmStatus(c, seatIdsOf(seats), now) === "seats_changed") {
    await cancel(room, "seats_changed");
    return json({ error: "seats_changed", message: "這次開始已經取消，請房主重新按開始" }, 409);
  }
  const next = addStartReady(c, playerId);
  const s = room.game_state;
  if (startConfirmStatus(next, seatIdsOf(seats), now) !== "go") {
    if (next === c) return json({ ok: true, confirm: confirmView(c, now) });
    const base = s.stateVersion;
    s.startConfirm = next;
    const sv = await saveGameStateIfUnchanged(room.id, base, s, "waiting");
    await send(room, [{ event: "pr_start_ready", payload: { readyIds: next.readyIds, deadline: next.deadline, serverNow: now } }], sv);
    return json({ ok: true, confirm: confirmView(next, now), sv });
  }
  const blocked = await startBlockedError(seats.map((p) => ({ userId: p.user_id, name: p.name, seat: p.seat })));
  if (blocked) {
    const body = await blocked.clone().json() as { players?: unknown };
    await cancel(room, "suspended", { players: body.players ?? [] });
    return blocked;
  }
  const base = s.stateVersion;
  const pics = await getPictureUrls(seats.map((p) => p.user_id));
  s.startConfirm = null;
  s.lastStartConfirm = null;
  s.players = seats.map((p, i) => ({ id: p.player_id, name: p.name, seat: p.seat as Seat, userId: p.user_id, avatarUrl: pics[i] ?? null }));
  s.startedAt = new Date(now).toISOString();
  s.lastActionAt = now; // 開場：莊家從這時起輪到切牌（解散投票判斷卡住用）
  s.match = createMatch(s.settings);
  s.hand = startHand(s.match);
  s.nextReady = [];
  const sv = await saveGameStateIfUnchanged(room.id, base, s, "playing");
  await send(room, [
    { event: "pr_match_start", payload: { players: s.players.map((p) => ({ seat: p.seat, name: p.name, playerId: p.id })), totalHands: s.match.totalHands, firstDealer: s.match.firstDealer } },
    handStartEvent(s.hand),
  ], sv);
  return json({ ok: true, started: true, handNo: s.hand.handNo, dealer: s.hand.dealer, sv });
}

/** 取消對戰：這次確認座位裡的任何一家都可以按 */
export async function cancelByPlayer(room: Room, seats: PrPlayer[], playerId: string, confirmId: unknown): Promise<Response> {
  const c = await settleStartConfirm(room, seats);
  if (!c) return json({ ok: true, cancelled: false });
  if (typeof confirmId !== "string" || !confirmId) return confirmIdRequired();
  if (!isCurrentConfirm(c, confirmId)) return staleConfirm();
  const block = startCancelBlock(c, playerId);
  if (block) { const e = START_CANCEL_ERRORS[block]; return json({ error: e.error, message: e.message }, e.status); }
  const sv = await cancel(room, "cancelled", { by: playerId });
  return json({ ok: true, cancelled: true, sv });
}
