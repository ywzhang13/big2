"use client";
// 撿紅點觀戰者的資料同步（阿妍規劃 B7；做法同 components/thirteen/useThirteenWatch，只讀）。作弊防線在伺服器，這裡只走觀戰者能用的管道：
//   ・GET /api/pickred/spectate/view：每次都重新檢查有沒有被同意；只有同意那一家的手牌，其他三家只有張數，切到的牌不給（lib/pickred/spectateView.ts）
//   ・房間公開頻道 pr-<房號>：收到任何事件就重抓一次；不訂閱任何玩家的座位頻道、不帶 playerId 讀狀態
//   ・觀戰者通行票（公開頻道＋自己的觀戰頻道，3 分鐘）；拿不到就靠保險輪詢
//   ・公開頻道的牌局事件照 sv 收成一批交給牌桌播動畫（B8：和玩家同一套動畫、音效；收法同 usePickredRoom）
//   ・自己的觀戰頻道：只負責訂閱，聊天、互動的監聽由 ThSocial 掛（同十三支 useThirteenWatch）
// 被收回＝403；整場打完、中途解散＝410 附紀錄；沒有紀錄的關房＝404
import { useEffect, useRef, useState, type RefObject } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { getRealtimeClient } from "@/lib/realtime/client";
import { mjFetch } from "@/lib/mahjong/clientAuth";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/mahjong/syncPolicy";
import type { WatchTarget } from "@/components/spectate/watchResume";
import type { PrBatch, PrGameView, PrRecord } from "./usePickredRoom";

/** 公開頻道上要播動畫的牌局事件（同 usePickredRoom GAME_EVENTS 裡送公開頻道的那些） */
const GAME_EVENTS = new Set(["pr_hand_start", "pr_next_ready", "pr_cut_done", "pr_redeal", "pr_redeal_wait", "pr_start", "pr_play", "pr_flip", "pr_choose", "pr_turn", "pr_settle", "pr_anomaly"]);
/** 同一批事件之間最多隔多久（同 usePickredRoom） */
const BATCH_GAP_MS = 180;
/** 整場打完（410）後公開頻道再聽多久：最後一步的事件（出牌、結算）可能比 410 晚到 */
const TAIL_MS = 3000;
/** 關房後觀戰頻道再聽多久：伺服器最後一局關房後還收 3 秒聊天、互動（LAST_CHAT_GRACE_MS），再留 2 秒給網路 */
const SOCIAL_TAIL_MS = 5000;

/** 觀戰畫面 API 的回應：牌桌格式同玩家的 state（hand.me＝被看那一家；cutCard 一律 null） */
export type PrWatchView = Omit<PrGameView, "me" | "leaveVote"> & {
  roomId: string;
  status: "playing" | "finished";
  target: { playerId: string; name: string; seat: number };
  spectatorCounts: Record<string, number>;
  channels: { public: string; spectator: string };
};

