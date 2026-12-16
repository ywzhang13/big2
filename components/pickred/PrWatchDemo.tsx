"use client";
// 撿紅點觀戰試玩頁（阿妍規劃 B8）：不開房、不接 API。四家都是電腦（previewGame 的規則引擎＋電腦玩家），觀戰者畫面和正式觀戰同一個 PrWatchRoom：
//   ・view＝伺服器同一支 spectatorView（只有被看那家的手牌，其他三家只有張數，切到的牌不給）
//   ・事件＝只有公開的（to＝"all"），照 sv 一批批交給牌桌，跟正式觀戰從公開頻道收到的一樣
//   ・聊天、互動：每隔幾秒由電腦玩家送一則快捷句或丟一個特效（直接交給聊天、特效的接收端）
//   點別家名牌＝換人看（試玩不用等同意）；整場打完出總結算
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createMatch, recordHand, startHand, type HandState, type MatchState, type Seat } from "@/lib/pickred";
import type { PickredGameState, PrSeatPlayer } from "@/lib/pickred/db";
import { spectatorView } from "@/lib/pickred/spectateView";
import { receiveSocialChat, PHRASES } from "@/lib/social/chatClient";
import { receiveSocialFx } from "@/lib/social/fx/transport";
import { PortraitHint } from "@/components/gameLobby/MjLobbyAuth";
import PrWatchRoom from "./PrWatchRoom";
import { actor, apply, botAct, SEAT_NAMES } from "./previewGame";
import type { PrBatch, PrRecord } from "./usePickredRoom";
import type { PrWatchView } from "./usePickredWatch";
import "@/components/thirteen/thWatch.css";

const ROOM = { roomId: "demo-watch", code: "DEMO" };
const PLAYERS: PrSeatPlayer[] = SEAT_NAMES.map((name, seat) => ({ id: `demo-p${seat}`, name, seat: seat as Seat, userId: null, avatarUrl: null }));
const FX = ["heart", "money", "egg", "punch", "clap"] as const;

interface Sim { match: MatchState; hand: HandState | null; nextReady: string[]; sv: number }

/** 跳過前面幾局（電腦直接打完，不播）：從第 from 局開始看 */
function skipTo(from: number): Sim {
  let match = createMatch({ rounds: 1, baseScore: 1, double130: false }, 0);
  while (match.handNo < Math.min(from, match.totalHands)) {
    let h = startHand(match);
    for (let i = 0; i < 400 && h.phase !== "settled"; i++) {
      const seat = actor(h);
      const act = seat === null ? null : botAct(h, seat);
      if (seat === null || !act) { h = startHand(match); continue; } // 異常局：重開
      const r = apply(h, seat, act);
      if (r.ok) h = r.state;
    }
    match = recordHand(match, h);
  }
  return { match, hand: null, nextReady: [], sv: 1 };
}

