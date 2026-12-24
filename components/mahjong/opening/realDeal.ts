// 開局動畫接真牌局（決策 334／350，玩家本人視角）：把伺服器給的原始發牌（mj_deal_hand.deal，格式見 lib/mahjong/gameState.ts DealRecord）
// 換成預覽站動畫吃的 DealTrace，動畫元件（dealFrame、MjDealAnim、MjDiceRoll）原樣沿用。
// 別家的牌面伺服器不給：別家只演牌背、補花膠囊（花是公開的），所以 trace 裡別家的牌是空的。
// 不 import lib/mahjong/opening.ts、gameLogic（會把整份規則程式帶進前端）：秒數用 openingTimeline（和伺服器同一張表），骰型自己判斷。
import type { DealRecord } from "@/lib/mahjong/gameState";
import { isFlower, type Tile } from "@/lib/mahjong/tiles";
import { diceMs, flowerPhaseMs, type DiceKind } from "@/lib/mahjong/openingTimeline";
import type { DealTrace, FlowerSwap } from "./dealTrace";
import { timelineOf } from "./dealFrame";
import { diceKindOf } from "./diceScript";

/** 這一局的骰型：骰規沒開＝none（不播骰型演出）；判斷沿用預覽的 diceKindOf（和伺服器 diceRuleBonus 同一套，測試逐一比對過） */
export function openingDiceKind(dice: readonly number[] | undefined, ruleOn: boolean): DiceKind {
  return ruleOn && dice && dice.length === 3 ? diceKindOf(dice) : "none";
}

/** 伺服器送來的 deal 長得對不對（舊伺服器沒有、或格式不對＝不播動畫，照舊能玩） */
export function isDealRecord(x: unknown): x is DealRecord {
  const d = x as DealRecord | null;
  const tiles = (a: unknown) => Array.isArray(a) && a.every((t) => t && typeof (t as Tile).id === "number" && typeof (t as Tile).suit === "string");
  return !!d && tiles(d.order) && Array.isArray(d.flowerRounds) && d.flowerRounds.every((r) => r && tiles(r.flowers) && tiles(r.drawn));
}

const idKey = (ts: Tile[]) => ts.map((t) => t.id).sort((a, b) => a - b).join(",");

/**
 * 原始發牌 → 動畫要的 trace；對不上（張數、補花後和手牌不一樣）回 null＝不播。
 * hand：本人開局後的手牌（畫面上那一份）；drawnTileId：莊家摸牌格那張（見 useMahjong mj_deal_hand），閒家 null。
 * publicFlowers：開局公開的每家花（mj_game_start.players[].flowers）；別家有花＝那家至少補一輪（補幾輪看不到，見 estimatedRounds）。
 */
export function traceFromDeal(a: { deal: DealRecord; hand: Tile[]; drawnTileId: number | null; flowers: Tile[]; mySeat: number; dealerSeat: number; publicFlowers: Tile[][] }): DealTrace | null {
  const { deal, hand, mySeat, dealerSeat } = a;
  const isDealer = mySeat === dealerSeat;
  if (mySeat < 0 || mySeat > 3 || dealerSeat < 0 || dealerSeat > 3) return null;
  if (deal.order.length !== (isDealer ? 17 : 16) || hand.length !== deal.order.length) return null;
  if (isDealer && !hand.some((t) => t.id === a.drawnTileId)) return null;
  // 補花：每一輪的花換成同一輪補進來的牌（照伺服器給的順序配對），記下「第幾個位置換成哪張」（位置＝抓牌順序 0..16）
  const slots = [...deal.order];
  const rounds: FlowerSwap[][] = [];
  for (const r of deal.flowerRounds) {
    if (r.flowers.length === 0 || r.flowers.length !== r.drawn.length || !r.flowers.every(isFlower)) return null;
    const round: FlowerSwap[] = [];
    for (let j = 0; j < r.flowers.length; j++) {
      const slot = slots.findIndex((t) => t.id === r.flowers[j].id);
      if (slot < 0) return null;
      round.push({ slot, flower: r.flowers[j], repl: r.drawn[j] });
      slots[slot] = r.drawn[j];
    }
    rounds.push(round);
  }
  // 補完花的牌要和伺服器的手牌一樣、手上不能還有花；拿出來的花要和伺服器的花一樣
  if (slots.some(isFlower) || idKey(slots) !== idKey(hand)) return null;
  const myFlowers = deal.flowerRounds.flatMap((r) => r.flowers);
  if (idKey(myFlowers) !== idKey(a.flowers)) return null;
  const seats = [0, 1, 2, 3];
  const flowers = seats.map((s) => (s === mySeat ? myFlowers : a.publicFlowers[s] ?? []));
  return {
    dealerSeat,
    grabs: [0, 1, 2, 3].map((r) => seats.map((s) => (s === mySeat ? deal.order.slice(r * 4, r * 4 + 4) : []))),
    extra: deal.order[deal.order.length - 1],
    raw: seats.map((s) => (s === mySeat ? [...deal.order] : [])),
    // 別家：有花就當作補一輪（空的一輪，只用來算補花段的長度；別家的牌面不畫）
    flowerRounds: seats.map((s) => (s === mySeat ? rounds : flowers[s].length > 0 ? [[]] : [])),
    hands: seats.map((s) => (s === mySeat ? [...hand] : [])),
    flowers,
    drawnTileId: isDealer ? a.drawnTileId! : -1,
    wallRemaining: 0, // 動畫不用（看板張數由 dealFrame 自己算）
    flowerWin: false,
  };
}

