"use client";
// 大老二聊天、互動特效、音效預覽（/big2/preview/social，決策 167）：假資料、不接 API；牌桌、結算、聊天、特效、音效用的都是正式元件。
//   真的可以打：自己出牌、Pass，其他三家由電腦出（只會單張和對子）；打完進每局結算，「下一局」重新發牌。?still＝電腦不出牌（量版面用）
//   「試」：逐個試聽音效、叫別家說話、叫別家丟自己
//   發牌、出牌、電腦玩家也給觀戰試玩頁用（Big2WatchDemo）
import { useEffect, useRef, useState } from "react";
import { ALL_CARDS, type Card } from "@/lib/big2/constants";
import { compareCards, compareCardsDisplay, getCardRank } from "@/lib/big2/card";
import { detectCombo, type Combo } from "@/lib/big2/combo";
import { beats } from "@/lib/big2/compare";
import type { GameState } from "@/lib/big2/gameState";
import type { ChatMessage, EffectEvent } from "@/lib/social/events";
import { PHRASES, receiveSocialChat } from "@/lib/social/chatClient";
import { receiveSocialFx } from "@/lib/social/fx/transport";
import Big2Result, { type Big2ResultState } from "./Big2Result";
import Big2Social from "./Big2Social";
import Big2Table from "./Big2Table";
import { big2Remind, dealCues, oneCue, passCue, playCue, playCues, useBig2Sfx, useBig2TurnRemind, winCue } from "./sfx";

export const NAMES = ["老闆", "小美", "阿明", "小華愛打大老二王"];
const CODE = "0000", ROOM = "preview", BASE = 5;
const JOIN = { roomId: ROOM, code: CODE, playerId: "p0", seat: 0, channel: "" };
const EFFECTS = ["heart", "money", "clap", "egg", "water", "punch"] as const;
const LINES = ["大家好", "這把牌好爛", "快一點啦", "好牌！", "等等我先想一下要怎麼出"];
let seq = 0;

export type Game = Pick<GameState, "status" | "players" | "myId" | "mySeat" | "currentTurn" | "lastPlay" | "scores" | "finishedHands" | "readyPlayers" | "winnerLastPlay"> & { hands: Card[][]; passes: number; handNo: number };
export function deal(handNo: number, scores: Record<string, number>, still: boolean): Game {
  const deck = [...ALL_CARDS];
  if (!still) for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const hands = [0, 1, 2, 3].map((seat) => deck.filter((_, i) => i % 4 === seat).sort(compareCardsDisplay));
  const table: Card[] = ["9C", "9D", "9H", "4S", "4C"];
  return { status: "playing", handNo, hands, passes: 0, scores, myId: "p0", mySeat: 0, readyPlayers: new Set(),
    currentTurn: still ? 0 : hands.findIndex((h) => h.includes("3C")), lastPlay: still ? { seat: 2, cards: table, combo: detectCombo(table) as Combo, playerName: NAMES[2] } : null,
    players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, cardCount: 13, isFinished: false, avatarUrl: null })) };
}
function play(g: Game, seat: number, cards: Card[]): Game {
  const hands = g.hands.map((h, i) => (i === seat ? h.filter((c) => !cards.includes(c)) : h)), over = hands[seat].length === 0;
  const combo = detectCombo(cards) as Combo;
  const next = { ...g, hands, passes: 0, currentTurn: (seat + 1) % 4, lastPlay: { seat, cards, combo, playerName: NAMES[seat] },
    players: g.players.map((p) => (p.seat === seat ? { ...p, cardCount: hands[seat].length, isFinished: over } : p)) };
  return over ? { ...next, status: "finished", finishedHands: Object.fromEntries(hands.map((h, i) => [`p${i}`, h])), winnerLastPlay: { cards, comboType: combo.type, playerName: NAMES[seat] } } : next;
}
const pass = (g: Game): Game => ({ ...g, passes: g.passes === 2 ? 0 : g.passes + 1, currentTurn: (g.currentTurn + 1) % 4, lastPlay: g.passes === 2 ? null : g.lastPlay });
/** 電腦：最小的、打得過的單張或對子；桌上是五張就 Pass */
export function botMove(g: Game): Game {
  const seat = g.currentTurn, h = [...g.hands[seat]].sort(compareCards);
  const pairs = h.flatMap((a, i) => h.slice(i + 1).filter((b) => getCardRank(a) === getCardRank(b)).map((b) => [a, b]));
  const pick = !g.lastPlay ? (h.includes("3C") ? ["3C"] : h.slice(0, 1))
    : [...h.map((c) => [c]), ...pairs].find((cs) => { const c = detectCombo(cs as Card[]); return !!c && beats(g.lastPlay!.combo, c); });
  return pick ? play(g, seat, pick as Card[]) : pass(g);
}

