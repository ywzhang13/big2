// 換三張接真牌局（決策 334 第二批，玩家本人視角）：伺服器事件 → 牌桌用的換牌狀態。純函式，useMahjong 和測試共用。
//   公開 mj_swap：階段、期限、誰選好、各家前面剩哪幾個位置、輪到誰拿、最近一次拿哪裡（沒有牌面）
//   私人 mj_swap_hand：自己的手牌、自己蓋出還沒被拿走的牌、自己拿到的牌；全部換完那一則多帶開局選項（眼牌、天胡、暗槓）
// 時間：伺服器的 deadline 用同一則的 serverNow 換成 performance.now（deadline − serverNow ＋ 收到的時間），不用手機時鐘。
// 格式見 .tmp/mj-dice-american-2026-12-23/開局原始發牌-事件格式-給老馬-2026-12-24.md 的換牌與「第二段」兩節。
import { safeHand } from "@/lib/mahjong/handOrder";
import type { Tile } from "@/lib/mahjong/tiles";
import { SWAP_DECIDE_LIMIT_MS, SWAP_FLY_MS, SWAP_PICK_LIMIT_MS, SWAP_SLIDE_MS, SWAP_STOP_MS, SWAP_TAKE_LIMIT_MS } from "@/lib/mahjong/openingTimeline";

export type SwapTake = { taker: number; from: number; index: number; auto: boolean };
export type SwapPublicMsg = {
  round?: number; phase?: string; deadline?: number; serverNow?: number; deciderSeat?: number | null;
  picked?: boolean[]; slots?: boolean[][]; takerSeat?: number | null; takeOrder?: number[]; takenFrom?: number[][]; lastTake?: SwapTake | null;
};
export type SwapHandMsg = {
  playerId: string; hand: Tile[]; myPile?: Tile[]; myPileSlots?: boolean[]; received?: Tile[]; drawnTileId?: number;
  eyeOptions?: number[]; eyeWithTing?: boolean; canWin?: boolean; kongOptions?: number[][]; addKongOptions?: number[];
};

/** 換牌中的畫面狀態（時間都是 performance.now）。readyAt＝這一段可以開始操作的時間（上一段動畫播完；拿牌、莊家決定要等到這時才顯示操作） */
export type MjSwapLive = {
  round: 1 | 2; phase: "pick" | "take" | "decide"; deadline: number; readyAt: number;
  picked: boolean[]; slots: boolean[][]; takerSeat: number | null; takeOrder: number[]; takenFrom: number[][]; lastTake: SwapTake | null; deciderSeat: number | null;
};
/** 自己那一份（私人事件）：蓋出還沒被拿走的牌、前面 3 個位置還有沒有牌、這一輪拿到的牌 */
export type MjSwapMine = { myPile: Tile[]; myPileSlots: boolean[]; received: Tile[] };

/** 最後一家自動拿 3 張的動畫（飛＋停＋滑進去，和伺服器 SWAP_TAKE_FX_MS×3 同一個數） */
export const SWAP_LAST_FX_MS = 3 * (SWAP_FLY_MS + SWAP_STOP_MS + SWAP_SLIDE_MS);
const LIMIT = { pick: SWAP_PICK_LIMIT_MS, take: SWAP_TAKE_LIMIT_MS, decide: SWAP_DECIDE_LIMIT_MS } as const;

/**
 * 公開 mj_swap → 換牌狀態。at＝收到的時間。
 *   回傳 swap＝null 代表全部換完；readyAt＝換完後莊家最早能打的時間（等最後一家拿牌的動畫或上一段動畫播完，和伺服器 paceUntil 一致）。
 *   格式不對回 prev（不動）。
 */
