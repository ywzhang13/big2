// 牌面圖載不到、或等太久時的替代牌面（審伯 5390032 R1）：直接畫一張白底、左上角點數花色、中間大花色的小圖（SVG，不用下載），
// 換到同一個 <img> 上：大小、圓角、陰影、疊放都照原本的樣式，不會露出空框或破圖
import { getCardRank, getCardSuit } from "@/lib/big2/card";

const SUIT: Record<string, [string, string]> = { S: ["♠", "#1d1d1f"], C: ["♣", "#1d1d1f"], H: ["♥", "#c8102e"], D: ["♦", "#c8102e"] };

/** 一張牌的替代牌面（data: 網址，5:7） */
export function cardFallbackSrc(card: string): string {
  const [s, color] = SUIT[getCardSuit(card)] ?? ["?", "#1d1d1f"];
  const r = getCardRank(card);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="140" viewBox="0 0 100 140"><rect x="1" y="1" width="98" height="138" rx="9" fill="#fff" stroke="#d8d2c4" stroke-width="2"/>`
    + `<g fill="${color}" font-family="Helvetica,Arial,sans-serif" font-weight="700" text-anchor="middle"><text x="20" y="30" font-size="${r.length > 1 ? 22 : 26}">${r}</text><text x="20" y="54" font-size="22">${s}</text>`
    + `<text x="54" y="104" font-size="56">${s}</text></g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** 這張圖沒有好好顯示出來（還在載、載不到、解不開，由呼叫端判斷）：換成替代牌面。
 *  不再換回原圖：換回去的那一瞬間會有幾格什麼都沒畫（實測），這一手換掉之後下一手就是正常的牌面 */
export function showCardFallback(img: HTMLImageElement, card: string): void {
  if (!img.src.startsWith("data:")) img.src = cardFallbackSrc(card);
}
