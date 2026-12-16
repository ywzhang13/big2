// 十三支牌型判斷與比較（規則書 3.1～3.3、2.4 倒水）。
// 每一道算成 { cat 牌型代號, keys 比較序 }；比較時先比牌型大小（CAT_RANK），再逐項比比較序，長度不同（頭道對中道）只比到短的那邊。
// 牌型判斷有兩套規則（老闆 2026-11-19 定案 v4，見 score.ts ScoreRule）：
//   { lucky }  v4 新開的房：lucky＝這一局彩金牌的點數（65 張發完剩下的那 1 張；沒有＝null）。
//              五張全是黑桃的同花順是「黑桃同花順」（12）；其他花色是「非黑桃同花順」（10）；
//              三張、葫蘆的三張、鐵支的四張是彩金點數 → 彩金三條（13，頭墩叫彩金衝三）、彩金葫蘆（14）、彩金鐵支（15）
//   "legacy"   上線前開的房（scoreRule v1、jia）：沒有黑桃同花順、沒有彩金牌型
// 沒指定規則＝v4、沒有彩金牌。代號不重新編號：存下來的舊局結果代號意思不變，比大小一律看 CAT_RANK
// 鬼牌（鬼牌模式，老闆 2026-12-10 決策 85）：可當任何點數、任何花色（可以和手上的牌重複），每一道各自算成最大的牌型。
//   五張同點有用到鬼＝鬼五龍（16，比五龍小一階、比非黑桃同花順大）；頭墩三張都是鬼＝鬼衝三（17，最大的衝三）；
//   其他牌型有沒有用鬼都一樣大。手上沒有鬼牌時，判斷和原本完全一樣
import type { Card } from "../cards/deck";

/** 牌型等級（五張、三張共用；三張只會有 13 彩金三條、3 三條、1 一對、0 烏龍） */
export const CAT = {
  LUCKY_FOUR: 15,      // 彩金鐵支（v4；四張都是彩金點數）
  LUCKY_FULL_HOUSE: 14, // 彩金葫蘆（v4；三張那組是彩金點數）
  LUCKY_THREE: 13,     // 彩金三條（v4；三張是彩金點數；頭墩叫彩金衝三）
  SPADE_STRAIGHT_FLUSH: 12, // 黑桃同花順（v4 才有）
  FIVE_KIND: 11,       // 五龍（五條）
  STRAIGHT_FLUSH: 10,  // 同花順
  FOUR_KIND: 9,        // 鐵支
  FULL_HOUSE: 8,       // 葫蘆
  FLUSH_TWO_PAIR: 7,   // 同花兩對（只會發生在黑桃）
  FLUSH_PAIR: 6,       // 同花一對（呸同）
  FLUSH: 5,            // 同花
  STRAIGHT: 4,         // 順子
  THREE_KIND: 3,       // 三條
  TWO_PAIR: 2,         // 兩對
  PAIR: 1,             // 一對
  HIGH: 0,             // 烏龍（散牌）
} as const;
/** 鬼牌模式才有的牌型（不放進 CAT：彩金房的牌型表、規則頁不會多出來） */
export const GHOST_CAT = {
  GHOST_FIVE: 16,  // 鬼五龍：五張同點、有用到鬼
  GHOST_THREE: 17, // 鬼衝三：頭墩三張都是鬼
} as const;
export type Category = (typeof CAT)[keyof typeof CAT] | (typeof GHOST_CAT)[keyof typeof GHOST_CAT];

export const CAT_NAME: Record<number, string> = {
  17: "鬼衝三", 16: "鬼五龍", 15: "彩金鐵支", 14: "彩金葫蘆", 13: "彩金三條", 12: "黑桃同花順", 11: "五龍", 10: "同花順", 9: "鐵支", 8: "葫蘆", 7: "同花兩對", 6: "同花一對",
  5: "同花", 4: "順子", 3: "三條", 2: "兩對", 1: "一對", 0: "烏龍",
};

/**
 * 牌型大小（v4）：五龍 > 彩金鐵支 > 非黑桃同花順 > 黑桃同花順 > 鐵支 > 彩金葫蘆 > 葫蘆 > … > 彩金三條 > 三條 > …
 * 表上沒有的照代號；同一種牌型裡彩金最大（彩金 5 的三條贏 6 的三條）
 * 鬼牌模式：五龍 > 鬼五龍(16) > 非黑桃同花順 > …；鬼衝三(17) > 三條（彩金和鬼牌不會在同一房出現）
 */
export const CAT_RANK: Record<number, number> = { 17: 3.7, 16: 10.9, 15: 10.5, 12: 9.5, 14: 8.2, 13: 3.5 };
const rankOf = (cat: number) => CAT_RANK[cat] ?? cat;

/** 牌型判斷規則：{ lucky }＝v4 的房（lucky＝彩金點數，沒有＝null）；"legacy"＝上線前開的房（v1、jia） */
export type HandRule = "legacy" | { lucky: number | null };
export const V4_NO_LUCKY: HandRule = { lucky: null };
const luckyOf = (rule: HandRule) => (rule === "legacy" ? null : rule.lucky);

export interface HandValue {
  cat: Category;
  keys: number[]; // 比較序，大的在前
}

/** 依「張數多的先、同張數點數大的先」排出每組點數，例如葫蘆 [三條點數, 對子點數]、兩對 [大對, 小對, 踢腳] */
function groups(cards: Card[]): { rank: number; n: number }[] {
  const m = new Map<number, number>();
  for (const c of cards) m.set(c.rank, (m.get(c.rank) ?? 0) + 1);
  return [...m].map(([rank, n]) => ({ rank, n })).sort((a, b) => b.n - a.n || b.rank - a.rank);
}