export function applySwapPublic(prev: MjSwapLive | null, m: SwapPublicMsg, at: number): { swap: MjSwapLive | null; readyAt: number } {
  if (m.phase === "done") {
    // 換完：上一段是拿牌（第二輪最後一家剛自動拿完）＝等它的動畫；是莊家決定（按不換或時間到）＝等決定前那段動畫
    const readyAt = prev?.phase === "take" ? at + SWAP_LAST_FX_MS : Math.max(at, prev?.readyAt ?? at);
    return { swap: null, readyAt };
  }
  if ((m.phase !== "pick" && m.phase !== "take" && m.phase !== "decide") || typeof m.deadline !== "number" || typeof m.serverNow !== "number") return { swap: prev, readyAt: 0 };
  const deadline = at + (m.deadline - m.serverNow);
  return {
    swap: {
      round: m.round === 2 ? 2 : 1, phase: m.phase, deadline, readyAt: deadline - LIMIT[m.phase],
      picked: m.picked ?? [false, false, false, false], slots: m.slots ?? [[], [], [], []], takerSeat: m.takerSeat ?? null,
      takeOrder: m.takeOrder ?? [], takenFrom: m.takenFrom ?? [[], [], [], []], lastTake: m.lastTake ?? null, deciderSeat: m.deciderSeat ?? null,
    },
    readyAt: 0,
  };
}

/** 私人 mj_swap_hand 是不是「全部換完」那一則（帶開局選項） */
export const isSwapDoneHand = (m: SwapHandMsg) => Array.isArray(m.eyeOptions);

/** 全部換完那一則的開局選項 → 牌桌的動作（同 mj_draw_tile：天胡、暗槓、加槓） */
export function swapDoneActions(m: SwapHandMsg): { type: string; tiles?: Tile[] }[] {
  const out: { type: string; tiles?: Tile[] }[] = [];
  if (m.canWin) out.push({ type: "win" });
  for (const g of m.kongOptions ?? []) out.push({ type: "kong", tiles: m.hand.filter((t) => g.includes(t.id)) });
  for (const id of m.addKongOptions ?? []) { const t = m.hand.find((x) => x.id === id); if (t) out.push({ type: "add_kong", tiles: [t] }); }
  return out;
}

/** 現在輪到自己操作什麼（畫面的動作列、送 API 用）：pick＝還沒蓋；take＝輪到自己拿（最後一家由伺服器直接給，不用操作）；decide＝自己是莊家 */
export function swapTurn(sw: MjSwapLive | null, mySeat: number, now: number): "pick" | "take" | "decide" | null {
  if (!sw || now < sw.readyAt && sw.phase !== "pick") return null;
  if (sw.phase === "pick") return sw.picked[mySeat] ? null : "pick";
  if (sw.phase === "take") return sw.takerSeat === mySeat && sw.takeOrder.indexOf(mySeat) < 3 ? "take" : null;
  return sw.deciderSeat === mySeat ? "decide" : null;
}

/** 輪到自己拿牌時可以點的位置：[from, slot]（另外三家還沒拿過、位置還有牌） */
export function swapTakeable(sw: MjSwapLive, mySeat: number): [number, number][] {
  return [0, 1, 2, 3].flatMap((from) => (from === mySeat || sw.takenFrom[mySeat]?.includes(from) ? []
    : (sw.slots[from] ?? []).flatMap((on, slot) => (on ? [[from, slot] as [number, number]] : []))));
}

/** 牌桌狀態裡和換牌有關的欄位（useMahjong MjClientState 的子集） */
export type SwapClientFields = {
  status: string; myHand: Tile[]; drawnTileId: number | null; eyeOptions: number[]; eyeWithTing: boolean; availableActions: { type: string; tiles?: Tile[] }[];
  swap?: MjSwapLive | null; swapMine?: MjSwapMine | null; swapReadyAt?: number;
};

/** useMahjong 收到公開 mj_swap：換牌狀態；換完記下莊家最早能打的時間。不在打牌中、或已經換完又收到晚到的 done＝不動 */
export function reduceSwapPublic<S extends SwapClientFields>(prev: S, m: SwapPublicMsg, at: number): S {
  if (prev.status !== "playing") return prev;
  const r = applySwapPublic(prev.swap ?? null, m, at);
  if (!r.swap && !prev.swap) return prev;
  return { ...prev, swap: r.swap, ...(r.swap ? {} : { swapReadyAt: r.readyAt }) };
}

/** useMahjong 收到本人的 mj_swap_hand：手牌照伺服器（排好）；換牌中莊家第 17 張併在手牌裡、沒有任何動作；
 *  全部換完那一則：摸牌格是伺服器重新指定的那張、開局選項照給（eyeWithTing 只代表時機，能不能地聽看 eyeOptions 有沒有牌） */
