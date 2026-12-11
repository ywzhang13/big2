// 撿紅點牌桌「畫面上現在長怎樣」：動畫一步一步改這份資料，牌桌照它畫（PrTable）。
//   資料來源只有兩個：這個視角的 viewFor（PrView），和送給這個視角的事件；不碰 HandState。
import { matchesIn, points, type Card, type PrView, type Seat } from "@/lib/pickred";
import { flipPose, seaSync, type Orient, type Pose, type SeaSlots } from "./layout";

/** 正在飛／停在半路的牌（出牌、翻牌、配對、收牌、切到的牌）。at 照橫直式算位置；card 是 null＝只畫牌背（發牌時飛去他家的牌） */
export interface Float { card: Card | null; at: (o: Orient) => Pose; z: number; gold?: boolean; flash?: boolean }

export interface Disp {
  me: Seat;
  dealer: Seat;
  current: Seat | null;      // 名牌金框（輪到誰）
  hand: Card[];
  handCounts: number[];      // 他家手牌張數（畫牌背）
  sea: SeaSlots;             // 海底：固定位置，null＝空位
  floats: Record<string, Float>;
  pileCount: number;
  scores: number[];          // 看板：這一局吃到幾分
  capCounts: number[];       // 得分區：吃到幾張
  boardOn: boolean;          // 看板四邊分數、張數圓牌（發完牌才淡入）
  cutTip: Card | null;       // 莊家的底牌小牌（只有莊家的 view 才有）
  // 選吃哪張
  lift: string | null;       // 浮起來的手牌（打手牌、多張可吃時）
  cand: string[] | null;     // 可以吃的海底牌
  glow: string[] | null;     // 翻牌可以吃：那幾張海底牌柔光呼吸（只是提示，不能點；決策 34）
  gains: Record<string, number>; // 可以吃的牌：吃了這一對總共幾分
  handDim: boolean;          // 翻牌多張可吃：手牌整排壓暗（不能改）
  handTap: boolean;          // 手牌可以點
}

/** 手牌排序（決策 19）：A、2、3…J、Q、K；同點數照黑桃、紅心、方塊、梅花（同十三支的顯示順序） */
const SUIT_ORDER = "SHDC";
export const sortHand = (cards: readonly Card[]): Card[] =>
  [...cards].sort((a, b) => ((a.rank === 14 ? 1 : a.rank) - (b.rank === 14 ? 1 : b.rank)) || SUIT_ORDER.indexOf(a.suit) - SUIT_ORDER.indexOf(b.suit));

export const emptyDisp = (me: Seat, dealer: Seat): Disp => ({
  me, dealer, current: null, hand: [], handCounts: [0, 0, 0, 0], sea: [], floats: {}, pileCount: 52, scores: [0, 0, 0, 0], capCounts: [0, 0, 0, 0],
  boardOn: false, cutTip: null, lift: null, cand: null, glow: null, gains: {}, handDim: false, handTap: false,
});

/** 照 view 重新對齊（一批事件播完之後）：海底留在原本的位置，選吃哪張的狀態照 view 的 pending 算 */
export function dispFromView(v: PrView, prev: Disp | null, human: boolean): Disp {
  const d: Disp = {
    ...emptyDisp(v.me, v.dealer),
    current: v.phase === "play" || v.phase === "choose" ? v.current : null,
    hand: sortHand(v.hand),
    handCounts: v.handCounts,
    sea: seaSync(prev && prev.me === v.me ? prev.sea : [], v.sea),
    pileCount: v.pileCount,
    scores: v.scores,
    capCounts: v.captured.map((c) => c.length),
    boardOn: v.phase !== "cut",
    cutTip: v.cutCard,
  };
  if (v.phase === "cut") { d.pileCount = 52; d.boardOn = false; }
  if (v.pending) {
    const card = v.pending.card;
    d.floats[card.id] = { card, at: flipPose, z: 30, gold: true };
    d.handDim = v.pending.source === "flip";
    if (human && v.current === v.me) {
      d.cand = v.pending.options;
      d.gains = Object.fromEntries(v.pending.options.map((id) => [id, points(card) + points(v.sea.find((c) => c.id === id)!)]));
    } else if (v.pending.source === "flip") d.glow = v.pending.options; // 別人翻牌、等他選：可吃的牌發光
  }
  d.handTap = human && v.phase === "play" && v.current === v.me;
  return d;
}

/** 輪到自己出牌時「海底有牌可以吃」的手牌（老闆決策 120：這幾張加金框，吃不到的不加）。
 *  只在 handTap（真人、出牌階段、輪到自己）；已經浮起一張（多張可吃、等選海底）時不標，免得和浮起那張的金框搶 */
export function eatableHand(d: Disp): string[] {
  if (!d.handTap || d.lift) return [];
  const sea = d.sea.filter((c): c is Card => !!c);
  return d.hand.filter((c) => matchesIn(c, sea).length > 0).map((c) => c.id);
}

/** 點了一張手牌：多張可吃 → 浮起來、海底可吃的加金框（回傳新 disp）；0／1 張可吃 → null（直接出） */
export function liftCard(d: Disp, card: Card): Disp | null {
  const sea = d.sea.filter((c): c is Card => !!c);
  const opts = matchesIn(card, sea);
  if (opts.length < 2) return null;
  return { ...d, lift: card.id, cand: opts.map((c) => c.id), gains: Object.fromEntries(opts.map((c) => [c.id, points(card) + points(c)])) };
}

/** 吃到的牌兩張一組（引擎照「打出的牌、被吃的牌」成對放進 captured）；有分的組在前（分數高的先），沒分的在後 */
export function captureGroups(cards: readonly Card[]): { scored: Card[][]; blank: Card[][] } {
  const groups: Card[][] = [];
  for (let i = 0; i + 1 < cards.length; i += 2) groups.push([cards[i], cards[i + 1]]);
  const pts = (g: Card[]) => points(g[0]) + points(g[1]);
  return { scored: groups.filter((g) => pts(g) > 0).sort((a, b) => pts(b) - pts(a)), blank: groups.filter((g) => pts(g) === 0) };
}
