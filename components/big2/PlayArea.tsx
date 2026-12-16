"use client";
// 牌桌中間：上一手的牌，下面一列是牌型名稱和誰出的；沒有上一手＝自由出牌
import { useLayoutEffect, useRef } from "react";
import Card from "./Card";
import { PLAY, playXs } from "@/components/gameTable/layout";
import { showCardFallback } from "@/components/big2/cardFallback";

/** 牌面最多等多久（ms）：還沒好的那幾張換成替代牌面（cardFallback.ts）照樣顯示，不讓這一手一直看不到 */
export const PLAY_WAIT_MAX = 2500;

export default function PlayArea({ lastPlay }: { lastPlay: { cards: string[]; comboType: string; playerName: string } | null }) {
  if (!lastPlay) return <div className="b2-play" data-b2-play-area="free"><div className="b2-free free-play-pulse">自由出牌</div></div>;
  // key：換一手牌就重播一次進場動畫
  return <Played key={lastPlay.cards.join()} {...lastPlay} />;
}

/** 這一手的牌面都下載、解碼好才顯示並開始進場動畫：圖還沒好時不會先看到空的白框和陰影（老闆 12-15「像破圖」）。
 *  等太久、載不到、解不開的那幾張換成替代牌面，一樣一次出現、動畫只播一次 */
function Played({ cards, comboType, playerName }: { cards: string[]; comboType: string; playerName: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let done = false;
    const imgs = [...el.querySelectorAll<HTMLImageElement>("img[data-b2-card]")];
    const ok = imgs.map(() => false);
    const show = () => {
      if (done) return;
      done = true;
      imgs.forEach((i, k) => { if (!ok[k]) showCardFallback(i, i.dataset.b2Card!); });
      el.removeAttribute("data-b2-wait");
      el.classList.add("card-enter");
    };
    void Promise.all(imgs.map((i, k) => i.decode().then(() => { ok[k] = true; }, () => {}))).then(show);
    const t = setTimeout(show, PLAY_WAIT_MAX);
    return () => { done = true; clearTimeout(t); };
  }, []);
  const xs = playXs(cards.length);
  return (
    <div ref={ref} className="b2-play" data-b2-play-area="cards" data-b2-wait="">
      {cards.map((card, i) => <div key={card} style={{ left: xs[i], top: 0 }}><Card card={card} w={PLAY.w} /></div>)}
      <div className="b2-said"><span className="b2-combo">{comboType}</span><span className="b2-who">{playerName} 出的</span></div>
    </div>
  );
}
