"use client";
// 大老二牌桌預覽（/big2/preview/table）：假資料，不接 API。右家名牌下面幾顆切換情境；可以選牌、出牌、Pass
import { useState } from "react";
import type { Card } from "@/lib/big2/constants";
import { detectCombo, type Combo } from "@/lib/big2/combo";
import { compareCardsDisplay } from "@/lib/big2/card";
import Big2Table, { type Big2TableState } from "./Big2Table";

export const PREVIEW_VIEWS = [["mine", "13 張"], ["few", "1／3／8"], ["wait", "等別人"], ["free", "自由"], ["one", "剩 1 張"]] as const;
export type PreviewView = (typeof PREVIEW_VIEWS)[number][0];
const NAMES = ["老闆", "小美", "阿明", "小華愛打大老二王"];
const FULL: Card[] = ["3C", "4D", "5S", "6H", "7C", "7H", "9S", "10H", "JC", "QD", "KS", "AH", "2S"];

function make(view: PreviewView): Big2TableState {
  const table: Card[] = view === "one" ? ["9C"] : view === "few" ? ["9C", "9D"] : ["9C", "9D", "9H", "4S", "4C"];
  const counts = view === "mine" ? [13, 13, 13, 13] : view === "few" ? [13, 8, 1, 3] : [view === "one" ? 1 : 13, 2, 8, 13];
  return {
    players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, cardCount: counts[seat], isFinished: false })),
    myId: "p0", mySeat: 0, myHand: (view === "one" ? ["2S"] : [...FULL]).sort(compareCardsDisplay),
    currentTurn: view === "wait" ? 3 : 0,
    lastPlay: view === "free" ? null : { seat: 2, cards: table, combo: detectCombo(table) as Combo, playerName: NAMES[2] },
    scores: { p0: 0, p1: -15, p2: 35, p3: -20 },
  };
}

export default function Big2TablePreview({ initial }: { initial: PreviewView }) {
  const [view, setView] = useState(initial);
  const [s, setS] = useState(() => make(initial));
  const next = { currentTurn: 1 };
  return (
    <Big2Table key={view} state={s} baseScore={10} myName={NAMES[0]}
      onPlay={(cards) => {
        setS({ ...s, ...next, myHand: s.myHand.filter((c) => !cards.includes(c)), lastPlay: { seat: 0, cards, combo: detectCombo(cards) as Combo, playerName: NAMES[0] } });
        return { success: true };
      }}
      onPass={() => setS({ ...s, ...next })}>
      <div style={{ left: 709, top: 160, width: 88, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
        {PREVIEW_VIEWS.map(([id, label]) => (
          <button key={id} type="button" data-b2-view={id} aria-pressed={view === id} onClick={() => { setView(id); setS(make(id)); }}
            style={{ height: 26, padding: 0, borderRadius: 8, fontSize: 10, whiteSpace: "nowrap", background: view === id ? "#C9A96E" : "rgba(0,0,0,.5)", color: view === id ? "#1b1614" : "#fff" }}>{label}</button>
        ))}
      </div>
    </Big2Table>
  );
}
