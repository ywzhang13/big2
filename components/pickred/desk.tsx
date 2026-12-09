"use client";
// 撿紅點牌桌的動畫引擎（2026-12-09 從 PrPlay 抽出來）：試玩頁（PrPlay，本機規則引擎）和正式房間（PrRoom，伺服器事件）共用同一套
//   畫面狀態（disp）、事件動畫（切牌、發牌、重洗、出牌、翻牌、吃牌、收牌）、音效、吃 A／雙紅五特效、通殺／拚零分演出。
//   誰要動手、什麼時候結算由各自的頁面決定；這裡只負責「照事件把畫面一步一步演出來」。
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { points, type Card, type HandResult, type PrEvent, type RedealReason, type Seat } from "@/lib/pickred";
import { cardSrc, CARD_BACK_SRC } from "@/components/thirteen/cardArt";
import { makeCard } from "@/lib/thirteen";
import type { Card as ThCard } from "@/lib/thirteen";
import { EASE_IO, EASE_OUT, type Motion } from "./PrTable";
import { emptyDisp, sortHand, type Disp, type Float } from "./disp";
import {
  GEO, backsPose, capPose, flipPose, handPose, pilePose, seaPose, seaPut, seaTake, spotOf,
  tipPose, TIMING, type Orient, type Pose,
} from "./layout";
import { cue, finaleCues, landingCues, play, aceOf } from "./sfx";
import PrFx, { FINALE_MS, FINALE_MS_RM, FX_LATE, FX_MS, preloadFx, type FinaleCast, type FxKind } from "./PrFx";
import { gameVibrate } from "@/components/gamePrefs/vibrate";

export const src = (c: Card) => cardSrc({ ...c, deck: 1 } as ThCard);
export const ABORT = Symbol("abort");
export const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
export const DEMO_NAME: Record<FxKind, string> = { "a-red": "紅 A", "a-spade": "黑桃 A", "a-club": "梅花 A", red5: "雙紅五", tongsha: "通殺", zero: "拚零分" };
export const mk = (suit: Card["suit"], rank: number): Card => ({ id: `${suit}${rank}`, suit, rank } as Card);
/** 52 張牌面＋牌背先下載並解碼（決策 17：出牌那一瞬間牌是白的＝圖還沒解碼）；最多等 2.5 秒，逾時照樣開局 */
let preloaded: Promise<void> | null = null;
export const preloadFaces = () => (preloaded ??= Promise.race([
  Promise.all([...(["S", "H", "D", "C"] as const).flatMap((su) => Array.from({ length: 13 }, (_, i) => cardSrc(makeCard(su, i + 2, 1)))), CARD_BACK_SRC].map((u) => {
    const im = new Image(); im.src = u; return im.decode().catch(() => undefined);
  })).then(() => undefined),
  new Promise<void>((r) => setTimeout(r, 2500)),
]));
export const REASON: Record<RedealReason, string> = { allBlank: "起手無分", fourKind: "起手鐵支", dealerFour: "莊家四同" };
export const FORCED: Record<string, string> = { seaRedFives: "海底雙紅五", seaBlackFives: "海底雙黑五" };