const say = (seat: number, text: string) => receiveSocialChat({ id: `pv${++seq}`, kind: "text", from: `p${seat}`, fromName: NAMES[seat], fromSeat: seat, text, ts: Date.now() } as ChatMessage, "p0", CODE);
const toss = (from: number, to: number, effect: string) => ({ id: `pv${++seq}`, effect, from: `p${from}`, fromName: NAMES[from], fromSeat: from, to: `p${to}`, toName: NAMES[to], toSeat: to, ts: Date.now() }) as EffectEvent;

/** 假的伺服器：聊天、丟特效都回成功（冷卻照正式的：聊天 2 秒、輕組互動 3.5 秒、重組互動 5 秒），送出後小美回一句 */
function useFakeApi() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    const real = window.fetch, sent: ChatMessage[] = [];
    window.fetch = async (input, init) => {
      const u = String(input);
      if (!u.includes("/api/game/")) return real(input, init);
      if (u.includes("/chat/history")) return Response.json({ roomId: ROOM, limit: 200, role: "player", messages: sent });
      const b = JSON.parse(String(init?.body ?? "{}")) as { text?: string; phrase?: string; effect?: string; to?: string };
      if (u.includes("/effect")) return Response.json({ ok: true, effect: toss(0, Number(b.to!.slice(1)), b.effect!), cooldownMs: ["egg", "water", "punch"].includes(b.effect!) ? 5000 : 3500 });
      const text = b.text ?? PHRASES.find((p) => p.id === b.phrase)?.text ?? "";
      const message: ChatMessage = { id: `pv${++seq}`, kind: "text", from: "p0", fromName: NAMES[0], fromSeat: 0, text, ts: Date.now() };
      sent.push(message);
      setTimeout(() => say(1, LINES[seq % LINES.length]), 1500);
      return Response.json({ ok: true, message });
    };
    const t = setTimeout(() => setOk(true)); // 換好才開始畫牌桌（聊天一掛上就讀紀錄）
    return () => { clearTimeout(t); window.fetch = real; };
  }, []);
  return ok;
}

export default function Big2SocialPreview({ auto }: { auto: boolean }) {
  return useFakeApi() ? <Play auto={auto} /> : null;
}

