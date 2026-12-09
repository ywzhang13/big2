// 撿紅點的牌：標準 52 張（不含鬼牌）。規格〈撿紅點-四人制遊戲規則 v3〉第 1、4、5 節。純函式，前後端都能用。
//
// 牌的格式跟十三支一樣（rank 2～14，14＝A），畫面可以直接用十三支的 cardSrc 取圖。
// 配對時 A 算 1（pairValue），計分另外查 points，兩者不同：例如紅 9 配對算 9、計分算 10。

import { shuffle as shuffleAny } from "../thirteen/cards";

export type Suit = "S" | "H" | "D" | "C"; // 黑桃、紅心、方塊、梅花
export interface Card {
  id: string;   // 花色＋點數字母，例如 "HA"（紅心 A）、"ST"（黑桃 10）、"C9"
  suit: Suit;
  rank: number; // 2～14（11=J、12=Q、13=K、14=A）
}

export const RANK_CHARS = "23456789TJQKA";
const SUITS: Suit[] = ["S", "H", "D", "C"];

export function makeCard(suit: Suit, rank: number): Card {
  return { id: `${suit}${RANK_CHARS[rank - 2]}`, suit, rank };
}

/** 52 張：四種花色 × 2～A */
export function buildDeck(): Card[] {
  const out: Card[] = [];
  for (const suit of SUITS) for (let r = 2; r <= 14; r++) out.push(makeCard(suit, r));
  return out;
}

/** 洗好的 52 張。正式流程不要傳 rng（預設用密碼學安全亂數）；rng 只給測試固定種子 */
export function shuffledDeck(rng?: () => number): Card[] {
  return shuffleAny(buildDeck(), rng);
}

/** "HA" → 紅心 A；測試和除錯用。格式錯就丟錯 */
export function parseCard(id: string): Card {
  const suit = id[0] as Suit;
  const rank = RANK_CHARS.indexOf(id[1]) + 2;
  if (!SUITS.includes(suit) || rank < 2 || id.length !== 2) throw new Error(`看不懂的牌：${id}`);
  return makeCard(suit, rank);
}
export const parseCards = (s: string): Card[] => s.trim().split(/\s+/).filter(Boolean).map(parseCard);

/** 配對用的點數：A＝1，2～10 照牌面，J＝11、Q＝12、K＝13 */
export const pairValue = (c: Card): number => (c.rank === 14 ? 1 : c.rank);

/** 能不能配對（花色不限）：A～9 兩張合 10；10、J、Q、K 要同點數 */
export function canPair(a: Card, b: Card): boolean {
  const x = pairValue(a), y = pairValue(b);
  if (x >= 10 || y >= 10) return x === y;
  return x + y === 10;
}

/** 牌面分數（規格第 5 節）：A 紅 20、黑桃 30、梅花 40；紅 2～8 照點數；紅 9～K 都是 10；黑色 2～K 都是 0。全副合計 280 */
export function points(c: Card): number {
  if (c.rank === 14) return c.suit === "S" ? 30 : c.suit === "C" ? 40 : 20;
  if (c.suit === "S" || c.suit === "C") return 0;
  return c.rank >= 9 ? 10 : c.rank;
}

export const sumPoints = (cards: readonly Card[]): number => cards.reduce((n, c) => n + points(c), 0);

/** 雙紅五（老闆決策 75）：同一次吃牌裡 ♥5、♦5 互吃才算；同一家分兩次拿到兩張紅 5 不算 */
export const isRedFivePair = (a: Card, b: Card): boolean => (a.id === "H5" && b.id === "D5") || (a.id === "D5" && b.id === "H5");

/** 海底裡能被 card 配對吃掉的牌 */
export const matchesIn = (card: Card, sea: readonly Card[]): Card[] => sea.filter((s) => canPair(card, s));
