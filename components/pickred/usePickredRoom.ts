"use client";
// 撿紅點房間的資料同步（照十三支 useThirteenRoom：即時推播為主、輪詢只當保險，見 lib/realtime/syncPolicy.ts）
//   - 訂閱公開頻道 pr-<房號> 和自己的座位頻道（join 回的 channel，通行票 game: "pickred"）
//   - 等人階段：收到事件就補抓一次完整狀態（同十三支）
//   - 開局後：牌局事件帶 sv（一個動作的事件都是同一個 sv）。同一個 sv 的事件收齊（短暫合併）成一批交給 onBatch 播動畫；
//     另外照樣補抓 state，畫面播完一批後拿它對齊（漏事件、跳號時直接照 state 畫）
//   - 狀態一律以 GET /api/pickred/state 為準；後送先回的舊回應不套用；房間關了（410）帶最終紀錄
import { viewersFrom } from "@/components/spectate/useSpectateRoomFeed";
import type { SpectateViewers } from "@/lib/spectate/client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { PrSettings, PrView, Seat } from "@/lib/pickred";
import { getRealtimeClient } from "@/lib/realtime/client";
import { mjFetch } from "@/lib/account/clientAuth";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/realtime/syncPolicy";
import { kickEventOf, kickOutcome, type KickEvent, type KickResult } from "@/components/gameLobby/kick";

export interface PrSeatInfo { seat: number; name: string; playerId: string; avatarUrl?: string | null }
export interface PrStartConfirm { id: string; startedBy: string; readyIds: string[]; seatIds: string[]; deadline: number; serverNow: number }
export interface PrWaitingView {
  status: "waiting";
  code: string;
  hostId: string;
  settings: PrSettings;
  seats: PrSeatInfo[];
  startConfirm?: PrStartConfirm | null;
  lastStartConfirm?: { at: number; reason: "timeout" | "host" | "seats_changed" | "suspended" | "cancelled"; missingIds: string[]; by?: string } | null;
}
/** 解散投票（lib/pickred/leave.ts leaveView） */
export interface PrLeaveVote {
  requesterSeat: number; requesterName: string; approvedIds: string[]; deniedIds: string[];
  needed: number; approvedCount: number; deniedCount: number;
  idleSeats: { seat: number; name: string; idleSec: number }[]; idleAfterSec: number; requesterIdle: boolean;
}
export interface PrMatchView { handNo: number; totalHands: number; dealer: Seat; totals: number[]; history: { handNo: number; dealer: Seat; final: number[] }[]; finished: boolean }
export interface PrGameView {
  status: "playing" | "finished";
  code: string;
  sv: number;
  settings: PrSettings;
  me: Seat;
  players: PrSeatInfo[];
  match: PrMatchView | null;
  nextReady: string[];
  hand: PrView | null;
  leaveVote: PrLeaveVote | null;
  /** 每位玩家被幾人觀戰（playerId → 人數，名牌眼睛用）；伺服器查不到時沒有這欄 */
  spectatorCounts?: Record<string, number>;
}
export type PrRoomView = PrWaitingView | PrGameView;
export interface PrJoin { roomId: string; code: string; playerId: string; seat: number; channel: string }
/** 房間關掉後 410 附的紀錄（lib/pickred/db.ts findPickredRecord） */
export interface PrRecord { roomCode: string; endReason: "completed" | "dissolved" | string; endedAt?: string; players: { seat: number; playerName: string; totalScore: number }[] }
export interface PrClosed { roomId: string; message: string; record: PrRecord | null; endReason: string | null }
/** 同一個 sv 的事件（一個動作的結果），event 已拿掉 pr_ 前綴 */
export interface PrBatch { sv: number; events: { type: string; payload: Record<string, unknown> }[] }

