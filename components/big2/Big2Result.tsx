"use client";
// 大老二每局結算、整場總結算（在最下面）。每局結算（決策 127；小宜〈大老二與撿紅點結算-共用外框規格〉第 1～4 節）：外框用三款共用的 GameResultFrame（不改它），這裡只交內容。
//   左欄：底分、贏家最後一手、自己的扣分明細；右欄：自己在第一列、其餘照座位，剩下的牌一排、輸贏和累計。
//   「下一局」四家都按才開；最後一局換成「看整場結算」（自己按自己看，不用等人）。上線前開的舊房沒有局數，副標只寫底分、每局都是「下一局」
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { showCardFallback } from "./cardFallback";
import type { GameState } from "@/lib/big2/gameState";
import type { Big2Final } from "@/lib/big2/match";
import GameResultFrame from "@/components/gameResult/GameResultFrame";
import { useTableNotch } from "@/components/gameTable/useNotchSide";
import { applyFelt, loadFelt } from "@/components/gameTable/feltTheme";
import { nextWait } from "@/components/gameTable/nextWait";
import { big2CardSrc, COMBO_NAMES } from "../gameTable/layout";
import { lossSteps, multiplierMarks, roundResults } from "./room";
import "./big2.css";
import { signed } from "@/components/gameResult/signed";

/** 牌面最多等多久（ms）：還沒載好的換成替代牌面（cardFallback.ts） */
export const RES_WAIT_MAX = 2500;
const shown = (e: SyntheticEvent<HTMLImageElement>) => e.currentTarget.removeAttribute("data-b2-wait");
const broken = (e: SyntheticEvent<HTMLImageElement>) => showCardFallback(e.currentTarget, e.currentTarget.dataset.b2ResCard!); // 換上去的替代牌面載好就會觸發 onLoad
/** 牌面載好才顯示（data-b2-wait），圖還沒下載完時不會先看到一排空的陰影框；載不到或等太久換成替代牌面 */
function Cards({ cards }: { cards: readonly string[] }) {
  const refs = useRef(new Set<HTMLImageElement>());
  const key = cards.join();
  useEffect(() => {
    const t = setTimeout(() => refs.current.forEach((i) => { if (i.hasAttribute("data-b2-wait")) showCardFallback(i, i.dataset.b2ResCard!); }), RES_WAIT_MAX);
    return () => clearTimeout(t);
  }, [key]);
  return cards.map((c) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={c} ref={(el) => { if (!el) return; if (el.complete && el.naturalWidth > 0) el.removeAttribute("data-b2-wait"); /* 接上之前就載好了（收不到 onLoad） */ refs.current.add(el); return () => { refs.current.delete(el); }; }} src={big2CardSrc(c)} alt="" draggable={false} data-b2-res-card={c} data-b2-wait="" onLoad={shown} onError={broken} />
  ));
}

export type Big2ResultState = Pick<GameState, "players" | "finishedHands" | "scores" | "winnerLastPlay" | "myId" | "mySeat" | "readyPlayers">;

