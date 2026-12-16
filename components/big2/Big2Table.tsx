"use client";
// 大老二牌桌（小宜乙版橫拿，決策 127、131～133）：四家共用名牌、三家牌背（朝各自的方向）和張數、中間出牌區、底分、自己一排手牌、右邊出牌／Pass。
// 只管畫面和選牌；資料和送出由外面給（正式房間 app/big2/page.tsx、預覽頁 Big2TablePreview 共用）
import { Fragment, useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { Card } from "@/lib/big2/constants";
import type { GameState } from "@/lib/big2/gameState";
import { detectCombo } from "@/lib/big2/combo";
import { beats } from "@/lib/big2/compare";
import { CARD_BACK_SRC } from "@/components/gameTable/cardArt";
import { applyFelt, loadFelt } from "@/components/gameTable/feltTheme";
import Hand from "@/components/big2/Hand";
import PlayArea from "@/components/big2/PlayArea";
import GamePlate from "@/components/GamePlate";
import GameToast from "@/components/gameLobby/GameToast";
import HandsTag from "@/components/gameLobby/HandsTag";
import type { FeltMenuItem } from "@/components/gamePrefs/FeltMenu";
import Big2FeltMenu from "./Big2FeltMenu";
import SpectateBadge from "@/components/spectate/SpectateBadge";
import { BACK, BACK_ROT, backCenters, COMBO_NAMES, countPos, fabAnchor, platePos } from "../gameTable/layout";
import { useFitStage } from "../gameTable/useFitStage";
import { deckSrcs } from "@/components/gameTable/cardArt";
import { buildDeck } from "@/lib/cards/deck";
import { warmImages, whenScreenImagesLoaded } from "@/lib/perf/tableFirst";
import "./big2.css";

export type Big2TableState = Pick<GameState, "players" | "mySeat" | "myId" | "myHand" | "currentTurn" | "lastPlay" | "scores">;

export default function Big2Table({ state, baseScore, hands = null, menuItems, spectate, viewers, watch, myName, onPlay, onPass, children }: {
  state: Big2TableState;
  baseScore: number;
  /** 第幾局／共幾局；null＝LINE 登入上線前開的舊房，沒有局數 */
  hands?: { handNo: number; totalHands: number } | null;
  /** 左上角選單多放的項目（解散房間） */
  menuItems?: FeltMenuItem[];
  /** 選單的「觀戰管理・n 人」（正式房間，牌局進行中） */
  spectate?: { count: number; onOpen: () => void };
  /** 每位玩家被幾人觀戰（playerId → 人數）：名牌旁的眼睛，0 人不顯示 */
  viewers?: Record<string, number>;
  /** 觀戰者（app/big2/watch，規格 2-2）：「自己」＝被看的那一家；沒有出牌、Pass，手牌不能點，中間一律「等待 ○○」；點別家名牌＝換人看（座位） */
  watch?: { onPick: (seat: number) => void };
  myName: string;
  onPlay: (cards: Card[]) => { success: boolean; error?: string };
  onPass: () => void;
  children?: ReactNode;
}) {
  const stage = useFitStage(), { fill } = stage;
  useEffect(() => { applyFelt(loadFelt(), false); }, []);
  // 別家要出的牌面先在背景載好（等人畫面已經載過的直接用快取）：等自己的手牌顯示完才開始，不跟手牌搶網路
  useEffect(() => { void whenScreenImagesLoaded().then(() => warmImages(deckSrcs(buildDeck()))); }, []);
  // 共用聊天鈕改放「出牌」正上方（右下角是 Pass）：只在牌桌掛著時蓋掉共用位置，進結算就拿掉（big2.css html[data-b2-fab]）
  const { x: fabX, y: fabY } = fabAnchor(stage);
  useLayoutEffect(() => {
    const el = document.documentElement;
    el.style.setProperty("--b2-fab-x", `${fabX}px`);
    el.style.setProperty("--b2-fab-y", `${fabY}px`);
    el.setAttribute("data-b2-fab", "");
    return () => { el.removeAttribute("data-b2-fab"); el.style.removeProperty("--b2-fab-x"); el.style.removeProperty("--b2-fab-y"); };
  }, [fabX, fabY]);
  const [picked, setPicked] = useState<Card[]>([]);
  const [playError, setPlayError] = useState("");

  const { players, myHand, lastPlay, scores } = state;
  const selectedCards = picked.filter((c) => myHand.includes(c)); // 手上已經沒有的牌不算選著
  const isMyTurn = !watch && state.currentTurn === state.mySeat;
  const combo = selectedCards.length > 0 ? detectCombo(selectedCards) : null;
  // 打不打得過（不管輪到誰，先選好牌時也看得到）；整局第一手有梅花 3 的人一定要出梅花 3
  const isFirstTurn = players.every((p) => p.cardCount === 13);
  const needs3C = lastPlay === null && isFirstTurn && myHand.includes("3C") && !selectedCards.includes("3C");
  const canBeat = !!combo && (lastPlay ? beats(lastPlay.combo, combo) : !needs3C);

  const toggle = (card: Card) => {
    if (watch) return; // 觀戰者：手牌不能點、不會浮起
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
  const eye = (id: string) => (viewers?.[id] ? <SpectateBadge count={viewers[id]} /> : undefined);
  return (
    <div className={`b2-root${watch ? " is-watch" : ""}`} data-b2-table>
      <div className="b2-stage" style={{ transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.s})`, "--el": `${fill.el}px`, "--er": `${fill.er}px`, "--b2-s": stage.s } as CSSProperties}>
        {([["t", 2], ["l", 3], ["r", 1]] as const).map(([side, offset]) => {
          const p = at(offset);
          if (!p) return null;
          const plate = <GamePlate seat={side} name={p.name} avatarUrl={p.avatarUrl} score={scores[p.id] ?? 0} plateId={p.seat} on={state.currentTurn === p.seat} style={platePos(side, fill)} viewers={eye(p.id)} />;
          return (
            <Fragment key={side}>
              {/* 觀戰者換人看：外面包一層 display:contents 的按鈕（版面不變，同撿紅點、十三支 .th-pick） */}
              {watch ? <button type="button" className="th-pick" data-th-pick={p.seat} aria-label={`看${p.name}的視角`} onClick={() => watch.onPick(p.seat)}>{plate}</button> : plate}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {backCenters(side, p.cardCount, fill).map(({ x, y }, i) => <img key={i} className="b2-bk" src={CARD_BACK_SRC} alt="" draggable={false} style={{ left: x - BACK.w / 2, top: y - BACK.h / 2, transform: `rotate(${BACK_ROT[side]}deg)` }} data-b2-back={side} />)}
              {p.cardCount > 0 && (
                <span className={`b2-cnt${p.cardCount <= 3 ? " is-low" : ""}`} style={countPos(side, p.cardCount, fill)} role="img" aria-label={`${p.name} 剩 ${p.cardCount} 張`} data-b2-count={side}>{p.cardCount}</span>
              )}
            </Fragment>
          );
        })}
        <GamePlate seat="b" me name={myName} avatarUrl={at(0)?.avatarUrl} score={scores[state.myId] ?? 0} plateId={state.mySeat} on={state.currentTurn === state.mySeat} style={platePos("b", fill)} viewers={eye(state.myId)} />
        {hands && <HandsTag {...hands} className="b2-hands" />}
        <span className="b2-chip" data-b2-base={baseScore}>底分 {baseScore}</span>
        <PlayArea lastPlay={lastPlay ? { cards: lastPlay.cards, comboType: COMBO_NAMES[lastPlay.combo.type], playerName: lastPlay.playerName } : null} />
        <div className={`b2-turn turn-pill${isMyTurn ? " on" : ""}`} data-b2-turn>
          {isMyTurn ? "輪到你出牌" : `等待 ${players.find((p) => p.seat === state.currentTurn)?.name || "..."}`}
        </div>

        {combo && <span className={`b2-pick${canBeat ? "" : " bad"}`} data-b2-pick>{COMBO_NAMES[combo.type]}{canBeat ? "" : lastPlay ? "（打不過）" : "（要先出梅花 3）"}</span>}
        <Hand cards={myHand} selectedCards={selectedCards} onToggleCard={toggle} fill={fill} />
        {!watch && <>
          <button type="button" className={`b2-btn is-play${illegal ? " is-off" : ""}`} disabled={!isMyTurn || selectedCards.length === 0} aria-disabled={!!illegal} onClick={play} data-b2-play>出牌</button>
          <button type="button" className="b2-btn is-pass" disabled={!isMyTurn || lastPlay === null} onClick={pass} data-b2-pass>Pass</button>
        </>}
        <Big2FeltMenu items={menuItems} spectate={spectate} />
        {children}
      </div>
      {/* 放在舞台外面：舞台有 transform，裡面的 fixed 會跟著縮放 */}
      {playError && <GameToast tone="error" role="alert" data-b2-error>{playError}</GameToast>}
    </div>
  );
}
