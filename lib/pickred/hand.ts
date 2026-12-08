// 撿紅點一局的狀態機（規格第 3、4、6、10 節）。純函式：不碰資料庫、不碰連線、沒有計時器。
//
//   cut（莊家切牌）→ 發牌 →〔強制重洗 → 回 cut〕→ redeal（有自願重洗資格的人確認）→ play（輪到的人出牌）
//   → 出牌能吃就吃（多張可吃又沒指定 → choose）→ 翻一張公牌，能吃就吃（多張可吃 → choose）→ 下一家 … 共 24 回合 → settled
//
// 每個動作回傳 { ok: true, state, events } 或 { ok: false, error }。state 是新的物件（不改傳進來的），可以直接存進 jsonb。
// events 的 to 是 "all"（公開頻道）或某個座位（只送那個人的私人頻道）。
// 機密：deck（切牌前整副）、pile（公共牌堆）、cutCard、別人的手牌只在 state 裡；給玩家的資料一律經過 view.ts 的 viewFor。

import { canPair, matchesIn, shuffledDeck, sumPoints, type Card } from "./cards";
import { forcedRedeal, redealReasons, type ForcedReason, type RedealReason } from "./redeal";
import { SEATS, settleHand, type HandResult, type Seat } from "./score";

export const HAND_SIZE = 6;
export const SEA_SIZE = 4;
export const PILE_SIZE = 24;
export const TURNS = 24;

export type Phase = "cut" | "redeal" | "play" | "choose" | "settled" | "anomaly";

export interface Pending {
  source: "play" | "flip"; // 剛打出的手牌，還是剛翻開的公牌
  card: Card;
  options: string[];       // 可以吃的海底牌 id（至少 2 張）
}

export interface HandState {
  v: 1;
  handNo: number;          // 第幾局（1 起算）；重洗不變
  dealer: Seat;
  baseScore: number;
  double130: boolean;
  batchId: number;         // 發牌批次：每次（重）洗牌 +1；切牌、重洗確認要帶這個號碼，舊的請求一律擋掉
  redeals: number;         // 這局已經重洗幾次
  phase: Phase;
  deck: Card[];            // 只有 cut 階段有：洗好、還沒切的 52 張（機密）
  cutCard: Card | null;    // 切到的牌（機密，只有莊家看得到，翻開前不能給別人）
  cutRevealed: boolean;    // 切到的牌已經翻開了沒
  hands: Card[][];         // 四家手牌（各自機密）
  sea: Card[];             // 海底明牌
  pile: Card[];            // 公共牌堆，[0] 是下一張要翻的，最後一張是切到的牌（機密）
  captured: Card[][];      // 四家吃到的牌（公開）
  current: Seat;           // 輪到誰
  turn: number;            // 已完成的回合數 0～24
  pending: Pending | null; // choose 階段：等 current 選吃哪一張
  redeal: { eligible: Partial<Record<Seat, RedealReason[]>>; continued: Seat[] } | null;
  started: boolean;        // 已正式開打（所有人確認、第一張出牌前）；伺服器在這時扣房卡
  redFive: Seat | null;    // 同一次吃牌直接配到 ♥5＋♦5 的人
  lastCapture: { seat: Seat; cardId: string } | null; // 最後一次吃牌（測試「最後一張由莊家吃走」用）
  result: HandResult | null;
  anomaly: string | null;  // 異常局（結束時海底還有牌、總分不符）：不結算，伺服器要記錄
}

export type PrEvent =
  | { to: "all"; type: "cut_done"; batchId: number }
  | { to: Seat; type: "cut_card"; batchId: number; card: Card }
  | { to: Seat; type: "deal"; batchId: number; hand: Card[]; sea: Card[]; pileCount: number }
  | { to: "all"; type: "redeal"; kind: "forced"; reason: ForcedReason; sea: Card[]; batchId: number }
  | { to: "all"; type: "redeal"; kind: "voluntary"; batchId: number }
  | { to: Seat; type: "redeal_offer"; batchId: number; reasons: RedealReason[] }
  | { to: "all"; type: "redeal_wait"; batchId: number }
  | { to: "all"; type: "start"; batchId: number; first: Seat }
  | { to: "all"; type: "play" | "flip" | "choose"; seat: Seat; card: Card; captured: Card | null; pending: string[] | null; pileCount: number }
  | { to: "all"; type: "turn"; current: Seat; turn: number }
  | { to: "all"; type: "settle"; result: HandResult }
  | { to: "all"; type: "anomaly"; reason: string };

