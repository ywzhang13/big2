"use client";
// 大老二觀戰試玩頁（阿妍規劃 B11，同撿紅點 PrWatchDemo）：不開房、不接 API。四家都是電腦（Big2SocialPreview 的發牌、出牌、電腦玩家），
//   觀戰者畫面和正式觀戰同一個 Big2WatchRoom：
//   ・view＝和觀戰畫面 API 同樣的欄位：只有被看那家的手牌，其他三家只有張數；局間才有四家剩牌
//   ・每局打完照伺服器的順序：公開頻道送 game_over，view 變局間；四家一個一個按下一局再發牌
//   ・最後一局打完伺服器馬上關房：view 停在出牌中、只收到 game_over（帶總結算），接著 410
//   ・聊天、互動：每隔幾秒由電腦玩家送一則快捷句或丟一個特效（直接交給聊天、特效的接收端）
//   點別家名牌＝換人看（試玩不用等同意）
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Card } from "@/lib/big2/constants";
import { calculateScore } from "@/lib/big2/scoring";
import type { Big2Final } from "@/lib/big2/match";
import { receiveSocialChat, PHRASES } from "@/lib/social/chatClient";
import { receiveSocialFx } from "@/lib/social/fx/transport";
import { PortraitHint } from "@/components/gameLobby/MjLobbyAuth";
import Big2WatchRoom from "./Big2WatchRoom";
import { botMove, deal, NAMES, type Game } from "./Big2SocialPreview";
import { roundResults, type Big2Closed } from "./room";
import type { Big2Over, Big2WatchView } from "./useBig2Watch";
import "@/components/thirteen/thWatch.css";

const ROOM = { roomId: "demo-watch", code: "DEMO" };
const BASE = 5, TOTAL = 4;
const FX = ["heart", "money", "egg", "punch", "clap"] as const;

interface Sim { g: Game; sv: number; history: number[][]; doubled: number[]; wins: number[] }

/** 整場總結算（同 lib/big2/match.ts 的欄位）：名次同分並列 */
function finalOf(s: Sim): Big2Final {
  const totals = [0, 1, 2, 3].map((i) => s.history.reduce((t, h) => t + h[i], 0));
  return { totalHands: TOTAL, handsPlayed: s.history.length, baseScore: BASE,
    rows: totals.map((t, seat) => ({ seat, playerName: NAMES[seat], totalScore: t, rank: 1 + totals.filter((x) => x > t).length, wins: s.wins[seat], doubled: s.doubled[seat] })) };
}

