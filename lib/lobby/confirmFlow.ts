// 撿紅點、十三支共用的開局確認流程（共用合併 C3，老柯 2026-12-16）。規則本身（倒數、誰算同意、座位變了）在 lib/lobby/startConfirm.ts。
// 這裡只管「誰同意了」：發起、同意、取消、座位變了作廢、四家都同意後再擋一次暫停。照合併前兩款的 startConfirm.ts 搬，行為不變。
// 四家都同意之後的事交給各款的 start()：存檔、廣播開局、扣房卡都在那裡面，兩款不同——
//   十三支：發牌、開始理牌倒數，開局存檔後就扣房卡（saveAndAnnounce）
//   撿紅點：建整場、洗好第一局等莊家切，**這時不扣**，切牌、重洗確認都過、正式開打才扣
// 房間還是 status "waiting"，確認狀態存在 game_state.startConfirm；存檔一律走條件寫入（版本對不上就重讀重做），
// 入座、離開（<prefix>_lobby_join／leave）會把版本 +1，所以和確認不會交錯。
// 廣播：<prefix>_start_confirm（發起）、<prefix>_start_ready（有人同意）、<prefix>_start_cancelled（取消、座位變了、有人被暫停）。
import { getPictureUrls } from "@/lib/auth";
import { addStartReady, beginStartConfirm, isCurrentConfirm, START_CANCEL_ERRORS, startCancelBlock, startConfirmStatus, type StartConfirm } from "@/lib/lobby/startConfirm";
import { startBlockedError } from "@/lib/roomCard/guard";

export type CancelReason = "host" | "timeout" | "seats_changed" | "suspended" | "cancelled"; // "cancelled"＝有人按取消對戰（v3c，by＝誰）

interface ConfirmState {
  stateVersion: number;
  startConfirm?: StartConfirm | null;
  lastStartConfirm?: { reason: CancelReason; missingIds: string[]; at: number; by?: string } | null;
}
interface ConfirmRoom<S extends ConfirmState> { id: string; status: string; game_state: S }
interface ConfirmSeat { player_id: string; user_id: string | null; name: string; seat: number }
type ConfirmEvent = { event: string; payload: Record<string, unknown> };

