// 撿紅點測試共用：固定種子亂數、自己排好的牌局、隨機玩家（每一步都只做合法動作）。
import { parseCards, type Card } from "../../lib/pickred/cards";
import { answerRedeal, choose, cut, matchesIn, newHand, play, type HandState, type PrEvent, type Seat } from "../../lib/pickred";

/** 固定種子亂數（mulberry32），回傳 0 ≤ x < 1 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 直接排好一局、從 play 階段開始（測試用）。pile 依翻牌順序，最後一張當成切到的牌 */
export function layout(o: { dealer?: Seat; hands: string[]; sea: string; pile?: string; baseScore?: number; double130?: boolean; current?: Seat }): HandState {
  const dealer = o.dealer ?? 0;
  const s = newHand({ handNo: 1, dealer, baseScore: o.baseScore ?? 1, double130: o.double130 ?? false, rng: seeded(1) });
  const pile = parseCards(o.pile ?? "");
  s.deck = [];
  s.hands = o.hands.map(parseCards);
  s.sea = parseCards(o.sea);
  s.pile = pile;
  s.cutCard = pile.at(-1) ?? null;
  s.phase = "play";
  s.started = true;
  s.current = o.current ?? (((dealer + 1) % 4) as Seat);
  // 回合數照「已出幾張」推回去，讓 24 回合的結束判斷對得上
  s.turn = 24 - s.hands.reduce((n, h) => n + h.length, 0);
  return s;
}

export interface StepLog { state: HandState; events: PrEvent[]; action: string; seat: Seat }

/** 隨機玩家做一步合法動作。redealProb：有資格時選重洗的機率 */
export function randomStep(s: HandState, rng: () => number, redealProb = 0.2): StepLog {
  const pick = <T,>(xs: T[]) => xs[Math.floor(rng() * xs.length)];
  let r; let seat: Seat; let action: string;
  if (s.phase === "cut") {
    seat = s.dealer; action = "cut";
    r = cut(s, seat, { batchId: s.batchId, index: Math.floor(rng() * 52) }, rng);
  } else if (s.phase === "redeal") {
    seat = ([0, 1, 2, 3] as Seat[]).find((p) => s.redeal!.eligible[p] && !s.redeal!.continued.includes(p))!;
    action = rng() < redealProb ? "redeal" : "continue";
    r = answerRedeal(s, seat, { batchId: s.batchId, choice: action }, rng);
  } else if (s.phase === "play") {
    seat = s.current; action = "play";
    const card: Card = pick(s.hands[seat]);
    const opts = matchesIn(card, s.sea);
    // 多張可吃時，一半直接帶 targetId、一半不帶（進 choose）
    const targetId = opts.length >= 2 && rng() < 0.5 ? pick(opts).id : undefined;
    r = play(s, seat, { cardId: card.id, targetId });
  } else if (s.phase === "choose") {
    seat = s.current; action = "choose";
    r = choose(s, seat, { targetId: pick(s.pending!.options) });
  } else throw new Error(`randomStep：${s.phase} 不能再動`);
  if (!r.ok) throw new Error(`randomStep：${action} 被擋（${r.error}）`);
  return { state: r.state, events: r.events, action, seat };
}

/** 從 s 一路隨機打到 settled／anomaly；每一步呼叫 onStep */
export function playOut(s: HandState, rng: () => number, onStep?: (l: StepLog, before: HandState) => void, redealProb = 0.2): HandState {
  let cur = s;
  for (let guard = 0; guard < 10_000; guard++) {
    if (cur.phase === "settled" || cur.phase === "anomaly") return cur;
    const l = randomStep(cur, rng, redealProb);
    onStep?.(l, cur);
    cur = l.state;
  }
  throw new Error("playOut：步數超過上限");
}

/**
 * 排一副「切在最後一張」就會發出指定牌的牌（測試重洗條件用）：hands／sea 指定的牌放到對應位置，其餘用種子亂數補；
 * 補出來的牌如果讓沒指定的座位意外符合重洗資格、或海底意外強制重洗，就換種子重補（ok 決定能不能收）。
 * 回傳 cut 階段的 HandState；用 cut(s, dealer, { batchId: s.batchId, index: 51 }) 切就會照排好的發。
 */
export function stackedHand(o: { dealer: Seat; hands: Partial<Record<Seat, string>>; sea?: string; cutCard?: string; ok: (s: HandState) => boolean }): HandState {
  const fixedHands = ([0, 1, 2, 3] as Seat[]).map((p) => parseCards(o.hands[p] ?? ""));
  const fixedSea = parseCards(o.sea ?? "");
  const fixedCut = o.cutCard ? parseCards(o.cutCard) : [];
  const used = new Set([...fixedHands.flat(), ...fixedSea, ...fixedCut].map((c) => c.id));
  if (used.size !== fixedHands.flat().length + fixedSea.length + fixedCut.length) throw new Error("stackedHand：指定的牌重複");
  for (let seed = 1; seed < 5000; seed++) {
    const base = newHand({ handNo: 1, dealer: o.dealer, baseScore: 1, double130: false, rng: seeded(seed) });
    const rest = base.deck.filter((c) => !used.has(c.id));
    const take = (n: number, fixed: Card[]) => [...fixed, ...rest.splice(0, n - fixed.length)];
    const hands = fixedHands.map((h) => take(6, h));
    const sea = take(4, fixedSea);
    const cutCard = fixedCut[0] ?? rest.pop()!;
    const pile = [...rest, cutCard];
    const deck: Card[] = [];
    for (let k = 0; k < 24; k++) deck.push(hands[(o.dealer + 1 + k) % 4][Math.floor(k / 4)]);
    deck.push(...sea, ...pile);
    const s = { ...base, deck };
    const r = cut(s, o.dealer, { batchId: s.batchId, index: 51 });
    if (r.ok && o.ok(r.state)) return s;
  }
  throw new Error("stackedHand：找不到符合條件的補牌");
}
