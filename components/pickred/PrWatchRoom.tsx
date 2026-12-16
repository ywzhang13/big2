"use client";
// 撿紅點觀戰者的牌桌（阿妍規劃 B7、B8；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉3-2）。
//   和玩家同一套：牌桌 PrTable、動畫引擎 usePrDesk、結算 PrRoundResult／PrFinalResult、聊天互動 ThSocial、背景音樂 useBgm、音效 sfx（同一套音量設定）。
//   播放照 PrRoom：同一個 sv 的事件收齊成一批照順序播，播完照觀戰畫面 API 的 view 對齊；跳號或等不到事件就直接照 view 畫。
//   和玩家不一樣的地方：
//   ・只收公開頻道的事件（出牌、翻牌、選牌、換人、結算、切牌完成、重洗）；發牌只送座位頻道，切完牌時用同一版的 view（被看那家的手牌、海底）補播發牌
//   ・不能點牌、拖牌（dispFromView human＝false），沒有切牌、重洗詢問、下一局、解散；點別家名牌＝換人看
//   ・結算主鈕是「離開觀戰」；最後一局「看整場結算」只換自己的畫面；總結算主鈕「離開觀戰」回大廳
//   ・聊天、互動只看不送（ThSocial watching）
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Card, HandResult, PrEvent, Seat } from "@/lib/pickred";
import { applyFelt, loadFelt } from "@/components/gameTable/feltTheme";
import ThSocial from "@/components/gameTable/ThSocial";
import { preloadFxGently } from "@/lib/social/fx";
import { EyeIcon } from "@/components/ui/MjIcons";
import { useBgm } from "@/lib/bgm";
import PrTable from "./PrTable";
import PrFx, { FX_EARLY, FX_LATE, finaleCast, preloadFx } from "./PrFx";
import { dispFromView, emptyDisp } from "./disp";
import { PrFinalResult, PrRoundResult } from "./PrResult";
import { nextWait } from "../gameTable/nextWait";
import { play, preloadSfx } from "./sfx";
import { ABORT, preloadFaces, stageStyle, stageVars, UI0, usePrDesk } from "./desk";
import { finalData, type PrRoomMeta } from "./PrRoom";
import { autoFinal, totalsBefore } from "./watchPlan";
import type { PrBatch, PrRecord } from "./usePickredRoom";
import type { PrWatchView } from "./usePickredWatch";
import "./pickred.css";

/** 一批事件裡的播放順序（同 PrRoom） */
const RANK: Record<string, number> = { hand_start: -1, cut_done: 0, redeal: 1, cut_card: 2, deal: 3, redeal_offer: 4 };
/** 公開頻道上會動到牌桌的事件 */
const ENGINE = new Set(["cut_done", "redeal", "redeal_wait", "start", "play", "flip", "choose", "turn", "settle", "anomaly"]);
const SNAP_MS = 1200;
/** 同一個動作的事件在正式站是一個一個送（伺服器逐一 httpSend），隔超過合併時間就會分成兩批、版本號一樣（例如先到「出牌」，後到「翻牌、換人」）：
 *  播完一批、view 也是同一版時，先等這麼久再照 view 對齊，讓晚到的後半批還能接著播動畫 */
const TAIL_WAIT_MS = 500;
/** 一個動作的事件裡最後送的（換人、結算、異常）：收到了＝這一版的事件都到齊（同一個頻道照順序送），不用等後半批 */
const LAST_EVENTS = new Set(["turn", "settle", "anomaly"]);
/** 切完牌要等同一版的 view 補播發牌：最多等這麼久，等不到就不播發牌，播完照 view 畫 */
const DEAL_WAIT_MS = 1500;
const SPECTATOR_ID = "*spectators";
const preloadToss = () => preloadFxGently(preloadFaces());

/** 這間房在這個分頁記下的東西（同 PrRoom 的 pr_meta_，觀戰另外一把鑰匙：重新整理後總結算還看得到每局的特殊項目） */
const metaKey = (roomId: string) => `pr_wmeta_${roomId}`;
function loadMeta(roomId: string): PrRoomMeta | null {
  try { return JSON.parse(sessionStorage.getItem(metaKey(roomId)) ?? "null"); } catch { return null; }
}
function saveMeta(roomId: string, m: PrRoomMeta) { try { sessionStorage.setItem(metaKey(roomId), JSON.stringify(m)); } catch { /* 存不了就算了 */ } }