export type ActionError =
  | "wrong_phase" | "not_your_turn" | "stale_batch" | "bad_input" | "no_such_card"
  | "bad_target" | "not_eligible" | "already_answered";

export type ActionResult = { ok: true; state: HandState; events: PrEvent[] } | { ok: false; error: ActionError };

const fail = (error: ActionError): ActionResult => ({ ok: false, error });
const clone = (s: HandState): HandState => structuredClone(s);
export const nextSeat = (s: Seat): Seat => ((s + 1) % 4) as Seat;

/** 開一局（或重洗後重新開始）：洗好 52 張，等莊家切牌 */
export function newHand(o: { handNo: number; dealer: Seat; baseScore: number; double130: boolean; batchId?: number; redeals?: number; rng?: () => number }): HandState {
  return {
    v: 1, handNo: o.handNo, dealer: o.dealer, baseScore: o.baseScore, double130: o.double130,
    batchId: o.batchId ?? 1, redeals: o.redeals ?? 0, phase: "cut",
    deck: shuffledDeck(o.rng), cutCard: null, cutRevealed: false,
    hands: [[], [], [], []], sea: [], pile: [], captured: [[], [], [], []],
    current: nextSeat(o.dealer), turn: 0, pending: null, redeal: null, started: false,
    redFive: null, lastCapture: null, result: null, anomaly: null,
  };
}

/** 切牌：把第 index 張（0＝最上面）移到整副最後，其他照循環順序（規格 3.2 範例 [a,b,c,d,e] 切 c → [d,e,a,b,c]） */
export function cutDeck(deck: readonly Card[], index: number): Card[] {
  return [...deck.slice(index + 1), ...deck.slice(0, index + 1)];
}

/** 重洗：同一局、同一莊家，批次 +1，回到切牌 */
function reshuffle(s: HandState, rng?: () => number): HandState {
  return newHand({ handNo: s.handNo, dealer: s.dealer, baseScore: s.baseScore, double130: s.double130, batchId: s.batchId + 1, redeals: s.redeals + 1, rng });
}

function startPlay(s: HandState, events: PrEvent[]) {
  s.phase = "play";
  s.started = true;
  s.redeal = null;
  s.current = nextSeat(s.dealer);
  events.push({ to: "all", type: "start", batchId: s.batchId, first: s.current });
}

/** 莊家切牌。input：{ batchId, index }，index 是 0～51 的整數 */
export function cut(prev: HandState, seat: Seat, input: unknown, rng?: () => number): ActionResult {
  if (prev.phase !== "cut") return fail("wrong_phase");
  if (seat !== prev.dealer) return fail("not_your_turn");
  const i = input as { batchId?: unknown; index?: unknown } | null;
  if (!i || typeof i !== "object" || !Number.isInteger(i.index) || (i.index as number) < 0 || (i.index as number) > 51) return fail("bad_input");
  if (i.batchId !== prev.batchId) return fail("stale_batch");
  const s = clone(prev);
  const deck = cutDeck(s.deck, i.index as number);
  s.deck = [];
  s.cutCard = deck[51];
  // 手牌 24 張從莊家右側（先手）開始輪流發，接著海底 4 張，剩下 24 張是公共牌堆；切到的牌在牌堆最後一張
  for (let k = 0; k < HAND_SIZE * 4; k++) s.hands[(s.dealer + 1 + k) % 4].push(deck[k]);
  s.sea = deck.slice(24, 28);
  s.pile = deck.slice(28);
  const events: PrEvent[] = [{ to: "all", type: "cut_done", batchId: s.batchId }];

  const forced = forcedRedeal(s.sea);
  if (forced) {
    // 海底是明牌，公布原因和海底；切到的牌、手牌、牌堆都不公布
    events.push({ to: "all", type: "redeal", kind: "forced", reason: forced, sea: s.sea, batchId: s.batchId + 1 });
    return { ok: true, state: reshuffle(s, rng), events };
  }
  events.push({ to: s.dealer, type: "cut_card", batchId: s.batchId, card: s.cutCard });
  for (const p of SEATS) events.push({ to: p, type: "deal", batchId: s.batchId, hand: s.hands[p], sea: s.sea, pileCount: s.pile.length });

  const eligible: Partial<Record<Seat, RedealReason[]>> = {};
  for (const p of SEATS) {
    const r = redealReasons(p, s.dealer, s.hands[p], s.cutCard, s.sea);
    if (r.length) eligible[p] = r;
  }
  if (Object.keys(eligible).length === 0) startPlay(s, events);
  else {
    s.phase = "redeal";
    s.redeal = { eligible, continued: [] };
    for (const p of SEATS) if (eligible[p]) events.push({ to: p, type: "redeal_offer", batchId: s.batchId, reasons: eligible[p]! });
    events.push({ to: "all", type: "redeal_wait", batchId: s.batchId }); // 不說是誰、為什麼
  }
  return { ok: true, state: s, events };
}

