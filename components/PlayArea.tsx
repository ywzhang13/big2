"use client";
// 牌桌中間：上一手的牌，下面一列是牌型名稱和誰出的；沒有上一手＝自由出牌
import { useLayoutEffect, useRef } from "react";
import Card from "./Card";
import { PLAY, playXs } from "@/components/big2/layout";

/** 牌面最多等多久（ms）：網路很慢、圖一直下載不完時，照樣顯示，不讓這一手一直看不到 */
export const PLAY_WAIT_MAX = 2500;

export default function PlayArea({ lastPlay }: { lastPlay: { cards: string[]; comboType: string; playerName: string } | null }) {
  if (!lastPlay) return <div className="b2-play" data-b2-play-area="free"><div className="b2-free free-play-pulse">自由出牌</div></div>;
  // key：換一手牌就重播一次進場動畫
  return <Played key={lastPlay.cards.join()} {...lastPlay} />;
}

/** 這一手的牌面都下載、解碼好才顯示並開始進場動畫：圖還沒好時不會先看到空的白框和陰影（老闆 12-15「像破圖」） */
function Played({ cards, comboType, playerName }: { cards: string[]; comboType: string; playerName: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let shown = false;
    const show = () => {
      if (shown) return;
      shown = true;
      el.removeAttribute("data-b2-wait");
      el.classList.add("card-enter");
    };
    const imgs = [...el.querySelectorAll("img")];
    void Promise.all(imgs.map((i) => i.decode().catch(() => {}))).then(show); // 載不到的也算好了（不卡住這一手）
    const t = setTimeout(show, PLAY_WAIT_MAX);
    return () => clearTimeout(t);
  }, []);
  const xs = playXs(cards.length);
  return (
    <div ref={ref} className="b2-play" data-b2-play-area="cards" data-b2-wait="">
      {cards.map((card, i) => <div key={card} style={{ left: xs[i], top: 0 }}><Card card={card} w={PLAY.w} /></div>)}
      <div className="b2-said"><span className="b2-combo">{comboType}</span><span className="b2-who">{playerName} 出的</span></div>
    </div>
  );
}
