"use client";
// 十三支觀戰者的資料同步（做法同 useThirteenRoom，只讀）。作弊防線在伺服器，這裡只走觀戰者能用的管道：
//   ・GET /api/thirteen/spectate/view：每次都重新檢查有沒有被同意；亮牌前誰的手牌、三墩都沒有，只有「送出了沒」
//   ・房間公開頻道 th-<房號>：收到任何事件就重抓一次；不訂閱任何玩家的座位頻道、不帶 playerId 讀狀態
//   ・自己的觀戰頻道（view 回傳）：聊天、互動（ThSocial 在同一個頻道物件上掛監聽）；理牌中同意者的即時排列 th_draft（只有牌 id）
//   ・理牌中 view 另有 targetHand（只有同意者這局的牌、送出後的三墩）；觀戰頻道訂閱好、切回分頁、網路恢復、重連時帶 sync=1，
//     伺服器請同意者的手機馬上送一次目前排列（阿妍〈十三支觀戰理牌看牌〉⑦）
// 被收回＝403；整場打完、中途解散＝410 附紀錄（末局亮牌、總結算靠它）；沒有紀錄的關房＝404
import { useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { mjFetch } from "@/lib/mahjong/clientAuth";
import type { Card } from "@/lib/thirteen";
import type { Rows } from "./arrangeState";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/mahjong/syncPolicy";
import { saveSkew } from "./roomScreen";
import type { ThFinalRecord, ThGameView } from "./useThirteenRoom";

export type ThWatchView = ThGameView & {
  roomId: string;
  target: { playerId: string; name: string; seat: number };
  spectatorCounts: Record<string, number>;
  channels: { public: string; spectator: string };
  /** 理牌中才有：同意者這局的牌（一般 13、加一色 16 張）和送出後的三墩；等人、亮牌後 null */
  targetHand?: { seat: number; handNo: number; hand: Card[]; arrangement: { front: Card[]; middle: Card[]; back: Card[] } | null } | null;
};
/** 同意者的即時排列（觀戰頻道 th_draft）；snap＝剛進來、重連補到的，直接顯示不播動畫 */
export interface ThDraft { playerId: string; handNo: number; at: number; rows: Rows; snap: boolean }

/** 收到一筆 th_draft：不是現在看的人、不是這一局、比手上的舊、格式不對都丟掉（回傳原本的） */
export function acceptDraft(prev: ThDraft | null, payload: unknown, ctx: { playerId: string; handNo: number | null }, snap = false): ThDraft | null {
  const p = payload as { playerId?: unknown; handNo?: unknown; at?: unknown; rows?: Record<string, unknown> } | null;
  if (!p || p.playerId !== ctx.playerId || typeof p.handNo !== "number" || p.handNo !== ctx.handNo || typeof p.at !== "number" || !p.rows) return prev;
  const ids = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);
  const front = ids(p.rows.front), middle = ids(p.rows.middle), back = ids(p.rows.back);
  if (!front || !middle || !back) return prev;
  if (prev && prev.playerId === p.playerId && prev.handNo === p.handNo && p.at <= prev.at) return prev;
  return { playerId: ctx.playerId, handNo: p.handNo, at: p.at, rows: { front, middle, back }, snap: snap || !prev || prev.handNo !== p.handNo };
}

/** 觀戰者要不要蓋上理牌畫面：只在理牌中、看的人還沒送出時回傳他的牌；一送出就回 null，回到牌桌（老闆 2026-12-06「跟著送出按鍵一起回到牌桌」） */
export function arrangingHand(view: ThWatchView | null) {
  const th = view?.phase === "arranging" ? view.targetHand ?? null : null;
  if (!th || th.arrangement || view!.players.find((p) => p.seat === th.seat)?.submitted) return null;
  return th;
}