/** 這一批是切完牌（有發牌、沒有強制重洗）：要用同一版的 view 補播發牌 */
const dealsIn = (b: PrBatch) => b.events.some((e) => e.type === "cut_done") && !b.events.some((e) => e.type === "redeal");

export default function PrWatchRoom({ target, view: live, closed, sinkRef, account, onLeave, onLobby, onPick, demo = false, fast = false }: {
  target: { roomId: string; code: string; seat: number };
  /** 觀戰畫面 API 的 view（關房後 usePickredWatch 留著最後一份）；重新整理時已經關房＝null */
  view: PrWatchView | null;
  closed: PrRecord | null;
  sinkRef: RefObject<((b: PrBatch) => void) | null>;
  /** 登入帳號 id（聊天室用） */
  account: string;
  onLeave: () => void;
  onLobby: () => void;
  onPick?: (seat: number) => void;
  /** 試玩頁：不讀聊天紀錄（沒有伺服器） */
  demo?: boolean;
  /** 自動測試：動畫 4 倍速 */
  fast?: boolean;
}) {
  const me = target.seat as Seat;
  const [lastView, setLastView] = useState<PrWatchView | null>(live);
  if (live && live !== lastView) setLastView(live);
  const view = live ?? lastView;

  const dealerRef = useRef<Seat>((view?.hand?.dealer ?? 0) as Seat);
  const desk = usePrDesk({ fast, dealer: () => dealerRef.current });
  const { stage, frame, ui, setUi, pops, setPops, ts, setTs, pileFx, setPileFx, dispRef, viewerRef, tokRef, tsShownRef, keyRef, nextTok, finale, sleep, put, runEvents, ms, finaleStop, fx } = desk;
  useLayoutEffect(() => { viewerRef.current = me; }, [me, viewerRef]);

  const viewRef = useRef(view);
  const closedRef = useRef(closed);
  const queue = useRef<PrBatch[]>([]);
  const playedSv = useRef<number | null>(null);
  /** 剛播完的這一版可能還有後半批沒到（播的是事件、還沒收到換人／結算／異常）：同版本晚到的批次要接著播；照 view 畫過就沒有 */
  const moreOf = useRef(false);
  const running = useRef(false);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dealWait = useRef<{ sv: number; since: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const capturedRef = useRef<Card[][]>([[], [], [], []]);
  type Res = { r: HandResult; captured: Card[][]; totals: number[]; handNo: number };
  const [res, setResState] = useState<Res | null>(null);
  const resRef = useRef(res);
  /** 結算畫面：ref 當下就換（播完馬上檢查要不要自動進總結算，不能等重畫） */
  const setRes = useCallback((x: Res | null) => { resRef.current = x; setResState(x); }, []);
  /** 正在播（或剛照 view 畫）的是第幾局：結算綁這個局號，不看最新的 view（審伯 R2） */
  const handNoRef = useRef(view?.hand?.handNo ?? view?.match?.handNo ?? 1);
  /** 第一次看到整場打完（410）的時間：自動進總結算從這裡算 3 秒 */
  const closedAt = useRef<number | null>(null);
  const [finalOn, setFinalOn] = useState(false);
  const metaRef = useRef<PrRoomMeta>(loadMeta(target.roomId) ?? { settings: view?.settings ?? { rounds: 1, baseScore: 1, double130: false }, totalHands: view?.match?.totalHands ?? 4, names: [], results: {} });

  useEffect(() => {
    if (!view) return;
    const m = metaRef.current;
    metaRef.current = { ...m, settings: view.settings, totalHands: view.match?.totalHands ?? m.totalHands, names: [0, 1, 2, 3].map((s) => view.players.find((p) => p.seat === s)?.name ?? "") };
    saveMeta(target.roomId, metaRef.current);
  }, [view, target.roomId]);

  /** 記下一局的結算（總結算的通殺、拚零、雙紅五次數用） */
  const noteResult = useCallback((handNo: number, r: HandResult) => {
    metaRef.current = { ...metaRef.current, results: { ...metaRef.current.results, [handNo]: { final: r.final, items: r.items, redFive: r.redFive } } };
    saveMeta(target.roomId, metaRef.current);
  }, [target.roomId]);

  /** 照 view 給提示：觀戰者看得到的狀態句子同玩家畫面；結算照 view 出 */
  const prompts = useCallback((v: PrWatchView) => {
    const h = v.hand;
    if (!h) return;
    if (h.phase === "cut") setUi({ cutPick: false, redeal: null, note: "莊家切牌中" });
    else if (h.phase === "redeal") setUi({ redeal: null, note: "等待玩家操作" });
    else if (h.phase === "settled" && h.result) {
      setUi({ note: null, cutPick: false, redeal: null });
      noteResult(h.handNo, h.result);
      const cur = resRef.current;
      if (!cur || cur.handNo !== h.handNo) setRes({ r: h.result, captured: h.captured, totals: totalsBefore(h.handNo, metaRef.current.results, v.match?.history ?? []), handNo: h.handNo });
    } else if (h.phase === "anomaly") setUi({ note: "這局異常，不結算" });
    else setUi({ cutPick: false, redeal: null, note: null });
  }, [setUi, noteResult, setRes]);

  /** 直接照 view 畫（不播動畫） */
  const snapTo = useCallback((v: PrWatchView) => {
    const h = v.hand;
    playedSv.current = v.sv;
    moreOf.current = false; // view 已經包含這一版所有事件：同版本晚到的批次不再播
    if (!h) return;
    handNoRef.current = h.handNo;
    dealerRef.current = h.dealer as Seat;
    capturedRef.current = h.captured.map((c) => [...c]);
    if (h.phase !== "settled" && resRef.current) setRes(null);
    put(dispFromView(h, dispRef.current.me === me ? dispRef.current : null, false));
    prompts(v);
  }, [me, put, dispRef, prompts, setRes]);

  const playBatch = useCallback(async (b: PrBatch) => {
    let tok = tokRef.current;
    const evs = b.events.map((e, i) => ({ e, i })).sort((x, y) => (RANK[x.e.type] ?? 5) - (RANK[y.e.type] ?? 5) || x.i - y.i).map((x) => x.e);
    // 切完牌：發牌只送座位頻道，用同一版的 view 補一個發牌（被看那家的手牌、海底；伺服器給觀戰者的本來就是這些）
    //   view 已經走到後面（有人出牌了）：拿不到剛發好的樣子，切牌動畫播完就直接照 view 畫（後面已經在 view 裡的批次不再播）
    const v0 = viewRef.current, h0 = v0?.hand;
    const synth = dealsIn(b) && v0 && h0 && v0.sv === b.sv && (h0.phase === "play" || h0.phase === "redeal");
    if (synth) {
      const at = evs.findIndex((e) => e.type === "cut_done");
      evs.splice(at + 1, 0, { type: "deal", payload: { batchId: h0.batchId, hand: h0.hand, sea: h0.sea.filter((c): c is Card => !!c), pileCount: h0.pileCount } });
    }
    const late = dealsIn(b) && !synth && v0 && v0.sv > b.sv ? v0 : null;
    let settled: HandResult | null = null, redealt = false, dealt = false;
    for (const { type, payload } of evs) {
      if (type === "hand_start") {
        tok = nextTok();
        setRes(null);
        tsShownRef.current = false; setTs(null); setPops({});
        setUi({ ...UI0 });
        dealerRef.current = payload.dealer as Seat;
        if (typeof payload.handNo === "number") handNoRef.current = payload.handNo;
        capturedRef.current = [[], [], [], []];
        put(emptyDisp(me, dealerRef.current));
        setPileFx({ kind: "shuffle", key: keyRef.current++ });
        play("shuffle", 0.7);
        await sleep(ms(900), tok);
        continue;
      }
      if (!ENGINE.has(type) && type !== "deal") continue;
      const ev = { to: "all", type, ...payload } as unknown as PrEvent;
      if (ev.type === "redeal") { redealt = true; dealt = false; capturedRef.current = [[], [], [], []]; }
      if (ev.type === "deal") dealt = true;
      if (ev.type === "cut_done") setUi({ note: null });
      if ((ev.type === "play" || ev.type === "flip" || ev.type === "choose") && ev.captured) capturedRef.current[ev.seat].push(ev.card, ev.captured);
      if (ev.type === "settle") settled = ev.result;
      await runEvents([ev], tok);
      if (ev.type === "cut_done" && late) { snapTo(late); return; }
    }
    if (redealt && !dealt) { // 重洗：回到切牌，先洗牌
      setPileFx({ kind: "shuffle", key: keyRef.current++ });
      play("shuffle", 0.7);
      await sleep(ms(900), tok);
    }
    playedSv.current = b.sv;
    moreOf.current = !b.events.some((e) => LAST_EVENTS.has(e.type));
    if (settled) {
      const r = settled;
      preloadFx(FX_LATE);
      await sleep(ms(500), tok);
      if (r.kind !== "normal") await finale(r.kind === "tongsha" ? "tongsha" : "zero", finaleCast(r, metaRef.current.names), tok);
      // 局號綁這一批所屬的局（hand_start／照 view 畫時記下的），累計＝這局之前各局加總：view 落後、同版、已到下一局都一樣
      const handNo = handNoRef.current;
      noteResult(handNo, r);
      setUi({ note: null });
      setRes({ r, captured: capturedRef.current.map((c) => [...c]), totals: totalsBefore(handNo, metaRef.current.results, viewRef.current?.match?.history ?? []), handNo });
    }
  }, [me, nextTok, put, setUi, setPileFx, setPops, setTs, sleep, ms, runEvents, finale, keyRef, tsShownRef, tokRef, noteResult, snapTo, setRes]);

  /** 整場打完後：閒下來、離關房 3 秒、沒有最後一局的結算 → 自動進總結算（審伯 R1：播完再檢查一次，殘留前面某局的結算不算） */
  const checkEnd = useCallback(() => {
    const c = closedRef.current;
    if (!c || c.endReason === "dissolved") return;
    const idle = !running.current && queue.current.length === 0;
    if (autoFinal({ closedAt: closedAt.current, now: Date.now(), idle, resHand: resRef.current?.handNo ?? null, totalHands: metaRef.current.totalHands })) setFinalOn(true);
  }, []);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    let parked = false; // 在等補發牌的 view：只由 1.5 秒計時器或新的 view 叫醒，不另外排
    try {
      for (;;) {
        if (closedRef.current?.endReason === "dissolved") { queue.current = []; break; } // 解散：不再播
        const v = viewRef.current;
        if (playedSv.current === null) { if (v) snapTo(v); else break; }
        const ps = playedSv.current!;
        // 同一版晚到的後半批（剛播完的是同一版的前半批）照樣留著接著播；照 view 畫過的同一版就不要了
        queue.current = queue.current.filter((b) => b.sv > ps || (b.sv === ps && moreOf.current)).sort((a, b) => a.sv - b.sv);
        const b = queue.current[0];
        if (!b) break;
        if (b.sv === ps) { queue.current.shift(); try { await playBatch(b); } catch (e) { if (e !== ABORT) throw e; playedSv.current = null; } continue; }
        // 跳號（漏了事件）：view 已經追上就照 view 畫，再接著播後面的；還沒追上就等 view（收到事件後 usePickredWatch 會重抓）。
        // 已經關房（最後一步）就不等，照收到的播
        if (b.sv !== ps + 1 && !closedRef.current) {
          if (v && v.sv >= b.sv - 1 && v.sv > ps) { snapTo(v); continue; }
          break;
        }
        // 切完牌：等同一版的 view 來補播發牌（最多 1.5 秒）
        if (dealsIn(b) && !closedRef.current && !(v && v.sv >= b.sv)) {
          const w = dealWait.current;
          if (!w || w.sv !== b.sv) {
            if (w) clearTimeout(w.timer);
            dealWait.current = { sv: b.sv, since: Date.now(), timer: setTimeout(() => void pumpRef.current(), DEAL_WAIT_MS) };
            parked = true;
            break;
          }
          if (Date.now() - w.since < DEAL_WAIT_MS) { parked = true; break; }
        }
        queue.current.shift();
        try { await playBatch(b); } catch (e) { if (e !== ABORT) throw e; playedSv.current = null; }
      }
      // 沒有下一批：照 view 對齊
      const v = viewRef.current;
      if (snapTimer.current) { clearTimeout(snapTimer.current); snapTimer.current = null; }
      if (v && playedSv.current !== null && !closedRef.current) {
        if (v.sv === playedSv.current) {
          // 剛播完一批：等一下再對齊，同一版的後半批晚到還能播（到了會叫 pump，計時器到時在播就不對齊，播完再排；等的時候關房了就不對齊，同上面的條件）
          if (moreOf.current) snapTimer.current = setTimeout(() => { snapTimer.current = null; if (!running.current && queue.current.length === 0 && viewRef.current && !closedRef.current) snapTo(viewRef.current); }, TAIL_WAIT_MS);
          else snapTo(v);
        } else if (v.sv > playedSv.current) snapTimer.current = setTimeout(() => { snapTimer.current = null; if (!running.current && queue.current.length === 0 && viewRef.current) { snapTo(viewRef.current); } }, SNAP_MS);
      }
    } finally { running.current = false; }
    if (!parked && queue.current.some((b) => playedSv.current !== null && (b.sv === playedSv.current + 1 || (b.sv === playedSv.current && moreOf.current)))) setTimeout(() => void pumpRef.current(), 0);
    checkEnd();
  }, [playBatch, snapTo, checkEnd]);
  const pumpRef = useRef(pump);
  useEffect(() => { pumpRef.current = pump; }, [pump]);

  useEffect(() => {
    sinkRef.current = (b) => { queue.current.push(b); void pumpRef.current(); };
    return () => { sinkRef.current = null; };
  }, [sinkRef]);
  useEffect(() => { viewRef.current = view; void pumpRef.current(); }, [view]);
  useEffect(() => {
    closedRef.current = closed;
    if (!closed) return;
    // 解散、或重新整理時已經關房：直接總結算
    if (closed.endReason === "dissolved" || !viewRef.current) { nextTok(); finaleStop.current?.(); setFinalOn(true); return; }
    // 整場打完：最後一局照事件播完、按「看整場結算」。漏了最後一局的結算：3 秒時閒著就直接總結算，還在播就等播完（pump 結尾再檢查）
    closedAt.current ??= Date.now();
    void pumpRef.current();
    const t = setTimeout(checkEnd, 3000);
    return () => clearTimeout(t);
  }, [closed, nextTok, finaleStop, checkEnd]);

  useEffect(() => {
    applyFelt(loadFelt(), false);
    preloadSfx();
    preloadFx(FX_EARLY);
    void preloadFaces();
    const t = snapTimer, w = dealWait;
    return () => { nextTok(); if (t.current) clearTimeout(t.current); if (w.current) clearTimeout(w.current.timer); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handNo = res?.handNo ?? view?.hand?.handNo ?? 1;
  const totalHands = view?.match?.totalHands ?? metaRef.current.totalHands;
  const last = handNo >= totalHands;
  // 背景音樂照玩家（PrRoom）：牌局 B，最後一局 C，整場結算（含解散）D 播一次
  useBgm(finalOn ? "end" : last ? "final" : "game");

  const names = [0, 1, 2, 3].map((s) => view?.players.find((p) => p.seat === s)?.name ?? metaRef.current.names[s] ?? "");
  const avatars = [0, 1, 2, 3].map((s) => view?.players.find((p) => p.seat === s)?.avatarUrl ?? null);
  const viewers = [0, 1, 2, 3].map((s) => { const id = view?.players.find((p) => p.seat === s)?.playerId; return id ? view?.spectatorCounts[id] ?? 0 : 0; });
  const baseScore = view?.settings.baseScore ?? metaRef.current.settings.baseScore;
  const info = `第 ${Math.ceil(handNo / 4)} 輪・第 ${((handNo - 1) % 4) + 1}／4 局　底分 ${baseScore}`;
  const seats = [0, 1, 2, 3].map((s) => ({ id: view?.players.find((p) => p.seat === s)?.playerId ?? String(s), name: names[s] }));
  const started = !!res && (view?.hand?.handNo ?? 0) > res.handNo;
  const wait = last ? undefined : nextWait(seats, started ? seats.map((p) => p.id) : view?.nextReady ?? [], "", false);
  const vars = stageVars(stage);
  const resultTag = (
    <div className="pr-spx" style={vars}>
      <div className="th-watch-tag is-result pr-watch-res" data-th-watching={me}><EyeIcon size={16} />觀戰中</div>
    </div>
  );

  if (finalOn) {
    const fd = finalData(metaRef.current, closed ? { roomId: target.roomId, message: "", record: closed, endReason: closed.endReason } : null, view);
    return (
      <>
        <div className="pr-root" data-pr-final={closed?.endReason ?? "completed"} data-pr-watch>
          <PrFinalResult m={fd.m} results={fd.results} me={me} names={fd.names} played={fd.played} onLobby={onLobby} watching />
        </div>
        {resultTag}
      </>
    );
  }

  const players = view?.players.map((p) => ({ id: p.playerId, name: p.name, seat: p.seat, submitted: true, avatarUrl: p.avatarUrl ?? null })) ?? [];
  const lastClosed = !!closed && closed.endReason !== "dissolved";
  return (<>
    <div className="pr-root" data-pr-phase={view?.hand?.phase} data-pr-viewer={me} data-pr-dealer={view?.hand?.dealer} data-pr-sv={playedSv.current ?? ""} data-pr-watch>
      <div className="pr-stage is-land" style={stageStyle(stage)}>
        <PrTable disp={frame.disp} orient={stage.orient} motion={frame.motion} totals={view?.match?.totals ?? [0, 0, 0, 0]} info={info} note={ui.note} pops={pops} tongsha={ts} pileFx={pileFx}
          names={names} avatars={avatars} viewers={viewers} onPick={closed ? undefined : onPick} onHand={() => {}} onSea={() => {}} onDrop={() => {}}>
          {fx && <PrFx key={fx.key} kind={fx.kind} cast={fx.cast} stage={stage} me={frame.disp.me} onSkip={() => desk.fxSkip.current?.()} />}
        </PrTable>
      </div>
      {res && (
        <PrRoundResult r={res.r} captured={res.captured} me={me} handNo={res.handNo} totals={res.totals} last={last} names={names}
          wait={wait} onNext={() => { if (last) setFinalOn(true); }} onWatchLeave={onLeave} />
      )}
    </div>
    {/* 「觀戰中」「離開觀戰」、聊天互動放在 .pr-root 外面：.pr-root button 的重設會蓋掉按鈕樣式（都是 fixed，照舞台座標定位） */}
    {res ? resultTag : (
      <div className="pr-spx" style={vars}>
        <div className="th-watch-tag pr-watch-tag" data-th-watching={me}><EyeIcon size={16} />觀戰中</div>
        <button type="button" className="th-watch-leave pr-watch-leave" onClick={onLeave} data-th-watch-leave="">離開觀戰</button>
      </div>
    )}
    {players.length === 4 && view && account && (
      <ThSocial key="pr-social" phase={res ? "result" : "table"} join={{ roomId: target.roomId, code: target.code, playerId: SPECTATOR_ID, seat: me, channel: view.channels.spectator }}
        account={account} guest={false} watching players={players} hand={handNo} revealed last={lastClosed || demo}
        chatUrl="/api/pickred/chat" effectUrl="/api/pickred/effect" historyUrlOf={(id) => `/api/pickred/chat/history?roomId=${encodeURIComponent(id)}`}
        // 開始觀戰前的聊天紀錄（已同意的觀戰者讀得到，bbcf1e1）；回 403（還沒被同意、全部被收回）就當沒有紀錄，照樣列即時收到的
        historyEmptyOn403 fxKey={String} preloadFx={preloadToss} />
    )}
  </>);
}
