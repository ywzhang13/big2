"use client";
// 撿紅點單機試玩（老闆 2026-12-08）：不開房、不接 API，頁面裡直接跑老柯的規則引擎；一支手機從洗牌打到整場結算。
//   視角（左上角選單）：我是莊家＝一直看莊家那一家；我不是莊家＝留在同一家，輪到他當莊才換到下一家；輪流＝誰要動手就切到誰（一支手機輪流操作四家）。
//   莊家／閒家視角時，其他三家由電腦出牌。畫面一律只拿這個視角的 viewFor 和送給他的事件（防外洩照正式連線的做法）。
//   ?fast=1 動畫和電腦出牌都 4 倍速（自動測試用）；?auto=1 自己這家也交給電腦（自動測試用）。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  createMatch, points, recordHand, viewFor,
  type Card, type HandResult, type HandState, type MatchState, type PrEvent, type RedealReason, type Seat,
} from "@/lib/pickred";
import { cardSrc, CARD_BACK_SRC } from "@/components/thirteen/cardArt";
import type { Card as ThCard } from "@/lib/thirteen";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import PrTable, { EASE_BOUNCE, EASE_IO, EASE_OUT, type Motion } from "./PrTable";
import { dispFromView, emptyDisp, liftCard, type Disp, type Float } from "./disp";
import {
  GEO, backsPose, capPose, flipPose, handPose, pilePose, seaPose, seaPut, seaTake, spotOf,
  tipPose, TIMING, type Orient, type Pose,
} from "./layout";
import { actor, apply, beginHand, botAct, eventsFor, redealWaiting, SEAT_NAMES, type Act, type Rig } from "./previewGame";
import "./pickred.css";

export type ViewMode = "dealer" | "other" | "hot";
declare global { interface Window { __prDebug?: () => { cut: string | null; turn: number; phase: string | null; viewer: Seat; dealer: Seat | null } } }
const src = (c: Card) => cardSrc({ ...c, deck: 1 } as ThCard);
const ABORT = Symbol("abort");
const REASON: Record<RedealReason, string> = { allBlank: "起手無分", fourKind: "起手鐵支", dealerFour: "莊家四同" };
const FORCED: Record<string, string> = { seaRedFives: "海底雙紅五", seaBlackFives: "海底雙黑五" };

// ── 舞台縮放：橫式 852×393、直式 393×852 等比放到安全區裡置中 ──
function useStage(): { orient: Orient; s: number; x: number; y: number } {
  const [st, set] = useState<{ orient: Orient; s: number; x: number; y: number }>({ orient: "land", s: 1, x: 0, y: 0 });
  useLayoutEffect(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(probe);
    const calc = () => {
      const cs = getComputedStyle(probe), n = (v: string) => parseFloat(v) || 0;
      const t = n(cs.paddingTop), r = n(cs.paddingRight), b = n(cs.paddingBottom), l = n(cs.paddingLeft);
      const w = window.innerWidth, h = window.innerHeight, orient: Orient = h > w ? "port" : "land";
      const { W, H } = GEO[orient], aw = w - l - r, ah = h - t - b;
      const s = Math.min(aw / W, ah / H);
      set({ orient, s, x: l + (aw - W * s) / 2, y: t + (ah - H * s) / 2 });
    };
    calc();
    const later = () => setTimeout(calc, 120);
    window.addEventListener("resize", calc);
    window.addEventListener("orientationchange", later);
    window.visualViewport?.addEventListener("resize", calc);
    return () => { window.removeEventListener("resize", calc); window.removeEventListener("orientationchange", later); window.visualViewport?.removeEventListener("resize", calc); probe.remove(); };
  }, []);
  return st;
}

interface Ui {
  note: string | null;
  cutPick: boolean;
  cutMask: boolean;
  redeal: { reasons: RedealReason[]; four: Card[]; who: Seat } | null;
  result: HandResult | null;
  final: boolean;
  show: "r5" | "ts" | null;
  menu: boolean;
}
const UI0: Ui = { note: null, cutPick: false, cutMask: false, redeal: null, result: null, final: false, show: null, menu: false };