export function reduceSwapHand<S extends SwapClientFields>(prev: S, m: SwapHandMsg): S {
  const done = isSwapDoneHand(m);
  return {
    ...prev,
    myHand: safeHand(m.hand),
    swapMine: { myPile: m.myPile ?? [], myPileSlots: m.myPileSlots ?? [], received: m.received ?? [] },
    ...(done
      ? { drawnTileId: m.drawnTileId ?? null, eyeOptions: m.eyeOptions ?? [], eyeWithTing: m.eyeWithTing === true, availableActions: swapDoneActions(m) }
      : { drawnTileId: null, eyeOptions: [], eyeWithTing: false, availableActions: [] }),
  };
}

/** 保險輪詢（GET state）拿到的摸牌格：換三張中一律沒有（莊家第 17 張併在手牌裡，換完由 mj_swap_hand 指定）；平常照伺服器、沒給就沿用 */
export const polledDrawnTileId = (prev: Pick<SwapClientFields, "swap" | "drawnTileId">, polled: number | null | undefined): number | null =>
  prev.swap ? null : polled ?? prev.drawnTileId;

/** 換牌中各家手上幾張（伺服器實際張數）：莊家 17、其他 16，蓋出去少 3 張，每拿到一張多 1 張 */
export const swapCounts = (sw: MjSwapLive, dealer: number): number[] =>
  [0, 1, 2, 3].map((s) => (s === dealer ? 17 : 16) - (sw.picked[s] ? 3 : 0) + (sw.takenFrom[s]?.length ?? 0));

/** 換完那一刻別家張數回到 莊家 17／其他 16（換牌中保險輪詢會把 players 的張數蓋成蓋出後的 13，換完要還原）；自己照手牌不動 */
export const swapDonePlayers = <P extends { seat: number; tileCount: number }>(players: P[], dealer: number, mySeat: number): P[] =>
  players.map((p) => (p.seat === mySeat ? p : { ...p, tileCount: p.seat === dealer ? 17 : 16 }));

/** 換牌操作送出失敗後，這個操作算不算已經生效（true＝保持鎖定、不能再送；false＝解除鎖定讓玩家重試）：
 *   ・伺服器有回 4xx＝明確沒收下 → false
 *   ・網路斷、5xx（可能已經存檔、只是回應遺失）→ 照伺服器權威狀態判斷：
 *       選牌＝伺服器手牌裡已經沒有選的 3 張；拿牌＝伺服器手牌比送出前多；莊家決定＝伺服器已經不在決定階段
 *   ・權威狀態也查不到（still＝null）→ false：讓玩家重試，重複送出伺服器會拒絕、不會重複生效 */
export type SwapActBody = { action: "pick"; tileIds: number[] } | { action: "take"; fromSeat: number; index: number } | { action: "decide"; again: boolean };
export type SwapAuthority = { hand?: { id: number }[]; phase?: string } | null;
export function swapActApplied(body: SwapActBody, status: number | undefined, handBefore: number, still: SwapAuthority): boolean {
  if (status != null && status >= 400 && status < 500) return false;
  if (!still) return false;
  if (body.action === "pick") return !!still.hand && body.tileIds.every((id) => !still.hand!.some((t) => t.id === id));
  if (body.action === "take") return !!still.hand && still.hand.length > handBefore;
  return still.phase != null && still.phase !== "decide";
}

/** 牌桌這一刻顯示什麼（MjSwapLive 照這個畫）：
 *   bar＝pick（選 3 張＋換牌鈕）／pickWait（已蓋、等別人）／take（輪到我拿）／takeWait（別人拿牌中）／decide（莊家：換／不換）／decideWait（等莊家決定）／null（上一段動畫還在播）
 *   clickable＝可以點的蓋牌位置（只有輪到我拿時：另外三家放大、還有牌的位置）。picked＝我按了換牌、伺服器還沒確認 */