type ViewRes = { ok: true; data: PrWatchView } | { ok: false; status: number; body: Record<string, unknown> };
async function fetchPrView(roomId: string, playerId: string): Promise<ViewRes> {
  try {
    const r = await mjFetch(`/api/pickred/spectate/view?roomId=${encodeURIComponent(roomId)}&target=${encodeURIComponent(playerId)}`, { method: "GET" });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return r.ok ? { ok: true, data: j as unknown as PrWatchView } : { ok: false, status: r.status, body: j };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}

/** view 失敗時怎麼辦（同十三支 watchOutcome）：revoked＝同意被收回（403）；ended＝有紀錄的關房（410）；gone＝沒有紀錄的關房（404）；
 *  wait＝太頻繁（429）或整場剛打完、房間正在關（410 還沒有紀錄），等一下再抓；ignore＝網路、5xx，等保險輪詢 */
export function prWatchOutcome(status: number, body: Record<string, unknown>): { kind: "revoked" | "gone" | "ignore" } | { kind: "ended"; record: PrRecord } | { kind: "wait"; ms: number } {
  if (status === 403) return { kind: "revoked" };
  if (status === 404) return { kind: "gone" };
  if (status === 410) return body.record ? { kind: "ended", record: body.record as PrRecord } : { kind: "wait", ms: 1000 };
  if (status === 429) return { kind: "wait", ms: Math.min(5000, Math.max(300, Number(body.retryAfterMs) || 1000)) };
  return { kind: "ignore" };
}

export function usePickredWatch(target: WatchTarget | null, onExit: (why: "revoked" | "gone") => void): {
  view: PrWatchView | null; closed: PrRecord | null;
  /** 牌桌掛上去接收一批批事件（沒掛＝丟掉，牌桌掛上時照 view 畫） */
  sinkRef: RefObject<((b: PrBatch) => void) | null>;
} {
  const [view, setView] = useState<PrWatchView | null>(null);
  const [closed, setClosed] = useState<PrRecord | null>(null);
  const sinkRef = useRef<((b: PrBatch) => void) | null>(null);
  // 通行票：0＝還沒有票（或被收回），拿到票、換新票重開頻道就 +1，自己的觀戰頻道跟著重開
  const [rtGen, setRtGen] = useState(0);
  const onExitRef = useRef(onExit);
  useEffect(() => { onExitRef.current = onExit; }, [onExit]);

  useEffect(() => {
    if (!target) return;
    let alive = true, inFlight = false, again = false, timer: ReturnType<typeof setTimeout> | null = null, backoffUntil = 0, subscribedOnce = false;
    let tail: ReturnType<typeof setTimeout> | null = null;
    // 收集中的一批（同一個 sv）
    let pending: PrBatch | null = null, flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      const b = pending;
      pending = null;
      if (b) sinkRef.current?.(b);
    };
    const onEvent = (ev: string, payload: Record<string, unknown>) => {
      const sv = payload.sv;
      if (typeof sv !== "number" || !GAME_EVENTS.has(ev)) return;
      if (pending && pending.sv !== sv) flush();
      pending ??= { sv, events: [] };
      pending.events.push({ type: ev.slice(3), payload });
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flush, BATCH_GAP_MS);
    };
    const sync = new SyncPolicy();
    const rt = getRealtimeClient();
    const later = (ms: number) => { if (!timer) timer = setTimeout(() => { timer = null; void pull(); }, ms); };
    const pull = async () => {
      if (Date.now() < backoffUntil) return; // 等待中：timer 會補抓
      if (inFlight) { again = true; return; }
      inFlight = true;
      sync.markSent(Date.now());
      const r = await fetchPrView(target.roomId, target.playerId);
      inFlight = false;
      if (!alive) return;
      if (r.ok) {
        const verdict = sync.checkState(r.data.sv);
        if (verdict === "apply") { sync.noteVersion(r.data.sv, { fromState: true }); setView(r.data); }
        else if (verdict === "refetch") again = true;
      } else {
        const o = prWatchOutcome(r.status, r.body);
        // 房號之後會被別場重用：不再抓；公開頻道再聽 3 秒（最後一步的事件可能比 410 晚到），之後不再聽
        if (o.kind === "ended") { stop(TAIL_MS); setClosed(o.record); return; }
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
      const c = rt.channel(`pr-${target.code}`);
      c.on("broadcast", { event: "*" }, (msg) => {
        onEvent(String(msg.event ?? ""), (msg.payload ?? {}) as Record<string, unknown>);
        if (alive) later(150); // 連發只補抓一次
      });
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
      onRevoked: () => { if (!alive) return; close(); setRtGen(0); void pull(); },
      // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開（觀戰頻道跟著 rtGen 重開）
      onResubscribe: () => { if (!alive) return; close(); open(); setRtGen((n) => n + 1); },
    };
    rt.joinRoom({ game: "pickred", roomId: target.roomId, as: "spectator", target: target.playerId }, rtOpts)
      .then(() => { if (alive) { open(); setRtGen((n) => n + 1); } }, (err) => console.warn("[pickred] realtime ticket failed:", err));
    void pull();
    const poll = setInterval(() => { if (sync.due(Date.now(), document.hidden)) void pull(); }, POLL_TICK_MS);
    const back = () => { if (!document.hidden) void pull(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    window.addEventListener("online", back);
    /** keepMs＞0：公開頻道再留一下才關（整場打完）；觀戰頻道不在這裡關（見下面） */
    function stop(keepMs = 0) {
      if (!alive) return;
      alive = false;
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
      window.removeEventListener("online", back);
      if (keepMs > 0) tail = setTimeout(() => { tail = null; close(); }, keepMs); else close();
      rt.leaveRoom();
    }
    return () => { // 離開、換人看：不留上一次的牌桌、不再收事件
      stop();
      if (tail) { clearTimeout(tail); tail = null; close(); }
      if (flushTimer) clearTimeout(flushTimer);
      pending = null;
      setRtGen(0); setView(null); setClosed(null);
    };
  }, [target]);

  // 自己的觀戰頻道（mj_chat、mj_effect 送這裡）：只訂閱，監聽由 ThSocial 掛。關房後再聽 5 秒（最後一局寬限內的聊天、互動）
  const spectator = view?.channels.spectator ?? null;
  const [over, setOver] = useState<PrRecord | null>(null);
  useEffect(() => {
    if (!closed) return;
    const t = setTimeout(() => setOver(closed), SOCIAL_TAIL_MS);
    return () => clearTimeout(t);
  }, [closed]);
  const done = !!closed && over === closed;
  useEffect(() => {
    if (!spectator || done || rtGen === 0) return;
    const rt = getRealtimeClient();
    const ch = rt.channel(spectator);
    ch.subscribe();
    return () => { rt.removeChannel(ch); };
  }, [spectator, done, rtGen]);

  return { view, closed, sinkRef };
}
