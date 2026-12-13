"use client";
// 自己的手牌：一排、後一張疊在前一張上面（露出左邊的點數花色）；選起來往上浮＋金框
import Card from "./Card";
import { HAND, handXs } from "@/components/big2/layout";

export default function Hand({ cards, selectedCards, onToggleCard }: {
  cards: string[];
  selectedCards: string[];
  onToggleCard: (card: string) => void;
}) {
  const xs = handXs(cards.length);
  return cards.map((card, i) => {
    const on = selectedCards.includes(card);
    return (
      <button key={card} type="button" className={`b2-hc${on ? " on" : ""}`} aria-pressed={on} onClick={() => onToggleCard(card)}
        style={{ position: "absolute", left: xs[i], top: HAND.y - HAND.lift, width: HAND.w, height: HAND.h + HAND.lift }} data-b2-hand={card}>
        <Card card={card} w={HAND.w} />
      </button>
    );
  });
}