type ViewRes = { ok: true; data: ThWatchView } | { ok: false; status: number; body: Record<string, unknown> };
async function fetchThView(roomId: string, playerId: string, sync: boolean): Promise<ViewRes> {
  try {
    const r = await mjFetch(`/api/thirteen/spectate/view?roomId=${encodeURIComponent(roomId)}&target=${encodeURIComponent(playerId)}${sync ? "&sync=1" : ""}`, { method: "GET" });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return r.ok ? { ok: true, data: j as unknown as ThWatchView } : { ok: false, status: r.status, body: j };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}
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

/** 最後一局的互動：結算面板出現後，觀戰頻道再留多久 */
export const WATCH_FX_TAIL_MS = 5000;

export function useThirteenWatch(target: ThWatchTarget | null, onExit: (why: "revoked" | "gone") => void) {
  const [view, setView] = useState<ThWatchView | null>(null);
  const [closed, setClosed] = useState<ThFinalRecord | null>(null);
  const [clockSkew, setClockSkew] = useState(0);
  const [draft, setDraft] = useState<ThDraft | null>(null);
  const pullSync = useRef<(() => void) | null>(null);
  const snapUntil = useRef(0); // 帶 sync=1 之後一小段時間內到的排列＝補到的，直接顯示
  const onExitRef = useRef(onExit);
  useEffect(() => { onExitRef.current = onExit; }, [onExit]);

  useEffect(() => {
    if (!target) return;
    // syncWanted：還沒完成的「請同意者補送排列」。帶 sync=1 的那次成功才清掉；429 等待、網路失敗、等待中又來的重連／回到分頁都留著，
    // 下一次讀（含等待結束的那次）照樣帶 sync=1（審伯 R3）。換人看、離開＝這個 effect 結束，不會再為舊目標重試
    let alive = true, inFlight = false, again = false, syncWanted = 0, syncSent = 0, timer: ReturnType<typeof setTimeout> | null = null, backoffUntil = 0, subscribedOnce = false;
    const sync = new SyncPolicy();
    const later = (ms: number) => { if (!timer) timer = setTimeout(() => { timer = null; void pull(); }, ms); };
    const pull = async (wantSync = false) => {
      if (wantSync) syncWanted++; // 計數：送出途中又來一次（例如送出後才重連），回來時還沒滿足，要再帶一次
      if (Date.now() < backoffUntil) return; // 等待中：timer 會補抓（sync 需求留著）
      if (inFlight) { again = true; return; }
      inFlight = true;
      sync.markSent(Date.now());
      const sentAt = Date.now();
      const withSync = syncWanted > syncSent, wantedAt = syncWanted;
      if (withSync) snapUntil.current = sentAt + 3000;
      const r = await fetchThView(target.roomId, target.playerId, withSync);
      inFlight = false;
      if (!alive) return;
      if (r.ok) {
        if (withSync) syncSent = wantedAt;
        if (syncWanted > syncSent) again = true; // 途中又有新的 sync 需求：馬上再讀一次（帶 sync=1）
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
    pullSync.current = () => void pull(true);
    const supabase = getSupabase();
    const ch = supabase.channel(`th-${target.code}`);
    ch.on("broadcast", { event: "*" }, () => later(150)); // 連發只補抓一次
    ch.subscribe((status) => {
      sync.setChannel("room", status === "SUBSCRIBED");
      if (status !== "SUBSCRIBED") return;
      if (subscribedOnce) void pull(true); // 斷線重連：中間的事件收不到，補抓（排列也請同意者補送）
      subscribedOnce = true;
    });
    void pull();
    const poll = setInterval(() => { if (sync.due(Date.now(), document.hidden)) void pull(); }, POLL_TICK_MS);
    const back = () => { if (!document.hidden) void pull(true); };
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
      pullSync.current = null;
    }
    return () => { stop(); setView(null); setClosed(null); setDraft(null); }; // 離開、換人看：不留上一次的牌桌、排列
  }, [target]);

  // 自己的觀戰頻道：只負責訂閱，聊天、互動的監聽由 ThSocial 掛。
  // 最後一局亮牌就關房，比牌中同桌還在丟互動：留著聽到播完（伺服器收到 settleAt＋3 秒，再留 2 秒給網路）才退訂；解散等其他關房馬上退訂
  const spectator = view?.channels.spectator ?? null;
  const listenUntil = !closed ? Infinity : closed.endReason === "completed" ? (closed.finalHand?.settleAt ?? 0) - clockSkew + WATCH_FX_TAIL_MS : 0;
  const [over, setOver] = useState<ThFinalRecord | null>(null);
  useEffect(() => {
    if (!closed) return;
    const t = setTimeout(() => setOver(closed), Math.max(0, listenUntil - Date.now()));
    return () => clearTimeout(t);
  }, [closed, listenUntil]);
  const done = !!closed && over === closed;
  const ctx = useRef<{ playerId: string; handNo: number | null }>({ playerId: "", handNo: null });
  useEffect(() => { ctx.current = { playerId: target?.playerId ?? "", handNo: view?.targetHand?.handNo ?? null }; }, [target, view]);
  useEffect(() => {
    if (!spectator || done) return;
    const supabase = getSupabase();
    const ch = supabase.channel(spectator);
    ch.on("broadcast", { event: "th_draft" }, ({ payload }) => {
      const snap = Date.now() < snapUntil.current;
      setDraft((prev) => acceptDraft(prev, payload, ctx.current, snap));
    });
    ch.subscribe((status) => { if (status === "SUBSCRIBED") pullSync.current?.(); }); // 訂閱好才請同意者送排列（之前送的收不到）
    return () => { void supabase.removeChannel(ch); };
  }, [spectator, done]);

  useEffect(() => { if (draft) snapUntil.current = 0; }, [draft]); // 補到的那一筆收下了：之後的照常播動畫
  // 只留現在看的人、這一局的排列（換人、換局、亮牌後自然不用）
  const th = view?.targetHand ?? null;
  const liveDraft = draft && th && draft.playerId === target?.playerId && draft.handNo === th.handNo ? draft : null;
  return { view, closed, clockSkew, draft: liveDraft };
}
