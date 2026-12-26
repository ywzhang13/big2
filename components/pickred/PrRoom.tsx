"use client";
// 撿紅點正式房間的牌桌（2026-12-09）：牌桌、動畫和試玩頁共用 usePrDesk＋PrTable，資料改從伺服器來（usePickredRoom）。
//   - 動畫：同一個 sv 的事件收齊成一批，照順序播（切牌 → 底牌 → 發牌 → 重洗詢問；出牌 → 翻牌 → 換人 → 結算）
//   - 對齊：一批播完、手上沒有下一批時，用 state 的 view 重畫（PrPlay 每步之後的 sync 同一招）；跳號或 1.2 秒等不到事件就直接照 view 畫
//   - 提示照 view：莊家切牌、自己的重洗詢問、本局結算（四家都按下一局才開）、解散投票
//   - 整場打完：伺服器在最後一步就關房（之後 state 回 410 附紀錄），最後一局照事件播完、按「看整場結算」再出總結算
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Card, HandResult, PrEvent, PrView, Seat } from "@/lib/pickred";
import { applyFelt, loadFelt } from "@/components/gameTable/feltTheme";
import ThSocial, { LAST_CHAT_GRACE_MS } from "@/components/gameTable/ThSocial";
import { preloadFxGently } from "@/lib/social/fx";
import type { SocialMenuPlace } from "@/lib/social/fx/place";
import { geo } from "./layout";
import PrTable from "./PrTable";
import { dispFromView, emptyDisp, liftCard } from "./disp";
import { PrFinalResult, PrRoundResult } from "./PrResult";
import GameToast from "@/components/gameLobby/GameToast";
import { nextWait } from "../gameTable/nextWait";
import { play, preloadSfx } from "./sfx";
import { useBgm } from "@/lib/bgm";
import { FX_EARLY, FX_LATE, finaleCast, preloadFx } from "./PrFx";
import { ABORT, DeskOverlays, preloadFaces, UI0, stageStyle, usePrDesk } from "./desk";
import LeaveVote, { LeaveConfirm } from "@/components/gameLobby/LeaveVote";
import { RoomGone } from "@/components/RoomClosed";
import { useSpectateManage } from "@/components/spectate/SpectateHost";
import PrSpectateHost from "./PrSpectateHost";
import type { PrBatch, PrClosed, PrGameView, PrJoin, usePickredRoom } from "./usePickredRoom";
import "./pickred.css";

type Room = ReturnType<typeof usePickredRoom>;
/** 一批事件裡的播放順序：切牌完成、強制重洗、底牌、發牌、重洗詢問，其餘照收到的順序（公開頻道和座位頻道分開到） */
const RANK: Record<string, number> = { hand_start: -1, cut_done: 0, redeal: 1, cut_card: 2, deal: 3, redeal_offer: 4 };
const ENGINE = new Set(["cut_done", "cut_card", "deal", "redeal", "redeal_offer", "redeal_wait", "start", "play", "flip", "choose", "turn", "settle", "anomaly"]);
const SNAP_MS = 1200;
/** 同一個動作的事件在正式站是一個一個送，隔超過合併時間就分成同一個 sv 的兩批（自己送出時也會先把收到的那半批播掉）：
 *  播完一批、state 也是同一版時，先等這麼久再照 state 對齊，晚到的後半批還能接著播動畫（同觀戰 PrWatchRoom） */
const TAIL_WAIT_MS = 500;
/** 一個動作的事件裡最後送的（換人、結算、異常）：收到了＝這一版的事件都到齊，不用等後半批 */
const LAST_EVENTS = new Set(["turn", "settle", "anomaly"]);
/** 丟道具素材：牌面先（最多等 2.5 秒）再載；不經過十三支的亮牌圖和音效 */
const preloadToss = () => preloadFxGently(preloadFaces());

/** 莊家四同：那四張牌（手牌＋切到的牌＋海底） */
function fourOf(v: PrView): Card[] {
  if (!v.redeal?.mine?.includes("dealerFour")) return [];
  const all = [...v.hand, ...(v.cutCard ? [v.cutCard] : []), ...v.sea];
  for (let r = 2; r <= 14; r++) { const xs = all.filter((c) => c.rank === r); if (xs.length >= 4) return xs.slice(0, 4); }
  return [];
}

