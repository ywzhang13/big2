"use client";
// 十三支房間的資料同步（沿用麻將的做法：即時推播為主、輪詢只當保險，見 lib/realtime/syncPolicy.ts）
//   - 訂閱房間公開頻道 th-<房號> 和本人的座位頻道（join 回傳的 channel）；收到 th_ 事件就補抓一次完整狀態（短暫合併）
//   - 例外（Supabase 第 4 批 M4）：th_submitted、th_next_ready 的版本號剛好是畫面的下一號（沒漏事件）就直接改畫面、不重抓；
//     跳號、舊號、沒帶版本號照舊重抓；完整狀態已涵蓋的不抓。th_spectators 直接套用人數、不重抓
//   - 頻道訂閱上、斷線重連、回前景、網路恢復：都補抓一次；保險輪詢：連線正常 25 秒、斷線 5 秒
//   - 狀態一律以 GET /api/thirteen/state 的完整快照為準（手牌、截止時間都來自伺服器）；後送先回的舊回應不套用
import { viewersFrom } from "@/components/spectate/useSpectateRoomFeed";
import type { SpectateViewers } from "@/lib/spectate/client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Arrangement, Card, ThirteenMode } from "@/lib/thirteen";
import { getRealtimeClient } from "@/lib/realtime/client";
import { mjFetch } from "@/lib/account/clientAuth";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/realtime/syncPolicy";
import type { ThReveal } from "./revealTimeline";
import type { MatchStat } from "./ThResult";
import { loadSkew, saveSkew, skewFromDateHeader, skewOnClosed } from "./roomScreen";
import { kickEventOf, kickOutcome, type KickEvent, type KickResult } from "@/components/gameLobby/kick";