/** 有自願重洗資格的人回覆。input：{ batchId, choice: "redeal" | "continue" } */
export function answerRedeal(prev: HandState, seat: Seat, input: unknown, rng?: () => number): ActionResult {
  if (prev.phase !== "redeal" || !prev.redeal) return fail("wrong_phase");
  const i = input as { batchId?: unknown; choice?: unknown } | null;
  if (!i || typeof i !== "object" || (i.choice !== "redeal" && i.choice !== "continue")) return fail("bad_input");
  if (i.batchId !== prev.batchId) return fail("stale_batch");
  if (!prev.redeal.eligible[seat]) return fail("not_eligible");
  if (prev.redeal.continued.includes(seat)) return fail("already_answered");
  if (i.choice === "redeal") {
    return { ok: true, state: reshuffle(prev, rng), events: [{ to: "all", type: "redeal", kind: "voluntary", batchId: prev.batchId + 1 }] };
  }
  const s = clone(prev);
  s.redeal!.continued.push(seat);
  const events: PrEvent[] = [];
  const waiting = SEATS.filter((p) => s.redeal!.eligible[p] && !s.redeal!.continued.includes(p));
  if (waiting.length === 0) startPlay(s, events);
  return { ok: true, state: s, events };
}

/** 把 card 吃掉 target（兩張都進 seat 的得分區），或放進海底 */
function resolve(s: HandState, seat: Seat, card: Card, target: Card | null) {
  if (!target) { s.sea.push(card); return; }
  s.sea = s.sea.filter((c) => c.id !== target.id);
  s.captured[seat].push(card, target);
  s.lastCapture = { seat, cardId: card.id };
  const ids = [card.id, target.id];
  if (ids.includes("H5") && ids.includes("D5")) s.redFive = seat; // 雙紅五只看這一次配對
}

/** 決定 card 要吃哪一張：targetId 有給就要是合法選項；沒給時只有一張可吃就自動吃，兩張以上回 "choose" */
function pickTarget(sea: Card[], card: Card, targetId: unknown): Card | null | "choose" | "bad" {
  const opts = matchesIn(card, sea);
  if (targetId !== undefined && targetId !== null) {
    if (typeof targetId !== "string") return "bad";
    return opts.find((c) => c.id === targetId) ?? "bad";
  }
  if (opts.length === 0) return null;
  if (opts.length === 1) return opts[0];
  return "choose";
}

/** 出牌、吃完之後翻公牌；翻完回合結束就換下一家或結算 */
function flipAndAdvance(s: HandState, events: PrEvent[]) {
  const seat = s.current;
  const card = s.pile.shift()!;
  if (s.pile.length === 0 && s.cutCard && card.id === s.cutCard.id) s.cutRevealed = true;
  const t = pickTarget(s.sea, card, undefined) as Card | null | "choose";
  if (t === "choose") {
    s.phase = "choose";
    s.pending = { source: "flip", card, options: matchesIn(card, s.sea).map((c) => c.id) };
    events.push({ to: "all", type: "flip", seat, card, captured: null, pending: s.pending.options, pileCount: s.pile.length });
    return;
  }
  resolve(s, seat, card, t);
  events.push({ to: "all", type: "flip", seat, card, captured: t, pending: null, pileCount: s.pile.length });
  endTurn(s, events);
}