const ghostCount = (cards: Card[]) => { let n = 0; for (const c of cards) if (c.ghost) n++; return n; };

// 鬼牌的牌型：鬼牌點數的每一種組合都試，取最大。花色一律跟第一張真牌一樣——真牌同花色就湊得成同花（同花只會更大），
// 不同花色本來就湊不成同花，鬼的花色沒有影響。結果只跟「鬼幾張、真牌點數、真牌是不是同花色（黑桃／其他）、規則」有關，記起來重複用
const ghostMemo = new Map<string, HandValue>();
function evalWithGhosts(cards: Card[], ghosts: number, rule: HandRule): HandValue {
  if (cards.length === 3 && ghosts === 3) return { cat: GHOST_CAT.GHOST_THREE, keys: [] };
  const real = cards.filter((c) => !c.ghost);
  const suit = real[0].suit;
  const oneSuit = real.every((c) => c.suit === suit);
  const key = `${cards.length}|${ghosts}|${oneSuit ? (suit === "S" ? "S" : "X") : "M"}|${rule === "legacy" ? "L" : rule.lucky}|${real.map((c) => c.rank).sort((a, b) => a - b).join(",")}`;
  const hit = ghostMemo.get(key);
  if (hit) return hit;
  let best: HandValue | null = null;
  const hand = [...real];
  const rec = (from: number) => {
    if (hand.length === cards.length) {
      const v = cards.length === 5 ? evalFive(hand, rule) : evalThree(hand, rule);
      if (!best || compareValue(v, best) > 0) best = v;
      return;
    }
    for (let r = from; r <= 14; r++) { hand.push({ id: "", suit, rank: r, deck: 1 }); rec(r); hand.pop(); }
  };
  rec(2);
  const v: HandValue = best!.cat === CAT.FIVE_KIND ? { cat: GHOST_CAT.GHOST_FIVE, keys: best!.keys } : best!;
  ghostMemo.set(key, v);
  return v;
}

/** 五張牌的牌型 */
export function evalFive(cards: Card[], rule: HandRule = V4_NO_LUCKY): HandValue {
  if (cards.length !== 5) throw new Error("中道、尾道要 5 張");
  const ghosts = ghostCount(cards);
  if (ghosts) return evalWithGhosts(cards, ghosts, rule);
  const g = groups(cards);
  const keys = g.map((x) => x.rank);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  let straightTop = 0;
  if (g.length === 5) {
    const r = keys; // 5 種點數，由大到小
    if (r[0] - r[4] === 4) straightTop = r[0];
    else if (r[0] === 14 && r[1] === 5 && r[4] === 2) straightTop = 5; // A-2-3-4-5，頂張算 5
  }
  if (g[0].n === 5) return { cat: CAT.FIVE_KIND, keys };
  const lucky = luckyOf(rule) !== null && g[0].rank === luckyOf(rule);
  if (flush && straightTop) return { cat: rule !== "legacy" && cards[0].suit === "S" ? CAT.SPADE_STRAIGHT_FLUSH : CAT.STRAIGHT_FLUSH, keys: [straightTop] };
  if (g[0].n === 4) return { cat: lucky ? CAT.LUCKY_FOUR : CAT.FOUR_KIND, keys };
  if (g[0].n === 3 && g[1].n === 2) return { cat: lucky ? CAT.LUCKY_FULL_HOUSE : CAT.FULL_HOUSE, keys };
  if (flush && g[0].n === 2 && g[1].n === 2) return { cat: CAT.FLUSH_TWO_PAIR, keys };
  if (flush && g[0].n === 2) return { cat: CAT.FLUSH_PAIR, keys };
  if (flush) return { cat: CAT.FLUSH, keys };
  if (straightTop) return { cat: CAT.STRAIGHT, keys: [straightTop] };
  if (g[0].n === 3) return { cat: lucky ? CAT.LUCKY_THREE : CAT.THREE_KIND, keys };
  if (g[0].n === 2 && g[1].n === 2) return { cat: CAT.TWO_PAIR, keys };
  if (g[0].n === 2) return { cat: CAT.PAIR, keys };
  return { cat: CAT.HIGH, keys };
}

/** 頭道三張：只有（彩金）三條、一對、烏龍（三張的順子、同花不算）；鬼牌模式另有鬼衝三 */
export function evalThree(cards: Card[], rule: HandRule = V4_NO_LUCKY): HandValue {
  if (cards.length !== 3) throw new Error("頭道要 3 張");
  const ghosts = ghostCount(cards);
  if (ghosts) return evalWithGhosts(cards, ghosts, rule);
  const g = groups(cards);
  const keys = g.map((x) => x.rank);
  if (g[0].n === 3) return { cat: luckyOf(rule) !== null && g[0].rank === luckyOf(rule) ? CAT.LUCKY_THREE : CAT.THREE_KIND, keys };
  if (g[0].n === 2) return { cat: CAT.PAIR, keys };
  return { cat: CAT.HIGH, keys };
}

export const evalRow = (cards: Card[], rule: HandRule = V4_NO_LUCKY) => (cards.length === 3 ? evalThree(cards, rule) : evalFive(cards, rule));

/** a 比 b 大回正數、小回負數、一樣大回 0。先比等級，再逐項比比較序，只比到較短的那邊（頭道對中道用） */
export function compareValue(a: HandValue, b: HandValue): number {
  if (a.cat !== b.cat) return rankOf(a.cat) - rankOf(b.cat);
  const n = Math.min(a.keys.length, b.keys.length);
  for (let i = 0; i < n; i++) if (a.keys[i] !== b.keys[i]) return a.keys[i] - b.keys[i];
  return 0;
}