export default function Big2WatchDemo({ fast, from }: { fast: boolean; from: number }) {
  const router = useRouter();
  const [seat, setSeat] = useState(0);
  const seatRef = useRef(seat);
  useEffect(() => { seatRef.current = seat; }, [seat]);
  const sim = useRef<Sim | null>(null);
  const [view, setView] = useState<Big2WatchView | null>(null);
  const [over, setOver] = useState<Big2Over | null>(null);
  const [closed, setClosed] = useState<Big2Closed | null>(null);
  const k = fast ? 0.25 : 1;

  const viewOf = useCallback((s: Sim, target: number): Big2WatchView => {
    const g = s.g, me = `p${target}`, finished = g.status === "finished";
    return {
      ...ROOM, status: finished ? "finished" : "playing", sv: s.sv, target: { playerId: me, name: NAMES[target], seat: target }, spectatorCounts: { [me]: 1 },
      channels: { public: "", spectator: "" }, currentTurn: g.currentTurn, lastPlay: g.lastPlay, passCount: g.passes, roundStarter: 0, scores: g.scores, baseScore: BASE,
      totalHands: TOTAL, handNo: g.handNo, readyPlayers: [...g.readyPlayers], players: g.players,
      targetHand: finished ? g.finishedHands?.[me] ?? [] : g.hands[target], finishedHands: finished ? g.finishedHands : undefined,
    };
  }, []);

  // 牌局：電腦一步一步打，每一步換新的 view；從第 from 局開始（之前的局分數當 0）
  useEffect(() => {
    sim.current = { g: deal(from, {}, false), sv: 1, history: Array.from({ length: from - 1 }, () => [0, 0, 0, 0]), doubled: [0, 0, 0, 0], wins: [0, 0, 0, 0] };
    setView(viewOf(sim.current, seatRef.current));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const step = () => {
      const s = sim.current!;
      let wait = 1300;
      if (s.g.status === "playing") {
        s.g = botMove(s.g);
        s.sv++;
        if (s.g.status === "finished") {
          const r = roundResults(s.g, BASE);
          s.history.push([0, 1, 2, 3].map((i) => r[i].roundScore));
          r.forEach((x, i) => { if (x.win) s.wins[i]++; if (x.hand && x.hand.length > 0 && calculateScore(x.hand as Card[], BASE) < -x.hand.length * BASE) s.doubled[i]++; });
          const lastPlay = s.g.winnerLastPlay ?? null;
          const isLast = s.g.handNo >= TOTAL;
          setOver({ sv: s.sv, handNo: s.g.handNo, hands: s.g.finishedHands!, lastPlay, final: isLast ? finalOf(s) : null });
          if (isLast) { // 伺服器在最後一步就關房：view 停在出牌中，接著 410
            setClosed({ roomCode: ROOM.code, endReason: "completed", players: NAMES.map((n, i) => ({ seat: i, playerName: n, totalScore: 0 })), final: finalOf(s) } as Big2Closed);
            return;
          }
          wait = 1500;
        }
      } else {
        // 四家一個一個按「下一局」，到齊就發下一局（累計加上這局）
        const nx = s.g.players.find((p) => !s.g.readyPlayers.has(p.id));
        if (nx) { s.g = { ...s.g, readyPlayers: new Set([...s.g.readyPlayers, nx.id]) }; s.sv++; wait = 1200; }
        else {
          const r = roundResults(s.g, BASE);
          s.g = deal(s.g.handNo + 1, Object.fromEntries(r.map((x) => [x.id, x.score])), false);
          s.sv++;
        }
      }
      setView(viewOf(s, seatRef.current));
      timer = setTimeout(step, wait * k);
    };
    timer = setTimeout(step, 1200 * k);
    return () => { if (timer) clearTimeout(timer); };
  }, [from, k, viewOf]);

  // 換人看：照新的座位重算 view（牌桌換一個重掛）
  useEffect(() => { if (sim.current && !closed) setView(viewOf(sim.current, seat)); }, [seat, viewOf, closed]);

  // 聊天、互動：每 6 秒一次，輪流快捷句和丟特效
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => {
      if (closed) return;
      n++;
      const a = n % 4, b = (n + 1 + (n % 3)) % 4;
      if (n % 2) {
        const ph = PHRASES[n % PHRASES.length];
        receiveSocialChat({ id: `demo-c${n}`, kind: "text", from: `p${a}`, fromName: NAMES[a], fromSeat: a, text: ph.text, phrase: ph.id, ts: Date.now() });
      } else if (a !== b) {
        receiveSocialFx({ id: `demo-f${n}`, effect: FX[(n / 2) % FX.length], from: `p${a}`, fromName: NAMES[a], fromSeat: a, to: `p${b}`, toName: NAMES[b], toSeat: b, ts: Date.now() });
      }
    }, 6000 * k);
    return () => clearInterval(t);
  }, [closed, k]);

  const back = () => router.push("/big2");
  if (!view) return <div className="b2-root b2-watch-loading" data-b2-watch-loading>進入觀戰中…</div>;
  return (
    <>
      <Big2WatchRoom key={seat} target={{ ...ROOM, seat }} view={view} closed={closed} over={over} account="demo" demo
        onLeave={back} onLobby={back} onPick={(s) => setSeat(s)} />
      <PortraitHint label="返回大廳" onClick={back} />
    </>
  );
}