export function swapUi(sw: MjSwapLive | null, mySeat: number, now: number, picked = false): { bar: "pick" | "pickWait" | "take" | "takeWait" | "decide" | "decideWait" | null; clickable: [number, number][] } {
  if (!sw) return { bar: null, clickable: [] };
  const turn = swapTurn(sw, mySeat, now);
  if (sw.phase === "pick") return { bar: turn === "pick" && !picked ? "pick" : "pickWait", clickable: [] };
  if (now < sw.readyAt) return { bar: null, clickable: [] };
  if (sw.phase === "take") return turn === "take" ? { bar: "take", clickable: swapTakeable(sw, mySeat) } : { bar: "takeWait", clickable: [] };
  return { bar: turn === "decide" ? "decide" : "decideWait", clickable: [] };
}

/** 讀狀態（GET state／觀戰 spectate/view）帶的換牌欄位：swap 同公開 mj_swap、mySwap 同私人 mj_swap_hand；換完就沒有這兩欄 */
export type SwapStateMsg = { swap?: SwapPublicMsg; mySwap?: SwapHandMsg; hand?: Tile[]; myDrawnTileId?: number; paceUntil?: number; serverNow?: number };

/** 兩份換牌狀態內容一樣：伺服器只在內容變了（換段、拿了一張、換輪）才重設期限，內容一樣＝同一個期限；
 *  讀狀態重算的期限只差在換算（收到時間）的誤差，沿用畫面上的（事件換算的），倒數計時器、畫面不用重來 */
const sameSwap = (a: MjSwapLive | null, b: MjSwapLive | null) => !!a && !!b && a.round === b.round && a.phase === b.phase
  && a.takerSeat === b.takerSeat && a.deciderSeat === b.deciderSeat && JSON.stringify([a.picked, a.slots, a.takeOrder, a.takenFrom, a.lastTake]) === JSON.stringify([b.picked, b.slots, b.takeOrder, b.takenFrom, b.lastTake]);

/**
 * 讀狀態（重新整理、斷線回來、保險輪詢、觀戰）→ 換牌畫面的欄位。at＝收到的時間（performance.now）。
 *   換牌中：swap 照伺服器（期限用同一份的 serverNow 換算）、swapMine＝自己蓋出的牌和拿到的牌、手牌＝mySwap.hand（不含蓋出的，和伺服器張數一致）、
 *           沒有摸牌格（莊家第 17 張併在手牌裡）、沒有任何動作（swapping＝true，呼叫端把動作、眼牌清空）
 *   剛換完（畫面還在換牌中、狀態已經沒有 swap＝漏收 done）：收掉換牌畫面，莊家最早能打的時間照伺服器 paceUntil；摸牌格照伺服器
 *   本來就不在換牌：swap 不動、摸牌格照伺服器（沒給就沿用）
 */
export function swapFromState(prev: Pick<SwapClientFields, "swap" | "swapMine" | "swapReadyAt" | "drawnTileId">, gs: SwapStateMsg, at: number): {
  swap: MjSwapLive | null; swapMine: MjSwapMine | null; swapReadyAt: number; drawnTileId: number | null; myHand: Tile[] | null; swapping: boolean;
} {
  const cur = prev.swap ?? null;
  const p = gs.swap?.phase;
  if (gs.swap && (p === "pick" || p === "take" || p === "decide")) {
    const next = applySwapPublic(cur, gs.swap, at).swap;
    const m = gs.mySwap;
    return {
      swap: sameSwap(cur, next) ? cur : next,
      swapMine: m ? { myPile: m.myPile ?? [], myPileSlots: m.myPileSlots ?? [], received: m.received ?? [] } : prev.swapMine ?? null,
      swapReadyAt: 0, drawnTileId: null, myHand: m?.hand || gs.hand ? safeHand(m?.hand ?? gs.hand ?? []) : null, swapping: true,
    };
  }
  if (cur) {
    const left = gs.paceUntil && gs.serverNow ? gs.paceUntil - gs.serverNow : 0;
    return { swap: null, swapMine: prev.swapMine ?? null, swapReadyAt: left > 0 ? at + left : 0, drawnTileId: gs.myDrawnTileId ?? null, myHand: null, swapping: false };
  }
  return { swap: null, swapMine: prev.swapMine ?? null, swapReadyAt: prev.swapReadyAt ?? 0, drawnTileId: gs.myDrawnTileId ?? prev.drawnTileId, myHand: null, swapping: false };
}
