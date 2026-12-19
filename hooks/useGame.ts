"use client";

import { viewersFrom } from "@/components/spectate/useSpectateRoomFeed";
import type { SpectateViewers } from "@/lib/spectate/client";
import { useState, useEffect, useRef, useCallback } from "react";
import { getRealtimeClient } from "@/lib/realtime/client";
import { compareCardsDisplay } from "@/lib/big2/card";
import type { Card } from "@/lib/big2/constants";
import type { GameState, Player } from "@/lib/big2/gameState";
import type { Combo } from "@/lib/big2/combo";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { big2ClosedOfEvent, big2ClosedOfResponse, type Big2Closed } from "@/components/big2/room";
import type { LeaveVoteState } from "@/components/gameLobby/LeaveVote";
import type { Big2Final } from "@/lib/big2/match";
import { StateRequestGate } from "@/lib/realtime/stateSync";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/realtime/syncPolicy";
import { BIG2_CLIENT_PROTO } from "@/lib/big2/clientProto";
import { BIG2_BASE_SCORE_DEFAULT } from "@/lib/big2/scoring";
import { kickEventOf, kickOutcome, parseBody, type KickEvent, type KickResult } from "@/components/gameLobby/kick";
import { mjFetch } from "@/lib/account/clientAuth";
import { gameVibrate } from "@/components/gamePrefs/vibrate";

/** 開局確認（老柯〈大老二開局確認 API〉2026-11-20）：房主按開始後 10 秒內四家都同意才發牌；deadline、serverNow 是伺服器毫秒 */
/** id：這一輪確認的編號（老柯 R1 修正）；同意、取消都要帶，舊一輪晚到的請求伺服器回 409 stale_confirm */
export interface Big2StartConfirm { id: string; startedBy: string; readyIds: string[]; seatIds: string[]; deadline: number; serverNow: number }
/** 入座憑證（2026-12-14 起不再發新的，lib/big2/API.md 第 0 節）：LINE 登入上線前入座的舊座位，伺服器只認它，
 *  所以這台已經存著的（localStorage，依房間 id）每一支都要照帶；登入後入座的座位只看登入帳號，帶了也不看 */
const seatKeyKey = (roomId: string) => `big2_seat_key:${roomId}`;
export function loadSeatKey(roomId: string | null | undefined): string | null {
  if (!roomId || typeof window === "undefined") return null;
  try { return window.localStorage.getItem(seatKeyKey(roomId)); } catch { return null; }
}
/** 這台有沒有舊座位：有的話沒登入也先試著回座位，把上線前開的那場打完 */
export function hasOldSeat(): boolean {
  try { return Object.keys(window.localStorage).some((k) => k.startsWith("big2_seat_key:")); } catch { return false; }
}
/** 伺服器說不是房主、不是本人（403）：請他退出再入座 */
export const NO_SEAT_KEY_MSG = "這個座位沒有開局權限，請退出房間再重新入座";
/** 上一次開局確認為什麼沒開成：timeout＝有人沒按、host＝房主取消、seats_changed＝有人退出；房主重按或開局後＝null */
export interface Big2LastStartConfirm { reason: "timeout" | "host" | "seats_changed" | "cancelled" | "suspended"; missingIds: string[]; at: number; by?: string }
export interface Big2ConfirmInfo { startConfirm: Big2StartConfirm | null; lastStartConfirm: Big2LastStartConfirm | null; clockSkew: number }

/** 大老二沒有慢慢摸牌的排隊：給 StateRequestGate 一個永遠沒在排隊的狀態 */
const NO_HOLD = { on: false, gen: 0 };

