"use client";
// 十三支觀戰者的資料同步（做法同 useThirteenRoom，只讀）。作弊防線在伺服器，這裡只走觀戰者能用的管道：
//   ・GET /api/thirteen/spectate/view：每次都重新檢查有沒有被同意；亮牌前誰的手牌、三墩都沒有，只有「送出了沒」
//   ・房間公開頻道 th-<房號>：收到任何事件就重抓一次；不訂閱任何玩家的座位頻道、不帶 playerId 讀狀態
//   ・自己的觀戰頻道（view 回傳）：聊天、互動（ThSocial 在同一個頻道物件上掛監聽）
// 被收回＝403；整場打完、中途解散＝410 附紀錄（末局亮牌、總結算靠它）；沒有紀錄的關房＝404
import { useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { fetchView } from "@/lib/mahjong/spectateClient";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/mahjong/syncPolicy";
import { saveSkew } from "./roomScreen";
import type { ThFinalRecord, ThGameView } from "./useThirteenRoom";

export type ThWatchView = ThGameView & {
  roomId: string;
  target: { playerId: string; name: string; seat: number };
  spectatorCounts: Record<string, number>;
  channels: { public: string; spectator: string };
};
export interface ThWatchTarget { roomId: string; code: string; playerId: string; seat: number; name: string }

/** view 失敗時怎麼辦：revoked＝同意被收回（403）；ended＝有紀錄的關房（410）；gone＝沒有紀錄的關房（404）；
 *  wait＝太頻繁（429）或最後一局剛亮牌、房間正在關（410 還沒有紀錄），等一下再抓；ignore＝網路、5xx，等保險輪詢 */
export function watchOutcome(status: number, body: Record<string, unknown>): { kind: "revoked" | "gone" | "ignore" } | { kind: "ended"; record: ThFinalRecord } | { kind: "wait"; ms: number } {
  if (status === 403) return { kind: "revoked" };
  if (status === 404) return { kind: "gone" };
  if (status === 410) return body.record ? { kind: "ended", record: body.record as ThFinalRecord } : { kind: "wait", ms: 1000 };
  if (status === 429) return { kind: "wait", ms: Math.min(5000, Math.max(300, Number(body.retryAfterMs) || 1000)) };
  return { kind: "ignore" };
}

export function useThirteenWatch(target: ThWatchTarget | null, onExit: (why: "revoked" | "gone") => void) {
  const [view, setView] = useState<ThWatchView | null>(null);
  const [closed, setClosed] = useState<ThFinalRecord | null>(null);
  const [clockSkew, setClockSkew] = useState(0);
  const onExitRef = useRef(onExit);
  useEffect(() => { onExitRef.current = onExit; }, [onExit]);

  useEffect(() => {
    if (!target) return;
    let alive = true, inFlight = false, again = false, timer: ReturnType<typeof setTimeout> | null = null, backoffUntil = 0, subscribedOnce = false;
    const sync = new SyncPolicy();
    const later = (ms: number) => { if (!timer) timer = setTimeout(() => { timer = null; void pull(); }, ms); };
    const pull = async () => {
      if (Date.now() < backoffUntil) return; // 等待中：timer 會補抓
      if (inFlight) { again = true; return; }
      inFlight = true;
      sync.markSent(Date.now());
      const sentAt = Date.now();
      const r = await fetchView<ThWatchView>(target.roomId, target.playerId, "thirteen");
      inFlight = false;
      if (!alive) return;
      if (r.ok) {
        const verdict = sync.checkState(r.data.sv);
        if (verdict === "apply") {
          sync.noteVersion(r.data.sv, { fromState: true });
          const skew = r.data.serverNow - (sentAt + Date.now()) / 2;
          setClockSkew(skew);
          saveSkew(window.sessionStorage, skew);
          setView(r.data);
        } else if (verdict === "refetch") again = true;
      } else {
        const o = watchOutcome(r.status, r.body);
        if (o.kind === "ended") { stop(); setClosed(o.record); return; } // 房號之後會被別場重用：不再抓、不再聽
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
    const supabase = getSupabase();
    const ch = supabase.channel(`th-${target.code}`);
    ch.on("broadcast", { event: "*" }, () => later(150)); // 連發只補抓一次
    ch.subscribe((status) => {
      sync.setChannel("room", status === "SUBSCRIBED");
      if (status !== "SUBSCRIBED") return;
      if (subscribedOnce) void pull(); // 斷線重連：中間的事件收不到，補抓
      subscribedOnce = true;
    });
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
      void supabase.removeChannel(ch);
    }
    return () => { stop(); setView(null); setClosed(null); }; // 離開、換人看：不留上一次的牌桌
  }, [target]);

  // 自己的觀戰頻道：只負責訂閱，聊天、互動的監聽由 ThSocial 掛
  const spectator = view?.channels.spectator ?? null;
  useEffect(() => {
    if (!spectator || closed) return;
    const supabase = getSupabase();
    const ch = supabase.channel(spectator);
    ch.subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [spectator, closed]);

  return { view, closed, clockSkew };
}
