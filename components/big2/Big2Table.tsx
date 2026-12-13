"use client";
// 大老二牌桌（小宜乙版橫拿，決策 127）：三家名牌、中間出牌區、底分、自己一排手牌、右邊出牌／Pass。
// 只管畫面和選牌；資料和送出由外面給（正式房間 app/big2/page.tsx、預覽頁 Big2TablePreview 共用）
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import type { Card } from "@/lib/constants";
import type { GameState } from "@/lib/gameState";
import { detectCombo } from "@/lib/combo";
import { beats } from "@/lib/compare";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import Hand from "@/components/Hand";
import PlayArea from "@/components/PlayArea";
import PlayerSlot, { scoreText, scoreTone } from "@/components/PlayerSlot";
import Big2FeltMenu from "./Big2FeltMenu";
import { COMBO_NAMES, fitStage } from "./layout";
import "./big2.css";

/** 舞台跟著視窗等比縮放；安全區讀 globals.css 的 --sa-l／--sa-r */
function useFitStage() {
  const [st, set] = useState({ s: 1, x: 0, y: 0 });
  useLayoutEffect(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:0 var(--sa-r) 0 var(--sa-l)";
    document.body.appendChild(probe);
    const calc = () => {
      const cs = getComputedStyle(probe);
      set(fitStage(window.innerWidth, window.innerHeight, { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 }));
    };
    calc();
    let t: ReturnType<typeof setTimeout> | undefined;
    const later = () => { clearTimeout(t); t = setTimeout(calc, 120); }; // iPhone 轉向當下量到的還是舊尺寸
    window.addEventListener("resize", calc);
    window.addEventListener("orientationchange", later);
    window.visualViewport?.addEventListener("resize", calc);
    return () => { clearTimeout(t); window.removeEventListener("resize", calc); window.removeEventListener("orientationchange", later); window.visualViewport?.removeEventListener("resize", calc); probe.remove(); };
  }, []);
  return st;
}

export type Big2TableState = Pick<GameState, "players" | "mySeat" | "myId" | "myHand" | "currentTurn" | "lastPlay" | "scores">;

export default function Big2Table({ state, baseScore, myName, onPlay, onPass, children }: {
  state: Big2TableState;
  baseScore: number;
  myName: string;
  onPlay: (cards: Card[]) => { success: boolean; error?: string };
  onPass: () => void;
  children?: ReactNode;
}) {
  const stage = useFitStage();
  useEffect(() => { applyFelt(loadFelt(), false); }, []);
  const [picked, setPicked] = useState<Card[]>([]);
  const [playError, setPlayError] = useState("");

  const { players, myHand, lastPlay, scores } = state;
  const selectedCards = picked.filter((c) => myHand.includes(c)); // 手上已經沒有的牌不算選著
  const isMyTurn = state.currentTurn === state.mySeat;
  const combo = selectedCards.length > 0 ? detectCombo(selectedCards) : null;
  // 打不打得過（不管輪到誰，先選好牌時也看得到）；整局第一手有梅花 3 的人一定要出梅花 3
  const isFirstTurn = players.every((p) => p.cardCount === 13);
  const needs3C = lastPlay === null && isFirstTurn && myHand.includes("3C") && !selectedCards.includes("3C");
  const canBeat = !!combo && (lastPlay ? beats(lastPlay.combo, combo) : !needs3C);

  const toggle = (card: Card) => {
    setPicked(selectedCards.includes(card) ? selectedCards.filter((c) => c !== card) : [...selectedCards, card]);
    setPlayError("");
  };
  const play = () => {
    const r = onPlay(selectedCards);
    if (r.success) { setPicked([]); setPlayError(""); } else setPlayError(r.error || "無效的出牌");
  };
  const pass = () => { onPass(); setPicked([]); setPlayError(""); };

  const at = (offset: number) => players.find((p) => p.seat === (state.mySeat + offset) % 4);
  const myScore = scores[state.myId] ?? 0;
  return (
    <div className="b2-root" data-b2-table>
      <div className="b2-stage" style={{ transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.s})` }}>
        {([["t", 2], ["l", 3], ["r", 1]] as const).map(([side, offset]) => {
          const p = at(offset);
          return p && <PlayerSlot key={side} side={side} name={p.name} cardCount={p.cardCount} isCurrentTurn={state.currentTurn === p.seat} score={scores[p.id] ?? 0} />;
        })}
        <span className="b2-chip" data-b2-base={baseScore}>底分 {baseScore}</span>
        <PlayArea lastPlay={lastPlay ? { cards: lastPlay.cards, comboType: COMBO_NAMES[lastPlay.combo.type], playerName: lastPlay.playerName } : null} />
        <div className={`b2-turn${isMyTurn ? " on" : ""}`} data-b2-turn>
          {isMyTurn ? "輪到你出牌" : `等待 ${players.find((p) => p.seat === state.currentTurn)?.name || "..."}`}
        </div>
        {/* 開局後沒有離開按鈕（老闆 2026-10-24：先說明，之後再考慮做投票離開） */}
        <div className="b2-noleave" data-big2-noleave>開局中不能離開，打完這場才能離開</div>

        <div className={`b2-me${isMyTurn ? " on" : ""}`} data-b2-me>
          {myName} · <b className={myHand.length <= 3 ? "is-low" : ""}>{myHand.length}</b> 張 · 累計 <b className={scoreTone(myScore)}>{scoreText(myScore)}</b>
        </div>
        {playError ? <span className="b2-pick bad" role="alert">{playError}</span>
          : combo && <span className={`b2-pick${canBeat ? "" : " bad"}`} data-b2-pick>{COMBO_NAMES[combo.type]}{canBeat ? "" : lastPlay ? "（打不過）" : "（要先出梅花 3）"}</span>}
        <Hand cards={myHand} selectedCards={selectedCards} onToggleCard={toggle} />
        <button type="button" className="b2-btn is-play" disabled={!isMyTurn || !canBeat} onClick={play} data-b2-play>出牌</button>
        <button type="button" className="b2-btn is-pass" disabled={!isMyTurn || lastPlay === null} onClick={pass} data-b2-pass>Pass</button>
        <Big2FeltMenu />
        {children}
      </div>
    </div>
  );
}