/** 這間房在這個分頁記下的東西（重新整理後總結算還看得到名字、設定、每局的特殊項目） */
export interface PrRoomMeta { settings: PrGameView["settings"]; totalHands: number; names: string[]; results: Record<number, Pick<HandResult, "final" | "items" | "redFive">> }
const metaKey = (roomId: string) => `pr_meta_${roomId}`;
export function loadMeta(roomId: string): PrRoomMeta | null {
  try { return JSON.parse(sessionStorage.getItem(metaKey(roomId)) ?? "null"); } catch { return null; }
}
function saveMeta(roomId: string, m: PrRoomMeta) { try { sessionStorage.setItem(metaKey(roomId), JSON.stringify(m)); } catch { /* 存不了就算了 */ } }

/** 整場結算要的資料：關房紀錄（有的話）＞最後的 view＋最後一局 */
export function finalData(meta: PrRoomMeta, closed: PrClosed | null, view: Pick<PrGameView, "match"> | null) {
  const totals = [0, 1, 2, 3].map((s) => closed?.record?.players.find((p) => p.seat === s)?.totalScore
    ?? view?.match?.totals[s] ?? 0);
  const names = [0, 1, 2, 3].map((s) => closed?.record?.players.find((p) => p.seat === s)?.playerName ?? meta.names[s] ?? "");
  const hist = view?.match?.history ?? [];
  const nos = new Set([...hist.map((h) => h.handNo), ...Object.keys(meta.results).map(Number)]);
  const results = [...nos].sort((a, b) => a - b).map((n) => meta.results[n] ?? { final: hist.find((h) => h.handNo === n)!.final, items: [], redFive: null });
  return { m: { totals, totalHands: meta.totalHands, settings: meta.settings }, names, results, played: results.length };
}

