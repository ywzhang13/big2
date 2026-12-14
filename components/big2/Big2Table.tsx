"use client";
// 大老二牌桌（小宜乙版橫拿，決策 127、131～133）：四家共用名牌、三家牌背（朝各自的方向）和張數、中間出牌區、底分、自己一排手牌、右邊出牌／Pass。
// 只管畫面和選牌；資料和送出由外面給（正式房間 app/big2/page.tsx、預覽頁 Big2TablePreview 共用）
import { Fragment, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import type { Card } from "@/lib/constants";
import type { GameState } from "@/lib/gameState";
import { detectCombo } from "@/lib/combo";
import { beats } from "@/lib/compare";
import { CARD_BACK_SRC } from "@/components/thirteen/cardArt";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import Hand from "@/components/Hand";
import PlayArea from "@/components/PlayArea";
import GamePlate from "@/components/GamePlate";
import GameToast from "@/components/gameLobby/GameToast";
import HandsTag from "@/components/gameLobby/HandsTag";
import type { FeltMenuItem } from "@/components/gamePrefs/FeltMenu";
import Big2FeltMenu from "./Big2FeltMenu";
import { BACK, BACK_ROT, backCenters, COMBO_NAMES, countPos, fitStage, PLATE } from "./layout";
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

export default function Big2Table({ state, baseScore, hands = null, menuItems, myName, onPlay, onPass, children }: {
  state: Big2TableState;
  baseScore: number;
  /** 第幾局／共幾局；null＝LINE 登入上線前開的舊房，沒有局數 */
  hands?: { handNo: number; totalHands: number } | null;
  /** 左上角選單多放的項目（解散房間） */
  menuItems?: FeltMenuItem[];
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
  // 選的牌不能出（不成牌型、打不過、第一手沒有梅花 3）：「出牌」照樣暗著，但按得到，按了在上方說為什麼
  const illegal = !combo ? "無效的出牌" : !canBeat ? (lastPlay ? "打不過" : "要先出梅花 3") : "";
  const play = () => {
    if (illegal) { setPlayError(illegal); return; }
    const r = onPlay(selectedCards);
    if (r.success) { setPicked([]); setPlayError(""); } else setPlayError(r.error || "無效的出牌");
  };
  const pass = () => { onPass(); setPicked([]); setPlayError(""); };

  useEffect(() => {
    if (!playError) return;
    const t = setTimeout(() => setPlayError(""), 2500); // 同觀戰的短提示
    return () => clearTimeout(t);
  }, [playError]);

  const at = (offset: number) => players.find((p) => p.seat === (state.mySeat + offset) % 4);
  return (
    <div className="b2-root" data-b2-table>
      <div className="b2-stage" style={{ transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.s})` }}>
        {([["t", 2], ["l", 3], ["r", 1]] as const).map(([side, offset]) => {
          const p = at(offset);
          return p && (
            <Fragment key={side}>
              <GamePlate seat={side} name={p.name} avatarUrl={p.avatarUrl} score={scores[p.id] ?? 0} plateId={p.seat} on={state.currentTurn === p.seat} style={PLATE[side]} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {backCenters(side, p.cardCount).map(({ x, y }, i) => <img key={i} className="b2-bk" src={CARD_BACK_SRC} alt="" draggable={false} style={{ left: x - BACK.w / 2, top: y - BACK.h / 2, transform: `rotate(${BACK_ROT[side]}deg)` }} data-b2-back={side} />)}
              {p.cardCount > 0 && (
                <span className={`b2-cnt${p.cardCount <= 3 ? " is-low" : ""}`} style={countPos(side, p.cardCount)} role="img" aria-label={`${p.name} 剩 ${p.cardCount} 張`} data-b2-count={side}>{p.cardCount}</span>
              )}
            </Fragment>
          );
        })}
        <GamePlate seat="b" me name={myName} avatarUrl={at(0)?.avatarUrl} score={scores[state.myId] ?? 0} plateId={state.mySeat} on={isMyTurn} style={PLATE.b} />
        {hands && <HandsTag {...hands} className="b2-hands" />}
        <span className="b2-chip" data-b2-base={baseScore}>底分 {baseScore}</span>
        <PlayArea lastPlay={lastPlay ? { cards: lastPlay.cards, comboType: COMBO_NAMES[lastPlay.combo.type], playerName: lastPlay.playerName } : null} />
        <div className={`b2-turn turn-pill${isMyTurn ? " on" : ""}`} data-b2-turn>
          {isMyTurn ? "輪到你出牌" : `等待 ${players.find((p) => p.seat === state.currentTurn)?.name || "..."}`}
        </div>

        {combo && <span className={`b2-pick${canBeat ? "" : " bad"}`} data-b2-pick>{COMBO_NAMES[combo.type]}{canBeat ? "" : lastPlay ? "（打不過）" : "（要先出梅花 3）"}</span>}
        <Hand cards={myHand} selectedCards={selectedCards} onToggleCard={toggle} />
        <button type="button" className={`b2-btn is-play${illegal ? " is-off" : ""}`} disabled={!isMyTurn || selectedCards.length === 0} aria-disabled={!!illegal} onClick={play} data-b2-play>出牌</button>
        <button type="button" className="b2-btn is-pass" disabled={!isMyTurn || lastPlay === null} onClick={pass} data-b2-pass>Pass</button>
        <Big2FeltMenu items={menuItems} />
        {children}
      </div>
      {/* 放在舞台外面：舞台有 transform，裡面的 fixed 會跟著縮放 */}
      {playError && <GameToast tone="error" role="alert" data-b2-error>{playError}</GameToast>}
    </div>
  );
}