/** 每一支都帶登入 token（mjFetch，同撿紅點） */
async function api<T>(method: "GET" | "POST", path: string, body?: Record<string, unknown>, headers?: Record<string, string>): Promise<T> {
  const opts: RequestInit = { method, headers };
  if (body && method === "POST") opts.body = JSON.stringify(body);
  const res = await mjFetch(path, opts);
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(text || `API error ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** 讀狀態時帶入座憑證（header，不放網址）：伺服器只把手牌給座位本人（2026-11-27） */
function seatKeyHeader(roomId: string | null | undefined): Record<string, string> | undefined {
  const k = loadSeatKey(roomId);
  return k ? { "x-big2-seat-key": k } : undefined;
}

/** 開局、同意的結果；body＝伺服器的錯誤內容（有人被停權時頁面用它顯示「不能開局」） */
export type Big2ActResult = { ok: boolean; message?: string; body?: unknown };

/** myId＝join 回的 playerId（同一個帳號換裝置回來是原本那個，不一定是這台存的） */
export function useGame(roomCode: string, playerName: string, myId: string) {
  // baseScore＝這間房的底分（決策 126；整場不變，GET state 每個階段都回）；totalHands、handNo＝共幾局、第幾局（LINE 登入上線前開的舊房是 null）
  const [state, setState] = useState<GameState & { baseScore: number; totalHands: number | null; handNo: number | null }>({
    baseScore: BIG2_BASE_SCORE_DEFAULT,
    totalHands: null,
    handNo: null,
    roomCode,
    status: "waiting",
    players: [],
    myId,
    mySeat: -1,
    myHand: [],
    currentTurn: -1,
    lastPlay: null,
    passCount: 0,
    roundStarter: 0,
    scores: {},
    hostId: "",
    readyCheck: false,
    readyPlayers: new Set(),
  });

  const [roomId, setRoomId] = useState<string>("");
  const channelRef = useRef<RealtimeChannel | null>(null);
  // 自己的座位頻道（聊天、互動，lib/big2/API.md 第 8.1 節）；舊座位沒有＝""，不顯示聊天和互動
  const [seatChannel, setSeatChannel] = useState("");
  // 開局確認：一律照 GET state 的 startConfirm、lastStartConfirm（廣播只當「該重抓了」），重新整理也一樣；clockSkew＝伺服器 − 本機
  const [confirm, setConfirm] = useState<Big2ConfirmInfo>({ startConfirm: null, lastStartConfirm: null, clockSkew: 0 });
  const confirmRef = useRef(confirm);
  // 拿到過一次伺服器的房間快照（GET state）：在這之前 state 是預設值、開局確認也還不知道（自動換新版用，lib/autoUpdate.ts）
  const [stateLoaded, setStateLoaded] = useState(false);
  confirmRef.current = confirm; // 同意、取消送出時用「畫面上這一輪」的編號
  const stateRef = useRef(state);
  stateRef.current = state;
  const roomIdRef = useRef(roomId);
  // 這場結束（整場打完、解散、閒置清除後刪房）：總結算在 closed.final，不再輪詢
  const [closed, setClosed] = useState<Big2Closed | null>(null);
  // 進行中的解散投票（lib/big2/API.md 第 6.1 節）：照 GET state 和廣播，重新整理也還在
  const [leaveVote, setLeaveVote] = useState<LeaveVoteState | null>(null);
  // 房主踢人的推播（老闆 2026-12-02）：被踢的是我 → 頁面回大廳；別人 → 畫面上方一條提示
  const [kickEvent, setKickEvent] = useState<KickEvent | null>(null);
  const kickSeqRef = useRef(0);
  // 讀狀態回 403：這個座位已經不是我的（斷線時被請出、在別的裝置退出）→ 頁面照房號重新加入一次，由伺服器說原因（同撿紅點）
  const [forbidden, setForbidden] = useState(false);
  // 觀戰（決策 167，同撿紅點）：收到申請或人數廣播就 +1（被觀戰者的觀戰清單照這個重抓）；spectatorCounts＝每位玩家被幾人觀戰（名牌眼睛）
  const [spectateTick, setSpectateTick] = useState(0);
  const [spectatorCounts, setSpectatorCounts] = useState<Record<string, number>>({});
  // 觀戰區（決策 287 F4）：big2_spectators 帶的 viewers（等人畫面的 WatchZone 用）
  // 觀戰區名單記著是哪一房的：換房後不沿用上一房（審伯 F4 R1）
  const [viewersAt, setViewersAt] = useState<{ rid: string; v: SpectateViewers } | null>(null);
  const vwSeqRef = useRef(0); // big2_spectators 廣播收過幾次
  const closedRef = useRef(false);
  const markClosed = useCallback((info: Big2Closed) => {
    closedRef.current = true;
    // 同一次關房會從廣播、投票回應、讀狀態各來一次：後到的沒有總結算、也沒有多說原因就不蓋
    setClosed((prev) => (prev && !info.final && !(info.endReason && !prev.endReason) ? prev : info));
  }, []);
  roomIdRef.current = roomId;
  // state 請求的先後與本機變更（和麻將同一套，老闆 2026-10-25「打出去畫面回朔」）：
  // 出牌、過，或收到任何廣播之後，比這早送出的輪詢回應不能整份蓋掉手牌、出的牌、輪到誰，改成馬上重抓一次
  const stateGateRef = useRef(new StateRequestGate());
  // 即時推播為主、輪詢只當保險（和麻將共用 SyncPolicy，廣播改寫第 2 批卡 M2a）：出牌、過、開局、結束的事件和 GET state 帶房間版本 sv，
  // 跳號＝漏了事件馬上補抓、比看過的還舊＝亂序晚到不套用；連線正常 25 秒沒拿過完整狀態才補抓，斷線時每 5 秒
  const syncRef = useRef(new SyncPolicy());
  const fetchStateRef = useRef<((rid: string) => Promise<void>) | null>(null);

  // Fetch full state from API (for reconnection)
  const fetchState = useCallback(async (rid: string) => {
    if (closedRef.current) return;
    syncRef.current.markSent(Date.now());
    const reqId = stateGateRef.current.begin();
    const vwAt = vwSeqRef.current;
    try {
      const data = await api<{
        status: string;
        players: { id: string; name: string; seat: number; cardCount: number; isFinished: boolean; finishOrder?: number; avatarUrl?: string | null }[];
        currentTurn: number;
        lastPlay: { seat: number; cards: Card[]; combo: Combo; playerName: string } | null;
        passCount: number;
        roundStarter: number;
        scores: Record<string, number>;
        hostId: string;
        myHand: Card[];
        mySeat: number;
        winner?: string;
        finishedHands?: Record<string, Card[]>;
        readyCheck?: boolean;
        readyPlayers?: string[];
        startConfirm?: Big2StartConfirm | null;
        lastStartConfirm?: Big2LastStartConfirm | null;
        sv?: number;
        baseScore?: number;
        totalHands?: number | null;
        handNo?: number | null;
        leaveVote?: LeaveVoteState | null;
        final?: Big2Final;
        spectatorCounts?: Record<string, number>;
      }>("GET", `/api/game/state?roomId=${rid}&playerId=${myId}`, undefined, seatKeyHeader(rid)); // 手牌只給座位本人：登入帳號，舊座位認入座憑證
      const recvAt = Date.now();
      const verdict = stateGateRef.current.settle(reqId, NO_HOLD.gen, NO_HOLD);
      if (verdict === "refetchNow") { fetchStateRef.current?.(rid); return; }
      if (verdict !== "apply") return;
      // 回來的狀態比畫面上已經套用的版本還舊（例如伺服器快取落後）：不蓋畫面、再抓一次（連續幾次都舊就等保險輪詢，見 syncPolicy）
      const svVerdict = syncRef.current.checkState(data.sv);
      if (svVerdict === "refetch") { fetchStateRef.current?.(rid); return; }
      if (svVerdict === "drop") return;
      syncRef.current.noteVersion(data.sv, { fromState: true });

      const hand = [...(data.myHand || [])];
      hand.sort(compareCardsDisplay);

      // Map API status to GameState status
      const isReadyCheck = data.status === "ready_check";
      const mappedStatus: GameState["status"] =
        data.status === "playing" ? "playing" :
        data.status === "finished" ? "finished" : "waiting";

      setState((prev) => ({
        ...prev,
        baseScore: data.baseScore ?? prev.baseScore,
        totalHands: data.totalHands ?? null,
        handNo: data.handNo ?? null,
        status: mappedStatus,
        players: data.players.map((p) => ({
          id: p.id,
          name: p.name,
          seat: p.seat,
          cardCount: p.cardCount,
          isFinished: p.isFinished,
          finishOrder: p.finishOrder,
          avatarUrl: p.avatarUrl ?? null,
        })),
        currentTurn: data.currentTurn,
        lastPlay: data.lastPlay,
        passCount: data.passCount,
        roundStarter: data.roundStarter,
        scores: data.scores || {},
        hostId: data.hostId || "",
        myHand: hand,
        mySeat: data.mySeat,
        winner: data.winner,
        // 這局打完：四家剩牌以伺服器為準（重新整理也拿得到）；沒帶時留著 game_over 帶來的，分數才不會變 0。
        // 贏家最後一手＝桌上最後那一手（打完後伺服器不再改 last_play）
        winnerLastPlay: mappedStatus === "finished" && data.lastPlay
          ? { cards: data.lastPlay.cards, comboType: data.lastPlay.combo.type, playerName: data.lastPlay.playerName }
          : mappedStatus === "finished" ? prev.winnerLastPlay : undefined,
        finishedHands: data.finishedHands ?? (mappedStatus === "finished" ? prev.finishedHands : undefined),
        readyCheck: isReadyCheck,
        readyPlayers: new Set(data.readyPlayers || []),
      }));
      setLeaveVote(data.leaveVote ?? null);
      if (data.spectatorCounts) setSpectatorCounts(data.spectatorCounts);
      // 觀戰區（決策 288）：讀狀態帶的 viewers 是第一次／重連／回前景的完整名單；請求途中收到過廣播就不用這份（廣播比較新）
      const vw = viewersFrom(data);
      if (vw && vwAt === vwSeqRef.current) setViewersAt({ rid, v: vw });
      const sc = data.startConfirm ?? null;
      setConfirm((prev) => ({
        startConfirm: sc, lastStartConfirm: data.lastStartConfirm ?? null,
        clockSkew: sc ? sc.serverNow - recvAt : prev.clockSkew, // 只有確認中才有伺服器時間；回應剛收到時的本機時間當基準（輕微高估延遲，倒數寧可早一點到 0）
      }));
      setStateLoaded(true);
      if (data.final) markClosed({ endReason: "completed", players: [], final: data.final }); // 整場打完、房間還沒關好
    } catch (err) {
      // 房間已刪：410 附總結算；404 表示房間不在了但沒有紀錄
      const status = (err as { status?: number }).status;
      if (status === 410 || status === 404) {
        let body: unknown = null;
        try { body = JSON.parse((err as Error).message); } catch {}
        markClosed(big2ClosedOfResponse(body));
        return;
      }
      if (status === 403) { setForbidden(true); return; }
      console.error("[big2] fetchState failed:", err);
    }
  }, [myId, markClosed]);
  useEffect(() => { fetchStateRef.current = fetchState; }, [fetchState]);

  // 拿到 roomId（重新整理後自動加入回來）就馬上讀一次牌桌，不用等頻道連上或下一次輪詢（最慢 4 秒）
  useEffect(() => {
    if (roomId) fetchState(roomId);
  }, [roomId, fetchState]);

  // Subscribe to Supabase Realtime（方案 B 卡 M4）：私人頻道＋通行票。拿到 roomId 就拿票訂閱（認登入帳號；舊座位認入座憑證，有存就帶）；
  // 拿不到票（403）就不訂閱，靠下面的保險輪詢（斷線時每 5 秒）。下面的 onEvent 先記下要掛的事件，build() 開頻道時才掛上
  useEffect(() => {
    if (!playerName || !roomCode || !myId) return;

    const rt = getRealtimeClient();
    const binds: [string, (msg: { payload?: unknown }) => void][] = [];
    let channel: RealtimeChannel | null = null;
    let seatCh: RealtimeChannel | null = null; // 座位頻道：事件由 ThSocial 掛，這裡只管開關；不算進連線狀態和跳號檢查
    let disposed = false;
    const sync = syncRef.current;
    sync.resetVersion(); // 換房間：版本號從這間房重新算
    const refetch = () => { if (roomIdRef.current) void fetchStateRef.current?.(roomIdRef.current); };
    // 收到任何廣播＝牌局變了：先記下來，比這早送出的輪詢回應回來時就不會蓋回舊狀態
    const onEvent = (event: string, fn: (msg: { payload: Record<string, unknown> }) => void) =>
      binds.push([event, (msg) => {
        // 房間關了：只剩最後一手還可能晚到，其他（解散和發下一局剛好同時的 game_start…）都不理
        if (closedRef.current && event !== "play_cards" && event !== "game_over" && event !== "room_closed") return;
        const payload = (msg.payload ?? {}) as Record<string, unknown>;
        const sv = payload.sv;
        const svKey = typeof sv === "number" ? `${event}|${JSON.stringify(payload)}` : "";
        // 亂序晚到、比看過的最新版本還舊：不套用，免得畫面被蓋回舊狀態；還沒被完整狀態涵蓋就補抓一次（同一個事件重送不用）
        if (typeof sv === "number" && sync.isStale(sv)) {
          if (!sync.wasApplied(svKey) && sync.needsRefetchAfterStale(sv, Date.now())) refetch();
          return;
        }
        if (svKey) sync.markApplied(svKey);
        stateGateRef.current.noteLocalChange();
        fn({ payload });
        // 版本跳號＝中間漏了事件：馬上補抓，不等保險輪詢
        if (sync.noteVersion(sv)) refetch();
      }]);

    onEvent("player_joined", ({ payload }) => {
      const { playerId, name, seat } = payload as { playerId: string; name: string; seat: number };
      setState((prev) => {
        if (prev.status !== "waiting") return prev;
        const exists = prev.players.find((p) => p.id === playerId);
        let players: Player[];
        if (exists) {
          players = prev.players.map((p) =>
            p.id === playerId ? { ...p, name, seat } : p
          );
        } else {
          players = [...prev.players, { id: playerId, name, seat, cardCount: 0, isFinished: false }];
        }
        players.sort((a, b) => a.seat - b.seat);
        const hostPlayer = players.find((p) => p.seat === 0);
        const mySeat = playerId === myId ? seat : prev.mySeat;
        // 已知房主就照舊：房主退出、房主轉交後，新進來坐到座位 1 的人不是房主（老闆 2026-10-24）
        return { ...prev, players, mySeat, hostId: prev.hostId || hostPlayer?.id || "" };
      });
      refetch(); // 入座事件不帶 sv：以伺服器為準重抓（輪詢改成 25 秒保險後，等人畫面靠這裡更新）
    });

    // 有人在等人時退出房間（POST /api/game/leave）：座位空出來、房主照伺服器給的；準備確認中有人走就回到等人
    onEvent("player_left", ({ payload }) => {
      const { playerId, hostId, readyCheckCancelled } = payload as { playerId: string; hostId?: string | null; readyCheckCancelled?: boolean };
      // 被房主踢（kicked: true）：名字要在拿掉座位前取；是我就交給頁面回大廳、其他人顯示提示（老闆 2026-12-02）
      const ke = kickEventOf(payload, myId, (id) => stateRef.current.players.find((p) => p.id === id)?.name, ++kickSeqRef.current);
      if (ke) setKickEvent(ke);
      setState((prev) => {
        if (prev.status !== "waiting") return prev;
        return {
          ...prev,
          players: prev.players.filter((p) => p.id !== playerId),
          hostId: hostId ?? prev.hostId,
          ...(readyCheckCancelled ? { readyCheck: false, readyPlayers: new Set<string>() } : {}),
        };
      });
      refetch(); // 離開、被踢的事件不帶 sv：重抓
    });

    // 開局確認的三個廣播：先照廣播改畫面（快），再讀一次狀態（截止時間、上一次為什麼沒開成都以伺服器為準）
    onEvent("ready_check", ({ payload }) => {
      gameVibrate(200);
      const readyIds = (payload as { readyIds?: string[] }).readyIds ?? [];
      setState((prev) => ({
        ...prev,
        readyCheck: true,
        readyPlayers: new Set(readyIds),
      }));
      refetch();
    });

    onEvent("player_ready", ({ payload }) => {
      const { playerId, readyIds } = payload as { playerId: string; readyIds?: string[] };
      setState((prev) => {
        const newReady = new Set(readyIds ?? prev.readyPlayers);
        newReady.add(playerId);
        return { ...prev, readyPlayers: newReady };
      });
      refetch();
    });

    // 時間到、房主取消、有人退出：回到等人（誰沒按讀狀態的 lastStartConfirm）
    onEvent("ready_check_cancelled", () => {
      setState((prev) => (prev.status === "waiting" ? { ...prev, readyCheck: false, readyPlayers: new Set<string>() } : prev));
      setConfirm((prev) => ({ ...prev, startConfirm: null }));
      refetch();
    });

    // Next-game 四家同意制（繼續下一局）
    onEvent("next_game_ready", ({ payload }) => {
      const { readyIds } = payload as { readyIds: string[] };
      setState((prev) => ({ ...prev, readyPlayers: new Set(readyIds) }));
    });

    onEvent("game_start", ({ payload }) => {
      const msg = payload as {
        currentTurn: number;
        roundStarter: number;
        players: { id: string; name: string; seat: number; cardCount: number }[];
        handNo?: number;
        totalHands?: number;
      };
      const gamePlayers: Player[] = msg.players.map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        cardCount: p.cardCount,
        isFinished: false,
      }));
      const mySeat = gamePlayers.find((p) => p.id === myId)?.seat ?? -1;
      setState((prev) => ({
        ...prev,
        status: "playing",
        handNo: msg.handNo ?? null, // 舊房的事件沒有這兩欄
        totalHands: msg.totalHands ?? null,
        mySeat,
        currentTurn: msg.currentTurn,
        roundStarter: msg.roundStarter,
        lastPlay: null,
        passCount: 0,
        players: gamePlayers.map((p) => ({ ...p, avatarUrl: prev.players.find((o) => o.id === p.id)?.avatarUrl ?? null })), // 事件不帶大頭照
        readyCheck: false,
        readyPlayers: new Set(),
        finishedHands: undefined,
        winner: undefined,
        winnerLastPlay: undefined,
        roundScores: undefined,
        myHand: [], // 上一場的牌先清掉，新的手牌下面讀狀態拿
      }));
      // 手牌不再走公開頻道（2026-11-27，lib/big2/deal-and-start.ts）：開局後馬上讀一次狀態，帶入座憑證拿自己的 13 張
      refetch();
    });

    onEvent("play_cards", ({ payload }) => {
      const msg = payload as {
        seat: number;
        cards: Card[];
        combo: Combo;
        playerName: string;
        cardCount: number;
        isFinished: boolean;
        finishOrder?: number;
        nextTurn: number;
        gameOver?: boolean;
        winner?: string;
      };

      if (msg.gameOver && msg.winner) {
        // 四家剩下的牌由伺服器的 game_over 一起帶（app/api/game/play/route.ts），前端不再自己送 reveal_hand（廣播改寫第 2 批卡 M2b）
        setState((prev) => ({
          ...prev,
          status: "finished",
          winner: msg.winner,
          players: prev.players.map((p) =>
            p.seat === msg.seat
              ? { ...p, cardCount: 0, isFinished: true, finishOrder: 1 }
              : p
          ),
          myHand: msg.seat === prev.mySeat ? [] : prev.myHand,
          // 同一個 sv 的 game_over 可能先到：保留它帶來的四家剩牌，自己的牌只在還沒有時才補（審伯 M2a R1）
          finishedHands: prev.finishedHands?.[myId]
            ? prev.finishedHands
            : { ...prev.finishedHands, [myId]: msg.seat === prev.mySeat ? [] : prev.myHand },
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        players: prev.players.map((p) =>
          p.seat === msg.seat
            ? { ...p, cardCount: msg.cardCount, isFinished: msg.isFinished, finishOrder: msg.finishOrder }
            : p
        ),
        myHand: msg.seat === prev.mySeat
          ? prev.myHand.filter((c) => !msg.cards.includes(c))
          : prev.myHand,
        lastPlay: { seat: msg.seat, cards: msg.cards, combo: msg.combo, playerName: msg.playerName },
        passCount: 0,
        currentTurn: msg.nextTurn,
        roundStarter: msg.seat,
      }));
    });

    onEvent("pass", ({ payload }) => {
      const msg = payload as { seat: number; passCount: number; nextTurn: number; clearRound: boolean };
      setState((prev) => ({
        ...prev,
        passCount: msg.passCount,
        currentTurn: msg.nextTurn,
        lastPlay: msg.clearRound ? null : prev.lastPlay,
        roundStarter: msg.clearRound ? msg.nextTurn : prev.roundStarter,
      }));
    });

    onEvent("game_over", ({ payload }) => {
      const msg = payload as { winner: string; hands: Record<string, Card[]>; lastPlay?: { cards: Card[]; comboType: string; playerName: string } };
      setState((prev) => ({
        ...prev,
        status: "finished",
        winner: msg.winner,
        finishedHands: { ...msg.hands, [myId]: msg.hands?.[myId] ?? prev.myHand }, // 伺服器帶的四家剩牌為準（含自己）
        winnerLastPlay: msg.lastPlay,
      }));
    });

    // 解散投票：有人發起、有人投票。有人不同意（denied）＝這次投票結束、繼續打；成立的不送這兩個，只送 room_closed
    const onVote = ({ payload }: { payload: Record<string, unknown> }) => setLeaveVote(payload.result === "vote" ? payload as unknown as LeaveVoteState : null);
    onEvent("leave_request", onVote);
    onEvent("leave_vote", onVote);

    // --- room_closed：這場已寫紀錄並刪房 ---
    onEvent("room_closed", ({ payload }) => {
      markClosed(big2ClosedOfEvent(payload));
    });

    // 觀戰（lib/spectate/big2.ts）：申請只送被申請者的座位頻道、人數送公開頻道；沒有 sv，不進上面的版本檢查
    const onSpectate = (msg: { payload?: unknown }) => {
      setSpectateTick((n) => n + 1);
      const counts = (msg.payload as { counts?: Record<string, number> } | undefined)?.counts;
      if (counts) setSpectatorCounts(counts);
      const vw = viewersFrom(msg.payload); // 申請事件沒有 viewers，只有 big2_spectators 帶
      if (vw) { vwSeqRef.current++; setViewersAt({ rid: roomIdRef.current, v: vw }); }
    };
    const build = (topic: string, seatTopic?: string) => {
      if (seatTopic) { seatCh = rt.channel(seatTopic); seatCh.on("broadcast", { event: "big2_spectate_request" }, onSpectate); seatCh.subscribe(); }
      const ch = rt.channel(topic);
      for (const [event, fn] of binds) ch.on("broadcast", { event }, fn);
      ch.on("broadcast", { event: "big2_spectators" }, onSpectate);
      channel = ch;
      channelRef.current = ch;
      ch.subscribe((status) => {
        if (ch !== channel) return; // 已經換掉的舊頻道
        sync.setChannel("room", status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") {
          console.log("[big2] connected to room", roomCode);
          // If we already have a roomId, fetch state for reconnection
          const rid = roomIdRef.current;
          if (rid) {
            fetchState(rid);
          }
        }
      });
    };
    const drop = () => {
      const ch = channel;
      channel = null; // 先清掉：退訂回來的 CLOSED 不算這個頻道的狀態
      channelRef.current = null;
      sync.setChannel("room", false);
      if (ch) rt.removeChannel(ch);
      if (seatCh) rt.removeChannel(seatCh);
      seatCh = null;
    };
    // 換票被拒後問一次伺服器這間房還在不在：確定還在（200 而且版本不比看過的舊、或 403 你不在這房）→ 照「被房主踢」回大廳；確定沒了（404／410）→「這場已結束」。
    // 回舊版本（快取落後）、網路或 5xx 失敗都不算數，下一輪保險輪詢（2.5 秒）再問，不留在收不到推播的牌桌、也不把關房誤當成被踢
    let revokePending = false;
    let probing = false;
    const probeRevoked = async () => {
      const rid = roomIdRef.current;
      if (probing || !revokePending || !rid) return;
      probing = true;
      try {
        const data = await api<{ sv?: number }>("GET", `/api/game/state?roomId=${rid}&playerId=${myId}`, undefined, seatKeyHeader(rid));
        if (disposed || !revokePending || closedRef.current || sync.isStale(data.sv)) return;
        revokePending = false;
        setKickEvent({ seq: ++kickSeqRef.current, self: true, name: "" });
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (disposed || !revokePending || (status !== 403 && status !== 404 && status !== 410)) return;
        revokePending = false;
        if (status === 403) { setKickEvent({ seq: ++kickSeqRef.current, self: true, name: "" }); return; }
        let body: unknown = null;
        try { body = JSON.parse((err as Error).message); } catch {}
        markClosed(big2ClosedOfResponse(body));
      } finally {
        probing = false;
      }
    };
    if (roomId) {
      const seatKey = loadSeatKey(roomId);
      let topic = "", seatTopic: string | undefined;
      rt.joinRoom({ game: "big2", roomId, playerId: myId, ...(seatKey ? { seatKey } : {}) }, {
        // 換票被拒（403／410：被踢、憑證不對、房間沒了）：頻道已退訂，接著用 probeRevoked 判斷去向
        onRevoked: () => {
          if (disposed) return;
          drop();
          revokePending = true;
          void probeRevoked();
        },
        // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開一個
        onResubscribe: () => { if (!disposed && topic) { drop(); build(topic, seatTopic); } },
      }).then((topics) => {
        if (disposed || !topics[0]) return;
        [topic, seatTopic] = topics;
        build(topic, seatTopic);
        setSeatChannel(seatTopic ?? "");
      }).catch((err) => console.warn("[big2] realtime ticket failed:", err));
    }

    // 保險輪詢：即時連線正常時 25 秒沒拿過完整狀態才補抓，斷線時每 5 秒；分頁在背景時不抓（見 syncPolicy）
    const pollTimer = setInterval(() => {
      const rid = roomIdRef.current;
      if (!rid || closedRef.current) return;
      if (revokePending) void probeRevoked();
      if (sync.due(Date.now(), document.hidden)) fetchState(rid);
    }, POLL_TICK_MS);
    // 輪到自己但手上沒牌（開局拿牌的請求失敗了）：照舊每 4 秒補讀，不等保險輪詢，不然大家都在等他出牌（審伯 R1，2026-11-27）
    const handTimer = setInterval(() => {
      const s = stateRef.current;
      const rid = roomIdRef.current;
      if (!rid || closedRef.current || document.hidden) return;
      if (s.status === "playing" && s.currentTurn === s.mySeat && s.myHand.length === 0) fetchState(rid);
    }, 4000);
    // 回前景馬上抓一次，不等下一輪（省量 2026-11-01）
    const onVisible = () => {
      const rid = roomIdRef.current;
      if (document.visibilityState === "visible" && rid && !closedRef.current) fetchState(rid);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(pollTimer);
      clearInterval(handTimer);
      disposed = true;
      const ch = channel;
      channel = null;
      channelRef.current = null;
      sync.removeChannel("room");
      if (ch) rt.removeChannel(ch);
      if (seatCh) rt.removeChannel(seatCh);
      rt.leaveRoom(); // 不再換票
    };
  }, [roomCode, playerName, myId, roomId, fetchState, markClosed]);

  // Host = seat 0 player
  const isHost = state.hostId === myId || (state.hostId === "" && state.mySeat === 0);

  // 開始遊戲（老闆 2026-11-20）：房主按開始＝發起開局確認（ready-check），倒數 10 秒、四家都同意伺服器才發牌
  const startGame = useCallback(async (): Promise<Big2ActResult> => {
    const s = stateRef.current;
    if (s.players.length !== 4 || s.status !== "waiting" || s.hostId !== myId) return { ok: false, message: "還不能開始" };
    try {
      await api("POST", "/api/game/ready-check", { roomId: roomIdRef.current, playerId: myId, seatKey: loadSeatKey(roomIdRef.current), proto: BIG2_CLIENT_PROTO }); // proto：伺服器擋舊版前端開局（lib/big2/clientProto.ts）
      return { ok: true };
    } catch (err) {
      if ((err as { status?: number }).status === 403) return { ok: false, message: NO_SEAT_KEY_MSG, body: parseBody((err as Error).message) }; // 不是本人或不是房主；房裡有人被停權也是 403，頁面看 body
      console.error("[big2] ready-check failed:", err);
      return { ok: false, message: "開始失敗，請再按一次" };
    } finally { if (roomIdRef.current) void fetchStateRef.current?.(roomIdRef.current); }
  }, [myId]);

  // 開局確認：按「同意」（第四家同意＝伺服器直接發牌）
  const confirmReady = useCallback(async (): Promise<Big2ActResult> => {
    try {
      const confirmId = confirmRef.current.startConfirm?.id;
      if (!confirmId) return { ok: false, message: "這次開局已經取消" };
      await api<{ allReady: boolean }>("POST", "/api/game/ready", { roomId: roomIdRef.current, playerId: myId, confirmId, proto: BIG2_CLIENT_PROTO });
      return { ok: true };
    } catch (err) {
      const m = (err as Error).message;
      if (/stale_confirm|"started"/.test(m)) return { ok: true }; // 按的是上一輪、或已經開局：重讀狀態就好，不顯示錯誤
      return { ok: false, message: /expired/.test(m) ? "時間到了，請房主重新開始" : /no_confirm|room_changed/.test(m) ? "這次開局已經取消" : "送出失敗，請再按一次", body: parseBody(m) };
    } finally { if (roomIdRef.current) void fetchStateRef.current?.(roomIdRef.current); }
  }, [myId]);

  // 開局確認：房主取消
  const cancelReady = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    try {
      const confirmId = confirmRef.current.startConfirm?.id;
      if (!confirmId) return { ok: true }; // 這一輪已經結束：重讀狀態就好
      await api("POST", "/api/game/ready-cancel", { roomId: roomIdRef.current, playerId: myId, confirmId, seatKey: loadSeatKey(roomIdRef.current) });
      return { ok: true };
    } catch (err) {
      if (/stale_confirm/.test((err as Error).message)) return { ok: true }; // 上一輪：重讀狀態就好
      return { ok: false, message: "取消失敗，請再按一次" };
    } finally { if (roomIdRef.current) void fetchStateRef.current?.(roomIdRef.current); }
  }, [myId]);

  // 倒數到 0：大老二沒有 tick，讀一次狀態，伺服器就會判斷要不要作廢（回到等人）
  const refreshState = useCallback(() => { if (roomIdRef.current) void fetchStateRef.current?.(roomIdRef.current); }, []);

  // dealAndStart - in API mode, this is handled by the backend when all players are ready
  // Keep the function for interface compatibility but it's a no-op
  const dealAndStart = useCallback(() => {
    // The backend auto-deals when all players confirm ready.
    // This is kept for interface compatibility.
  }, []);

  // 下一局（四家都按才開）：回傳沒送成功的原因，成功＝null。送完讀一次狀態，誰按過以伺服器為準（沒有即時連線也馬上看得到）
  const continueGame = useCallback(async (): Promise<string | null> => {
    try {
      await api("POST", "/api/game/continue", {
        roomId: roomIdRef.current,
        playerId: myId,
        seatKey: loadSeatKey(roomIdRef.current), // 座位本人才能按繼續（2026-11-27）
      });
      return null;
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 400 || status === 404 || status === 409 || status === 410) return null; // 已經開下一局、整場打完、房間沒了：重讀狀態就好，不顯示錯誤
      console.error("[big2] continue failed:", err);
      return status === 403 ? "請重新整理後再操作" : "送出失敗，請再按一次";
    } finally { if (roomIdRef.current) await fetchStateRef.current?.(roomIdRef.current); }
  }, [myId]);

  /** 看整場結算：最後一局的關房通知還沒到就讀一次。false＝還拿不到 */
  const loadFinal = useCallback(async (): Promise<boolean> => {
    if (!closedRef.current && roomIdRef.current) await fetchStateRef.current?.(roomIdRef.current);
    return closedRef.current;
  }, []);

  /** 解散投票的兩支 API：成立就直接關房，其他結果重讀狀態。錯誤：伺服器有中文說明就顯示 */
  const postLeave = useCallback(async (path: string, input: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> => {
    const rid = roomIdRef.current;
    try {
      const r = await api<{ result: string; final?: Big2Final }>("POST", path, { roomId: rid, playerId: myId, ...input });
      if (r.result === "granted" && roomIdRef.current === rid) markClosed({ endReason: "dissolved", players: [], final: r.final ?? null });
      return { ok: true };
    } catch (err) {
      const body = parseBody((err as Error).message) as { error?: string; message?: string } | null;
      // 別人先發起了、投票剛結束、這場剛結束：重讀狀態就會換成對的畫面
      if ((err as { status?: number }).status === 410 || body?.error === "already_requested" || body?.error === "no_request") return { ok: true };
      return { ok: false, message: body?.message ?? "網路不穩，請再試一次" };
    } finally { if (rid) void fetchStateRef.current?.(rid); }
  }, [myId, markClosed]);
  const requestLeave = useCallback(() => postLeave("/api/game/leave-request", {}), [postLeave]);
  const voteLeave = useCallback((input: { approve: boolean } | { check: true }) => postLeave("/api/game/leave-vote", input), [postLeave]);

  // Play cards
  const playCards = useCallback((selectedCards: Card[]): { success: boolean; error?: string } => {
    const s = stateRef.current;
    if (s.currentTurn !== s.mySeat) return { success: false, error: "不是你的回合" };

    // Optimistically remove cards from hand（出牌前、伺服器處理完之前送出的輪詢回應不能把牌放回手上）
    stateGateRef.current.beginLocal();
    const rid = roomIdRef.current;
    const settled = () => { if (stateGateRef.current.endLocal() && rid) fetchStateRef.current?.(rid); };
    const newHand = s.myHand.filter((c) => !selectedCards.includes(c));
    setState((prev) => ({ ...prev, myHand: newHand }));

    // Fire and forget the API call, but handle errors
    api<{ success: boolean; error?: string; gameOver?: boolean }>("POST", "/api/game/play", {
      roomId: roomIdRef.current,
      playerId: myId,
      seatKey: loadSeatKey(roomIdRef.current), // 座位本人才能出牌（2026-11-27）
      cards: selectedCards,
    }).then((data) => {
      if (!data.success) {
        // Revert optimistic update
        setState((prev) => ({
          ...prev,
          myHand: [...prev.myHand, ...selectedCards].sort(compareCardsDisplay),
        }));
        console.error("[big2] play rejected:", data.error);
      }
      // If success, the broadcast will update state automatically
      settled();
    }).catch((err) => {
      settled();
      // Revert optimistic update
      setState((prev) => ({
        ...prev,
        myHand: [...prev.myHand, ...selectedCards].sort(compareCardsDisplay),
      }));
      console.error("[big2] play API error:", err);
    });

    return { success: true };
  }, [myId]);

  // Pass
  const pass = useCallback(async () => {
    const s = stateRef.current;
    if (s.currentTurn !== s.mySeat || !s.lastPlay) return;
    stateGateRef.current.beginLocal();
    try {
      const data = await api<{ success: boolean; error?: string }>("POST", "/api/game/pass", {
        roomId: roomIdRef.current,
        playerId: myId,
        seatKey: loadSeatKey(roomIdRef.current), // 座位本人才能過（2026-11-27）
      });
      if (!data.success) {
        console.error("[big2] pass rejected:", data.error);
      }
    } catch (err) {
      console.error("[big2] pass API error:", err);
    } finally {
      const rid = roomIdRef.current;
      if (stateGateRef.current.endLocal() && rid) fetchStateRef.current?.(rid); // 過在路上時丟掉過輪詢：補抓一次
    }
  }, [myId]);

  /**
   * 等人階段退出房間（POST /api/game/leave）：回傳 null＝已經離開（成功，或伺服器說本來就不在房內 404），
   * 字串＝失敗要顯示的提示；開局了（409）順便重抓狀態，畫面換成牌桌
   */
  /** 房主踢人（POST /api/game/kick，房主要帶自己的入座憑證）：回傳結果，畫面顯示 message；對方已經不在也算成功，重抓狀態 */
  const kickPlayer = useCallback(async (targetPlayerId: string): Promise<KickResult> => {
    const rid = roomIdRef.current;
    if (!rid) return { ok: false, message: "操作失敗，請重新整理" };
    try {
      const res = await mjFetch("/api/game/kick", { method: "POST",
        body: JSON.stringify({ roomId: rid, playerId: myId, seatKey: loadSeatKey(rid), targetPlayerId }) });
      const r = kickOutcome(res.status, res.ok ? null : parseBody(await res.text()));
      if (!r.ok || res.status !== 200) fetchState(rid);
      return r;
    } catch {
      return { ok: false, message: "操作失敗，請再試一次" };
    }
  }, [myId, fetchState]);

  const leaveWaiting = useCallback(async (): Promise<string | null> => {
    const rid = roomIdRef.current;
    if (!rid) return null;
    try {
      await api("POST", "/api/game/leave", { roomId: rid, playerId: myId, seatKey: loadSeatKey(rid) }); // 2026-12-02 起後端要驗入座憑證（只有本人能退出）
      return null;
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 404) return null;
      if (status === 409) {
        fetchState(rid);
        return /game_in_progress/.test((err as Error).message) ? "牌局已經開始，不能直接退出" : "退出失敗，請再試一次";
      }
      return "退出失敗，請再試一次";
    }
  }, [myId, fetchState]);

  // Expose setRoomId for the page to call after create/join
  const setRoomIdExternal = useCallback((id: string) => {
    setRoomId(id);
    roomIdRef.current = id;
  }, []);

  return {
    kickEvent,
    kickPlayer,
    state,
    spectateTick,
    spectatorCounts,
    spectatorViewers: viewersAt && viewersAt.rid === roomId ? viewersAt.v : null,
    stateLoaded,
    seatChannel,
    forbidden,
    isHost,
    startGame,
    confirmReady,
    cancelReady,
    refreshState,
    confirm,
    dealAndStart,
    continueGame,
    playCards,
    pass,
    isMyTurn: state.currentTurn === state.mySeat,
    canPass: state.lastPlay !== null && state.currentTurn === state.mySeat,
    setRoomId: setRoomIdExternal,
    closed,
    markClosed,
    leaveWaiting,
    leaveVote,
    requestLeave,
    voteLeave,
    loadFinal,
  };
}