/** 整段開局動畫多長（毫秒）：擲骰＋抓牌＋補花＋理牌，和伺服器 paceUntil 用的同一張表 */
export const openingTotalMs = (trace: DealTrace, kind: DiceKind) => diceMs(kind) + timelineOf(trace).end;

/** 補到又是花多一輪的時間（第二輪起；和伺服器 OPENING_FLOWER_EXTRA_MS 同一個數） */
const EXTRA_ROUND_MS = flowerPhaseMs(2) - flowerPhaseMs(1);

/**
 * 真牌局正在播的開局動畫（useMahjong 的 state.opening）。時間都是 performance.now：
 *   origin＝動畫第 0 毫秒、total＝動畫長度；until＝莊家最早能打牌的時間＝max(動畫播完, 伺服器 paceUntil)。
 *   ambiguous＝別家有花、自己補不到兩輪：別家補了幾輪看不到，補花段可能多 600ms，要等讀狀態的 paceUntil 校準（calibrateOpening）；
 *   還沒校準前 until 先保守多算 600ms，一定不會早於伺服器期限。
 */
export type MjOpening = { key: number; seat: number; trace: DealTrace; kind: DiceKind; values: [number, number, number]; origin: number; total: number; until: number; ambiguous: boolean;
  /** 已經用伺服器期限校準過（calibrateOpening）：不用再另外讀 state */
  calibrated?: boolean };

/** 莊家還不能打牌（動畫沒播完或伺服器期限沒到；useMahjong needsDiscard、discardTile 都看這個） */
export const openingActive = (op: MjOpening | null | undefined, now: number) => !!op && now < op.until;
/** 動畫本身還在播（疊層、藏手牌用；伺服器期限比動畫晚時，動畫播完就回一般牌桌，但還是擋打牌） */
export const openingPlaying = (op: MjOpening | null | undefined, now: number) => !!op && now < op.origin + op.total;

/**
 * 用伺服器的開局期限校準（useMahjong 開局時另外讀一次 state 的 paceUntil、serverNow）：
 *   leftMs＝伺服器說還要等多久（paceUntil − serverNow）、at＝收到回應的時間（performance.now）→ 伺服器期限＝at＋leftMs（網路延遲只會讓它更晚，不會提早）。
 *   ambiguous 時：期限比「補一輪」的動畫結束晚超過 300ms＝有人補了兩輪以上，補花段加長 600ms（補花段還沒開始才改動畫，已經開始就只延長擋的時間）。
 *   until＝max(動畫播完, 伺服器期限)。
 */
export function calibrateOpening(op: MjOpening, leftMs: number, at: number): MjOpening {
  const deadline = at + Math.max(0, leftMs);
  let { trace, total } = op;
  if (op.ambiguous && deadline > op.origin + op.total + EXTRA_ROUND_MS / 2 && at < op.origin + diceMs(op.kind) + timelineOf(op.trace).flowerStart) {
    trace = { ...trace, flowerRounds: trace.flowerRounds.map((r, s) => (s !== op.seat && r.length > 0 ? [[], []] : r)) };
    total = openingTotalMs(trace, op.kind);
  }
  return { ...op, trace, total, ambiguous: false, calibrated: true, until: Math.max(op.origin + total, deadline) };
}

/** 別家有花、自己補不到兩輪＝別家補了幾輪看不到（補花段可能多 600ms，見 MjOpening ambiguous） */
const roundsAmbiguous = (trace: DealTrace, mySeat: number) =>
  trace.flowerRounds[mySeat].length < 2 && trace.flowerRounds.some((r, s) => s !== mySeat && r.length > 0);

