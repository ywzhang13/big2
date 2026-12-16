// 大老二牌桌版面（小宜〈大老二換牌面桌面〉2026-12-13 乙版橫拿，老闆決策 127）。純資料＋純函式，畫面和測試共用。
//   座標原點是舞台左上角，單位 px：以橫拿 844×390 為基準，整個舞台等比縮放、置中（Big2Table 的 useFitStage）。
//   圖上左右各 47 是 iPhone 的安全區，裡面不放東西，所以舞台本身鋪滿畫面、不用再縮進安全區。
//   座位照原本：下一家（座位 +1）在右、+2 對家、+3 在左。
import { getCardRank, getCardSuit } from "@/lib/big2/card";
import { makeCard } from "@/lib/cards/deck";
import { cardSrc } from "@/components/gameTable/cardArt";
import { SEAT_GEO } from "@/components/gameTable/fanLayout";

export const STAGE_W = 844, STAGE_H = 390;
/** 左右安全區以內能放東西的寬度（47～797） */
const SAFE_W = 750;

export interface Insets { l: number; r: number }
/** 舞台倍數和左上角位置：等比放到最大；安全區比 47 寬的手機再縮一點，左右兩邊的按鈕和名牌才不會進瀏海 */
export function fitStage(w: number, h: number, sa: Insets): { s: number; x: number; y: number } {
  const s = Math.min(w / STAGE_W, h / STAGE_H, (w - 2 * Math.max(sa.l, sa.r)) / SAFE_W);
  return { s, x: (w - STAGE_W * s) / 2, y: (h - STAGE_H * s) / 2 };
}

/** 沒有瀏海那一側，兩邊的東西要再往外移多少（基準 px，決策 150）：el＝左邊那組往左、er＝右邊那組往右；沒有瀏海、電腦、角度讀不到時都是 0 */
export interface Fill { el: number; er: number }
export const NO_FILL: Fill = { el: 0, er: 0 };
/** 牌桌最外緣的基準 x：左（選單、名牌左緣）、右（右家名牌、按鈕右緣） */
export const EDGE = { l: 53, r: 797 };
/** 沒有瀏海那一側最外緣離螢幕邊留多少（螢幕 px；同 app/globals.css html[data-mj-notch]） */
const GAP = 10;
/** 倍數照舊（fitStage 取較寬的那側），只把沒有瀏海那側的東西推到離螢幕邊 GAP */
export function fillOf(w: number, st: { s: number; x: number }, sa: Insets, edge = EDGE): Fill {
  if (sa.l === sa.r) return NO_FILL;
  return sa.r < sa.l
    ? { el: 0, er: Math.max(0, (w - Math.max(GAP, sa.r) - st.x) / st.s - edge.r) }
    : { el: Math.max(0, edge.l - (Math.max(GAP, sa.l) - st.x) / st.s), er: 0 };
}

/** 聊天鈕（共用圓鈕，螢幕 px 不跟舞台縮放）右下角的螢幕座標：右緣對齊「出牌」右緣、下緣在「出牌」上緣往上 8（決策 167） */
export const fabAnchor = ({ s, x, y, fill }: { s: number; x: number; y: number; fill: Fill }) =>
  ({ x: Math.round(x + (EDGE.r + fill.er) * s), y: Math.round(y + PLAY_BTN_TOP * s - 8) });
/** 「出牌」上緣（big2.css .b2-btn.is-play） */
const PLAY_BTN_TOP = 274;

/** 手牌：64×90，13 張每張露出 46（64～680，沒有瀏海那側再往外）；張數變少時露出多一點（最多 56），盡量在牌桌正中間，不碰右邊的按鈕 */
export const HAND = { w: 64, h: 90, y: 276, left: 64, right: 680, maxStep: 56, lift: 14 };
export function handXs(n: number, fill: Fill = NO_FILL): number[] {
  const left = HAND.left - fill.el, right = HAND.right + fill.er, span = right - left - HAND.w;
  const step = n > 1 ? Math.min(HAND.maxStep, span / (n - 1)) : 0;
  const total = step * (n - 1) + HAND.w;
  const x0 = Math.max(left, Math.min(STAGE_W / 2 - total / 2, right - total));
  return Array.from({ length: n }, (_, i) => x0 + i * step);
}

/** 中間出的牌（小宜〈規格第三版〉第 6 節，決策 133）：放在桌布中央偏下的空白處，不蓋住左上的神獸頭。寬是手牌的 3/4、相鄰 30。
 *  areaW＝出牌區 .b2-play 的寬（big2.css：左上角 (272, 128)，中心 x 422） */
export const PLAY = { w: 48, step: 30, areaW: 300 };
/** 出 n 張時每張在出牌區裡的左緣，整組置中 */
export function playXs(n: number): number[] {
  const x0 = PLAY.areaW / 2 - (PLAY.w + PLAY.step * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => x0 + PLAY.step * i);
}

/** 四家名牌（共用 GamePlate，88×44）的左上角；t 對家、l 左家、r 右家、b 自己 */
export const PLATE = { t: { left: 223, top: 4 }, l: { left: 53, top: 106 }, r: { left: 709, top: 106 }, b: { left: 53, top: 212 } } as const;
/** 左右兩邊的東西往外移多少：左家、自己往左，右家往右，對家不動 */
const shiftX = (side: keyof typeof PLATE, { el, er }: Fill) => (side === "r" ? er : side === "t" ? 0 : -el);
export const platePos = (side: keyof typeof PLATE, fill: Fill) => ({ left: PLATE[side].left + shiftX(side, fill), top: PLATE[side].top });

/** 三家手牌的牌背（決策 132：照十三支朝各自的方向，連續排、不分組）：寬是手牌的一半、相鄰兩張中心距離 15 */
export const BACK = { w: 32, h: 44.8, step: 15 };
export type BackSide = "t" | "l" | "r";
/** 轉向和十三支牌桌同一份：左 90°、右 −90°、對家 180° */
export const BACK_ROT: Record<BackSide, number> = { t: SEAT_GEO.top.rot, l: SEAT_GEO.left.rot, r: SEAT_GEO.right.rot };
/** 左右家牌背區中心：張數變少時上下一起往中間收；對家固定左緣（貼著名牌），右邊先少 */
const BACK_AT = { l: { x: 168, y: 128 }, r: { x: 682, y: 128 }, t: { left: 316, y: 26.4 } } as const;
const backsLen = (n: number) => BACK.w + BACK.step * (n - 1);
/** n 張牌背各自的中心，後面的疊在前面上面（左家最下面、右家最上面、對家最左邊那張整張看得到） */
export function backCenters(side: BackSide, n: number, fill: Fill = NO_FILL): { x: number; y: number }[] {
  return Array.from({ length: n }, (_, i) => {
    if (side === "t") return { x: BACK_AT.t.left + backsLen(n) - BACK.w / 2 - BACK.step * i, y: BACK_AT.t.y };
    const at = BACK_AT[side], d = (i - (n - 1) / 2) * BACK.step;
    return { x: at.x + shiftX(side, fill), y: side === "l" ? at.y + d : at.y - d };
  });
}
/** 張數小數字（不轉向）：左右家固定在牌背內側正中間；對家跟著牌背右端，間距 4 */
export function countPos(side: BackSide, n: number, fill: Fill = NO_FILL): { top: number; left: number } | { top: number; right: number } {
  if (side === "l") return { top: 119, left: 195 - fill.el };
  if (side === "r") return { top: 119, right: 189 - fill.er };
  return { top: 17, left: BACK_AT.t.left + backsLen(n) + 4 };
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
