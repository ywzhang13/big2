// 大老二牌桌版面（小宜〈大老二換牌面桌面〉2026-12-13 乙版橫拿，老闆決策 127）。純資料＋純函式，畫面和測試共用。
//   座標原點是舞台左上角，單位 px：以橫拿 844×390 為基準，整個舞台等比縮放、置中（Big2Table 的 useFitStage）。
//   圖上左右各 47 是 iPhone 的安全區，裡面不放東西，所以舞台本身鋪滿畫面、不用再縮進安全區。
//   座位照原本：下一家（座位 +1）在右、+2 對家、+3 在左。
import { getCardRank, getCardSuit } from "@/lib/card";
import { makeCard } from "@/lib/thirteen";
import { cardSrc } from "@/components/thirteen/cardArt";

export const STAGE_W = 844, STAGE_H = 390;
/** 左右安全區以內能放東西的寬度（47～797） */
const SAFE_W = 750;

export interface Insets { l: number; r: number }
/** 舞台倍數和左上角位置：等比放到最大；安全區比 47 寬的手機再縮一點，左右兩邊的按鈕和名牌才不會進瀏海 */
export function fitStage(w: number, h: number, sa: Insets): { s: number; x: number; y: number } {
  const s = Math.min(w / STAGE_W, h / STAGE_H, (w - 2 * Math.max(sa.l, sa.r)) / SAFE_W);
  return { s, x: (w - STAGE_W * s) / 2, y: (h - STAGE_H * s) / 2 };
}

/** 手牌：64×90，13 張每張露出 46（64～680）；張數變少時露出多一點（最多 56），盡量在牌桌正中間，不碰右邊的按鈕 */
export const HAND = { w: 64, h: 90, y: 276, left: 64, right: 680, maxStep: 56, lift: 14 };
export function handXs(n: number): number[] {
  const span = HAND.right - HAND.left - HAND.w;
  const step = n > 1 ? Math.min(HAND.maxStep, span / (n - 1)) : 0;
  const total = step * (n - 1) + HAND.w;
  const x0 = Math.min(STAGE_W / 2 - total / 2, HAND.right - total);
  return Array.from({ length: n }, (_, i) => x0 + i * step);
}

/** 四家名牌（共用 GamePlate，88×44）的左上角；t 對家、l 左家、r 右家、b 自己（小宜〈共用名牌與三家牌背〉第 2 節） */
export const PLATE = { t: { left: 378, top: 6 }, l: { left: 53, top: 80 }, r: { left: 709, top: 80 }, b: { left: 64, top: 212 } } as const;

/** 三家手牌的牌背：24×34、每張錯開 12。張數變少時往固定的那一端收：對家、左家固定左緣（left），右家固定右緣（right 797） */
export const BACK = { w: 24, h: 34, step: 12 };
export const BACKS = { t: { top: 11, left: 474 }, l: { top: 130, left: 53 }, r: { top: 130, right: 797 } } as const;
export type BackSide = keyof typeof BACKS;
const backsW = (n: number) => (n > 0 ? BACK.w + BACK.step * (n - 1) : 0);
/** n 張牌背各自的左緣，由左到右 */
export function backXs(side: BackSide, n: number): number[] {
  const at = BACKS[side], x0 = "left" in at ? at.left : at.right - backsW(n);
  return Array.from({ length: n }, (_, i) => x0 + BACK.step * i);
}
/** 張數小數字：貼在牌背會變動的那一端外面，間距 4、垂直置中（右家從舞台右緣算） */
export function countPos(side: BackSide, n: number): { top: number; left: number } | { top: number; right: number } {
  const at = BACKS[side], top = at.top + 8;
  return "left" in at ? { top, left: at.left + backsW(n) + 4 } : { top, right: STAGE_W - at.right + backsW(n) + 4 };
}

const RANK: Record<string, number> = { J: 11, Q: 12, K: 13, A: 14 };
/** 大老二的牌（"3C"、"10H"）→ 十三支的牌面圖（手機小圖、桌機原圖由 cardSrc 決定） */
export function big2CardSrc(card: string): string {
  const r = getCardRank(card);
  return cardSrc(makeCard(getCardSuit(card) as "S" | "H" | "D" | "C", RANK[r] ?? Number(r), 1));
}

const SUIT_NAME: Record<string, string> = { S: "黑桃", H: "紅心", D: "方塊", C: "梅花" };
export const cardName = (card: string) => `${SUIT_NAME[getCardSuit(card)]} ${getCardRank(card)}`;

export const COMBO_NAMES: Record<string, string> = {
  single: "單張", pair: "對子", straight: "順子", fullHouse: "葫蘆", fourOfAKind: "鐵支", straightFlush: "同花順",
};