function endTurn(s: HandState, events: PrEvent[]) {
  s.turn += 1;
  s.pending = null;
  if (s.turn < TURNS) {
    s.phase = "play";
    s.current = nextSeat(s.current);
    events.push({ to: "all", type: "turn", current: s.current, turn: s.turn });
    return;
  }
  finish(s, events);
}

function finish(s: HandState, events: PrEvent[]) {
  const raw = s.captured.map(sumPoints);
  const total = s.captured.reduce((n, c) => n + c.length, 0);
  const problem =
    s.sea.length > 0 ? `結束時海底還有 ${s.sea.length} 張` :
    total !== 52 ? `吃到的牌合計 ${total} 張` :
    s.hands.some((h) => h.length) || s.pile.length ? "手牌或牌堆沒出完" : null;
  if (problem) {
    s.phase = "anomaly";
    s.anomaly = problem;
    events.push({ to: "all", type: "anomaly", reason: problem });
    return;
  }
  try {
    s.result = settleHand(raw, s.redFive, { baseScore: s.baseScore, double130: s.double130 });
    s.phase = "settled";
    events.push({ to: "all", type: "settle", result: s.result });
  } catch (e) {
    s.phase = "anomaly";
    s.anomaly = (e as Error).message;
    events.push({ to: "all", type: "anomaly", reason: s.anomaly });
  }
}

/** 出牌。input：{ cardId, targetId? }。可以吃就一定吃；多張可吃時可以直接帶 targetId，沒帶就進 choose 等選 */
export function play(prev: HandState, seat: Seat, input: unknown): ActionResult {
  if (prev.phase !== "play") return fail("wrong_phase");
  if (seat !== prev.current) return fail("not_your_turn");
  const i = input as { cardId?: unknown; targetId?: unknown } | null;
  if (!i || typeof i !== "object" || typeof i.cardId !== "string") return fail("bad_input");
  const card = prev.hands[seat].find((c) => c.id === i.cardId);
  if (!card) return fail("no_such_card");
  const t = pickTarget(prev.sea, card, i.targetId);
  if (t === "bad") return fail("bad_target");
  const s = clone(prev);
  s.hands[seat] = s.hands[seat].filter((c) => c.id !== card.id);
  const events: PrEvent[] = [];
  if (t === "choose") {
    s.phase = "choose";
    s.pending = { source: "play", card, options: matchesIn(card, s.sea).map((c) => c.id) };
    events.push({ to: "all", type: "play", seat, card, captured: null, pending: s.pending.options, pileCount: s.pile.length });
    return { ok: true, state: s, events };
  }
  resolve(s, seat, card, t);
  events.push({ to: "all", type: "play", seat, card, captured: t, pending: null, pileCount: s.pile.length });
  flipAndAdvance(s, events);
  return { ok: true, state: s, events };
}

/** 多張可吃時選一張。input：{ targetId } */
export function choose(prev: HandState, seat: Seat, input: unknown): ActionResult {
  if (prev.phase !== "choose" || !prev.pending) return fail("wrong_phase");
  if (seat !== prev.current) return fail("not_your_turn");
  const i = input as { targetId?: unknown } | null;
  if (!i || typeof i !== "object" || typeof i.targetId !== "string") return fail("bad_input");
  if (!prev.pending.options.includes(i.targetId)) return fail("bad_target");
  const s = clone(prev);
  const { card, source } = s.pending!;
  const target = s.sea.find((c) => c.id === i.targetId)!;
  if (!canPair(card, target)) return fail("bad_target"); // 不會發生；保險
  resolve(s, seat, card, target);
  s.pending = null;
  const events: PrEvent[] = [{ to: "all", type: "choose", seat, card, captured: target, pending: null, pileCount: s.pile.length }];
  if (source === "play") flipAndAdvance(s, events);
  else endTurn(s, events);
  return { ok: true, state: s, events };
}

/** 四家目前吃到的分數（中央看板） */
export const liveScores = (s: HandState): number[] => s.captured.map(sumPoints);

