// 換三張的規則狀態（決策 334／336，規則定案檔＋小宜規格 v2 第 5 節）：純函式，預覽頁和測試共用；之後伺服器可照同一套。
//   選三張：每家放 3 張蓋著在面前（三個位置固定，被拿走不補位）
//   輪流拿：莊家 → 下家 → 對家 → 上家，每人從另外三家各拿一張；最後一家剛好每家剩一張
//   第一輪換完莊家決定要不要再換（最多兩輪）；換牌期間手牌照萬筒條字排好，莊家第 17 張也併在裡面
import { sortTiles, type Tile } from "@/lib/mahjong/tiles";

export type SwapPhase = "pick" | "take" | "decide" | "end";
export type Pile = (Tile | null)[]; // 3 個位置；null＝被拿走
export type SwapState = {
  round: 1 | 2;
  phase: SwapPhase;
  dealer: number;
  hands: Tile[][];
  piles: (Pile | null)[]; // null＝還沒放
  takerIdx: number; // 照莊家起算第幾家在拿（0..3）
  took: number[]; // 目前在拿的人已經從哪幾家拿過
};

export const takeOrder = (dealer: number) => [0, 1, 2, 3].map((k) => (dealer + k) % 4);
export const takerOf = (s: SwapState) => takeOrder(s.dealer)[s.takerIdx];
export const isLastTaker = (s: SwapState) => s.takerIdx === 3;

export function initSwap(hands: Tile[][], dealer: number): SwapState {
  return { round: 1, phase: "pick", dealer, hands: hands.map((h) => sortTiles(h)), piles: [null, null, null, null], takerIdx: 0, took: [] };
}

/** 放三張（按「蓋牌」或時間到隨機）：四家都放好就進輪流拿 */
export function place(s: SwapState, seat: number, ids: number[]): SwapState {
  if (s.phase !== "pick" || s.piles[seat] || ids.length !== 3 || new Set(ids).size !== 3) throw new Error("place：不能放");
  const tiles = ids.map((id) => s.hands[seat].find((t) => t.id === id));
  if (tiles.some((t) => !t)) throw new Error("place：手上沒有這張");
  const hands = s.hands.map((h, i) => (i === seat ? h.filter((t) => !ids.includes(t.id)) : h));
  const piles = s.piles.map((p, i) => (i === seat ? (tiles as Tile[]) : p));
  const all = piles.every(Boolean);
  return { ...s, hands, piles, phase: all ? "take" : "pick", takerIdx: 0, took: [] };
}

/** 從 from 那家第 slot 個位置拿一張；拿滿三家換下一個人；最後一家拿完＝第一輪進莊家決定、第二輪結束 */
export function take(s: SwapState, taker: number, from: number, slot: number): SwapState {
  if (s.phase !== "take" || taker !== takerOf(s) || from === taker || s.took.includes(from)) throw new Error("take：不能拿");
  const tile = s.piles[from]?.[slot];
  if (!tile) throw new Error("take：這個位置沒有牌");
  const piles = s.piles.map((p, i) => (i === from ? p!.map((t, j) => (j === slot ? null : t)) : p));
  const hands = s.hands.map((h, i) => (i === taker ? sortTiles([...h, tile]) : h));
  const took = [...s.took, from];
  if (took.length < 3) return { ...s, piles, hands, took };
  if (s.takerIdx < 3) return { ...s, piles, hands, took: [], takerIdx: s.takerIdx + 1 };
  return { ...s, piles, hands, took: [], phase: s.round === 1 ? "decide" : "end" };
}

/** 莊家決定：再換一次＝第二輪從選三張開始；不換＝結束 */
export function decide(s: SwapState, again: boolean): SwapState {
  if (s.phase !== "decide") throw new Error("decide：不是決定的時候");
  if (!again) return { ...s, phase: "end" };
  return { ...s, round: 2, phase: "pick", piles: [null, null, null, null], takerIdx: 0, took: [] };
}

/** 目前在拿的人還能從哪幾個位置拿：[from, slot] */
export function takeable(s: SwapState): [number, number][] {
  if (s.phase !== "take") return [];
  const me = takerOf(s);
  return s.piles.flatMap((p, from) => (from === me || s.took.includes(from) || !p ? [] : p.flatMap((t, slot) => (t ? [[from, slot] as [number, number]] : []))));
}

/** 隨機挑 n 張（時間到補滿用；rng 0 ≤ x < 1） */
export function randomIds(hand: Tile[], n: number, rng: () => number, keep: number[] = []): number[] {
  const pool = hand.map((t) => t.id).filter((id) => !keep.includes(id));
  const out = [...keep];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  return out;
}

/** 這一家還沒拿過的每一家各隨機挑一個位置（時間到、電腦、最後一家用） */
export function randomTakes(s: SwapState, rng: () => number): [number, number][] {
  const opts = takeable(s), out: [number, number][] = [];
  for (const from of [...new Set(opts.map(([f]) => f))]) {
    const slots = opts.filter(([f]) => f === from);
    out.push(slots[Math.floor(rng() * slots.length)]);
  }
  return out;
}

/** 換完之後莊家的摸牌格：和開局一樣取排好後的最後一張 */
export const dealerDrawnId = (s: SwapState) => s.hands[s.dealer][s.hands[s.dealer].length - 1].id;
