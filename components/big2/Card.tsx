"use client";
// 大老二的一張牌：十三支現有的牌面圖（決策 126）；寬 w，高照 5:7
import { big2CardSrc, cardName } from "@/components/gameTable/layout";
import "@/components/big2/big2.css";

export default function Card({ card, w }: { card: string; w: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="b2-card" src={big2CardSrc(card)} alt={cardName(card)} draggable={false} data-b2-card={card} style={{ width: w, height: w * 1.4 }} />;
}