export default function Big2Result({ state, baseScore, handNo = null, last = false, onNext, onLobby, onWatchLeave }: {
  state: Big2ResultState;
  baseScore: number;
  /** 第幾局；null＝舊房 */
  handNo?: number | null;
  /** 整場最後一局 */
  last?: boolean;
  /** 回傳沒送成功的原因；成功＝null */
  onNext: () => Promise<string | null>;
  onLobby: () => void;
  /** 觀戰者（B11，同撿紅點 PrRoundResult）：沒有「下一局」「回大廳」，主鈕換成「離開觀戰」（外框鈕）；最後一局照舊「看整場結算」（只換自己的畫面） */
  onWatchLeave?: () => void;
}) {
  useTableNotch(); // 右下角「回大廳」照麻將靠到沒有瀏海那一側
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const press = async () => {
    setSending(true); setError(null);
    try { setError(await onNext()); } finally { setSending(false); }
  };
  const results = roundResults(state, baseScore);
  const me = results.find((r) => r.id === state.myId);
  const losers = results.filter((r) => r.hand && r.hand.length > 0);
  // 四家剩牌還沒到齊（剛打完、推播還在路上）：先不算分，不顯示錯的數字
  const loaded = results.every((r) => r.hand);
  const items = !loaded || !me ? undefined : me.win
    ? losers.map((r) => ({ label: `${r.name} ${r.hand!.length} 張`, value: -r.roundScore }))
    : lossSteps(me.hand!, baseScore);
  const lastPlay = state.winnerLastPlay;
  const bySeat = [...state.players].sort((a, b) => a.seat - b.seat);
  const wait = nextWait(bySeat, state.readyPlayers, onWatchLeave ? "" : state.myId, sending); // 觀戰者：等誰都寫名字，不寫「你」
  return (
    <GameResultFrame
      title="本局結算" attrs={{ "data-big2-result": "" }}
      sub={`${handNo === null ? "" : `第 ${handNo} 局・`}底分 ${baseScore}`}
      subs={lastPlay ? [
        <span key="who" className="b2-res-last"><span><span className="who">{lastPlay.playerName}</span> 最後一手</span></span>,
        <span key="cards" className="b2-res-last"><span className="cs"><Cards cards={lastPlay.cards} /></span><span className="gr-mark hu">{COMBO_NAMES[lastPlay.comboType] ?? lastPlay.comboType}</span></span>,
      ] : undefined}
      items={items} total={items && { label: "本局", value: me!.roundScore }}
      rows={[...results].sort((a, b) => (a.seat - state.mySeat + 4) % 4 - (b.seat - state.mySeat + 4) % 4).map((r) => ({
        key: r.seat, me: r.id === state.myId, tone: r.win ? "win" as const : undefined, name: r.name,
        marks: r.win ? <span className="gr-mark hu">贏家</span> : undefined,
        body: !r.hand ? <span className="b2-res-meta">讀取剩牌中…</span> : r.win ? <span className="b2-res-out">牌出完了</span> : (
          <div className="b2-res-body">
            <div className="b2-res-meta"><span>剩 <b>{r.hand.length}</b> 張</span>{multiplierMarks(r.hand).map((m) => <span key={m} className="gr-mark hu">{m}</span>)}</div>
            <div className="b2-res-cards"><Cards cards={r.hand} /></div>
          </div>
        ),
        delta: loaded ? r.roundScore : null, sub: `累計 ${signed(r.score)}`,
        attrs: { "data-b2-res-seat": r.seat },
      }))}
      next={last ? null : wait.next} ready={last ? null : wait.ready} error={error}
      secondary={onWatchLeave ? undefined : { label: "回大廳", onClick: onLobby, attrs: { "data-big2-back-lobby": "" } }}
      primary={onWatchLeave && !last ? { label: "離開觀戰", onClick: onWatchLeave, attrs: { "data-th-watch-leave": "ghost" } }
        : { label: last ? "看整場結算" : wait.label, disabled: last ? sending : wait.disabled, onClick: () => void press(), attrs: { "data-big2-next": "" } }}
    />
  );
}

/** 整場總結算（決策 135、142；小宜規格第 6 節）：和十三支、撿紅點同一個外框；名次（同分並列）、總分、統計都照伺服器的 final（lib/big2/match.ts） */
export function Big2FinalResult({ final, mySeat, onLobby, watching = false }: { final: Big2Final; mySeat: number; onLobby: () => void;
  /** 觀戰者（B11，同撿紅點 PrFinalResult）：不標「自己」那一列，主鈕是「離開觀戰」（回大老二大廳） */
  watching?: boolean }) {
  useTableNotch();
  useEffect(() => { applyFelt(loadFelt(), false); }, []); // 重新整理直接進來時還沒套過桌布
  const { totalHands, handsPlayed, baseScore, rows } = final;
  return (
    <div className="b2-root">
      <GameResultFrame
        title="總結算" attrs={{ "data-big2-final": "" }}
        sub={`${totalHands} 局${handsPlayed < totalHands ? `・打了 ${handsPlayed} 局` : ""}・底分 ${baseScore}`}
        rows={rows.map((r) => ({
          key: r.seat, me: r.seat === mySeat && !watching, name: r.playerName, rank: r.rank - 1, delta: r.totalScore, attrs: { "data-b2-fin-seat": r.seat },
          stats: [{ label: "贏", value: r.wins }, { label: "被加倍", value: r.doubled }],
        }))}
        primary={watching ? { label: "離開觀戰", onClick: onLobby, attrs: { "data-th-watch-leave": "" } } : { label: "回大廳", onClick: onLobby, attrs: { "data-big2-back-lobby": "" } }}
      />
    </div>
  );
}
