import { ALL_CARDS, Card } from "./constants";
import { compareCards } from "./card";
import { shuffle } from "./thirteen/cards"; // 四款遊戲同一份洗牌：安全亂數，取不到就丟錯（決策 157）

/**
 * Deal a shuffled deck into 4 hands of 13 cards each, sorted by rank/suit.
 */
export function deal(): [Card[], Card[], Card[], Card[]] {
  const deck = shuffle(ALL_CARDS);

  const hands: [Card[], Card[], Card[], Card[]] = [
    deck.slice(0, 13),
    deck.slice(13, 26),
    deck.slice(26, 39),
    deck.slice(39, 52),
  ];

  for (const hand of hands) {
    hand.sort(compareCards);
  }

  return hands;
}