export default function PrRoom({ join, room, sinkRef, account, guest, fast, onLobby }: {
  join: PrJoin;
  room: Room;
  /** 頁面的 usePickredRoom 把收齊的一批事件交到這裡 */
  sinkRef: RefObject<((b: PrBatch) => void) | null>;
  account: string;
  guest: boolean;
  fast: boolean;
  onLobby: () => void;
}) {
  const me = join.seat as Seat;
  const live = room.view && room.view.status !== "waiting" ? room.view : null;
  // 關房後 state 拿不到了：留著最後一份 view 畫牌桌
  const [lastView, setLastView] = useState<PrGameView | null>(live);
  if (live && live !== lastView) setLastView(live);
  const view = live ?? lastView;
  const closed = room.closed;

  const dealerRef = useRef<Seat>(view?.hand?.dealer ?? 0);
  const desk = usePrDesk({ fast, dealer: () => dealerRef.current });
  const { stage, frame, ui, setUi, pops, setPops, ts, setTs, pileFx, setPileFx, dispRef, viewerRef, tokRef, tsShownRef, keyRef, nextTok, finale, sleep, put, runEvents, ms, finaleStop } = desk;
  useLayoutEffect(() => { viewerRef.current = me; }, [me, viewerRef]);

  const viewRef = useRef(view);
  const closedRef = useRef(closed);
  const queue = useRef<PrBatch[]>([]);
  const playedSv = useRef<number | null>(null);
  /** 剛播完的這一版可能還有後半批沒到（還沒收到換人／結算／異常）：同版本晚到的批次要接著播；照 state 畫過就沒有 */
  const moreOf = useRef(false);
  const running = useRef(false);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const capturedRef = useRef<Card[][]>([[], [], [], []]);
  /** 自己送出的動作：等到畫面播到這個版本才能再點（null＝沒有在等） */
  const ackSv = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const [res, setRes] = useState<{ r: HandResult; captured: Card[][]; totals: number[]; handNo: number } | null>(null);
  const resRef = useRef(res);
  useEffect(() => { resRef.current = res; }, [res]);
  const [nextSent, setNextSent] = useState<number | null>(null);
  const [nextOk, setNextOk] = useState<number | null>(null);
  const [nextErr, setNextErr] = useState("");
  const [finalOn, setFinalOn] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  const [leaveMsg, setLeaveMsg] = useState("");
  /** 第一次看到關房的本機時間：最後一局聊天寬限 3 秒從這裡算 */
  const [closedSeen, setClosedSeen] = useState<number | null>(null);
  const metaRef = useRef<PrRoomMeta>(loadMeta(join.roomId) ?? { settings: view?.settings ?? { rounds: 1, baseScore: 1, double130: false }, totalHands: view?.match?.totalHands ?? 4, names: [], results: {} });

  useEffect(() => {
    if (!view) return;
    const m = metaRef.current;
    metaRef.current = { ...m, settings: view.settings, totalHands: view.match?.totalHands ?? m.totalHands, names: [0, 1, 2, 3].map((s) => view.players.find((p) => p.seat === s)?.name ?? "") };
    saveMeta(join.roomId, metaRef.current);
  }, [view, join.roomId]);

  /** 照 view 給提示（切牌、重洗、結算、異常） */
  const prompts = useCallback((v: PrGameView) => {
    const h = v.hand;
    if (!h) return;
    if (h.phase === "cut") setUi(h.dealer === me ? { cutPick: !sendingRef.current, redeal: null, note: null } : { cutPick: false, redeal: null, note: "莊家切牌中" });
    else if (h.phase === "redeal") {
      if (h.redeal?.mine && !h.redeal.answered && !sendingRef.current) setUi({ redeal: { reasons: h.redeal.mine, four: fourOf(h), who: me }, note: null });
      else setUi({ redeal: null, note: "等待玩家操作" });
    } else if (h.phase === "settled" && h.result) {
      setUi({ note: null, cutPick: false, redeal: null });
      const cur = resRef.current;
      if (!cur || cur.handNo !== h.handNo) {
        const t = v.match?.totals ?? [0, 0, 0, 0];
        const recorded = v.match?.history.some((x) => x.handNo === h.handNo);
        setRes({ r: h.result, captured: h.captured, totals: recorded ? t.map((n, s) => n - h.result!.final[s]) : t, handNo: h.handNo });
      }
    } else if (h.phase === "anomaly") setUi({ note: "這局異常，不結算（可以從選單解散房間）" });
    else setUi({ cutPick: false, redeal: null, note: null });
  }, [me, setUi]);

  /** 直接照 view 畫（不播動畫） */
  const snapTo = useCallback((v: PrGameView) => {
    const h = v.hand;
    playedSv.current = v.sv;
    moreOf.current = false; // state 已經包含這一版所有事件：同版本晚到的批次不再播
    if (ackSv.current !== null && v.sv >= ackSv.current) { ackSv.current = null; sendingRef.current = false; }
    if (!h) return;
    dealerRef.current = h.dealer;
    capturedRef.current = h.captured.map((c) => [...c]);
    if (h.phase !== "settled" && resRef.current) setRes(null);
    put(dispFromView(h, dispRef.current.me === me ? dispRef.current : null, true));
    prompts(v);
  }, [me, put, dispRef, prompts]);

  const playBatch = useCallback(async (b: PrBatch) => {
    let tok = tokRef.current;
    const evs = b.events.map((e, i) => ({ e, i })).sort((x, y) => (RANK[x.e.type] ?? 5) - (RANK[y.e.type] ?? 5) || x.i - y.i).map((x) => x.e);
    let settled: HandResult | null = null, redealt = false, dealt = false;
    for (const { type, payload } of evs) {
      if (type === "hand_start") {
        tok = nextTok();
        setRes(null); setNextSent(null); setNextErr("");
        tsShownRef.current = false; setTs(null); setPops({});
        setUi({ ...UI0 });
        dealerRef.current = payload.dealer as Seat;
        capturedRef.current = [[], [], [], []];
        put(emptyDisp(me, dealerRef.current));
        setPileFx({ kind: "shuffle", key: keyRef.current++ });
        play("shuffle", 0.7);
        await sleep(ms(900), tok);
        continue;
      }
      if (!ENGINE.has(type)) continue;
      const ev = { to: "all", type, ...payload } as unknown as PrEvent;
      if (ev.type === "redeal") { redealt = true; dealt = false; capturedRef.current = [[], [], [], []]; }
      if (ev.type === "deal") dealt = true;
      if ((ev.type === "play" || ev.type === "flip" || ev.type === "choose") && ev.captured) capturedRef.current[ev.seat].push(ev.card, ev.captured);
      if (ev.type === "settle") settled = ev.result;
      await runEvents([ev], tok);
    }
    if (redealt && !dealt) { // 重洗：回到切牌，先洗牌
      setPileFx({ kind: "shuffle", key: keyRef.current++ });
      play("shuffle", 0.7);
      await sleep(ms(900), tok);
    }
    playedSv.current = b.sv;
    moreOf.current = !b.events.some((e) => LAST_EVENTS.has(e.type));
    if (ackSv.current !== null && b.sv >= ackSv.current) { ackSv.current = null; sendingRef.current = false; }
    if (settled) {
      const r = settled;
      preloadFx(FX_LATE);
      await sleep(ms(500), tok);
      if (r.kind !== "normal") await finale(r.kind === "tongsha" ? "tongsha" : "zero", finaleCast(r, metaRef.current.names), tok);
      const v = viewRef.current;
      const handNo = v?.hand?.handNo ?? v?.match?.handNo ?? 1;
      metaRef.current = { ...metaRef.current, results: { ...metaRef.current.results, [handNo]: { final: r.final, items: r.items, redFive: r.redFive } } };
      saveMeta(join.roomId, metaRef.current);
      const t = v?.match?.totals ?? [0, 0, 0, 0];
      const recorded = v?.hand?.phase === "settled" && v.hand.handNo === handNo;
      setUi({ note: null });
      setRes({ r, captured: capturedRef.current.map((c) => [...c]), totals: recorded ? t.map((n, s) => n - r.final[s]) : t, handNo });
    }
  }, [me, nextTok, put, setUi, setPileFx, setPops, setTs, sleep, ms, runEvents, finale, keyRef, tsShownRef, tokRef, join.roomId]);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (;;) {
        if (closedRef.current && closedRef.current.endReason === "dissolved") { queue.current = []; break; } // 解散：不再播
        const v = viewRef.current;
        if (playedSv.current === null) { if (v) snapTo(v); else break; }
        const ps = playedSv.current!;
        // 同一版晚到的後半批（剛播完的是同一版的前半批）照樣留著接著播；照 state 畫過的同一版就不要了
        queue.current = queue.current.filter((b) => b.sv > ps || (b.sv === ps && moreOf.current)).sort((a, b) => a.sv - b.sv);
        const b = queue.current[0];
        if (!b) break;
        if (b.sv === ps) { queue.current.shift(); try { await playBatch(b); } catch (e) { if (e !== ABORT) throw e; playedSv.current = null; } continue; }
        if (b.sv !== ps + 1) {
          // 跳號（漏了事件）：state 已經追上就照 state 畫，再接著播後面的；還沒追上就等 state
          if (v && v.sv >= b.sv - 1 && v.sv > ps) { snapTo(v); continue; }
          room.refetch();
          break;
        }
        queue.current.shift();
        try { await playBatch(b); } catch (e) { if (e !== ABORT) throw e; playedSv.current = null; }
      }
      // 沒有下一批：照 state 對齊
      const v = viewRef.current;
      if (snapTimer.current) { clearTimeout(snapTimer.current); snapTimer.current = null; }
      if (v && playedSv.current !== null && !(closedRef.current?.endReason === "dissolved")) {
        if (v.sv === playedSv.current) {
          // 剛播完一批：等一下再對齊，同一版的後半批晚到還能播（到了會叫 pump，計時器到時在播就不對齊，播完再排）
          if (moreOf.current) snapTimer.current = setTimeout(() => { snapTimer.current = null; if (!running.current && queue.current.length === 0 && viewRef.current) snapTo(viewRef.current); }, TAIL_WAIT_MS);
          else snapTo(v);
        } else if (v.sv > playedSv.current) snapTimer.current = setTimeout(() => { snapTimer.current = null; if (!running.current && queue.current.length === 0 && viewRef.current) { snapTo(viewRef.current); } }, SNAP_MS);
      }
    } finally { running.current = false; }
    // 播的時候又到了下一批（迴圈結束到這裡之間）：下一輪再播（setTimeout：不在同一個呼叫堆疊裡遞迴）
    if (queue.current.some((b) => playedSv.current !== null && (b.sv === playedSv.current + 1 || (b.sv === playedSv.current && moreOf.current)))) setTimeout(() => void pumpRef.current(), 0);
  }, [playBatch, snapTo, room]);
  const pumpRef = useRef(pump);
  useEffect(() => { pumpRef.current = pump; }, [pump]);

  useEffect(() => {
    sinkRef.current = (b) => { queue.current.push(b); void pumpRef.current(); };
    return () => { sinkRef.current = null; };
  }, [sinkRef]);
  useEffect(() => { viewRef.current = view; void pumpRef.current(); }, [view]);
  useEffect(() => {
    closedRef.current = closed;
    if (closed) setClosedSeen((t) => t ?? Date.now());
    if (!closed) return;
    // 解散、或這個分頁沒有牌局畫面（重新整理時已經關房）：直接結算
    if (closed.endReason === "dissolved" || !viewRef.current) { nextTok(); finaleStop.current?.(); setFinalOn(true); return; }
    // 整場打完：最後一局照事件播完、按「看整場結算」。漏了最後一局的事件（斷線）就等 3 秒後直接結算
    const t = setTimeout(() => { if (!resRef.current && !running.current && queue.current.length === 0) setFinalOn(true); }, 3000);
    return () => clearTimeout(t);
  }, [closed, nextTok, finaleStop]);

  useEffect(() => {
    applyFelt(loadFelt(), false);
    preloadSfx();
    preloadFx(FX_EARLY);
    void preloadFaces();
    const t = snapTimer;
    return () => { nextTok(); if (t.current) clearTimeout(t.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 送出動作 ──
  const busy = () => running.current || sendingRef.current || queue.current.length > 0;
  const send = async (kind: "cut" | "redeal" | "play" | "choose", input: Record<string, unknown>) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    const r = await room.act(kind, input);
    if (r.ok && typeof r.sv === "number") {
      if (playedSv.current !== null && playedSv.current >= r.sv) { sendingRef.current = false; return; }
      ackSv.current = r.sv;
      return;
    }
    sendingRef.current = false;
    if (r.error && r.error !== "ended" && r.error !== "stale") console.warn("[pickred] 動作被擋", kind, r.error);
    const v = viewRef.current;
    if (v && !running.current) snapTo(v); // 被擋：照目前的 state 重畫（新的 state 到了會再對齊）
  };
  const hv = () => viewRef.current?.hand ?? null;
  const onHand = (c: Card) => {
    const h = hv();
    if (busy() || !h || h.phase !== "play" || h.current !== me) return;
    const d = dispRef.current;
    if (d.lift === c.id) return;
    const lifted = liftCard({ ...d, lift: null, cand: null }, c);
    if (lifted) { put(lifted); return; }
    void send("play", { cardId: c.id });
  };
  const onDrop = (c: Card, targetId: string | null) => {
    const h = hv();
    if (busy() || !h || h.phase !== "play" || h.current !== me) return;
    void send("play", targetId ? { cardId: c.id, targetId } : { cardId: c.id });
  };
  const onSea = (c: Card) => {
    const h = hv(), d = dispRef.current;
    if (busy() || !h || h.current !== me) return;
    if (h.phase === "play" && d.lift) void send("play", { cardId: d.lift, targetId: c.id });
    else if (h.phase === "choose") void send("choose", { targetId: c.id });
  };
  const onCut = (index: number) => {
    const h = hv();
    if (!h || h.phase !== "cut" || h.dealer !== me) return;
    setUi({ cutPick: false });
    void send("cut", { batchId: h.batchId, index });
  };
  const onRedeal = (choice: "redeal" | "continue") => {
    const h = hv();
    if (!h || h.phase !== "redeal") return;
    setUi({ redeal: null });
    void send("redeal", { batchId: h.batchId, choice });
  };
  const handNo = res?.handNo ?? view?.hand?.handNo ?? 1;
  const totalHands = view?.match?.totalHands ?? metaRef.current.totalHands;
  const last = handNo >= totalHands;
  // 背景音樂（lib/bgm.ts，老闆決策 77：和麻將、十三支同一套）：牌局 B，最後一局 C，整場結算（含解散）D 播一次
  useBgm(finalOn ? "end" : last ? "final" : "game");
  const onNext = async () => {
    if (last) { setFinalOn(true); return; }
    if (nextSent === handNo) return;
    setNextSent(handNo); setNextErr("");
    const r = await room.next();
    if (r.ok) setNextOk(handNo);
    else { setNextSent(null); setNextErr(r.message ?? "確認失敗，請再按一次"); }
  };

  // 解散房間
  const leaveVote = live?.leaveVote ?? null;
  const requestLeave = async () => {
    setAskLeave(false); setLeaveMsg("");
    const r = await room.leaveRequest();
    if (!r.ok) setLeaveMsg(r.message ?? "現在不能解散");
  };
  const menuItems = closed ? undefined : [{ label: "解散房間", onClick: () => setAskLeave(true), attr: "leave" }];

  // 觀戰（同十三支）：牌局進行中，被申請的人收到申請卡；選單「觀戰管理・n 人」可以收回；名牌旁的眼睛＝被幾人觀戰
  const spectateActive = !!live && !closed;
  const spx = useSpectateManage(join.roomId, join.playerId, room.spectateTick, spectateActive, "pickred");
  const [showSpectate, setShowSpectate] = useState(false);
  const spectateMenu = spectateActive ? { count: spx.info?.approved.length ?? 0, onOpen: () => setShowSpectate(true) } : undefined;
  // 自己的人數用觀戰清單（剛同意、剛收回馬上變），別人的用讀狀態／人數廣播
  const viewers = [0, 1, 2, 3].map((s) => {
    const id = view?.players.find((p) => p.seat === s)?.playerId;
    return !id ? 0 : id === join.playerId && spx.info ? spx.info.approved.length : room.spectatorCounts[id] ?? 0;
  });

  const names = [0, 1, 2, 3].map((s) => view?.players.find((p) => p.seat === s)?.name ?? metaRef.current.names[s] ?? "");
  const avatars = [0, 1, 2, 3].map((s) => view?.players.find((p) => p.seat === s)?.avatarUrl ?? null);
  const baseScore = view?.settings.baseScore ?? metaRef.current.settings.baseScore;
  const info = `第 ${Math.ceil(handNo / 4)} 輪・第 ${((handNo - 1) % 4) + 1}／4 局　底分 ${baseScore}`;
  const { orient } = stage;
  // 互動選單下緣不蓋自己手牌（8 款直排 237 高，小手機 667 會蓋到 6～15px；審伯 2026-12-26）：往上挪，箭頭照樣指著名牌
  const handTop = stage.y + geo(orient).hand.y * stage.s;
  const fitMenu = useCallback((_key: string, at: SocialMenuPlace, h: number): SocialMenuPlace => {
    const top = Math.max(4, Math.min(at.top, handTop - 4 - h));
    return top === at.top ? at : { ...at, top, arrow: Math.max(12, Math.min(at.top + at.arrow - top, h - 12)) };
  }, [handTop]);
  // 等四家按「下一局」：誰按過照伺服器的 nextReady；自己按了以伺服器收下為準（nextOk），畫面還沒更新時也算按過。
  // view 已經走到下一局、結算還沒收起來＝四家都按了
  const seats = [0, 1, 2, 3].map((s) => ({ id: view?.players.find((p) => p.seat === s)?.playerId ?? String(s), name: names[s] }));
  const started = !!res && (view?.hand?.handNo ?? 0) > res.handNo;
  const mineOk = !!res && nextOk === res.handNo;
  const wait = last ? undefined : nextWait(seats, started ? seats.map((p) => p.id) : [...(view?.nextReady ?? []), ...(mineOk ? [join.playerId] : [])], join.playerId, !!res && nextSent === res.handNo);

  // 整場結算（看完最後一局、或解散）
  if (finalOn) {
    const fd = finalData(metaRef.current, closed, view);
    if (fd.played === 0 && !closed?.record) {
      return <RoomGone title={closed?.endReason === "dissolved" ? "房間已解散" : closed?.message ?? "房間已經關閉"} backLabel="回撿紅點大廳" onBack={onLobby} attrs={{ "data-pr-lobby": "" }} />;
    }
    return (
      <div className="pr-root" data-pr-final={closed?.endReason ?? "completed"}>
        <PrFinalResult m={fd.m} results={fd.results} me={me} names={fd.names} played={fd.played} onLobby={onLobby} lobbyLabel="回撿紅點大廳" />
      </div>
    );
  }

  const d = frame.disp;
  const players = view?.players.map((p) => ({ id: p.playerId, name: p.name, seat: p.seat, submitted: true, avatarUrl: p.avatarUrl ?? null })) ?? [];
  const lastClosed = !!closed && closed.endReason !== "dissolved";
  return (<>
    <div className="pr-root" data-pr-phase={view?.hand?.phase} data-pr-viewer={me} data-pr-dealer={view?.hand?.dealer} data-pr-sv={playedSv.current ?? ""} data-pr-live>
      <div className="pr-stage is-land" style={stageStyle(stage)}>
        <PrTable disp={d} orient={orient} motion={frame.motion} totals={view?.match?.totals ?? [0, 0, 0, 0]} info={info} note={ui.note} pops={pops} tongsha={ts} pileFx={pileFx}
          names={names} avatars={avatars} menuItems={menuItems} spectate={spectateMenu} viewers={viewers} onHand={onHand} onSea={onSea} onDrop={onDrop}>
          <DeskOverlays desk={desk} onCut={onCut} onRedeal={onRedeal} />
        </PrTable>
      </div>
      {res && (
        <PrRoundResult r={res.r} captured={res.captured} me={me} handNo={res.handNo} totals={res.totals} last={last} names={names}
          wait={wait} onNext={() => void onNext()} />
      )}
    </div>
    {/* 視窗、提示、聊天互動放在 .pr-root 外面：.pr-root button 的重設會蓋掉 Tailwind 的按鈕樣式（都是 fixed，位置不受影響） */}
      {nextErr && <GameToast tone="error" role="alert">{nextErr}</GameToast>}
      {leaveMsg && <GameToast tone="error" role="alert" onClick={() => setLeaveMsg("")}>{leaveMsg}</GameToast>}
      {spectateActive && (
        <PrSpectateHost stage={stage} card={!res ? "table" : last ? null : "result"} info={spx.info} roomId={join.roomId} playerId={join.playerId} onChanged={() => void spx.reload()}
          manage={showSpectate} onCloseManage={() => setShowSpectate(false)} />
      )}
      {askLeave && <LeaveConfirm onCancel={() => setAskLeave(false)} onConfirm={() => void requestLeave()} />}
      {leaveVote && !closed && <LeaveVote vote={leaveVote} myId={join.playerId} mySeat={me} onVote={(approve) => room.leaveVote({ approve })} onCheck={() => room.leaveVote({ check: true })} />}
      {players.length === 4 && (
        <ThSocial key="pr-social" phase={res ? "result" : "table"} join={join} account={account} guest={guest} players={players} hand={handNo} revealed
          last={lastClosed} sendUntil={lastClosed && closedSeen !== null ? closedSeen + LAST_CHAT_GRACE_MS : null}
          chatUrl="/api/pickred/chat" effectUrl="/api/pickred/effect" historyUrlOf={(id) => `/api/pickred/chat/history?roomId=${encodeURIComponent(id)}`} fxKey={String} preloadFx={preloadToss} adjustMenu={fitMenu} />
      )}
  </>);
}

