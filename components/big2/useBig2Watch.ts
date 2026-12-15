"use client";
// 大老二觀戰者的資料同步（阿妍規劃 B10；做法同 components/pickred/usePickredWatch，只讀）。作弊防線在伺服器，這裡只走觀戰者能用的管道：
//   ・GET /api/game/spectate/view：每次都重新檢查有沒有被同意；只有同意那一家的手牌，其他三家只有張數（lib/big2/spectateView.ts）
//   ・房間公開頻道 big2-<房號>：收到任何事件就重抓一次（大老二牌桌沒有要逐步播的動畫，直接照新的 view 畫）；不訂閱任何玩家的座位頻道、不帶 playerId 讀狀態
//   ・觀戰者通行票（公開頻道＋自己的觀戰頻道，3 分鐘）；拿不到就靠保險輪詢
// 被收回＝403；整場打完、中途解散＝410 附紀錄；沒有紀錄的關房＝404
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Card } from "@/lib/constants";
import { compareCardsDisplay } from "@/lib/card";
import type { Player } from "@/lib/gameState";
import type { Big2TableState } from "./Big2Table";
import { big2ClosedOfResponse, type Big2Closed } from "./room";
import { getRealtimeClient } from "@/lib/realtime/client";
import { mjFetch } from "@/lib/mahjong/clientAuth";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/mahjong/syncPolicy";
import type { WatchTarget } from "@/components/spectate/watchResume";

/** 觀戰畫面 API 的回應（lib/spectate/routes.ts view＋lib/big2/spectateView.ts）：targetHand＝被看那一家的手牌，其他三家只有張數 */
export interface Big2WatchView {
  roomId: string;
  code: string;
  status: "playing" | "finished";
  sv: number;
  target: { playerId: string; name: string; seat: number };
  spectatorCounts: Record<string, number>;
  channels: { public: string; spectator: string };
  currentTurn: number;
  lastPlay: Big2TableState["lastPlay"];
  passCount: number;
  roundStarter: number;
  scores: Record<string, number>;
  baseScore: number;
  totalHands: number | null;
  handNo: number | null;
  readyPlayers: string[];
  players: Pick<Player, "id" | "name" | "avatarUrl" | "seat" | "cardCount" | "isFinished">[];
  targetHand: Card[];
  finishedHands?: Record<string, Card[]>;
}

/** 牌桌要的格式：被看的那一家當「自己」（坐下方、手牌朝上）；手牌照玩家畫面的排法（hooks/useGame） */
export function watchTableState(v: Big2WatchView): Big2TableState {
  return {
    players: v.players.map((p) => ({ ...p, finishOrder: undefined })),
    mySeat: v.target.seat, myId: v.target.playerId, myHand: [...v.targetHand].sort(compareCardsDisplay),
    currentTurn: v.currentTurn, lastPlay: v.lastPlay, scores: v.scores,
  };
}

