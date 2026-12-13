"use client";
// 牌桌中間：上一手是誰出的、牌、牌型名稱；沒有上一手＝自由出牌
import Card from "./Card";

const W = 56, STEP = 35, CENTER = 150;

export default function PlayArea({ lastPlay }: { lastPlay: { cards: string[]; comboType: string; playerName: string } | null }) {
  if (!lastPlay) return <div className="b2-play" data-b2-play-area="free"><div className="b2-free free-play-pulse">自由出牌</div></div>;
  const x0 = CENTER - (W + STEP * (lastPlay.cards.length - 1)) / 2;
  return (
    // key：換一手牌就重播一次進場動畫
    <div key={lastPlay.cards.join()} className="b2-play card-enter" data-b2-play-area="cards">
      <div className="b2-who">{lastPlay.playerName} 出的</div>
      {lastPlay.cards.map((card, i) => <div key={card} style={{ left: x0 + i * STEP, top: 22 }}><Card card={card} w={W} /></div>)}
      <div className="b2-combo">{lastPlay.comboType}</div>
    </div>
  );
}
