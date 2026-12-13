"use client";
// 大老二別家的名牌：名字、累計分數、剩幾張；輪到他＝金框，剩 3 張以下張數變紅
import { CARD_BACK_SRC } from "@/components/thirteen/cardArt";

export const scoreText = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
export const scoreTone = (n: number) => (n > 0 ? "pos" : n < 0 ? "neg" : "");

export default function PlayerSlot({ side, name, cardCount, isCurrentTurn, score }: {
  side: "t" | "l" | "r";
  name: string;
  cardCount: number;
  isCurrentTurn: boolean;
  score: number;
}) {
  return (
    <div className={`b2-plate is-${side}${isCurrentTurn ? " on" : ""}`} data-b2-plate={side}>
      <span className="b2-av">{Array.from(name)[0] ?? ""}</span>
      <span className="b2-tx">
        <span className="b2-nm">{name}</span>
        <span className={`b2-sc ${scoreTone(score)}`}>{scoreText(score)}</span>
      </span>
      <span className={`b2-left${cardCount <= 3 ? " is-low" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={CARD_BACK_SRC} alt="" draggable={false} />{cardCount} 張
      </span>
    </div>
  );
}
