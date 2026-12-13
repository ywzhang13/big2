"use client";
// 大老二每局結算（決策 127；小宜〈大老二與撿紅點結算-共用外框規格〉第 1～4 節）：外框用三款共用的 GameResultFrame（不改它），這裡只交內容。
//   左欄：底分、贏家最後一手、自己的扣分明細；右欄：自己在第一列、其餘照座位，剩下的牌一排、輸贏和累計。
//   大老二沒有固定局數，每局都有「下一局」（四家都按才開）和「回大廳」
import { useLayoutEffect, useRef, useState } from "react";
import type { GameState } from "@/lib/gameState";
import GameResultFrame from "@/components/gameResult/GameResultFrame";
import { nextWait } from "@/components/pickred/nextWait";
import { big2CardSrc, COMBO_NAMES } from "./layout";
import { lossSteps, multiplierMarks, roundResults } from "./room";
import "./big2.css";

/** 量大小：左右各扣掉比較大那一邊的安全區，整塊結算不進瀏海；最多放大 2.4 倍（同麻將 MjResultMobile） */
const FIT_X = "max(var(--sa-l0, 0px), var(--sa-r0, 0px))";
const FIT_BOX: React.CSSProperties = { position: "fixed", top: 0, bottom: 0, left: FIT_X, right: FIT_X, visibility: "hidden", pointerEvents: "none" };
function useFitScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => { const r = el.getBoundingClientRect(); if (r.width && r.height) setZ(Math.min(r.width / 844, r.height / 390, 2.4)); };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, z };
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const Cards = ({ cards }: { cards: readonly string[] }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <>{cards.map((c) => <img key={c} src={big2CardSrc(c)} alt="" draggable={false} data-b2-res-card={c} />)}</>
);

export type Big2ResultState = Pick<GameState, "players" | "finishedHands" | "scores" | "winnerLastPlay" | "myId" | "mySeat" | "readyPlayers">;

export default function Big2Result({ state, baseScore, onNext, onLobby }: {
  state: Big2ResultState;
  baseScore: number;
  /** 回傳沒送成功的原因；成功＝null */
  onNext: () => Promise<string | null>;
  onLobby: () => void;
}) {
  const { ref, z } = useFitScale();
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
  const last = state.winnerLastPlay;
  const bySeat = [...state.players].sort((a, b) => a.seat - b.seat);
  const wait = nextWait(bySeat, state.readyPlayers, state.myId, sending);
  return (
    <>
      <div ref={ref} aria-hidden style={FIT_BOX} />
      <GameResultFrame
        title="本局結算" scaleVar={String(z)} attrs={{ "data-big2-result": "" }}
        sub={`底分 ${baseScore}`}
        subs={last ? [
          <span key="who" className="b2-res-last"><span><span className="who">{last.playerName}</span> 最後一手</span></span>,
          <span key="cards" className="b2-res-last"><span className="cs"><Cards cards={last.cards} /></span><span className="gr-mark hu">{COMBO_NAMES[last.comboType] ?? last.comboType}</span></span>,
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
        next={wait.next} ready={wait.ready} error={error}
        secondary={{ label: "回大廳", onClick: onLobby, attrs: { "data-big2-back-lobby": "" } }}
        primary={{ label: wait.label, disabled: wait.disabled, onClick: () => void press(), attrs: { "data-big2-next": "" } }}
      />
    </>
  );
}