export default function PrPlay({ initial }: { initial: { mode: ViewMode; fast: boolean; auto: boolean } }) {
  const stage = useStage();
  const orientRef = useRef(stage.orient);
  orientRef.current = stage.orient;
  const speed = initial.fast ? 0.25 : 1;
  const ms = useCallback((n: number) => Math.round(n * speed), [speed]);

  const [frame, setFrame] = useState<{ disp: Disp; motion: Motion }>({ disp: emptyDisp(0, 0), motion: { dur: 0, ease: EASE_OUT } });
  const [ui, setUiState] = useState<Ui>(UI0);
  const [pops, setPops] = useState<Record<number, { gain: number; key: number }>>({});
  const [ts, setTs] = useState<number | null>(null);
  const [pileFx, setPileFx] = useState<{ kind: "shuffle" | "cut"; key: number } | null>(null);
  const [mode, setModeState] = useState<ViewMode>(initial.mode);
  const [matchView, setMatchView] = useState<MatchState | null>(null);

  const dispRef = useRef(frame.disp);
  const uiRef = useRef(ui);
  const matchRef = useRef<MatchState | null>(null);
  const handRef = useRef<HandState | null>(null);
  const viewerRef = useRef<Seat>(0);
  const modeRef = useRef<ViewMode>(initial.mode);
  const busyRef = useRef(false);
  const tokRef = useRef(0);
  const cutIndexRef = useRef<number | null>(null);
  const resultsRef = useRef<HandResult[]>([]);
  const tsShownRef = useRef(false);
  const holdRef = useRef<(() => void) | null>(null);
  const keyRef = useRef(1);
  const botTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setUi = useCallback((patch: Partial<Ui>) => { uiRef.current = { ...uiRef.current, ...patch }; setUiState(uiRef.current); }, []);
  const sleep = (n: number, tok: number) => new Promise<void>((res, rej) => setTimeout(() => (tok === tokRef.current ? res() : rej(ABORT)), n));
  /** 畫面換成 d，動畫 m，等動畫播完 */
  const show = (d: Disp, m: Motion, tok: number, extra = 0) => {
    if (tok !== tokRef.current) return Promise.reject(ABORT);
    dispRef.current = d;
    setFrame({ disp: d, motion: m });
    const maxDelay = m.delay ? Math.max(0, ...Object.values(m.delay)) : 0;
    return sleep(m.dur + maxDelay + extra, tok);
  };
  const put = (d: Disp) => { dispRef.current = d; setFrame({ disp: d, motion: { dur: 0, ease: EASE_OUT } }); };

  const human = (seat: Seat) => !initial.auto && (modeRef.current === "hot" || seat === viewerRef.current);
  const pickViewer = (h: HandState): Seat => {
    const m = modeRef.current;
    if (m === "dealer") return h.dealer;
    if (m === "other") return viewerRef.current !== h.dealer ? viewerRef.current : (((h.dealer + 1) % 4) as Seat); // 不是莊家就留在原本那家，輪到他當莊才換到下一家
    return actor(h) ?? viewerRef.current;
  };
  /** 照這個視角的 view 重新對齊畫面（不播動畫） */
  const sync = () => {
    const h = handRef.current;
    if (!h) return;
    put(dispFromView(viewFor(h, viewerRef.current), dispRef.current, human(viewerRef.current)));
  };

  // ── 一局開始：洗牌 0.9 秒 → 等莊家切牌 ──
  const startHand = async (tok: number, rig: Rig = "none") => {
    const m = matchRef.current!;
    const viewer0 = pickViewer({ dealer: m.dealer, phase: "cut" } as HandState);
    const { hand, cutIndex } = beginHand(m, rig, viewer0);
    handRef.current = hand;
    cutIndexRef.current = cutIndex;
    tsShownRef.current = false;
    setTs(null);
    setPops({});
    viewerRef.current = pickViewer(hand);
    setUi({ ...UI0 });
    put(emptyDisp(viewerRef.current, hand.dealer));
    sync();
    setPileFx({ kind: "shuffle", key: keyRef.current++ });
    await sleep(ms(900), tok);
    await advance(tok);
  };

  const newMatch = async () => {
    const tok = ++tokRef.current;
    if (botTimer.current) clearTimeout(botTimer.current);
    busyRef.current = false;
    holdRef.current = null;
    resultsRef.current = [];
    const firstDealer = 3 as Seat; // 試玩固定：首局莊家是左上那家（阿國師），視角另外選
    matchRef.current = createMatch({ rounds: 1, baseScore: 1, double130: false }, firstDealer);
    setMatchView(matchRef.current);
    try { await startHand(tok); } catch (e) { if (e !== ABORT) throw e; }
  };

  // ── 現在該誰動手：真人就等點，電腦就排時間出牌 ──
  const advance = async (tok: number) => {
    const h = handRef.current!;
    if (tok !== tokRef.current) return;
    if (h.phase === "settled") {
      await sleep(ms(500), tok);
      resultsRef.current = [...resultsRef.current, h.result!];
      setUi({ note: null, result: h.result });
      return;
    }
    if (h.phase === "anomaly") { setUi({ note: "這局異常，不結算" }); return; }
    viewerRef.current = pickViewer(h); // 輪流：切到要動手的那家；莊家／閒家：跟著這局的莊家
    sync();
    const viewer = viewerRef.current;
    if (h.phase === "cut") {
      if (human(h.dealer)) { setUi({ cutPick: true, note: null }); return; }
      if (viewer !== h.dealer) setUi({ note: "莊家切牌中" });
      return schedule(tok, h.dealer, ms(1200));
    }
    if (h.phase === "redeal") {
      const waiting = redealWaiting(h);
      const bot = waiting.find((p) => !human(p));
      const v = viewFor(h, viewer);
      if (v.redeal?.mine && !v.redeal.answered && human(viewer)) {
        setUi({ redeal: { reasons: v.redeal.mine, four: fourOf(h, viewer, v.redeal.mine), who: viewer }, note: null });
      } else setUi({ note: "等待玩家操作", redeal: null });
      if (bot !== undefined) schedule(tok, bot, ms(900));
      return;
    }
    if ((h.phase === "play" || h.phase === "choose") && !human(h.current)) schedule(tok, h.current, ms(h.phase === "choose" ? 700 : 550));
  };
  /** 莊家四同：那四張牌（手牌＋切到的牌＋海底），從這個視角拿得到的資料裡找 */
  const fourOf = (h: HandState, seat: Seat, reasons: RedealReason[]): Card[] => {
    if (!reasons.includes("dealerFour")) return [];
    const v = viewFor(h, seat);
    const all = [...v.hand, ...(v.cutCard ? [v.cutCard] : []), ...v.sea];
    for (let r = 2; r <= 14; r++) { const xs = all.filter((c) => c.rank === r); if (xs.length >= 4) return xs.slice(0, 4); }
    return [];
  };
  const schedule = (tok: number, seat: Seat, delay: number) => {
    if (botTimer.current) clearTimeout(botTimer.current);
    botTimer.current = setTimeout(() => {
      if (tok !== tokRef.current) return;
      const h = handRef.current!;
      const a = botAct(h, seat);
      if (a) void act(seat, a);
    }, delay);
  };

  // ── 送出一個動作，照事件順序播動畫 ──
  const act = async (seat: Seat, a: Act) => {
    if (busyRef.current) return;
    const tok = tokRef.current;
    const h = handRef.current!;
    if (a.kind === "cut" && cutIndexRef.current !== null) a = { kind: "cut", index: cutIndexRef.current };
    const r = apply(h, seat, a);
    if (!r.ok) { console.warn("[pickred] 動作被擋", a, r.error); sync(); return; }
    busyRef.current = true;
    handRef.current = r.state;
    if (a.kind === "cut") cutIndexRef.current = null;
    try {
      await runEvents(eventsFor(r.events, viewerRef.current), tok);
      busyRef.current = false;
      if (r.state.phase === "cut") { // 重洗：回到切牌，先洗牌
        sync();
        setPileFx({ kind: "shuffle", key: keyRef.current++ });
        await sleep(ms(900), tok);
      }
      await advance(tok);
    } catch (e) { busyRef.current = false; if (e !== ABORT) throw e; }
  };

  const runEvents = async (evs: PrEvent[], tok: number) => {
    for (const e of evs) await runEvent(e, tok);
  };

  const runEvent = async (e: PrEvent, tok: number) => {
    const o = () => orientRef.current;
    const D = () => dispRef.current;
    const me = viewerRef.current;
    switch (e.type) {
      case "cut_done": {
        setUi({ cutPick: false, note: null });
        setPileFx({ kind: "cut", key: keyRef.current++ });
        await sleep(ms(500), tok);
        return;
      }
      case "cut_card": {
        // 只有莊家收到：牌從牌堆翻面放大到畫面中央（0.3），停 1.2 秒或點一下，再縮小飛到自己這一側變成底牌
        const c = e.card;
        const big = (oo: Orient): Pose => { const g = GEO[oo]; return { x: g.W / 2, y: g.H / 2, a: 0, w: g.cutBig[0], h: g.cutBig[1], up: true }; };
        setUi({ cutMask: true });
        await show({ ...D(), floats: { ...D().floats, [c.id]: { card: c, at: big, z: 68, gold: true } } }, { dur: ms(300), ease: EASE_IO, spawn: { [c.id]: { ...pilePose(o()), up: false } } }, tok);
        await new Promise<void>((res) => { const t = setTimeout(res, ms(1200)); holdRef.current = () => { clearTimeout(t); res(); }; });
        holdRef.current = null;
        if (tok !== tokRef.current) throw ABORT;
        setUi({ cutMask: false });
        await show({ ...D(), floats: { ...D().floats, [c.id]: { card: c, at: tipPose, z: 68 } } }, { dur: ms(300), ease: EASE_OUT }, tok);
        const f = { ...D().floats }; delete f[c.id];
        put({ ...D(), floats: f, cutTip: c });
        return;
      }
      case "deal": {
        // 手牌 24 張從莊家下一家起逆時針一張一張發（每張 0.18、間隔 0.05），自己的牌到手翻正面；接著海底 4 張（0.2、間隔 0.08）；看板淡入
        const h = handRef.current!, dealer = h.dealer;
        const floats: Record<string, Float> = {}, delay: Record<string, number> = {}, spawn: Record<string, Pose> = {};
        const mine: number[] = [];
        for (let k = 0; k < 24; k++) {
          const seat = ((dealer + 1 + k) % 4) as Seat, sp = spotOf(seat, me), id = `deal${k}`;
          const idx = sp === "b" ? mine.push(k) - 1 : 0;
          floats[id] = { card: null, z: 40 + k, at: sp === "b" ? (oo) => ({ ...handPose(oo, idx, 6), up: false }) : (oo) => backsPose(oo, sp as "r" | "t" | "l") };
          delay[id] = ms(50 * k); spawn[id] = pilePose(o());
        }
        await show({ ...D(), floats, pileCount: 24 }, { dur: ms(180), ease: EASE_OUT, delay, spawn }, tok);
        const sea = e.sea.map((c) => c);
        const sp2: Record<string, Pose> = {}, dl2: Record<string, number> = {};
        e.hand.forEach((c, i) => { sp2[c.id] = { ...handPose(o(), i, 6), up: false }; });
        sea.forEach((c, i) => { sp2[c.id] = pilePose(o()); dl2[c.id] = ms(80 * i); });
        await show({ ...D(), floats: {}, hand: e.hand, handCounts: [0, 1, 2, 3].map((s) => (s === me ? 0 : 6)), sea, pileCount: e.pileCount, boardOn: true },
          { dur: ms(200), ease: EASE_OUT, spawn: sp2, delay: dl2 }, tok, ms(50));
        return;
      }
      case "redeal": {
        setUi({ redeal: null });
        if (e.kind === "forced") {
          // 系統強制重洗：海底四張翻出來、橫幅寫原因關鍵字，再收回去洗牌
          const sp: Record<string, Pose> = {}, dl: Record<string, number> = {};
          e.sea.forEach((c, i) => { sp[c.id] = pilePose(o()); dl[c.id] = ms(80 * i); });
          await show({ ...D(), sea: e.sea, boardOn: true, pileCount: 24 }, { dur: ms(200), ease: EASE_OUT, spawn: sp, delay: dl }, tok);
          const n = Math.max(...[5, 10, 11, 12, 13].map((r) => e.sea.filter((c) => c.rank === r).length));
          setUi({ note: `${e.reason === "seaTriple" ? (n >= 4 ? "海底四同" : "海底三同") : FORCED[e.reason]}・重新洗牌` });
          await sleep(ms(1400), tok);
        }
        // 桌上的牌收回牌堆
        const fl: Record<string, Float> = {};
        for (const c of [...D().hand, ...D().sea.filter((x): x is Card => !!x)]) fl[c.id] = { card: c, z: 30, at: (oo) => ({ ...pilePose(oo), up: false }) };
        await show({ ...D(), hand: [], sea: [], floats: fl, handCounts: [0, 0, 0, 0], cutTip: null, boardOn: false }, { dur: ms(300), ease: EASE_OUT }, tok);
        setUi({ note: null });
        put({ ...D(), floats: {}, pileCount: 52 });
        return;
      }
      case "start": setUi({ note: null, redeal: null }); return;
      case "turn": put({ ...D(), current: e.current }); return;
      case "play": case "flip": case "choose": await runCapture(e, tok); return;
      default: return; // redeal_offer、redeal_wait、settle、anomaly：advance 處理
    }
  };

  /** 出牌／翻牌／選完：飛到海底或配對 → 收進得分區（小宜 §8-2） */
  const runCapture = async (e: Extract<PrEvent, { type: "play" | "flip" | "choose" }>, tok: number) => {
    const o = () => orientRef.current;
    const D = () => dispRef.current;
    const me = viewerRef.current;
    const c = e.card, sp = spotOf(e.seat, me);
    let d: Disp = { ...D(), lift: null, cand: null, gains: {}, handDim: false, handTap: false };
    const spawn: Record<string, Pose> = {};
    // 1) 牌出現：手牌直接從手上飛；別家從牌背那疊飛出、途中翻正；翻牌在牌堆原地翻面放大
    if (e.type === "play") {
      if (d.hand.some((x) => x.id === c.id)) d.hand = d.hand.filter((x) => x.id !== c.id);
      else { spawn[c.id] = backsPose(o(), sp === "b" ? "t" : sp); d.handCounts = d.handCounts.map((n, i) => (i === e.seat ? Math.max(0, n - 1) : n)); }
    }
    if (e.type === "flip") {
      d.cutTip = d.cutTip && d.cutTip.id === c.id ? null : d.cutTip;
      d.pileCount = e.pileCount;
      spawn[c.id] = pilePose(o());
      d.floats = { ...d.floats, [c.id]: { card: c, at: flipPose, z: 30, gold: true } };
      await show(d, { dur: ms(TIMING.flip), ease: EASE_IO, spawn }, tok);
      d = D();
      if (e.pending) { await sleep(ms(80), tok); return; } // 多張可吃：停在牌堆上等選
    }
    if (e.type === "play" && e.pending) {
      // 不會發生（自己和電腦都會先挑好再送）；保險：先放到翻牌位等選
      d.floats = { ...d.floats, [c.id]: { card: c, at: flipPose, z: 30, gold: true } };
      await show(d, { dur: ms(TIMING.toSea), ease: EASE_OUT, spawn }, tok);
      return;
    }
    const t = e.captured;
    if (!t) {
      // 沒吃到：落到海底順序最前面的空位，最後轉到那格的角度
      const { slots } = seaPut(d.sea, c);
      const f = { ...d.floats }; delete f[c.id];
      await show({ ...d, sea: slots, floats: f }, { dur: ms(TIMING.toSea), ease: EASE_OUT, spawn }, tok);
      return;
    }
    const j = d.sea.findIndex((x) => x?.id === t.id);
    const tp = (oo: Orient) => seaPose(oo, Math.max(0, j));
    const onTop = (dx: number, dy: number) => (oo: Orient): Pose => { const p = tp(oo); return { ...p, x: p.x + dx, y: p.y - dy, a: p.a + 6 }; };
    // 2) 出牌：飛到被吃那張旁邊（0.22）。翻牌／選完沒有這一段，直接 3)（小宜 §8-2 第 5 段：飛過去疊上合計 0.18）
    if (e.type === "play") {
      d.floats = { ...d.floats, [c.id]: { card: c, at: onTop(18, 18), z: 32 } };
      await show(d, { dur: ms(TIMING.play), ease: EASE_OUT, spawn }, tok);
      d = D();
    }
    // 3) 疊到被吃那張的右上角（錯開 12px、轉 6°），兩張一起閃金光（0.18，彈一下）
    d.sea = seaTake(d.sea, t.id);
    d.floats = { ...d.floats, [t.id]: { card: t, at: tp, z: 31, flash: true }, [c.id]: { card: c, at: onTop(12, 12), z: 32, flash: true } };
    await show(d, { dur: ms(TIMING.snap), ease: e.type === "play" ? EASE_BOUNCE : EASE_OUT, spawn: e.type === "play" ? undefined : spawn }, tok);
    const red5 = [c.id, t.id].includes("H5") && [c.id, t.id].includes("D5");
    if (red5) {
      // 雙紅五：兩張放大到 1.6 倍停在桌面中央、背後金光轉一圈、蓋下「雙紅五」，再收（1.2 秒）
      const mid = (dx: number, a: number) => (oo: Orient): Pose => { const g = GEO[oo], [w, h] = g.sea; return { x: g.W / 2 + dx, y: g.H / 2, a, w: w * 1.6, h: h * 1.6, up: true }; };
      d = D();
      d.floats = { ...d.floats, [t.id]: { card: t, at: mid(-22, -6), z: 85 }, [c.id]: { card: c, at: mid(22, 6), z: 86 } };
      setUi({ show: "r5" });
      await show(d, { dur: ms(250), ease: EASE_BOUNCE }, tok, ms(700));
    }
    // 4) 兩張一起縮到 40% 飛進得分區，張數 +2，看板那家跳分（0.24，快出）
    d = D();
    const gain = points(c) + points(t);
    d.floats = { ...d.floats, [t.id]: { card: t, at: (oo) => capPose(oo, sp), z: 31 }, [c.id]: { card: c, at: (oo) => capPose(oo, sp), z: 32 } };
    d.scores = d.scores.map((n, i) => (i === e.seat ? n + gain : n));
    d.capCounts = d.capCounts.map((n, i) => (i === e.seat ? n + 2 : n));
    if (gain > 0) setPops((p) => ({ ...p, [e.seat]: { gain, key: keyRef.current++ } }));
    await show(d, { dur: ms(TIMING.collect), ease: EASE_OUT }, tok);
    if (red5) { await sleep(ms(250), tok); setUi({ show: null }); }
    d = D();
    const f = { ...d.floats }; delete f[c.id]; delete f[t.id];
    put({ ...d, floats: f });
    // 通殺：這家這一局吃到 250 的那一刻（看板數字變紅金、全畫面暗一下、蓋下「通殺」加震波，1.5 秒）
    if (!tsShownRef.current && d.scores[e.seat] >= 250) {
      tsShownRef.current = true;
      setTs(e.seat);
      setUi({ show: "ts" });
      await sleep(ms(1500), tok);
      setUi({ show: null });
    }
  };

  // ── 點擊 ──
  const onHand = (c: Card) => {
    if (busyRef.current) return;
    const h = handRef.current!, seat = viewerRef.current;
    if (h.phase !== "play" || h.current !== seat || !human(seat)) return;
    const d = dispRef.current;
    if (d.lift === c.id) return;
    const lifted = liftCard({ ...d, lift: null, cand: null }, c);
    if (lifted) { put(lifted); return; } // 多張可吃：浮起來，等點海底那張（可以改點別張手牌）
    void act(seat, { kind: "play", cardId: c.id });
  };
  const onSea = (c: Card) => {
    if (busyRef.current) return;
    const h = handRef.current!, seat = viewerRef.current, d = dispRef.current;
    if (!human(seat) || h.current !== seat) return;
    if (h.phase === "play" && d.lift) void act(seat, { kind: "play", cardId: d.lift, targetId: c.id });
    else if (h.phase === "choose") void act(seat, { kind: "choose", targetId: c.id });
  };
  const onCut = (index: number) => { const h = handRef.current!; void act(h.dealer, { kind: "cut", index }); };
  const onRedeal = (choice: "redeal" | "continue") => {
    const who = uiRef.current.redeal?.who;
    if (who === undefined) return;
    setUi({ redeal: null });
    void act(who, { kind: "redeal", choice });
  };
  const onNext = async () => {
    const h = handRef.current!, m = matchRef.current!;
    setUi({ result: null });
    const nm = recordHand(m, h);
    matchRef.current = nm;
    setMatchView(nm);
    if (nm.finished) { setUi({ final: true }); return; }
    const tok = ++tokRef.current;
    try { await startHand(tok); } catch (e) { if (e !== ABORT) throw e; }
  };
  const setMode = (mm: ViewMode) => {
    modeRef.current = mm;
    setModeState(mm);
    const h = handRef.current;
    if (!h) return;
    // 視角立刻切換：只換畫面資料的來源（viewFor 的座位），牌局不動
    if (busyRef.current) return;
    viewerRef.current = pickViewer(h);
    setUi({ cutPick: false, redeal: null, note: null });
    const tok = tokRef.current;
    void advance(tok).catch((e) => { if (e !== ABORT) throw e; });
  };
  const rigNow = async (rig: Rig) => {
    const tok = ++tokRef.current;
    if (botTimer.current) clearTimeout(botTimer.current);
    busyRef.current = false;
    setUi({ ...UI0 });
    try { await startHand(tok, rig); } catch (e) { if (e !== ABORT) throw e; }
  };
  const demo = async (kind: "r5" | "ts") => {
    setUi({ menu: false, show: kind });
    if (kind === "ts") setTs(viewerRef.current);
    await new Promise((r) => setTimeout(r, kind === "ts" ? 1500 : 1200));
    setUi({ show: null });
    if (kind === "ts" && !tsShownRef.current) setTs(null);
  };

  useEffect(() => {
    // 自動測試用：查切到的牌、回合數（試玩頁整局本來就在這個頁面的記憶體裡；正式連線的畫面拿不到這些）
    window.__prDebug = () => ({ cut: handRef.current?.cutCard?.id ?? null, turn: handRef.current?.turn ?? 0, phase: handRef.current?.phase ?? null, viewer: viewerRef.current, dealer: handRef.current?.dealer ?? null });
    applyFelt(loadFelt(), false);
    void newMatch();
    return () => { tokRef.current++; if (botTimer.current) clearTimeout(botTimer.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const m = matchView;
  const hand = handRef.current;
  const handNo = hand?.handNo ?? 1;
  const info = m ? `第 ${Math.ceil(handNo / 4)} 輪・第 ${((handNo - 1) % 4) + 1}／4 局　底分 ${m.settings.baseScore}` : "";
  const { orient } = stage;
  const g = GEO[orient];
  const d = frame.disp;

  return (
    <div className="pr-root" data-pr-phase={hand?.phase} data-pr-viewer={viewerRef.current} data-pr-dealer={hand?.dealer} data-pr-busy={busyRef.current ? 1 : 0}>
      <div className={`pr-stage is-${orient}`} style={{ width: g.W, height: g.H, transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.s})` }}>
        <PrTable disp={d} orient={orient} motion={frame.motion} totals={m?.totals ?? [0, 0, 0, 0]} info={info} note={ui.note} pops={pops} tongsha={ts} pileFx={pileFx}
          onHand={onHand} onSea={onSea} onMenu={() => setUi({ menu: !uiRef.current.menu })}>
          {ui.cutMask && <div className="pr-cutmask" onClick={() => holdRef.current?.()} data-pr="cutshow" />}
          {ui.cutPick && <CutPicker orient={orient} scale={stage.s} onCut={onCut} />}
          {ui.redeal && (
            <>
              <div className="pr-rsmask" />
              <div className="pr-dlg" style={{ top: orient === "land" ? 196 : 600 }} data-pr="redeal">
                <div className="pr-why">
                  {ui.redeal.reasons.map((r) => <i key={r}>{REASON[r]}</i>)}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {ui.redeal.four.length > 0 && <span className="pr-mini">{ui.redeal.four.map((c) => <img key={c.id} src={src(c)} alt="" />)}</span>}
                </div>
                <div className="pr-act">
                  <button className="pr-btn is-line" onClick={() => onRedeal("continue")}>繼續遊戲</button>
                  <button className="pr-btn" onClick={() => onRedeal("redeal")}>重新洗牌</button>
                </div>
              </div>
            </>
          )}
          {ui.show === "r5" && <div className="pr-show is-r5" data-pr="show-r5"><div className="pr-rays" /><div className="pr-bigword">雙紅五</div></div>}
          {ui.show === "ts" && <div className="pr-show is-ts" data-pr="show-ts"><div className="pr-ring" /><div className="pr-bigword">通殺</div></div>}
          {ui.result && m && hand && <HandResultView r={ui.result} me={viewerRef.current} dealer={hand.dealer} handNo={handNo} last={handNo >= m.totalHands} onNext={onNext} />}
          {ui.final && m && <FinalView m={m} results={resultsRef.current} me={viewerRef.current} onAgain={() => void newMatch()} />}
          {ui.menu && (
            <div className="pr-dev" data-pr="menu">
              <div className="pr-dev-row"><span>視角</span>
                {(["dealer", "other", "hot"] as ViewMode[]).map((k) => (
                  <button key={k} className={mode === k ? "is-on" : ""} onClick={() => setMode(k)}>{k === "dealer" ? "我是莊家" : k === "other" ? "我不是莊家" : "輪流操作四家"}</button>
                ))}
              </div>
              <div className="pr-dev-row"><span>重發</span>
                <button onClick={() => void rigNow("none")}>一般</button>
                <button onClick={() => void rigNow("offer")}>可選重洗</button>
                <button onClick={() => void rigNow("forced")}>強制重洗</button>
                <button onClick={() => void rigNow("red5")}>雙紅五</button>
              </div>
              <div className="pr-dev-row"><span>演出</span>
                <button onClick={() => void demo("r5")}>雙紅五</button>
                <button onClick={() => void demo("ts")}>通殺</button>
                <button onClick={() => { setUi({ menu: false }); void newMatch(); }}>重新開始</button>
              </div>
            </div>
          )}
        </PrTable>
      </div>
    </div>
  );
}

// ── 切牌（莊家）：52 張牌背排成一列，手指滑到哪張就浮起來，放開停在那張，按「切牌」才送出 ──
function CutPicker({ orient, scale, onCut }: { orient: Orient; scale: number; onCut: (i: number) => void }) {
  const g = GEO[orient], { w: cw, h: ch, pad } = g.cutStrip;
  const W = g.W - 2 * pad, step = (W - cw) / 51;
  const [pick, setPick] = useState(26);
  const ref = useRef<HTMLDivElement>(null);
  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const x = (clientX - r.left) / scale;
    setPick(Math.max(0, Math.min(51, Math.round((x - cw / 2) / step))));
  };
  return (
    <div className="pr-cutp" data-pr="cut"
      onPointerDown={(e) => { if (e.target === ref.current || ref.current?.contains(e.target as Node)) at(e.clientX); }}
      onPointerMove={(e) => { if (e.buttons || e.pointerType === "touch") { if (ref.current?.contains(e.target as Node) || e.target === ref.current) at(e.clientX); } }}>
      <div ref={ref} className="pr-strip" style={{ width: W, height: ch + 24 }}>
        {Array.from({ length: 52 }, (_, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={i} src={CARD_BACK_SRC} alt="" className={i === pick ? "is-up" : ""} style={{ left: i * step, top: i === pick ? 0 : 16, width: cw, height: ch }} />
        ))}
        <div className="pr-arrow" style={{ left: pick * step + cw / 2 - 7, top: -10 }} />
      </div>
      <button className="pr-btn" style={{ minWidth: 160 }} onClick={() => onCut(pick)}>切牌</button>
    </div>
  );
}

const sg = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : "0");
const cl = (v: number) => (v > 0 ? "pr-up" : v < 0 ? "pr-down" : "pr-eq");
const ORDER = (me: Seat): Seat[] => [0, 1, 2, 3].map((k) => ((me + k) % 4) as Seat);

/** 結算最後輸贏：0 跳到定值（0.6 秒，快出） */
function CountUp({ to }: { to: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 600), e = 1 - Math.pow(1 - k, 3);
      setV(Math.round(to * e));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <b className={cl(to)}>{sg(v)}</b>;
}

// ── 每局結算（小宜 §6-1）：只列有觸發的項目 ──
function HandResultView({ r, me, dealer, handNo, last, onNext }: { r: HandResult; me: Seat; dealer: Seat; handNo: number; last: boolean; onNext: () => void }) {
  const KN = { tongsha: "通殺", zero: "拚零分", doubleZero: "雙零分" } as const;
  const winners = new Set<number>();
  for (const it of r.items) {
    if (it.key === "tongsha" || it.key === "zero") winners.add(it.seat);
    if (it.key === "doubleZero") it.seats.forEach((s) => winners.add(s));
  }
  const bigs: string[] = [];
  for (const it of r.items) {
    if (it.key === "double130") bigs.push("130 分加倍");
    else if (it.key === "redFive") bigs.push("雙紅五");
    else bigs.push(KN[it.key]);
  }
  return (
    <div className="pr-gr" data-pr="result">
      <div className="pr-gr-l">
        <div className="pr-gr-title">本局結算</div>
        <div className="pr-gr-sub">第 {Math.ceil(handNo / 4)} 輪・第 {((handNo - 1) % 4) + 1}／4 局・底分 {r.baseScore}</div>
        {bigs.length > 0 && <div className="pr-bigs">{bigs.map((b) => <div key={b} className="pr-big">{b}</div>)}</div>}
      </div>
      <div className="pr-gr-r">
        {ORDER(me).map((s, i) => (
          <div key={s} className={`pr-gr-row ${s === me ? "is-me" : ""}`} style={{ animationDelay: `${i * 80}ms` }}>
            <div className="pr-gr-who"><span className="nm">{SEAT_NAMES[s]}</span>
              {s === dealer && <span className="pr-mk z">莊</span>}
              {r.kind !== "normal" && winners.has(s) && <span className="pr-mk hr">{KN[r.kind]}</span>}
            </div>
            <div className="pr-gr-body">
              <span className="pr-st">吃到<b>{r.raw[s]}</b></span>
              {r.doubled && <span className="pr-mk x2">×2</span>}
              {r.redFive !== null && <span className="pr-mk r5">雙紅五 {sg(r.bonus[s])}</span>}
            </div>
            <div className="pr-gr-delta"><CountUp to={r.final[s]} /><small>{sg(r.main[s] + r.bonus[s])} × 底分 {r.baseScore}</small></div>
          </div>
        ))}
        <div className="pr-gr-foot"><button className="pr-gr-btn" onClick={onNext}>{last ? "看整場結算" : "下一局"}</button></div>
      </div>
    </div>
  );
}

// ── 整場結算（小宜 §6-2） ──
function FinalView({ m, results, me, onAgain }: { m: MatchState; results: HandResult[]; me: Seat; onAgain: () => void }) {
  const rows = ([0, 1, 2, 3] as Seat[]).map((s) => ({
    s, total: m.totals[s],
    win: results.filter((r) => r.final[s] > 0).length,
    ts: results.filter((r) => r.items.some((it) => it.key === "tongsha" && it.seat === s)).length,
    zero: results.filter((r) => r.items.some((it) => (it.key === "zero" && it.seat === s) || (it.key === "doubleZero" && it.seats.includes(s)))).length,
    r5: results.filter((r) => r.redFive === s).length,
  })).sort((a, b) => b.total - a.total);
  return (
    <div className="pr-gr" data-pr="final">
      <div className="pr-gr-l">
        <div className="pr-gr-title">整場結算</div>
        <div className="pr-gr-sub">共 {m.settings.rounds} 輪・{m.totalHands} 局　底分 {m.settings.baseScore}</div>
        <div className="pr-gr-items">
          <div><span className="n">130 分加倍</span><span className="v">{m.settings.double130 ? "開啟" : "關閉"}</span></div>
          <div><span className="n">房卡</span><span className="v">每人 {m.totalHands} 張</span></div>
        </div>
      </div>
      <div className="pr-gr-r">
        {rows.map((f, i) => (
          <div key={f.s} className={`pr-gr-row fin ${f.s === me ? "is-me" : ""}`} style={{ minHeight: 52, animationDelay: `${i * 80}ms` }}>
            <span className={`pr-rank r${i}`}>{i + 1}</span>
            <span className="pr-fname">{SEAT_NAMES[f.s]}</span>
            <span className="pr-stat">贏<b>{f.win}</b></span>
            <span className="pr-stat">通殺<b>{f.ts}</b></span>
            <span className="pr-stat">拚零<b>{f.zero}</b></span>
            <span className="pr-stat">雙紅五<b>{f.r5}</b></span>
            <div className="pr-gr-delta"><CountUp to={f.total} /></div>
          </div>
        ))}
        <div className="pr-gr-foot"><button className="pr-gr-btn" onClick={onAgain}>回大廳</button></div>
      </div>
    </div>
  );
}
