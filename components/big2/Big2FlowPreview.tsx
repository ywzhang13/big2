"use client";
// 大老二整場流程預覽（/big2/preview/flow）：假資料，不接 API，畫面用的都是正式元件。
// 按得動：建立房間 → 等人 → 牌桌 → 選單「解散房間」→ 確認框 → 等其他人同意 → 中途解散的總結算；最後一局「看整場結算」→ 總結算
import { useEffect, useState } from "react";
import { detectCombo, type Combo } from "@/lib/big2/combo";
import { compareCardsDisplay } from "@/lib/big2/card";
import { big2Final, big2HandResult } from "@/lib/big2/match";
import type { Card } from "@/lib/big2/constants";
import { CreateRoomShell, WaitingRoom } from "@/components/gameLobby/GameLobby";
import LeaveVote, { LeaveConfirm, type LeaveVoteState } from "@/components/gameLobby/LeaveVote";
import { AuthBar } from "@/components/gameLobby/MjLobbyAuth";
import Big2Ended from "./Big2Ended";
import { Big2Brand } from "./Big2Lobby";
import Big2Result from "./Big2Result";
import Big2Table from "./Big2Table";
import { BIG2_SECTIONS, waitingSummary } from "./room";

export type FlowView = "create" | "wait" | "table" | "menu" | "rules" | "ask" | "vote" | "mine" | "result" | "last" | "final" | "dissolved" | "empty";

const NAMES = ["老闆", "小美", "阿明", "金牌小華大哥哥"];
const PLAYERS = NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, cardCount: 13, isFinished: false }));
const HAND: Card[] = ["3C", "4D", "5S", "6H", "7C", "7H", "9S", "10H", "JC", "QD", "KS", "AH", "2S"];
/** 每局誰贏；其他三家照順序輪流剩下面三種 */
const WINNERS = [0, 2, 1, 0, 3, 0, 2, 3];
const LEFT: Card[][] = [["3C", "9D"], ["4C", "6D", "8H", "10S", "JD"], ["5C", "2H", "KC"]];
const handsOf = (k: number) => PLAYERS.map((p) => ({ player_id: p.id, seat: p.seat, hand: p.seat === WINNERS[k] ? [] : LEFT[(p.seat + k) % 3] }));
const BASE = 5;
const finalOf = (played: number) => big2Final(NAMES.map((playerName, seat) => ({ seat, playerName })),
  { totalHands: 8, baseScore: BASE, history: Array.from({ length: played }, (_, i) => big2HandResult(i + 1, handsOf(i), BASE)) });
const scoresAfter = (played: number) => Object.fromEntries(finalOf(played).rows.map((r) => [`p${r.seat}`, r.totalScore]));
const voteBy = (seat: number): LeaveVoteState => ({ requesterSeat: seat, requesterName: NAMES[seat], approvedIds: [], deniedIds: [], needed: 3, approvedCount: 0, deniedCount: 0, idleSeats: [], idleAfterSec: 180 });

export default function Big2FlowPreview({ initial }: { initial: FlowView }) {
  const [view, setView] = useState(initial);
  useEffect(() => {
    if (view === "menu" || view === "rules") document.querySelector<HTMLButtonElement>("[data-gpm-open]")?.click();
    if (view === "rules") setTimeout(() => document.querySelector<HTMLButtonElement>("[data-menu-rules]")?.click()); // 等選單畫出來
    if (view !== "mine") return;
    const t = setTimeout(() => setView("dissolved"), 4000);
    return () => clearTimeout(t);
  }, [view]);
  const ok = async () => ({ ok: true });
  const user = { id: "preview", displayName: NAMES[0], pictureUrl: null, isGuest: true };

  if (view === "create") return <CreateRoomShell game="big2" className="mjl" brand={<Big2Brand />} top={<AuthBar user={user} onSignOut={() => {}} />} sections={BIG2_SECTIONS}
    initialName={{ name: NAMES[0], fromLine: true }} busy={false} error="" onCreate={() => setView("wait")} onBack={() => {}} />;
  if (view === "wait") return <WaitingRoom game="big2" className="mjl" code="1234" inviteUrl="/big2#room=1234" summary={waitingSummary({ totalHands: 8, baseScore: BASE })} isHost
    onStart={async () => { setView("table"); return { ok: true }; }} onLeave={async () => { setView("create"); return { ok: true }; }}
    seats={PLAYERS.map((p) => ({ id: p.id, seat: p.seat, name: p.name, avatarUrl: null, me: p.seat === 0, host: p.seat === 0 }))} />;
  if (view === "final" || view === "dissolved" || view === "empty") return <Big2Ended rounds mySeat={0} onLobby={() => setView("create")} onHome={() => {}}
    closed={{ endReason: view === "final" ? "completed" : "dissolved", players: [], final: view === "empty" ? null : finalOf(view === "final" ? 8 : 5) }} />;
  if (view === "result" || view === "last") {
    const no = view === "last" ? 8 : 3, hands = handsOf(no - 1), win = WINNERS[no - 1];
    return <Big2Result baseScore={BASE} handNo={no} last={view === "last"} onLobby={() => setView("create")} onNext={async () => { setView(view === "last" ? "final" : "table"); return null; }}
      state={{ players: PLAYERS, myId: "p0", mySeat: 0, scores: scoresAfter(no - 1), finishedHands: Object.fromEntries(hands.map((h) => [h.player_id, h.hand])), readyPlayers: new Set(["p1"]),
        winnerLastPlay: { cards: ["6C", "6S", "9D", "9H", "9S"], comboType: "fullHouse", playerName: NAMES[win] } }} />;
  }
  const table: Card[] = ["9C", "9D", "9H", "4S", "4C"];
  return (
    <>
      <Big2Table baseScore={BASE} hands={{ handNo: 1, totalHands: 8 }} myName={NAMES[0]} menuItems={[{ label: "解散房間", onClick: () => setView("ask"), attr: "leave" }]}
        state={{ players: PLAYERS, mySeat: 0, myId: "p0", myHand: [...HAND].sort(compareCardsDisplay), currentTurn: 0, scores: {}, lastPlay: { seat: 2, cards: table, combo: detectCombo(table) as Combo, playerName: NAMES[2] } }}
        onPlay={() => { setView("result"); return { success: true }; }} onPass={() => setView("result")} />
      {view === "ask" && <LeaveConfirm onCancel={() => setView("table")} onConfirm={() => setView("mine")} />}
      {(view === "vote" || view === "mine") && <LeaveVote vote={voteBy(view === "mine" ? 0 : 1)} myId="p0" mySeat={0} onCheck={ok} onVote={async (yes) => { setView(yes ? "dissolved" : "table"); return { ok: true }; }} />}
    </>
  );
}