// ── 舞台縮放：852×393 等比放到安全區裡置中（只有橫式；直拿時蓋轉向提示，舞台照樣算，不影響牌局） ──
export function useStage(): { orient: Orient; s: number; x: number; y: number } {
  const [st, set] = useState<{ orient: Orient; s: number; x: number; y: number }>({ orient: "land", s: 1, x: 0, y: 0 });
  useLayoutEffect(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(probe);
    const calc = () => {
      const cs = getComputedStyle(probe), n = (v: string) => parseFloat(v) || 0;
      const t = n(cs.paddingTop), r = n(cs.paddingRight), b = n(cs.paddingBottom), l = n(cs.paddingLeft);
      const w = window.innerWidth, h = window.innerHeight, orient: Orient = "land";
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

export interface Ui {
  note: string | null;
  cutPick: boolean;
  cutMask: boolean;
  redeal: { reasons: RedealReason[]; four: Card[]; who: Seat } | null;
  result: HandResult | null;
  final: boolean;
  menu: boolean;
}
export const UI0: Ui = { note: null, cutPick: false, cutMask: false, redeal: null, result: null, final: false, menu: false };

/** 牌桌動畫引擎。fast＝4 倍速（自動測試）；dealer＝這一局的莊家（發牌從他下一家起） */
export function usePrDesk(opts: { fast: boolean; dealer: () => Seat }) {
  const stage = useStage();
  const orientRef = useRef(stage.orient);
  const speed = opts.fast ? 0.25 : 1;
  const ms = useCallback((n: number) => Math.round(n * speed), [speed]);
  const dealerRef = useRef(opts.dealer);
  useLayoutEffect(() => { orientRef.current = stage.orient; dealerRef.current = opts.dealer; });

  const [frame, setFrame] = useState<{ disp: Disp; motion: Motion }>({ disp: emptyDisp(0, 0), motion: { dur: 0, ease: EASE_OUT } });
  const [ui, setUiState] = useState<Ui>(UI0);
  const [pops, setPops] = useState<Record<number, { gain: number; key: number }>>({});
  const [ts, setTs] = useState<number | null>(null);
  /** 正在播的特效演出（吃 A、雙紅五、通殺、拚零分）；key 換了就重播 */
  const [fx, setFxState] = useState<{ kind: FxKind; key: number; cast?: FinaleCast } | null>(null);
  const fxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fxSkip = useRef<(() => void) | null>(null);
  /** 正在播的通殺／拚零分演出：換局、重發、重新開始、離頁時立刻收掉（審伯 R1） */
  const finaleStop = useRef<(() => void) | null>(null);
  const [pileFx, setPileFx] = useState<{ kind: "shuffle" | "cut"; key: number } | null>(null);
  const dispRef = useRef(frame.disp);
  const uiRef = useRef(ui);
  const viewerRef = useRef<Seat>(0);
  const tokRef = useRef(0);
  const tsShownRef = useRef(false);
  /** 紅心 5、方塊 5 各被誰吃走（雙紅五＝同一家吃進第二張紅 5 的那一手，fx README §4）；每局清掉 */
  const red5Ref = useRef(new Map<string, Seat>());
  const lateFxRef = useRef(false);
  const ateRef = useRef<Seat | null>(null); // 這一回合出牌吃到的那家（翻牌又吃到就說「再吃」）
  const holdRef = useRef<(() => void) | null>(null);
  const keyRef = useRef(1);

  const setUi = useCallback((patch: Partial<Ui>) => { uiRef.current = { ...uiRef.current, ...patch }; setUiState(uiRef.current); }, []);
  /** 到點時這局還在（換局、重發、重新開始就不播聲音、不演） */
  const alive = (tok: number) => () => tok === tokRef.current;
  const startFx = (kind: FxKind, cast?: FinaleCast) => {
    if (fxTimer.current) clearTimeout(fxTimer.current);
    const key = keyRef.current++;
    setFxState({ kind, key, cast });
    fxTimer.current = setTimeout(() => setFxState(null), ms(FX_MS[kind]));
    return key;
  };
  /** 換一個牌局代號（舊的計時、演出都作廢）；先收掉還在播的演出 */
  const nextTok = () => { const tok = ++tokRef.current; finaleStop.current?.(); return tok; };
  /** 通殺、拚零分 5 秒演出（fx README §5 第二版）：聲音照 finaleCues（通殺丙組、拚零分甲組，決策 64、65）；
   *  字樣落地後點畫面跳到淡出（500 毫秒，還沒播的聲音不播）；減少動態效果是 2 秒簡化版 */
  const finale = (kind: "tongsha" | "zero", cast: FinaleCast | null, tok: number) => new Promise<void>((res, rej) => {
    let done = false, skipped = false;
    let tEnd: ReturnType<typeof setTimeout> | undefined;
    const rm = reducedMotion();
    finaleStop.current?.(); // 同時只有一場演出
    // 收尾：只收自己這場的特效（key 對得上才清），牌局已換（tok 不同）就作廢、不往下結算
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(tEnd);
      if (fxSkip.current === skip) fxSkip.current = null;
      if (finaleStop.current === end) finaleStop.current = null;
      setFxState((f) => (f && f.key === key ? null : f));
      if (alive(tok)()) res(); else rej(ABORT);
    };
    const skip = () => { if (skipped || done) return; skipped = true; clearTimeout(tEnd); tEnd = setTimeout(end, ms(500)); }; // 跳到 4500 的淡出（500 毫秒）
    const key = startFx(kind, cast ?? undefined);
    if (fxTimer.current) clearTimeout(fxTimer.current);
    cue(finaleCues(kind, rm), ms, () => alive(tok)() && !skipped && !done);
    gameVibrate([110, 50, 40]);
    tEnd = setTimeout(end, ms(rm ? FINALE_MS_RM : FINALE_MS));
    fxSkip.current = skip;
    finaleStop.current = end;
  });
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
        play("cut", 0.7);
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
        const dealer = dealerRef.current();
        const floats: Record<string, Float> = {}, delay: Record<string, number> = {}, spawn: Record<string, Pose> = {};
        const mine: number[] = [];
        for (let k = 0; k < 24; k++) {
          const seat = ((dealer + 1 + k) % 4) as Seat, sp = spotOf(seat, me), id = `deal${k}`;
          const idx = sp === "b" ? mine.push(k) - 1 : 0;
          floats[id] = { card: null, z: 40 + k, at: sp === "b" ? (oo) => ({ ...handPose(oo, idx, 6), up: false }) : (oo) => backsPose(oo, sp as "r" | "t" | "l") };
          delay[id] = ms(50 * k); spawn[id] = pilePose(o());
        }
        // 發牌聲每 2 張一聲（共 12 聲，間隔 0.1 秒）；海底 4 張各在落定那一刻一聲發牌聲（決策 56 拿掉咔咔聲，全場不用麻將出牌聲）
        cue(Array.from({ length: 12 }, (_, i) => ({ s: "deal" as const, at: 100 * i, vol: 0.4 })), ms, alive(tok));
        await show({ ...D(), floats, pileCount: 24 }, { dur: ms(180), ease: EASE_OUT, delay, spawn }, tok);
        const sea = e.sea.map((c) => c), myHand = sortHand(e.hand); // 決策 20：手牌 A→K、同點照花色
        const sp2: Record<string, Pose> = {}, dl2: Record<string, number> = {};
        myHand.forEach((c, i) => { sp2[c.id] = { ...handPose(o(), i, 6), up: false }; });
        sea.forEach((c, i) => { sp2[c.id] = pilePose(o()); dl2[c.id] = ms(80 * i); });
        cue(sea.map((_, i) => ({ s: "deal" as const, at: 80 * i + 200, vol: 0.4 })), ms, alive(tok));
        await show({ ...D(), floats: {}, hand: myHand, handCounts: [0, 1, 2, 3].map((s) => (s === me ? 0 : 6)), sea, pileCount: e.pileCount, boardOn: true },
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
    if (e.type === "play") ateRef.current = null; // 新的一回合：出牌吃到才記下來（見下面疊上去那段）
    let d: Disp = { ...D(), lift: null, cand: null, glow: null, gains: {}, handDim: false, handTap: false };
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
      play("flip", 0.7);
      await show(d, { dur: ms(TIMING.flip), ease: EASE_IO, spawn, turn: { [c.id]: true } }, tok); // 在牌堆上原地翻面（決策 49）
      delete spawn[c.id]; // 翻開了：之後飛去吃／落海底從翻開的位置走，不能再從牌堆的牌背起飛（決策 49 閃回牌背）
      d = D();
      // 翻開可以吃：海底那幾張柔光呼吸（決策 34），停 0.5 秒再飛過去
      const can = e.captured ? [e.captured.id] : (e.pending ?? []);
      if (can.length) { d = { ...d, glow: can }; put(d); }
      if (e.pending) { await sleep(ms(80), tok); return; } // 多張可吃：停在牌堆上等選（選完才飛）
      await sleep(ms(TIMING.flipHold), tok); // 先翻開停 0.5 秒，再飛（決策 17）
      d = { ...d, glow: null };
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
      await show({ ...d, sea: slots, floats: f }, { dur: ms(TIMING.toSea), ease: EASE_OUT, spawn }, tok, ms(120));
      return;
    }
    const j = d.sea.findIndex((x) => x?.id === t.id);
    const tp = (oo: Orient) => seaPose(oo, Math.max(0, j));
    const onTop = (dx: number, dy: number) => (oo: Orient): Pose => { const p = tp(oo); return { ...p, x: p.x + dx, y: p.y - dy }; };
    // 2) 飛過去疊到被吃那張的右上角（錯開 12px，角度跟被吃那張一樣，決策 33 不轉），兩張一起閃金光；停 0.5 秒再收（決策 17）
    //    出牌 0.44（原本 0.22 的兩倍）；翻牌／選完從牌堆飛過去 0.44
    d.sea = seaTake(d.sea, t.id);
    d.floats = { ...d.floats, [t.id]: { card: t, at: tp, z: 31, flash: true }, [c.id]: { card: c, at: onTop(12, 12), z: 32, flash: true } };
    // 雙紅五＝同一家吃進第二張紅 5 的那一手（不一定是紅心 5 配方塊 5）
    for (const x of [c, t]) if (x.id === "H5" || x.id === "D5") red5Ref.current.set(x.id, e.seat);
    const red5 = [c.id, t.id].some((id) => id === "H5" || id === "D5") && red5Ref.current.get("H5") === e.seat && red5Ref.current.get("D5") === e.seat;
    // 疊上去那一刻：「吃」／「再吃」＋金幣，吃 A、雙紅五只播配音（決策 41、48、55、60）＋特效；牌在飛的時候不出聲
    //   「再吃」＝同一家這一回合出牌已經吃到，翻開的牌又吃到
    const fly = e.type === "play" ? TIMING.play : TIMING.flipFly;
    const mine = e.seat === me, ace = aceOf([c, t]);
    const again = e.type !== "play" && ateRef.current === e.seat;
    if (e.type === "play") ateRef.current = e.seat;
    cue(landingCues(c, t, { mine, red5, again }).map((x) => ({ ...x, at: x.at + fly })), ms, alive(tok));
    const fxKind: FxKind | null = red5 ? "red5" : ace;
    if (fxKind) setTimeout(() => { if (alive(tok)()) { startFx(fxKind); if (mine) gameVibrate(red5 ? [80, 40, 60] : 40); } }, ms(fly));
    await show(d, { dur: ms(fly), ease: EASE_OUT, spawn }, tok, ms(TIMING.hold));
    // 4) 兩張一起縮到 40% 飛進那家的名牌，看板那家跳分（0.36，快出）
    d = D();
    const gain = points(c) + points(t);
    d.floats = { ...d.floats, [t.id]: { card: t, at: (oo) => capPose(oo, sp), z: 31 }, [c.id]: { card: c, at: (oo) => capPose(oo, sp), z: 32 } };
    d.scores = d.scores.map((n, i) => (i === e.seat ? n + gain : n));
    d.capCounts = d.capCounts.map((n, i) => (i === e.seat ? n + 2 : n));
    if (gain > 0) setPops((p) => ({ ...p, [e.seat]: { gain, key: keyRef.current++ } }));
    if (!red5 && !ace) play("collect", 0.5); // 收牌回去的「咻」；吃 A、雙紅五有配音，不疊（決策 60）
    await show(d, { dur: ms(TIMING.collect), ease: EASE_OUT }, tok);
    if (red5) await sleep(ms(FX_MS.red5 - TIMING.hold - TIMING.collect), tok); // 雙紅五：下一手等到 1.4 秒演完才開始（fx README §4）
    if (!lateFxRef.current && d.hand.length <= 4) { lateFxRef.current = true; preloadFx(FX_LATE); } // 漫畫兩張：快打完才載
    d = D();
    const f = { ...d.floats }; delete f[c.id]; delete f[t.id];
    put({ ...d, floats: f });
    // 通殺：這家這一局吃到 250 的那一刻看板數字變紅金；漫畫演出在這局結束、結算面板之前（fx README §5）
    if (!tsShownRef.current && d.scores[e.seat] >= 250) {
      tsShownRef.current = true;
      setTs(e.seat);
    }
  };

  return {
    stage, ms, frame, ui, setUi, uiRef, pops, setPops, ts, setTs, fx, fxSkip, finaleStop, pileFx, setPileFx,
    dispRef, viewerRef, tokRef, tsShownRef, red5Ref, lateFxRef, ateRef, holdRef, keyRef,
    alive, startFx, nextTok, finale, sleep, show, put, runEvents,
  };
}
export type PrDesk = ReturnType<typeof usePrDesk>;

/** 牌桌上蓋的東西：切到的牌放大時的遮罩、莊家切牌條、重洗詢問、特效演出（兩個頁面一樣） */
export function DeskOverlays({ desk, onCut, onRedeal }: { desk: PrDesk; onCut: (i: number) => void; onRedeal: (choice: "redeal" | "continue") => void }) {
  const { ui, fx, stage } = desk;
  return (
    <>
      {ui.cutMask && <div className="pr-cutmask" onClick={() => desk.holdRef.current?.()} data-pr="cutshow" />}
      {ui.cutPick && <CutPicker orient={stage.orient} scale={stage.s} onCut={onCut} />}
      {ui.redeal && (
        <>
          <div className="pr-rsmask" />
          <div className="pr-dlg" style={{ top: 196 }} data-pr="redeal">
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
      {fx && <PrFx key={fx.key} kind={fx.kind} cast={fx.cast} onSkip={() => desk.fxSkip.current?.()} />}
    </>
  );
}

// ── 切牌（莊家）：52 張牌背排成一列，手指滑到哪張就浮起來，放開停在那張，按「切牌」才送出 ──
export function CutPicker({ orient, scale, onCut }: { orient: Orient; scale: number; onCut: (i: number) => void }) {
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