/** baseScore：底分（老闆 2026-11-19，50／100／200／500）；畫面讀最上層的 baseScore（舊房 settings 沒有這個欄位） */
export interface ThSettings { arrangeSec: number; totalHands: number; baseScore?: number }
export interface ThWaitingView {
  status: "waiting";
  code: string;
  hostId: string;
  settings: ThSettings;
  /** 鬼牌模式（老柯 2026-12-10，API.md 鬼牌模式）："ghost"＝鬼牌房；彩金房、舊伺服器是 "lucky" 或不帶 */
  mode?: ThirteenMode;
  /** 這房的底分（老柯 2026-11-19：讀最上層；舊房伺服器補 1） */
  baseScore?: number;
  /** avatarUrl：LINE 大頭照（老柯 API；沒有就是 null，座位照舊顯示名字第一個字） */
  seats: { seat: number; name: string; playerId: string; avatarUrl?: string | null }[];
  /** 開局確認（老柯 2026-11-20〈十三支開局確認 API〉）：房主按了開始、還在等四家同意；沒有＝null。deadline、serverNow 是伺服器時間（毫秒） */
  startConfirm?: StartConfirmState | null;
  /** 上一次開局確認為什麼沒開成（timeout＝有人沒按、host＝房主取消、seats_changed＝有人離開、suspended＝有人被暫停）；房主重按或開局後＝null */
  lastStartConfirm?: { at: number; reason: "timeout" | "host" | "seats_changed" | "suspended" | "cancelled"; missingIds: string[]; by?: string } | null;
}
/** id：這一輪確認的編號（老柯 R1 修正）；同意、取消都要帶，舊一輪晚到的請求伺服器回 409 stale_confirm */
export interface StartConfirmState { id: string; startedBy: string; readyIds: string[]; seatIds: string[]; deadline: number; serverNow: number }
export interface ThGameView {
  status: "playing" | "finished";
  code: string;
  sv: number;
  phase: "waiting" | "arranging" | "revealed";
  handNo: number;
  settings: ThSettings;
  serverNow: number;
  arrangeDeadline: number | null;
  /** 沒人按確認也會自動開下一局的伺服器時間（＝settleAt＋30 秒） */
  nextHandAt?: number | null;
  /** 整場累計（伺服器 matchStats）：總結算用 */
  stats?: MatchStat[];
  nextReady?: string[];
  playerScores?: number[];
  /** avatarUrl：LINE 大頭照（老柯 API；沒有就是 null，名牌照舊顯示名字第一個字） */
  players: { id: string; name: string; seat: number; submitted: boolean; avatarUrl?: string | null }[];
  me: { seat: number; hand: Card[]; arrangement: Arrangement | null } | null;
  reveal: ThReveal | null;
  /** 這房的計分規則（老柯 v4 API：牌局狀態都帶）："v5" 新房（打槍：沒輸任何一墩、至少贏一墩）、"v4" 較早的新房、"jia" 甲案、"v1" 更早 */
  scoreRule?: "v1" | "jia" | "v4" | "v5";
  /** 這一局的彩金牌（v4 房開始理牌就公開；舊規則房、等人時 null） */
  luckyCard?: Card | null;
  /** 鬼牌模式："ghost"＝鬼牌房（68 張、每人 17 張、沒有彩金牌）；彩金房、舊伺服器是 "lucky" 或不帶 */
  mode?: ThirteenMode;
  /** 四家各有幾個人在觀戰（playerId → 人數；老柯 2026-12-03）。查不到時不帶 */
  spectatorCounts?: Record<string, number>;
  /** 中途解散投票（lib/thirteen/flow.ts evaluateLeave）：沒有在投＝null。idleSeats＝不計票的座位，needed、approvedCount 已經扣掉他們 */
  leaveRequest?: { requesterId: string; approvedBy: string[]; needed: number; approvedCount: number; idleSeats: number[] } | null;
}
export interface LeaveReply { ok: boolean; message?: string }
export type ThView = ThWaitingView | ThGameView;
export interface ThJoin { roomId: string; code: string; playerId: string; seat: number; channel: string }
/** 整場結束（410）時伺服器附的紀錄：四家總分、最後一局的亮牌內容（lib/thirteen/db.ts findThirteenRecord） */
export interface ThFinalRecord {
  endReason: "completed" | "dissolved";
  players: { seat: number; playerName: string; totalScore: number }[];
  finalHand: ThReveal | null;
  /** 整場累計（伺服器）；舊紀錄沒有 */
  stats?: MatchStat[] | null;
  /** 打了幾局、底分：解散的紀錄沒有 finalHand，看這兩個；舊紀錄沒有 */
  handsPlayed?: number;
  baseScore?: number;
}
export interface ThClosed { roomId: string; message: string; record: ThFinalRecord | null }

/** 十三支會送的事件（lib/thirteen/server.ts、app/api/thirteen/*）。除了 applyThEvent 能直接套用的，都當「該重抓了」的訊號 */
const EVENTS = ["th_player_joined", "th_player_left", "th_hand_start", "th_deal_hand", "th_submitted", "th_auto_arranged", "th_reveal",
  "th_next_ready", "th_leave_request", "th_leave_vote", "th_room_closed", "th_spectators", "th_spectate_request",
  "th_start_confirm", "th_start_ready", "th_start_cancelled"]; // 開局確認（同樣只當「該重抓了」：重新整理、漏收也照伺服器狀態）

export async function apiJson<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<{ status: number; body: T & { error?: string; message?: string }; date: string | null }> {
  const res = await mjFetch(path, init);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, date: res.headers.get("date") };
}
const tabSkew = () => (typeof window === "undefined" ? null : loadSkew(window.sessionStorage));

/** th_submitted／th_next_ready 直接套用（M4）：事件版本號剛好是畫面版本的下一號、階段對、座位在桌上才套用，回傳新的畫面；
 *  其他情況回 null（呼叫端照舊重抓）。th_submitted { seat } → 那家 submitted；th_next_ready { seat } → 那家的 playerId 加進 nextReady */