/**
 * 從狀態接回開局動畫（重新整理、斷線回來、觀戰；決策 334）：state／spectate/view 的 myDeal（剛發完牌、還沒人打牌時才有）＋ paceUntil − serverNow。
 *   leftMs＝伺服器說還要等多久、at＝收到回應的時間（performance.now）→ 期限＝at＋leftMs；莊家擋到期限（until）。
 *   origin：有收到這一局的 mj_game_start（觀戰者在場看開局）就給收到的時間，和本人同一個起點、同一套校準（calibrateOpening），每一格和本人一樣；
 *   沒給（重新整理、中途才進來）就由期限倒推（起點＝期限 − 動畫長度），第幾秒接上就從那一格播、播完正好到期限。
 *   別家補了幾輪看不到又沒有起點時補花段照一輪算：只影響動畫裡段落的位置，結束時間和擋的時間仍是伺服器期限。
 *   沒有 myDeal、期限已過（leftMs ≤ 0）、發牌對不上＝null（不播，直接顯示整理好的手牌）。測試：tests/_mj-opening-resume.ts。
 */
export function openingFromState(a: { key: number; deal: unknown; hand: Tile[]; drawnTileId: number | null; flowers: Tile[][]; mySeat: number; dealerSeat: number;
  dice?: [number, number, number]; ruleOn: boolean; leftMs: number; at: number; origin?: number }): MjOpening | null {
  if (!isDealRecord(a.deal) || !(a.leftMs > 0) || a.mySeat < 0) return null;
  const trace = traceFromDeal({ deal: a.deal, hand: a.hand, drawnTileId: a.mySeat === a.dealerSeat ? a.drawnTileId : null, flowers: a.flowers[a.mySeat] ?? [],
    mySeat: a.mySeat, dealerSeat: a.dealerSeat, publicFlowers: a.flowers });
  if (!trace) return null;
  const kind = openingDiceKind(a.dice, a.ruleOn), total = openingTotalMs(trace, kind), deadline = a.at + a.leftMs;
  const base = { key: a.key, seat: a.mySeat, trace, kind, values: a.dice ?? ([1, 2, 4] as [number, number, number]), total };
  // 起點要是這一局的：不晚於收到狀態、離期限不超過最長可能的動畫＋1.5 秒網路延遲；不像就當沒給
  const o = a.origin;
  if (o !== undefined && o <= a.at && deadline - o <= total + EXTRA_ROUND_MS + 1500)
    return calibrateOpening({ ...base, origin: o, until: deadline, ambiguous: roundsAmbiguous(trace, a.mySeat) }, a.leftMs, a.at);
  return { ...base, origin: deadline - total, until: deadline, ambiguous: false };
}

/** leftMs：mj_game_start 帶的 paceUntil − serverNow（老柯第二段起有；舊伺服器沒有＝之後另外讀 state 校準） */
type GameStartInfo = { dealerSeat: number; mySeat: number; dice?: [number, number, number]; flowers: Tile[][]; ruleOn: boolean; at: number; leftMs?: number };
type DealInfo = { deal: DealRecord; hand: Tile[]; drawnTileId: number | null; flowers: Tile[]; at: number };

/**
 * 同一局的「公開開局（mj_game_start）」和「本人發牌（mj_deal_hand）」兩個事件都到了才開始播（兩個頻道，先後不一定）；
 * 起點取比較早到的那個（比較接近伺服器開局的時間）。一局結束（mj_game_over）就 reset，上一局的不會配到下一局。
 */
export class OpeningSession {
  private gs: GameStartInfo | null = null;
  private dl: DealInfo | null = null;
  private seq = 0;
  reset() { this.gs = null; this.dl = null; }
  onGameStart(info: GameStartInfo): MjOpening | null { this.gs = info; return this.tryStart(); }
  onDeal(info: DealInfo): MjOpening | null { this.dl = info; return this.tryStart(); }
  private tryStart(): MjOpening | null {
    const g = this.gs, d = this.dl;
    if (!g || !d) return null;
    this.reset();
    const trace = traceFromDeal({ deal: d.deal, hand: d.hand, drawnTileId: d.drawnTileId, flowers: d.flowers, mySeat: g.mySeat, dealerSeat: g.dealerSeat, publicFlowers: g.flowers });
    if (!trace) return null;
    const kind = openingDiceKind(g.dice, g.ruleOn);
    const origin = Math.min(g.at, d.at), total = openingTotalMs(trace, kind);
    const ambiguous = roundsAmbiguous(trace, g.mySeat);
    const op: MjOpening = { key: ++this.seq, seat: g.mySeat, trace, kind, values: g.dice ?? [1, 2, 4], origin, total, until: origin + total + (ambiguous ? EXTRA_ROUND_MS : 0), ambiguous };
    // 開局事件帶了伺服器期限：直接對準（期限＝收到開局事件的時間＋剩下的等待時間）
    return typeof g.leftMs === "number" && g.leftMs > 0 ? calibrateOpening(op, g.leftMs, g.at) : op;
  }
}