export default function PrWatchDemo({ fast, from }: { fast: boolean; from: number }) {
  const router = useRouter();
  const sinkRef = useRef<((b: PrBatch) => void) | null>(null);
  const [seat, setSeat] = useState<Seat>(0);
  const seatRef = useRef(seat);
  useEffect(() => { seatRef.current = seat; }, [seat]);
  const sim = useRef<Sim | null>(null);
  const [view, setView] = useState<PrWatchView | null>(null);
  const [closed, setClosed] = useState<PrRecord | null>(null);
  const k = fast ? 0.25 : 1;

  const viewOf = useCallback((s: Sim, target: Seat): PrWatchView => {
    const st: PickredGameState = { stateVersion: s.sv, settings: s.match.settings, hostUserId: null, startedAt: null, players: PLAYERS, match: s.match, hand: s.hand, nextReady: s.nextReady };
    const p = PLAYERS[target];
    return {
      ...spectatorView(st, target), ...ROOM, code: ROOM.code, status: "playing", sv: s.sv,
      target: { playerId: p.id, name: p.name, seat: target },
      spectatorCounts: { [p.id]: 1 },
      channels: { public: "", spectator: "" },
    };
  }, []);

  // 牌局：電腦一步一步打，每一步的公開事件一批送給牌桌，再換新的 view
  useEffect(() => {
    sim.current = skipTo(from);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const emit = (events: { type: string; payload: Record<string, unknown> }[]) => {
      const s = sim.current!;
      if (events.length) sinkRef.current?.({ sv: s.sv, events: events.map((e) => ({ type: e.type, payload: { ...e.payload, sv: s.sv } })) });
      setView(viewOf(s, seatRef.current));
    };
    const step = () => {
      const s = sim.current!;
      let wait = 1000;
      if (!s.hand) {
        s.hand = startHand(s.match);
        s.sv++;
        emit([{ type: "hand_start", payload: { handNo: s.hand.handNo, dealer: s.hand.dealer, batchId: s.hand.batchId } }]);
        wait = 1400;
      } else if (s.hand.phase === "settled" || s.hand.phase === "anomaly") {
        if (s.match.finished) {
          // 伺服器在最後一步就關房：觀戰畫面 API 之後回 410 附紀錄
          setClosed({ roomCode: ROOM.code, endReason: "completed", players: PLAYERS.map((p) => ({ seat: p.seat, playerName: p.name, totalScore: s.match.totals[p.seat] })) });
          return;
        }
        if (s.hand.phase === "anomaly") { s.hand = null; s.nextReady = []; step(); return; }
        // 四家一個一個按「下一局」
        const nx = PLAYERS.find((p) => !s.nextReady.includes(p.id));
        if (nx) { s.nextReady = [...s.nextReady, nx.id]; emit([]); wait = 1200; }
        else { s.hand = null; s.nextReady = []; wait = 200; }
      } else {
        const who = actor(s.hand);
        const act = who === null ? null : botAct(s.hand, who);
        if (who === null || !act) return;
        const r = apply(s.hand, who, act);
        if (!r.ok) return;
        s.hand = r.state;
        if (s.hand.phase === "settled") s.match = recordHand(s.match, s.hand);
        s.sv++;
        const pub = r.events.filter((e) => e.to === "all").map((e) => { const { type, ...rest } = e; return { type, payload: { ...rest, to: undefined } as Record<string, unknown> }; });
        emit(pub);
        wait = act.kind === "cut" ? 4200 : act.kind === "redeal" ? 1200 : 2600;
      }
      timer = setTimeout(step, wait * k);
    };
    timer = setTimeout(step, 600 * k);
    return () => { if (timer) clearTimeout(timer); };
  }, [from, k, viewOf]);

  // 換人看：照新的座位重算 view（牌桌換一個重掛）
  useEffect(() => { if (sim.current) setView(viewOf(sim.current, seat)); }, [seat, viewOf]);

  // 聊天、互動：每 6 秒一次，輪流快捷句和丟特效
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => {
      if (closed) return;
      n++;
      const from = PLAYERS[n % 4], to = PLAYERS[(n + 1 + (n % 3)) % 4];
      if (n % 2) {
        const ph = PHRASES[n % PHRASES.length];
        receiveSocialChat({ id: `demo-c${n}`, kind: "text", from: from.id, fromName: from.name, fromSeat: from.seat, text: ph.text, phrase: ph.id, ts: Date.now() });
      } else if (to.seat !== from.seat) {
        receiveSocialFx({ id: `demo-f${n}`, effect: FX[(n / 2) % FX.length], from: from.id, fromName: from.name, fromSeat: from.seat, to: to.id, toName: to.name, toSeat: to.seat, ts: Date.now() });
      }
    }, 6000 * k);
    return () => clearInterval(t);
  }, [closed, k]);

  const back = () => router.push("/pickred");
  if (!view) return <div className="pr-root pr-watch-loading" data-pr-watch-loading>進入觀戰中…</div>;
  return (
    <>
      <PrWatchRoom key={seat} target={{ ...ROOM, seat }} view={view} closed={closed} sinkRef={sinkRef} account="demo" demo fast={fast}
        onLeave={back} onLobby={back} onPick={(s) => setSeat(s as Seat)} />
      <PortraitHint label="返回大廳" onClick={back} />
    </>
  );
}