export function applyThEvent(view: ThView | null, viewSv: number | null, ev: string, payload: unknown): ThGameView | null {
  const { sv, seat } = (payload ?? {}) as { sv?: unknown; seat?: unknown };
  if (!view || view.status === "waiting" || viewSv === null || typeof sv !== "number" || sv !== viewSv + 1 || typeof seat !== "number") return null;
  const p = view.players.find((x) => x.seat === seat);
  if (!p) return null;
  if (ev === "th_submitted" && view.phase === "arranging") return { ...view, sv, players: view.players.map((x) => (x.seat === seat ? { ...x, submitted: true } : x)) };
  if (ev === "th_next_ready" && view.phase === "revealed") return { ...view, sv, nextReady: [...new Set([...(view.nextReady ?? []), p.id])] };
  return null;
}

/** 現在這間房是不是已經關閉：只認目前所在房間的關閉訊息；沒有房間（回大廳）或換了房間都回 null */
export function closedFor(closed: ThClosed | null, join: Pick<ThJoin, "roomId"> | null): ThClosed | null {
  return closed && join && closed.roomId === join.roomId ? closed : null;
}

export function useThirteenRoom(join: ThJoin | null) {
  const [view, setView] = useState<ThView | null>(null);
  const viewRef = useRef<ThView | null>(null);
  useEffect(() => { viewRef.current = view; }, [view]);
  // 房主踢人的推播（th_player_left kicked: true；老闆 2026-12-02）：被踢的是我 → 頁面回大廳；別人 → 畫面上方一條提示。名字從目前畫面的座位取
  const [kickEvent, setKickEvent] = useState<KickEvent | null>(null);
  const kickSeqRef = useRef(0);
  // 觀戰：有人申請、同意、收回就 +1（觀戰管理清單重抓）；四家各有幾個人在看（狀態 API 和 th_spectators 都帶；狀態偶爾沒帶＝查不到，留著原本的）
  const [spectateTick, setSpectateTick] = useState(0);
  const [spectatorCounts, setSpectatorCounts] = useState<Record<string, number>>({});
  // 觀戰區（決策 287 F4）：th_spectators 帶的 viewers（等人畫面的 WatchZone 用）；換房清掉
  const [spectatorViewers, setSpectatorViewers] = useState<SpectateViewers | null>(null);
  const vwSeqRef = useRef(0); // th_spectators 廣播收過幾次
  // 房間關閉的訊息跟著房間 id：離開這間房（join 換掉或清空）之後就不再算「關閉」，畫面才回得了大廳
  // （老闆 2026-11-18：整場結束按「回十三支大廳」沒反應——原本關閉狀態不會清，頁面一直停在結束畫面）
  const [closedRoom, setClosedRoom] = useState<ThClosed | null>(null);
  /** 讀狀態回 403（已經不在這間房）的那一次入座：頁面用存的房間恢復時，靠它改回用房號 join（記物件不記 id：重新 join 同一間房是新的物件，不會又被當成 403） */
  const [forbiddenJoin, setForbiddenJoin] = useState<ThJoin | null>(null);
  /** 伺服器時間 − 本機時間（毫秒）：倒數一律換算成伺服器的截止時間 */
  const [clockSkew, setClockSkew] = useState(() => tabSkew() ?? 0); // 重新整理：先用這個分頁之前量過的（審伯必修 2）
  const syncRef = useRef(new SyncPolicy());
  const seqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  /** 畫面目前的版本（完整狀態或直接套用的事件）、最近套用的完整狀態版本（M4） */
  const viewSvRef = useRef<number | null>(null);
  const stateSvRef = useRef<number | null>(null);
  /** 知道是解散關房的房間 id（關房後沒有紀錄可讀時，標題要寫「房間已解散」） */
  const dissolvedRef = useRef<string | null>(null);
  const joinRef = useRef(join);
  useEffect(() => { joinRef.current = join; }, [join]); // 要在下面訂閱的 effect 之前（同一輪 effect 依宣告順序跑）
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchState = useCallback(async () => {
    const j = joinRef.current;
    if (!j) return;
    const seq = ++seqRef.current;
    const vwAt = vwSeqRef.current;
    syncRef.current.markSent(Date.now());
    const sentAt = Date.now();
    try {
      const r = await apiJson<ThView>(`/api/thirteen/state?roomId=${encodeURIComponent(j.roomId)}&playerId=${encodeURIComponent(j.playerId)}`);
      if (seq < appliedSeqRef.current || joinRef.current?.roomId !== j.roomId) return; // 後送先回：舊的不蓋新的；已換房不套用
      if (r.status === 410 || r.status === 404) {
        // 整場打完伺服器會馬上關房：最後一局的亮牌只在 410 附的紀錄裡（finalHand），畫面要靠它補播亮牌和總結算
        const record = r.status === 410 ? ((r.body as { record?: ThFinalRecord }).record ?? null) : null;
        // 410 沒有 serverNow：時差用分頁記過的，沒有就用回應的 Date 標頭估（末局重新整理也接得上亮牌進度；審伯必修 2）
        setClockSkew((cur) => skewOnClosed(tabSkew(), skewFromDateHeader(r.date, sentAt, Date.now()), cur));
        setClosedRoom({ roomId: j.roomId, message: r.status === 410 ? "這場已經結束" : dissolvedRef.current === j.roomId ? "房間已解散" : "房間已經關閉", record });
        return;
      }
      if (r.status === 403) { setForbiddenJoin(j); return; }
      if (r.status !== 200) return; // 401／5xx：等下一次輪詢或事件
      const sv = (r.body as { sv?: unknown }).sv;
      const verdict = syncRef.current.checkState(sv);
      if (verdict === "refetch") { void fetchStateRef.current?.(); return; }
      if (verdict === "drop") return;
      appliedSeqRef.current = seq;
      syncRef.current.noteVersion(sv, { fromState: true });
      viewSvRef.current = stateSvRef.current = typeof sv === "number" ? sv : null;
      viewRef.current = r.body as ThView; // 同一輪接著到的事件要套在這份上
      // 伺服器時間：牌局狀態的 serverNow；等人時只有開局確認帶 serverNow（倒數 10 秒照伺服器的截止時間算）
      const now = r.body.status !== "waiting" ? (r.body as ThGameView).serverNow : (r.body as ThWaitingView).startConfirm?.serverNow;
      if (typeof now === "number") {
        // 用請求來回的中點估本機時間，減掉網路延遲的偏差
        const skew = now - (sentAt + Date.now()) / 2;
        setClockSkew(skew);
        saveSkew(window.sessionStorage, skew);
      }
      setView(r.body as ThView);
      if (r.body.status !== "waiting" && r.body.spectatorCounts) setSpectatorCounts(r.body.spectatorCounts);
      // 觀戰區（決策 288）：讀狀態帶的 viewers 是第一次／重連／回前景的完整名單；請求途中收到過廣播就不用這份（廣播比較新）
      const vw = viewersFrom(r.body);
      if (vw && vwAt === vwSeqRef.current) setSpectatorViewers(vw);
    } catch {
      // 網路錯誤：保險輪詢會再試
    }
  }, []);
  const fetchStateRef = useRef<() => Promise<void>>(fetchState); // fetchState 不會變（useCallback 沒有依賴）

  /** 事件連發（例如 th_hand_start＋13 張發牌）只補抓一次 */
  const kick = useCallback(() => {
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => { timerRef.current = null; void fetchStateRef.current(); }, 120);
  }, []);

  // 方案 B 卡 M2：先拿通行票（公開頻道＋自己的座位頻道），拿到才訂閱私人頻道；拿不到就靠保險輪詢（斷線時每 5 秒）。
  // 頻道名照舊（th-<房號>、join 的 channel，跟票上的一樣）；ThSocial、useDraftSync 照頻道名到同一個連線找物件、多掛監聽
  useEffect(() => {
    if (!join) return;
    const rt = getRealtimeClient();
    const sync = syncRef.current;
    let disposed = false;
    let pub: RealtimeChannel | null = null;
    let priv: RealtimeChannel | null = null;
    sync.resetVersion();
    appliedSeqRef.current = 0;
    viewSvRef.current = stateSvRef.current = null;
    setView(null);
    setSpectatorCounts({});
    setSpectatorViewers(null);
    const subscribe = (name: string, key: "room" | "private") => {
      const ch = rt.channel(name);
      for (const ev of EVENTS) {
        ch.on("broadcast", { event: ev }, (msg) => {
          if (ev === "th_player_left") {
            const seats = (viewRef.current as { seats?: { playerId: string; name: string }[] } | null)?.seats ?? [];
            const ke = kickEventOf(msg.payload, joinRef.current?.playerId ?? "", (id) => seats.find((x) => x.playerId === id)?.name, ++kickSeqRef.current);
            if (ke) setKickEvent(ke);
          }
          if (ev === "th_spectate_request" || ev === "th_spectators") {
            setSpectateTick((n) => n + 1);
            const counts = (msg.payload as { counts?: Record<string, number> } | undefined)?.counts;
            if (counts) setSpectatorCounts(counts);
            const vw = ev === "th_spectators" ? viewersFrom(msg.payload) : null;
            if (vw) { vwSeqRef.current++; setSpectatorViewers(vw); }
          }
          if ((ev === "th_leave_vote" && msg.payload?.result === "granted") || (ev === "th_room_closed" && msg.payload?.endReason === "dissolved")) dissolvedRef.current = join.roomId;
          const sv = (msg.payload as Record<string, unknown> | undefined)?.sv;
          // 比畫面舊的事件：完整狀態已涵蓋就不抓（見 syncPolicy）
          if (typeof sv === "number" && sync.isStale(sv) && !sync.needsRefetchAfterStale(sv, Date.now())) return;
          if (ev === "th_spectators") return; // 人數上面已經套用（M4）
          if (ev === "th_submitted" || ev === "th_next_ready") {
            if (typeof sv === "number" && stateSvRef.current !== null && sv <= stateSvRef.current) return; // 完整狀態已涵蓋（例如自己送出後重抓的先回來）
            const next = applyThEvent(viewRef.current, viewSvRef.current, ev, msg.payload);
            if (next) { viewRef.current = next; viewSvRef.current = next.sv; sync.noteVersion(next.sv); setView(next); return; }
          }
          kick();
        });
      }
      if (key === "room") pub = ch; else priv = ch;
      ch.subscribe((status) => {
        if (ch !== pub && ch !== priv) return; // 已經換掉、退掉的舊頻道
        sync.setChannel(key, status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") kick(); // 訂閱好之前的事件收不到：用完整狀態補（斷線重連後也一樣）
      });
      return ch;
    };
    const open = () => {
      subscribe(`th-${join.code}`, "room");
      if (join.channel) subscribe(join.channel, "private");
    };
    const close = () => {
      const a = pub, b = priv;
      pub = priv = null; // 先清掉：退訂回來的 CLOSED 不算新頻道的狀態
      sync.setChannel("room", false); sync.setChannel("private", false);
      if (a) rt.removeChannel(a);
      if (b) rt.removeChannel(b);
    };
    // 換票被拒（403／410）：頻道已退訂，問一次伺服器這間房還在不在。還在（200、版本不比看過的舊）或已經不在房裡（403）→ 照「被房主踢」回大廳；
    // 房間沒了（404／410）→ 交給 fetchState 照原本的關房處理；回舊版本、5xx、網路斷不算數，下一輪保險輪詢（2.5 秒）再問
    let revokePending = false, probing = false;
    const probeRevoked = async () => {
      const j = joinRef.current;
      if (probing || !revokePending || !j || j.roomId !== join.roomId) return;
      probing = true;
      try {
        const r = await apiJson<{ sv?: unknown }>(`/api/thirteen/state?roomId=${encodeURIComponent(j.roomId)}&playerId=${encodeURIComponent(j.playerId)}`);
        if (disposed || !revokePending) return;
        if (r.status === 404 || r.status === 410) { revokePending = false; void fetchStateRef.current(); return; }
        if (r.status === 403 || (r.status === 200 && !sync.isStale(r.body.sv))) {
          revokePending = false;
          setKickEvent({ seq: ++kickSeqRef.current, self: true, name: "" });
        }
      } catch {
        // 網路錯誤：下一輪再問
      } finally {
        probing = false;
      }
    };
    rt.joinRoom({ game: "thirteen", roomId: join.roomId, playerId: join.playerId }, {
      onRevoked: () => { if (disposed) return; close(); revokePending = true; void probeRevoked(); },
      // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開（ThSocial、useDraftSync 每秒找一次，會掛上新的）
      onResubscribe: () => { if (!disposed) { close(); open(); } },
    }).then(() => { if (!disposed) open(); }, (err) => console.warn("[thirteen] realtime ticket failed:", err));
    void fetchState();
    const poll = setInterval(() => {
      if (revokePending) void probeRevoked();
      if (sync.due(Date.now(), document.hidden)) void fetchStateRef.current();
    }, POLL_TICK_MS);
    const resume = () => { if (!document.hidden) kick(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      disposed = true;
      const a = pub, b = priv;
      pub = priv = null;
      sync.removeChannel("room"); sync.removeChannel("private");
      if (a) rt.removeChannel(a);
      if (b) rt.removeChannel(b);
      rt.leaveRoom(); // 不再換票
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [join, fetchState, kick]);

  const start = useCallback(async () => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "還沒入座" };
    const r = await apiJson("/api/thirteen/start", { method: "POST", body: JSON.stringify({ roomId: j.roomId, playerId: j.playerId }) });
    kick();
    return r.status === 200 ? { ok: true } : { ok: false, message: r.body.message ?? "開局失敗", body: r.body as unknown }; // body：房卡 403 player_suspended 由頁面跳視窗
  }, [kick]);

  /** 開局確認：其他三家按「同意」（房主開始時已算同意）。第四家同意＝伺服器直接發牌；body 給頁面認 403 player_suspended。
   *  confirmId＝畫面上這一輪的 startConfirm.id；409 stale_confirm（按的是上一輪）＝重讀狀態就好、不顯示錯誤 */
  const confirmStart = useCallback(async (confirmId: string) => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "還沒入座" };
    try {
      const r = await apiJson("/api/thirteen/start-confirm", { method: "POST", body: JSON.stringify({ roomId: j.roomId, playerId: j.playerId, confirmId }) });
      if (r.status === 200 || r.body.error === "stale_confirm") return { ok: true };
      const msg = r.body.error === "expired" ? "時間到了，請房主重新開始" : r.body.error === "no_confirm" || r.body.error === "seats_changed" ? "這次開局已經取消" : r.body.message ?? "送出失敗，請再按一次";
      return { ok: false, message: msg, body: r.body as unknown };
    } catch {
      return { ok: false, message: "網路不穩，請再按一次" };
    } finally { kick(); }
  }, [kick]);

  /** 開局確認：取消對戰（v3：倒數結束後四家都能按；帶這一輪的 confirmId；上一輪的 409 stale_confirm＝重讀狀態、不顯示錯誤） */
  const cancelStart = useCallback(async (confirmId: string) => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "還沒入座" };
    try {
      const r = await apiJson("/api/thirteen/start-cancel", { method: "POST", body: JSON.stringify({ roomId: j.roomId, playerId: j.playerId, confirmId }) });
      return r.status === 200 || r.body.error === "stale_confirm" ? { ok: true } : { ok: false, message: r.body.message ?? "取消失敗，請再按一次" };
    } catch {
      return { ok: false, message: "網路不穩，請再按一次" };
    } finally { kick(); }
  }, [kick]);

  /** 送出三墩：網路錯誤重試 3 次；伺服器拒絕（截止時間過了、已送出）就照伺服器的狀態（重抓） */
  const submit = useCallback(async (a: Arrangement): Promise<{ ok: boolean; error?: string; message?: string }> => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "還沒入座" };
    const body = JSON.stringify({ roomId: j.roomId, playerId: j.playerId, front: a.front.map((c) => c.id), middle: a.middle.map((c) => c.id), back: a.back.map((c) => c.id) });
    for (let i = 0; i < 3; i++) {
      try {
        const r = await apiJson("/api/thirteen/submit", { method: "POST", body });
        kick();
        if (r.status === 200) return { ok: true };
        return { ok: false, error: r.body.error, message: r.body.message ?? r.body.error ?? "送出失敗" };
      } catch {
        await new Promise((res) => setTimeout(res, 600 * (i + 1)));
      }
    }
    kick();
    return { ok: false, error: "network", message: "網路不穩，送出失敗" };
  }, [kick]);

  /** 時間到：請伺服器推進（截止時間由伺服器判斷，代排、亮牌都在伺服器做） */
  const tick = useCallback(async () => {
    const j = joinRef.current;
    if (!j) return;
    await apiJson("/api/thirteen/tick", { method: "POST", body: JSON.stringify({ roomId: j.roomId, playerId: j.playerId }) }).catch(() => null);
    kick();
  }, [kick]);

  const leave = useCallback(async () => {
    const j = joinRef.current;
    if (!j) return { ok: true };
    const r = await apiJson("/api/thirteen/leave", { method: "POST", body: JSON.stringify({ roomId: j.roomId }) });
    return r.status === 200 || r.status === 404 ? { ok: true } : { ok: false, message: r.body.message ?? "現在不能離開" };
  }, []);

  /** 中途解散：發起、投票。成立（granted）＝伺服器已經關房，重抓就會看到；沒有投票了（別人先取消）＝重抓就好、不算錯 */
  const postLeave = useCallback(async (path: "leave-request" | "leave-vote", extra: { approve?: boolean }): Promise<LeaveReply> => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "還沒入座" };
    try {
      const r = await apiJson(`/api/thirteen/${path}`, { method: "POST", body: JSON.stringify({ roomId: j.roomId, playerId: j.playerId, ...extra }) });
      if (r.status === 200 && (r.body as { result?: string }).result === "granted") dissolvedRef.current = j.roomId;
      if (r.status === 200 || r.body.error === "no_request" || r.body.error === "already_requested") return { ok: true };
      return { ok: false, message: r.body.message };
    } catch {
      return { ok: false, message: "網路不穩，請再按一次" };
    } finally { kick(); }
  }, [kick]);
  const requestLeave = useCallback(() => postLeave("leave-request", {}), [postLeave]);
  const voteLeave = useCallback((approve: boolean) => postLeave("leave-vote", { approve }), [postLeave]);

  /** 房主踢人（POST /api/thirteen/kick，帶登入）：之後重抓狀態；對方已經不在也算成功 */
  const kickPlayer = useCallback(async (targetPlayerId: string): Promise<KickResult> => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "操作失敗，請重新整理" };
    const r = await apiJson("/api/thirteen/kick", { method: "POST", body: JSON.stringify({ roomId: j.roomId, targetPlayerId }) }).catch(() => null);
    kick();
    return r ? kickOutcome(r.status, r.body) : { ok: false, message: "操作失敗，請再試一次" };
  }, [kick]);

  /** 本局結算按「確認」（或倒數到 0）：請伺服器開下一局（四家都按了就開，沒按的人時間到也會開） */
  // 回傳伺服器有沒有收下（審伯必修 1：只有 200 才算確認；斷線丟例外、其他狀態帶原因，畫面顯示錯誤讓人重按）
  const next = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    const j = joinRef.current;
    if (!j) return { ok: false, message: "還沒入座" };
    try {
      const r = await apiJson("/api/thirteen/next-game", { method: "POST", body: JSON.stringify({ roomId: j.roomId, playerId: j.playerId }) });
      if (r.status === 200) return { ok: true }; // 收下了：畫面由 th_next_ready 直接套用（M4），四家到齊開局有發牌事件重抓
      kick();
      return { ok: false, message: r.body.message ?? (r.status >= 500 ? "伺服器忙碌，請再按一次" : "確認失敗，請再按一次") };
    } catch (e) { kick(); throw e; }
  }, [kick]);

  return { kickEvent, kickPlayer, spectateTick, spectatorCounts, spectatorViewers, view, closed: closedFor(closedRoom, join), forbidden: !!join && forbiddenJoin === join, clockSkew, refetch: kick, start, confirmStart, cancelStart, submit, tick, leave, next, requestLeave, voteLeave };
}