export interface ConfirmTable<S extends ConfirmState, R extends ConfirmRoom<S>, P extends ConfirmSeat> {
  /** 事件名稱的開頭 */
  prefix: "pr" | "th";
  /** 伺服器時間（各款自己的 clock，測試會換掉） */
  now: () => number;
  loadPlayers: (roomId: string) => Promise<P[]>;
  /** 等人階段的條件寫入（status 維持 waiting），回存好的版本號 */
  saveWaiting: (roomId: string, base: number, s: S) => Promise<number>;
  send: (room: R, events: ConfirmEvent[], sv?: number) => Promise<void>;
  /**
   * 四家都同意、暫停也檢查過：開局。startConfirm、lastStartConfirm 已經清掉，base＝清掉之前的版本。
   * 存檔、廣播、扣房卡（時機）都由各款自己做，回 API 的回應
   */
  start: (room: R, s: S, seats: P[], pics: (string | null)[], at: { base: number; now: number; startedBy: string }) => Promise<Response>;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const staleConfirm = () => json({ error: "stale_confirm", message: "這是上一次的開始，請看目前的確認" }, 409);
const confirmIdRequired = () => json({ error: "confirm_id_required", message: "請重新整理後再按" }, 400);

/** 給前端的確認狀態（沒有確認＝null） */
export const confirmView = (c: StartConfirm | null | undefined, now: number) =>
  c ? { id: c.id, startedBy: c.startedBy, readyIds: c.readyIds, seatIds: c.seatIds, deadline: c.deadline, serverNow: now } : null;

export function confirmFlow<S extends ConfirmState, R extends ConfirmRoom<S>, P extends ConfirmSeat>(t: ConfirmTable<S, R, P>) {
  const p = t.prefix;
  const seatIdsOf = (seats: P[]) => [...seats].sort((a, b) => a.seat - b.seat).map((x) => x.player_id);

  /** 清掉確認、存檔、廣播 <prefix>_start_cancelled。回傳存好的版本號 */
  async function cancel(room: R, reason: CancelReason, extra: Record<string, unknown> = {}): Promise<number> {
    const s = room.game_state;
    const base = s.stateVersion;
    const c = s.startConfirm;
    const missingIds = c ? c.seatIds.filter((id) => !c.readyIds.includes(id)) : []; // 這次還沒按同意的人（依座位）
    s.startConfirm = null;
    s.lastStartConfirm = { reason, missingIds, at: t.now(), ...(typeof extra.by === "string" ? { by: extra.by } : {}) }; // 等人狀態看得到上一次為什麼沒開成；房主重新按開始時清掉
    const sv = await t.saveWaiting(room.id, base, s);
    await t.send(room, [{ event: `${p}_start_cancelled`, payload: { reason, missingIds, ...extra } }], sv);
    return sv;
  }

  /**
   * 等人階段每次讀狀態、tick 都呼叫（有人離開時 <prefix>_lobby_leave 已經在同一個交易裡作廢，這裡是保底）：座位變了就作廢（回到等人、要房主重新按開始）。
   * 倒數結束還沒到齊不作廢（v3：繼續等，可以取消對戰）。回傳處理後的確認（作廢＝null）。
   */
  async function settleStartConfirm(room: R, seats?: P[]): Promise<StartConfirm | null> {
    const c = room.game_state.startConfirm;
    if (!c || room.status !== "waiting") return c ?? null;
    if (startConfirmStatus(c, seatIdsOf(seats ?? (await t.loadPlayers(room.id))), t.now()) === "seats_changed") { await cancel(room, "seats_changed"); return null; }
    return c;
  }

  /** 房主按開始：發起確認（已經有一個還在進行的就回那一個，不重新計時） */
  async function beginConfirm(room: R, seats: P[], hostId: string): Promise<Response> {
    const now = t.now();
    const current = await settleStartConfirm(room, seats);
    if (current) return json({ ok: true, confirm: confirmView(current, now) });
    const s = room.game_state;
    const base = s.stateVersion;
    s.startConfirm = beginStartConfirm(hostId, seatIdsOf(seats), now);
    s.lastStartConfirm = null;
    const sv = await t.saveWaiting(room.id, base, s);
    await t.send(room, [{ event: `${p}_start_confirm`, payload: confirmView(s.startConfirm, now)! }], sv);
    return json({ ok: true, confirm: confirmView(s.startConfirm, now), sv });
  }

  /**
   * 有人按同意：confirmId 要是這一輪的（審伯 R1：舊一輪晚到、重送、存檔衝突後重讀到新一輪，都不能算進新一輪）；
   * 座位變了 → 作廢（409）；倒數結束後按的也算（v3）；四家都同意 → 再檢查一次暫停，沒問題才交給各款開局
   */
  async function agree(room: R, seats: P[], playerId: string, confirmId: unknown): Promise<Response> {
    const now = t.now();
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
      if (next === c) return json({ ok: true, confirm: confirmView(c, now) }); // 重複按
      const base = s.stateVersion;
      s.startConfirm = next;
      const sv = await t.saveWaiting(room.id, base, s);
      await t.send(room, [{ event: `${p}_start_ready`, payload: { readyIds: next.readyIds, deadline: next.deadline, serverNow: now } }], sv);
      return json({ ok: true, confirm: confirmView(next, now), sv });
    }
    // 四家都同意：開局前再檢查一次有沒有人被暫停（確認期間老闆剛好暫停了誰也擋得住）
    const blocked = await startBlockedError(seats.map((x) => ({ userId: x.user_id, name: x.name, seat: x.seat })));
    if (blocked) {
      const body = await blocked.clone().json() as { players?: unknown };
      await cancel(room, "suspended", { players: body.players ?? [] });
      return blocked;
    }
    const base = s.stateVersion;
    const pics = await getPictureUrls(seats.map((x) => x.user_id)); // 大頭照開局時查一次，查不到是 null、不擋開局
    s.startConfirm = null;
    s.lastStartConfirm = null;
    return t.start(room, s, seats, pics, { base, now, startedBy: next.startedBy });
  }

  /**
   * 取消對戰（v3b）：倒數中、倒數後，這次確認座位裡的任何一家都可以按；
   * 不在座位裡的不行（403 not_in_confirm）。confirmId 要是這一輪的（舊一輪的取消重送不能取消新一輪）。
   * 取消後回到等人，lastStartConfirm 記 "cancelled"＋by（提示「X 取消了對戰」，v3c）。
   */
  async function cancelByPlayer(room: R, seats: P[], playerId: string, confirmId: unknown): Promise<Response> {
    const c = await settleStartConfirm(room, seats);
    if (!c) return json({ ok: true, cancelled: false });
    if (typeof confirmId !== "string" || !confirmId) return confirmIdRequired();
    if (!isCurrentConfirm(c, confirmId)) return staleConfirm();
    const block = startCancelBlock(c, playerId);
    if (block) { const e = START_CANCEL_ERRORS[block]; return json({ error: e.error, message: e.message }, e.status); }
    const sv = await cancel(room, "cancelled", { by: playerId });
    return json({ ok: true, cancelled: true, sv });
  }

  return { settleStartConfirm, beginConfirm, agree, cancelByPlayer };
}
