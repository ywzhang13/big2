"use client";
// 大老二結算預覽（/big2/preview/result）：假資料，不接 API。左下切換情境；「下一局」按得動（送出中 → 已同意）
import { useState } from "react";
import type { Card } from "@/lib/big2/constants";
import Big2Result, { type Big2ResultState } from "./Big2Result";

export const RESULT_VIEWS = [["mine", "我按了"], ["others", "別人按了"], ["none", "沒人按"], ["win", "我贏"], ["max", "三家剩 13 張"]] as const;
export type ResultView = (typeof RESULT_VIEWS)[number][0];
const NAMES = ["小宜", "小美", "阿明", "阿國"], LONG = ["金牌小華大哥哥", "小美", "隔壁老王的兒子", "台北車站一姐啊"];
const THIRTEEN: Card[] = ["AC", "2D", "2S", "3H", "4C", "5D", "6S", "8H", "9C", "10D", "JS", "QH", "KC"];
const HANDS: Record<string, Card[][]> = {
  base: [["2H", "5C", "9D", "KS"], [], THIRTEEN, ["3D", "4S", "7H", "8C", "10S", "JD", "QC", "KH"]],
  win: [[], ["2H", "5C", "9D", "KS"], THIRTEEN, ["3D"]],
  max: [THIRTEEN, [], ["AD", "2C", "2H", "3S", "4D", "5S", "6C", "8D", "9H", "10C", "JH", "QS", "KD"], ["AH", "3C", "3D", "4H", "4S", "5C", "5H", "7C", "7D", "7S", "8S", "QD", "KH"]],
};

function make(view: ResultView): Big2ResultState {
  const key = view === "win" || view === "max" ? view : "base", hands = HANDS[key], names = view === "max" ? LONG : NAMES;
  const win = hands.findIndex((h) => h.length === 0);
  return {
    players: names.map((name, seat) => ({ id: `p${seat}`, name, seat, cardCount: hands[seat].length, isFinished: seat === win, finishOrder: seat === win ? 1 : undefined })),
    myId: "p0", mySeat: 0, finishedHands: Object.fromEntries(hands.map((h, i) => [`p${i}`, h])), scores: { p0: -80, p1: 120, p2: 35, p3: -75 },
    winnerLastPlay: { cards: ["6C", "6S", "9D", "9H", "9S"], comboType: "fullHouse", playerName: names[win] },
    readyPlayers: new Set(view === "mine" ? ["p0", "p1"] : view === "others" ? ["p1"] : []),
  };
}

export default function Big2ResultPreview({ initial }: { initial: ResultView }) {
  const [view, setView] = useState(initial);
  const [s, setS] = useState(() => make(initial));
  return (
    <div style={{ position: "fixed", inset: 0, background: "#063d25" }}>
      <Big2Result key={view} state={s} baseScore={view === "max" ? 100 : 5} onLobby={() => { location.href = "/big2"; }}
        onNext={async () => {
          await new Promise((r) => setTimeout(r, 700));
          setS((p) => ({ ...p, readyPlayers: new Set([...p.readyPlayers, p.myId]) }));
          return null;
        }} />
      <div style={{ position: "fixed", left: 8, bottom: 8, zIndex: 60, display: "flex", gap: 4, opacity: .8 }}>
        {RESULT_VIEWS.map(([id, label]) => (
          <button key={id} type="button" data-res-view={id} aria-pressed={view === id} onClick={() => { setView(id); setS(make(id)); }}
            style={{ height: 22, padding: "0 5px", borderRadius: 6, fontSize: 10, background: view === id ? "#C9A96E" : "rgba(0,0,0,.6)", color: view === id ? "#1b1614" : "#fff" }}>{label}</button>
        ))}
      </div>
    </div>
  );
}