const LOBBY_EVENTS = ["pr_player_joined", "pr_player_left", "pr_start_confirm", "pr_start_ready", "pr_start_cancelled", "pr_match_start"];
const GAME_EVENTS = ["pr_hand_start", "pr_next_ready", "pr_leave_request", "pr_leave_vote", "pr_room_closed",
  "pr_cut_done", "pr_cut_card", "pr_deal", "pr_redeal", "pr_redeal_offer", "pr_redeal_wait", "pr_start", "pr_play", "pr_flip", "pr_choose", "pr_turn", "pr_settle", "pr_anomaly"];
/** 觀戰：申請（只送被申請者的座位頻道）、人數（公開頻道）；沒有 sv，不進牌局那一批 */
const SPECTATE_EVENTS = ["pr_spectate_request", "pr_spectators"];
/** 同一批事件之間最多隔多久（伺服器一個一個送，公開頻道和座位頻道分開到） */
const BATCH_GAP_MS = 180;

export async function prApi<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<{ status: number; body: T & { error?: string; message?: string } }> {
  const res = await mjFetch(path, init);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const post = <T = Record<string, unknown>>(path: string, body: unknown) => prApi<T>(path, { method: "POST", body: JSON.stringify(body) });

export function usePickredRoom(join: PrJoin | null, onBatch: (b: PrBatch) => void) {
  const [view, setView] = useState<PrRoomView | null>(null);
  const viewRef = useRef<PrRoomView | null>(null);
  const [closedRoom, setClosedRoom] = useState<PrClosed | null>(null);
  const [forbiddenJoin, setForbiddenJoin] = useState<PrJoin | null>(null);
  const [kickEvent, setKickEvent] = useState<KickEvent | null>(null);
  const kickSeqRef = useRef(0);
  const [clockSkew, setClockSkew] = useState(0);
  /** 收到觀戰事件就 +1（被觀戰者的觀戰清單照這個重抓，同十三支） */
  const [spectateTick, setSpectateTick] = useState(0);
  const [spectatorCounts, setSpectatorCounts] = useState<Record<string, number>>({});
  /** 觀戰區（決策 287 F4）：pr_spectators 帶的 viewers（等人畫面的 WatchZone 用）；換房清掉 */
  const [spectatorViewers, setSpectatorViewers] = useState<SpectateViewers | null>(null);
  const vwSeqRef = useRef(0); // pr_spectators 廣播收過幾次
  const syncRef = useRef(new SyncPolicy());
  const seqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const joinRef = useRef(join);
  useEffect(() => { joinRef.current = join; }, [join]);
  const onBatchRef = useRef(onBatch);
  useEffect(() => { onBatchRef.current = onBatch; }, [onBatch]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 自己的動作回應到了：那一批事件已經在收集中就不等合併時間，馬上交出去 */
  const flushIfRef = useRef<(sv: number) => void>(() => {});

  /** 套用一份開局後的畫面（state 或動作回應的 view）：版本比手上的舊就不套 */
  const applyGame = useCallback((v: PrGameView) => {
    const cur = viewRef.current;
    if (cur && cur.status !== "waiting" && cur.sv > v.sv) return;
    viewRef.current = v;
    syncRef.current.noteVersion(v.sv, { fromState: true });
    setView(v);
  }, []);

  const fetchState = useCallback(async () => {
    const j = joinRef.current;
    if (!j) return;
    const seq = ++seqRef.current;
    const vwAt = vwSeqRef.current;
    syncRef.current.markSent(Date.now());
    const sentAt = Date.now();
    try {
      const r = await prApi<PrRoomView>(`/api/pickred/state?roomId=${encodeURIComponent(j.roomId)}&playerId=${encodeURIComponent(j.playerId)}`);
      if (seq < appliedSeqRef.current || joinRef.current?.roomId !== j.roomId) return;
      if (r.status === 410 || r.status === 404) {
        const record = r.status === 410 ? ((r.body as { record?: PrRecord }).record ?? null) : null;
        setClosedRoom((c) => (c && c.roomId === j.roomId && c.record ? c : { roomId: j.roomId, message: r.status === 410 ? "這場已經結束" : "房間已經關閉", record, endReason: record?.endReason ?? c?.endReason ?? null }));
        return;
      }
      if (r.status === 403) { setForbiddenJoin(j); return; }
      if (r.status !== 200) return;
      appliedSeqRef.current = seq;
      // 觀戰區（決策 288）：讀狀態帶的 viewers 是第一次／重連／回前景的完整名單；請求途中收到過廣播就不用這份（廣播比較新）
      const vw = viewersFrom(r.body);
      if (vw && vwAt === vwSeqRef.current) setSpectatorViewers(vw);
      if (r.body.status === "waiting") {
        viewRef.current = r.body;
        const now = r.body.startConfirm?.serverNow;
        if (typeof now === "number") setClockSkew(now - (sentAt + Date.now()) / 2);
        setView(r.body);
        return;
      }
      if (r.body.spectatorCounts) setSpectatorCounts(r.body.spectatorCounts);
      applyGame(r.body as PrGameView);
    } catch {
      // 網路錯誤：保險輪詢會再試
    }
  }, [applyGame]);
  const fetchStateRef = useRef(fetchState);

  const kick = useCallback((delay = 120) => {
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => { timerRef.current = null; void fetchStateRef.current(); }, delay);
  }, []);

  useEffect(() => {
    if (!join) return;
    const rt = getRealtimeClient();
    const sync = syncRef.current;
    let disposed = false;
    let pub: RealtimeChannel | null = null;
    let priv: RealtimeChannel | null = null;
    // 收集中的一批（同一個 sv）
    let pending: PrBatch | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      const b = pending;
      pending = null;
      if (b && !disposed) onBatchRef.current(b);
    };
    flushIfRef.current = (sv) => { if (pending?.sv === sv) flush(); };
    sync.resetVersion();
    appliedSeqRef.current = 0;
    viewRef.current = null;
    setView(null);
    setSpectatorCounts({});
    setSpectatorViewers(null);
    const onEvent = (ev: string, payload: Record<string, unknown>) => {
      if (ev === "pr_player_left") {
        const seats = (viewRef.current as { seats?: PrSeatInfo[] } | null)?.seats ?? [];
        const ke = kickEventOf(payload, joinRef.current?.playerId ?? "", (id) => seats.find((x) => x.playerId === id)?.name, ++kickSeqRef.current);
        if (ke) setKickEvent(ke);
      }
      if (ev === "pr_room_closed") {
        const j = joinRef.current;
        if (j) setClosedRoom((c) => c ?? { roomId: j.roomId, message: payload.endReason === "dissolved" ? "房間已經解散" : "這場已經結束", record: null, endReason: typeof payload.endReason === "string" ? payload.endReason : null });
      }
      if (SPECTATE_EVENTS.includes(ev)) {
        setSpectateTick((n) => n + 1);
        const counts = (payload as { counts?: Record<string, number> }).counts;
        if (counts) setSpectatorCounts(counts);
        const vw = ev === "pr_spectators" ? viewersFrom(payload) : null;
        if (vw) { vwSeqRef.current++; setSpectatorViewers(vw); }
        return;
      }
      const sv = payload.sv;
      if (typeof sv === "number" && GAME_EVENTS.includes(ev)) {
        if (pending && pending.sv !== sv) flush();
        pending ??= { sv, events: [] };
        pending.events.push({ type: ev.slice(3), payload });
        if (flushTimer) clearTimeout(flushTimer);
        flushTimer = setTimeout(flush, BATCH_GAP_MS);
        kick(400); // 播完要用 state 對齊：慢一點抓，等這批事件都到
        return;
      }
      kick();
    };
    const subscribe = (name: string, key: "room" | "private") => {
      const ch = rt.channel(name);
      for (const ev of [...LOBBY_EVENTS, ...GAME_EVENTS, ...SPECTATE_EVENTS]) ch.on("broadcast", { event: ev }, (msg) => onEvent(ev, (msg.payload ?? {}) as Record<string, unknown>));
      if (key === "room") pub = ch; else priv = ch;
      ch.subscribe((status) => {
        if (ch !== pub && ch !== priv) return;
        sync.setChannel(key, status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") kick();
      });
      return ch;
    };
    const open = () => {
      subscribe(`pr-${join.code}`, "room");
      if (join.channel) subscribe(join.channel, "private");
    };
    const close = () => {
      const a = pub, b = priv;
      pub = priv = null;
      sync.setChannel("room", false); sync.setChannel("private", false);
      if (a) rt.removeChannel(a);
      if (b) rt.removeChannel(b);
    };
    rt.joinRoom({ game: "pickred", roomId: join.roomId, playerId: join.playerId }, {
      onRevoked: () => { if (disposed) return; close(); kick(); }, // 票被拒：問一次 state（403＝不在房裡、410＝關了）
      onResubscribe: () => { if (!disposed) { close(); open(); } },
    }).then(() => { if (!disposed) open(); }, (err) => console.warn("[pickred] realtime ticket failed:", err));
    void fetchState();
    const poll = setInterval(() => { if (sync.due(Date.now(), document.hidden)) void fetchStateRef.current(); }, POLL_TICK_MS);
    const resume = () => { if (!document.hidden) kick(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    return () => {
      disposed = true;
      if (flushTimer) clearTimeout(flushTimer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      const a = pub, b = priv;
      pub = priv = null;
      sync.removeChannel("room"); sync.removeChannel("private");
      if (a) rt.removeChannel(a);
      if (b) rt.removeChannel(b);
      rt.leaveRoom();
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [join, fetchState, kick]);

  const ids = () => { const j = joinRef.current; return j ? { roomId: j.roomId, playerId: j.playerId } : null; };

  const start = useCallback(async () => {
    const b = ids();
    if (!b) return { ok: false, message: "還沒入座" };
    const r = await post("/api/pickred/start", b).catch(() => null);
    kick();
    if (!r) return { ok: false, message: "網路不穩，請再按一次" };
    return r.status === 200 ? { ok: true } : { ok: false, message: r.body.message ?? "開局失敗", body: r.body as unknown };
  }, [kick]);
  const confirmStart = useCallback(async (confirmId: string) => {
    const b = ids();
    if (!b) return { ok: false, message: "還沒入座" };
    try {
      const r = await post("/api/pickred/start-confirm", { ...b, confirmId });
      if (r.status === 200 || r.body.error === "stale_confirm") return { ok: true };
      const msg = r.body.error === "no_confirm" || r.body.error === "seats_changed" ? "這次開局已經取消" : r.body.message ?? "送出失敗，請再按一次";
      return { ok: false, message: msg, body: r.body as unknown };
    } catch {
      return { ok: false, message: "網路不穩，請再按一次" };
    } finally { kick(); }
  }, [kick]);
  const cancelStart = useCallback(async (confirmId: string) => {
    const b = ids();
    if (!b) return { ok: false, message: "還沒入座" };
    try {
      const r = await post("/api/pickred/start-cancel", { ...b, confirmId });
      return r.status === 200 || r.body.error === "stale_confirm" ? { ok: true } : { ok: false, message: r.body.message ?? "取消失敗，請再按一次" };
    } catch {
      return { ok: false, message: "網路不穩，請再按一次" };
    } finally { kick(); }
  }, [kick]);
  const leave = useCallback(async () => {
    const j = joinRef.current;
    if (!j) return { ok: true };
    const r = await post("/api/pickred/leave", { roomId: j.roomId }).catch(() => null);
    if (!r) return { ok: false, message: "網路不穩，請再試一次" };
    return r.status === 200 || r.status === 404 ? { ok: true } : { ok: false, message: r.body.message ?? "現在不能離開" };
  }, []);
  const kickPlayer = useCallback(async (targetPlayerId: string): Promise<KickResult> => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "操作失敗，請重新整理" };
    const r = await post("/api/pickred/kick", { roomId: j.roomId, targetPlayerId }).catch(() => null);
    kick();
    return r ? kickOutcome(r.status, r.body) : { ok: false, message: "操作失敗，請再試一次" };
  }, [kick]);

  /** 牌局動作（cut／redeal／play／choose）：成功回的 view 直接套用（動畫照事件播，畫面播完再對齊）；被擋或網路錯誤就重抓 */
  const act = useCallback(async (kind: "cut" | "redeal" | "play" | "choose", input: Record<string, unknown>): Promise<{ ok: boolean; error?: string; sv?: number }> => {
    const j = joinRef.current;
    if (!j) return { ok: false, error: "no_join" };
    // 回應到的時候已經離房、換房或同房重新入座（join 換了一個）：舊請求的結果一律不碰現在的畫面、關房狀態、事件（審伯 R1）
    const stale = () => joinRef.current !== j;
    try {
      const r = await post<{ sv?: number; closed?: boolean; view?: PrGameView | null; record?: PrRecord }>(`/api/pickred/${kind}`, { roomId: j.roomId, playerId: j.playerId, ...input });
      if (stale()) return { ok: false, error: "stale" };
      if (r.status === 200) {
        if (typeof r.body.sv === "number") flushIfRef.current(r.body.sv);
        if (r.body.view) applyGame(r.body.view);
        if (r.body.closed || !r.body.view) kick(600); // 整場打完：拿 410 的最終紀錄
        return { ok: true, sv: r.body.sv };
      }
      if (r.status === 410) {
        setClosedRoom({ roomId: j.roomId, message: "這場已經結束", record: r.body.record ?? null, endReason: r.body.record?.endReason ?? null });
        return { ok: false, error: "ended" };
      }
      kick();
      return { ok: false, error: r.body.error ?? `http_${r.status}` };
    } catch {
      if (stale()) return { ok: false, error: "stale" };
      kick();
      return { ok: false, error: "network" };
    }
  }, [applyGame, kick]);

  const next = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    const b = ids();
    if (!b) return { ok: false, message: "還沒入座" };
    try {
      const r = await post("/api/pickred/next-game", b);
      kick(r.status === 200 ? 400 : 120);
      if (r.status === 200 || r.status === 410) return { ok: true };
      return { ok: false, message: r.body.message ?? "確認失敗，請再按一次" };
    } catch {
      kick();
      return { ok: false, message: "網路不穩，請再按一次" };
    }
  }, [kick]);

  /** 解散投票：發起、同意／不同意、發起者重新確認（13.1） */
  const leaveRequest = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    const b = ids();
    if (!b) return { ok: false };
    const r = await post("/api/pickred/leave-request", b).catch(() => null);
    kick();
    if (!r) return { ok: false, message: "網路不穩，請再試一次" };
    return r.status === 200 || r.body.error === "already_requested" || r.status === 410 ? { ok: true } : { ok: false, message: r.body.message ?? "現在不能解散" };
  }, [kick]);
  const leaveVote = useCallback(async (input: { approve: boolean } | { check: true }): Promise<{ ok: boolean; message?: string }> => {
    const b = ids();
    if (!b) return { ok: false };
    const r = await post("/api/pickred/leave-vote", { ...b, ...input }).catch(() => null);
    kick();
    if (!r) return { ok: false, message: "網路不穩，請再試一次" };
    return r.status === 200 || r.status === 410 || r.body.error === "no_request" ? { ok: true } : { ok: false, message: r.body.message ?? "送出失敗" };
  }, [kick]);

  const closed = closedRoom && join && closedRoom.roomId === join.roomId ? closedRoom : null;
  return { view, closed, forbidden: !!join && forbiddenJoin === join, kickEvent, clockSkew, spectateTick, spectatorCounts, spectatorViewers, refetch: kick, start, confirmStart, cancelStart, leave, kickPlayer, act, next, leaveRequest, leaveVote };
}
