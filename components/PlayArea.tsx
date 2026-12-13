"use client";
// 牌桌中間：上一手的牌，下面一列是牌型名稱和誰出的；沒有上一手＝自由出牌
import Card from "./Card";
import { PLAY, playXs } from "@/components/big2/layout";

export default function PlayArea({ lastPlay }: { lastPlay: { cards: string[]; comboType: string; playerName: string } | null }) {
  if (!lastPlay) return <div className="b2-play" data-b2-play-area="free"><div className="b2-free free-play-pulse">自由出牌</div></div>;
  const xs = playXs(lastPlay.cards.length);
  return (
    // key：換一手牌就重播一次進場動畫
    <div key={lastPlay.cards.join()} className="b2-play card-enter" data-b2-play-area="cards">
      {lastPlay.cards.map((card, i) => <div key={card} style={{ left: xs[i], top: 0 }}><Card card={card} w={PLAY.w} /></div>)}
      <div className="b2-said"><span className="b2-combo">{lastPlay.comboType}</span><span className="b2-who">{lastPlay.playerName} 出的</span></div>
    </div>
  );
}