function Play({ auto }: { auto: boolean }) {
  const [g, setG] = useState<Game | null>(null);
  const [panel, setPanel] = useState(false);
  const fxAt = useRef(0);
  // 瀏覽器點過畫面才准出聲，所以按「開始」才發第一局
  const start = () => setG(deal(1, {}, !auto));
  useEffect(() => { if (!auto) { const t = setTimeout(() => setG(deal(1, {}, true))); return () => clearTimeout(t); } }, [auto]);
  const turn = g?.status === "playing" ? g.currentTurn : -1;
  useEffect(() => {
    if (!auto || panel || turn <= 0) return; // 試聽時先停，聲音才不會混在一起
    const t = setTimeout(() => setG((x) => x && botMove(x)), 1300);
    return () => clearTimeout(t);
  }, [auto, panel, turn]);
  const [empty] = useState(() => ({ status: "waiting" as const, players: [], myId: "p0", mySeat: 0, myHand: [], currentTurn: -1, lastPlay: null }));
  const [view, setView] = useState<{ g: Game; state: GameState } | null>(null);
  if (g && view?.g !== g) setView({ g, state: { roomCode: CODE, passCount: g.passes, roundStarter: 0, hostId: "p0", readyCheck: false, ...g, myHand: g.hands[0] } });
  const state = view?.state ?? null;
  useBig2Sfx(state ?? empty);
  useBig2TurnRemind(auto && !panel && turn === 0);

  if (!g || !state) return <div className="b2-root" style={{ display: "grid", placeItems: "center" }}><button type="button" className="b2-btn is-play" data-b2-start onClick={start}>開始</button></div>;
  const tries: [string, () => void][] = [
    ["發牌", () => playCues(dealCues())], ["自己出牌", () => playCues([playCue(true)])], ["別家出牌", () => playCues([playCue(false)])],
    ["自己 Pass", () => playCues([passCue(true)])], ["別家 Pass", () => playCues([passCue(false)])], ["太久沒出", big2Remind],
    ["自己剩一張", () => playCues([playCue(true), oneCue(true)])], ["別家剩一張", () => playCues([playCue(false), oneCue(false)])], ["自己贏", () => playCues([winCue()])],
    ...[1, 2, 3].map((s): [string, () => void] => [`${["右", "對", "左"][s - 1]}家說話`, () => say(s, LINES[++seq % LINES.length])]),
    ["別家丟我", () => receiveSocialFx(toss(1 + (fxAt.current % 3), 0, EFFECTS[fxAt.current++ % 6]))], ["別家互丟", () => receiveSocialFx(toss(3, 1, EFFECTS[fxAt.current++ % 6]))],
    ["看結算", () => { setPanel(false); setG(play({ ...g, hands: g.hands.map((h, i) => (i === 0 ? ["2S"] : h)) }, 0, ["2S"])); }],
  ];
  return (
    <>
      {g.status === "finished"
        ? <Big2Result state={state as Big2ResultState} baseScore={BASE} handNo={g.handNo} onLobby={() => setG(deal(1, {}, !auto))} onNext={async () => { setG(deal(g.handNo + 1, {}, !auto)); return null; }} />
        : <Big2Table state={state} baseScore={BASE} hands={{ handNo: g.handNo, totalHands: 8 }} myName={NAMES[0]}
            onPlay={(cards) => { setG(play(g, 0, cards)); return { success: true }; }} onPass={() => setG(pass(g))}>
            <button type="button" onClick={() => setPanel(true)} data-b2-try style={{ left: 150, top: 222, width: 56, height: 32, borderRadius: 16, background: "#C9A96E", color: "#1b1614", fontWeight: 800 }}>試</button>
          </Big2Table>}
      <Big2Social phase={g.status === "finished" ? "result" : "table"} join={JOIN} account="preview" guest={false} players={g.players} hand={g.handNo} />
      {panel && (
        <div data-b2-try-panel style={{ position: "fixed", left: "50%", top: 6, transform: "translateX(-50%)", zIndex: 80, width: 480, display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6, padding: 8, borderRadius: 12, background: "rgba(27,22,20,.94)", border: "1px solid #C9A96E" }}>
          {[...tries, ["關閉", () => setPanel(false)] as [string, () => void]].map(([label, fn]) => (
            <button key={label} type="button" onClick={fn} style={{ height: 38, borderRadius: 8, fontSize: 13, fontWeight: 700, background: label === "關閉" ? "none" : "#C9A96E", border: "1px solid #C9A96E", color: label === "關閉" ? "#F0D68A" : "#1b1614" }}>{label}</button>
          ))}
        </div>
      )}
    </>
  );
}
