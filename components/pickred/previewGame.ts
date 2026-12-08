// 撿紅點試玩頁的單機牌局（不開房、不接 API）：在頁面裡直接呼叫老柯的規則引擎，電腦玩家替其他座位出牌。純函式，測試直接用。
//   畫面一律只拿「這個視角的 viewFor」和「送給這個視角的事件（to=all 或 to=自己）」，跟正式連線時一樣，不靠畫面藏牌。
import {
  answerRedeal, choose, cut, matchesIn, newHand, play, points, startHand,
  type ActionResult, type HandState, type MatchState, type PrEvent, type Seat,
} from "@/lib/pickred";

export const SEAT_NAMES = ["阿瑋", "小美", "大頭仔", "阿國師"];

/** 送給 seat 的事件（公開的＋只送他的） */
export const eventsFor = (events: readonly PrEvent[], seat: Seat): PrEvent[] => events.filter((e) => e.to === "all" || e.to === seat);

/** 這一步該誰動手（cut：莊家；redeal：還沒回覆、有資格的人（第一個）；play／choose：current）。沒有人要動就是 null */
export function actor(h: HandState): Seat | null {
  if (h.phase === "cut") return h.dealer;
  if (h.phase === "redeal" && h.redeal) {
    for (const p of [0, 1, 2, 3] as Seat[]) if (h.redeal.eligible[p] && !h.redeal.continued.includes(p)) return p;
    return null;
  }
  if (h.phase === "play" || h.phase === "choose") return h.current;
  return null;
}
/** 重洗階段還沒回覆的人（可能不只一個） */
export function redealWaiting(h: HandState): Seat[] {
  if (h.phase !== "redeal" || !h.redeal) return [];
  return ([0, 1, 2, 3] as Seat[]).filter((p) => h.redeal!.eligible[p] && !h.redeal!.continued.includes(p));
}

/** 電腦玩家：能吃就挑吃到最多分的那張（一樣多分挑點數大的牌出）；吃不到就出分數最低的。多張可吃一律帶 targetId */
export function botPlay(h: HandState, seat: Seat): { cardId: string; targetId?: string } {
  let best: { cardId: string; targetId?: string; v: number } | null = null;
  for (const c of h.hands[seat]) {
    const opts = matchesIn(c, h.sea);
    if (opts.length) {
      const t = [...opts].sort((a, b) => points(b) - points(a))[0];
      const v = 1000 + points(c) + points(t);
      if (!best || v > best.v) best = { cardId: c.id, targetId: opts.length > 1 ? t.id : undefined, v };
    } else {
      const v = -points(c);
      if (!best || v > best.v) best = { cardId: c.id, v };
    }
  }
  return { cardId: best!.cardId, targetId: best!.targetId };
}
export function botChoose(h: HandState): string {
  const opts = h.pending!.options.map((id) => h.sea.find((c) => c.id === id)!);
  return [...opts].sort((a, b) => points(b) - points(a))[0].id;
}

/** 試玩頁的「下一局發牌」：一般／我可以選重洗／海底強制重洗／我起手就能吃雙紅五 */
export type Rig = "none" | "offer" | "forced" | "red5";

/** 種子亂數（mulberry32） */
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

/** 找一副符合 rig 的牌：回傳開局 state 和要切的位置（試玩頁切牌時用這個位置，不管莊家點哪裡）。找不到就 null */
export function rigHand(m: MatchState, rig: Exclude<Rig, "none">, me: Seat, start = 1): { hand: HandState; cutIndex: number } | null {
  for (let seed = start; seed < start + 40000; seed++) {
    const h = newHand({ handNo: m.handNo, dealer: m.dealer, baseScore: m.settings.baseScore, double130: m.settings.double130, rng: seeded(seed) });
    const index = seed % 52;
    const r = cut(h, m.dealer, { batchId: h.batchId, index }, seeded(seed + 1));
    if (!r.ok) continue;
    const s = r.state;
    const forced = r.events.some((e) => e.type === "redeal");
    const ok =
      rig === "forced" ? forced :
      rig === "offer" ? !forced && s.phase === "redeal" && !!s.redeal?.eligible[me] :
      !forced && s.phase === "play" && s.hands[me].some((c) => c.id === "H5") && s.sea.some((c) => c.id === "D5") && !s.sea.some((c) => c.id === "S5" || c.id === "C5");
    if (ok) return { hand: h, cutIndex: index };
  }
  return null;
}

/** 開這一局：有 rig 就用找好的那副，不然照正式流程（密碼學安全亂數） */
export function beginHand(m: MatchState, rig: Rig, me: Seat): { hand: HandState; cutIndex: number | null } {
  if (rig !== "none") {
    const r = rigHand(m, rig, me);
    if (r) return r;
  }
  return { hand: startHand(m), cutIndex: null };
}

export type Act =
  | { kind: "cut"; index: number }
  | { kind: "redeal"; choice: "redeal" | "continue" }
  | { kind: "play"; cardId: string; targetId?: string }
  | { kind: "choose"; targetId: string };

export function apply(h: HandState, seat: Seat, a: Act): ActionResult {
  switch (a.kind) {
    case "cut": return cut(h, seat, { batchId: h.batchId, index: a.index });
    case "redeal": return answerRedeal(h, seat, { batchId: h.batchId, choice: a.choice });
    case "play": return play(h, seat, a);
    case "choose": return choose(h, seat, { targetId: a.targetId });
  }
}

/** 電腦玩家這一步要做什麼（cut：隨機位置；重洗：一律繼續） */
export function botAct(h: HandState, seat: Seat, rand: () => number = Math.random): Act | null {
  if (h.phase === "cut") return { kind: "cut", index: Math.floor(rand() * 52) };
  if (h.phase === "redeal") return { kind: "redeal", choice: "continue" };
  if (h.phase === "play") return { kind: "play", ...botPlay(h, seat) };
  if (h.phase === "choose") return { kind: "choose", targetId: botChoose(h) };
  return null;
}