type ViewRes = { ok: true; data: Big2WatchView } | { ok: false; status: number; body: Record<string, unknown> };
async function fetchBig2View(roomId: string, playerId: string): Promise<ViewRes> {
  try {
    const r = await mjFetch(`/api/game/spectate/view?roomId=${encodeURIComponent(roomId)}&target=${encodeURIComponent(playerId)}`, { method: "GET" });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return r.ok ? { ok: true, data: j as unknown as Big2WatchView } : { ok: false, status: r.status, body: j };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}

/** view 失敗時怎麼辦（同撿紅點 prWatchOutcome）：revoked＝同意被收回（403）；ended＝有紀錄的關房（410）；gone＝沒有紀錄的關房（404）；
 *  wait＝太頻繁（429）或整場剛打完、房間正在關（410 還沒有紀錄），等一下再抓；ignore＝網路、5xx、409（剛好在發牌），等保險輪詢 */
export function big2WatchOutcome(status: number, body: Record<string, unknown>): { kind: "revoked" | "gone" | "ignore" } | { kind: "ended"; closed: Big2Closed } | { kind: "wait"; ms: number } {
  if (status === 403) return { kind: "revoked" };
  if (status === 404) return { kind: "gone" };
  if (status === 410) return body.record ? { kind: "ended", closed: big2ClosedOfResponse(body) } : { kind: "wait", ms: 1000 };
  if (status === 429) return { kind: "wait", ms: Math.min(5000, Math.max(300, Number(body.retryAfterMs) || 1000)) };
  return { kind: "ignore" };
}

export function useBig2Watch(target: WatchTarget | null, onExit: (why: "revoked" | "gone") => void): { view: Big2WatchView | null; closed: Big2Closed | null } {
  const [view, setView] = useState<Big2WatchView | null>(null);
  const [closed, setClosed] = useState<Big2Closed | null>(null);
  const onExitRef = useRef(onExit);
  useEffect(() => { onExitRef.current = onExit; }, [onExit]);

  useEffect(() => {
    if (!target) return;
    let alive = true, inFlight = false, again = false, timer: ReturnType<typeof setTimeout> | null = null, backoffUntil = 0, subscribedOnce = false;
    const sync = new SyncPolicy();
    const rt = getRealtimeClient();
    const later = (ms: number) => { if (!timer) timer = setTimeout(() => { timer = null; void pull(); }, ms); };
    const pull = async () => {
      if (Date.now() < backoffUntil) return; // 等待中：timer 會補抓
      if (inFlight) { again = true; return; }
      inFlight = true;
      sync.markSent(Date.now());
      const r = await fetchBig2View(target.roomId, target.playerId);
      inFlight = false;
      if (!alive) return;
      if (r.ok) {
        const verdict = sync.checkState(r.data.sv);
        if (verdict === "apply") { sync.noteVersion(r.data.sv, { fromState: true }); setView(r.data); }
        else if (verdict === "refetch") again = true;
      } else {
        const o = big2WatchOutcome(r.status, r.body);
        // 房號之後會被別場重用：不再抓、不再聽
        if (o.kind === "ended") { stop(); setClosed(o.closed); return; }
        if (o.kind === "revoked" || o.kind === "gone") { stop(); setView(null); onExitRef.current(o.kind); return; }
        if (o.kind === "wait") {
          backoffUntil = Date.now() + o.ms;
          if (timer) { clearTimeout(timer); timer = null; }
          later(o.ms);
          return;
        }
      }
      if (again) { again = false; void pull(); }
    };
    let ch: RealtimeChannel | null = null;
    const open = () => {
      const c = rt.channel(`big2-${target.code}`);
      c.on("broadcast", { event: "*" }, () => { if (alive) later(150); }); // 連發只補抓一次
      ch = c;
      c.subscribe((status) => {
        if (c !== ch) return; // 已經換掉、退掉的舊頻道
        sync.setChannel("room", status === "SUBSCRIBED");
        if (status !== "SUBSCRIBED") return;
        if (subscribedOnce) void pull(); // 斷線重連：中間的事件收不到，補抓
        subscribedOnce = true;
      });
    };
    const close = () => {
      const c = ch;
      ch = null;
      sync.setChannel("room", false);
      if (c) rt.removeChannel(c);
    };
    const rtOpts = {
      // 換票被拒（例如被收回同意）：讀一次觀戰畫面，403 就照「被收回」離開
      onRevoked: () => { if (!alive) return; close(); void pull(); },
      // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開
      onResubscribe: () => { if (!alive) return; close(); open(); },
    };
    rt.joinRoom({ game: "big2", roomId: target.roomId, as: "spectator", target: target.playerId }, rtOpts)
      .then(() => { if (alive) open(); }, (err) => console.warn("[big2] realtime ticket failed:", err));
    void pull();
    const poll = setInterval(() => { if (sync.due(Date.now(), document.hidden)) void pull(); }, POLL_TICK_MS);
    const back = () => { if (!document.hidden) void pull(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    window.addEventListener("online", back);
    function stop() {
      if (!alive) return;
      alive = false;
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
      window.removeEventListener("online", back);
      close();
      rt.leaveRoom();
    }
    return () => { // 離開、換人看：不留上一次的牌桌、不再收事件
      stop();
      setView(null); setClosed(null);
    };
  }, [target]);

  return { view, closed };
}
