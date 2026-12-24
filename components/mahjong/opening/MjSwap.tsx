"use client";
// 換三張（決策 336，小宜規格 v2 第 5 節）：預覽用的可操作版。規則在 ./swap.ts（純函式），這裡管畫面、計時、電腦玩家。
//   選三張：點手牌抬起、選滿 3 張按「換牌」（20 秒，時間到隨機補滿）
//   輪流拿：輪到自己時另外三家放大、各點一張（合計 10 秒，可連點，時間到隨機）；別家拿牌、最後一家自動拿
//   拿到的每一張：飛到手牌最右邊 0.3 → 亮框停 0.6 → 滑進排好的位置 0.3 → 金框淡掉 0.4（別人在拿時我的手牌已經排好）
//   莊家決定「再換一次／不換」（10 秒，走完＝不換）；換牌期間第 17 張併在手牌裡，全部換完才分出摸牌格
// 真牌桌照常畫（牌、名牌、牌背條都是真的），手牌和動作列由疊層在同一個位置重畫。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import MjTile from "@/components/mahjong/MjTile";
import MjClaimBanner from "@/components/mahjong/MjClaimBanner";
import {
  SWAP_DECIDE_LIMIT_MS, SWAP_FLASH_MS, SWAP_FLY_MS, SWAP_LAST_STAGGER_MS, SWAP_MARK_FADE_MS, SWAP_PICK_LIMIT_MS, SWAP_PLACE_MS, SWAP_PLACE_STAGGER_MS,
  SWAP_SLIDE_MS, SWAP_STOP_MS, SWAP_TAKE_LIMIT_MS,
} from "@/lib/mahjong/openingTimeline";
import type { Tile } from "@/lib/mahjong/tiles";
import { REMIND_AT, REMIND_DOUBLE_AT } from "@/components/thirteen/sfx";
import { dealerDrawnId, decide, initSwap, isLastTaker, place, randomIds, randomTakes, take, takerOf, type SwapState } from "./swap";
import "./swap.css";

export type Rc = { l: number; t: number; w: number; h: number; cx: number; cy: number; r: number; b: number };
const rc = (e: Element | null | undefined): Rc | null => {
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { l: r.left, t: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.right, b: r.bottom };
};
export type Anchors = { T: Rc; C: Rc; A: Rc; hand: Rc[]; strip: (Rc | null)[] };

/** remind／remind2＝倒數提醒（十三支同一聲：剩 3、2、1 秒「滴」、剩 10 秒「滴滴」），hintSmall＝「再換一次」 */
export type SwapSound = "tile" | "tileSoft" | "turn" | "remind" | "remind2" | "hintSmall";
export type SwapBoard = { hands: Tile[][]; counts: number[]; currentTurn: number; drawnTileId: number | null; done: boolean };

/** 每一家拿到的一張（動畫用）：t0＝開始飛的時間，ox／oy＝從哪裡飛 */
export type Incoming = { tile: Tile; to: number; t0: number; ox: number; oy: number };
/** 我蓋牌時飛出去的三張 */
export type Placing = { tile: Tile; slot: number; t0: number; ox: number; oy: number; w: number; h: number };
export type Flash = { text: string; t0: number };
export type PileGeo = { x: number; y: number; w: number; h: number; big: boolean; slot: (j: number) => { x: number; y: number } };

export const BACK: Tile = { id: -1, suit: "m", rank: 1, display: "" };
const ease = (p: number) => 1 - (1 - p) ** 3;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export default function MjSwap({ hands, dealer, mySeat, names, again, speed, seed, sound, renderBoard }: {
  hands: Tile[][];
  dealer: number;
  mySeat: number;
  names: string[];
  /** 莊家是電腦時：第一輪換完要不要再換 */
  again: boolean;
  speed: number;
  seed: number;
  sound: (s: SwapSound) => void;
  renderBoard: (b: SwapBoard) => ReactNode;
}) {
  const [sim, setSim] = useState<SwapState>(() => initSwap(hands, dealer));
  const simRef = useRef(sim);
  simRef.current = sim;
  const [now, setNow] = useState(() => performance.now());
  const [sel, setSel] = useState<number[]>([]);
  const [shake, setShake] = useState<number | null>(null);
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [placing, setPlacing] = useState<Placing[]>([]);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [done, setDone] = useState(false);
  const [phaseAt, setPhaseAt] = useState(() => performance.now()); // 這一段開始（倒數從這裡算）
  const rng = useMemo(() => mulberry32(seed * 7919 + 13), [seed]);
  const timers = useRef<{ at: number; fn: () => void }[]>([]);
  const later = useCallback((ms: number, fn: () => void) => timers.current.push({ at: performance.now() + ms, fn }), []);
  const k = 1 / speed; // 動畫時間倍率（倒數照真實秒數）
  const F = SWAP_FLY_MS * k, S = SWAP_STOP_MS * k, L = SWAP_SLIDE_MS * k;

  // ---- 時鐘：每一格更新時間、跑到期的排程
  useEffect(() => {
    if (done) return;
    let raf = requestAnimationFrame(function tick(t) {
      setNow(t);
      const due = timers.current.filter((x) => x.at <= t);
      if (due.length) {
        timers.current = timers.current.filter((x) => x.at > t);
        due.forEach((x) => x.fn());
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [done]);

  // ---- 量真牌桌
  const myIncoming = incoming.filter((x) => x.to === mySeat);
  const settledIds = new Set(sim.hands[mySeat].map((t) => t.id));
  for (const x of myIncoming) if (now < x.t0 + F + S) settledIds.delete(x.tile.id);
  const settled = sim.hands[mySeat].filter((t) => settledIds.has(t.id));
  const counts = sim.hands.map((h, s) => (s === mySeat ? settled.length : h.length - incoming.filter((x) => x.to === s && now < x.t0 + F).length));
  const layoutKey = `${settled.map((t) => t.id).join(",")}|${counts.join(",")}|${done}`;
  const a = useSwapAnchors(layoutKey, mySeat);

  const taker = sim.phase === "take" ? takerOf(sim) : -1;
  const myTurnTake = taker === mySeat && !isLastTaker(sim);
  const pileGeo = useCallback((seat: number) => pileGeoOf(a, mySeat, myTurnTake, simRef.current.took, seat), [a, mySeat, myTurnTake]);

  // ---- 動作
  const doPlace = useCallback((seat: number, ids: number[]) => {
    const s = simRef.current;
    if (s.phase !== "pick" || s.piles[seat]) return;
    if (seat === mySeat && a) {
      const t0 = performance.now();
      const fl: Placing[] = ids.map((id, i) => {
        const at = s.hands[seat].findIndex((t) => t.id === id);
        const r = a.hand[at] ?? a.hand[a.hand.length - 1];
        return { tile: s.hands[seat][at], slot: i, t0: t0 + i * SWAP_PLACE_STAGGER_MS * k, ox: r.cx, oy: r.cy - 12, w: r.w, h: r.h };
      });
      setPlacing(fl);
      later((SWAP_PLACE_MS + 2 * SWAP_PLACE_STAGGER_MS) * k, () => sound("tile"));
      setSel([]);
    } else sound("tileSoft");
    const next = place(s, seat, ids);
    simRef.current = next;
    setSim(next);
  }, [a, k, later, mySeat, sound]);

  const doTake = useCallback((from: number, slot: number) => {
    const s = simRef.current;
    const who = takerOf(s);
    const g = pileGeo(from);
    const o = g ? g.slot(slot) : { x: 0, y: 0 };
    const next = take(s, who, from, slot);
    simRef.current = next;
    setSim(next);
    const t0 = performance.now();
    setIncoming((xs) => [...xs, { tile: s.piles[from]![slot]!, to: who, t0, ox: o.x, oy: o.y }]);
    later(SWAP_FLY_MS * k, () => sound(who === mySeat ? "tile" : "tileSoft"));
  }, [k, later, mySeat, pileGeo, sound]);

  const finish = useCallback((again2: boolean) => {
    const apply = () => {
      const s = simRef.current;
      const next = s.phase === "decide" ? decide(s, again2) : s;
      simRef.current = next;
      setSim(next);
      if (!again2) setDone(true);
    };
    if (!again2) { apply(); return; } // 換完不放閃字，莊家直接出牌（決策 343）
    setFlash({ text: "再換一次", t0: performance.now() });
    sound("hintSmall");
    later(SWAP_FLASH_MS * k, () => { setFlash(null); apply(); });
  }, [k, later, sound]);

  // ---- 每一段開始：排電腦玩家、倒數到了的處理
  const animEnd = Math.max(0, ...incoming.map((x) => x.t0 + (x.to === mySeat ? F + S + L : F)));
  const phaseKey = `${sim.round}-${sim.phase}-${sim.takerIdx}`;
  useEffect(() => {
    const s = simRef.current;
    const t = performance.now();
    timers.current = [];
    setPhaseAt(t);
    if (s.phase === "pick") {
      if (!s.piles[mySeat]) sound("turn");
      for (let seat = 0; seat < 4; seat++) {
        if (seat === mySeat || s.piles[seat]) continue;
        const ms = 1200 + rng() * 2300;
        later(ms, () => doPlace(seat, randomIds(simRef.current.hands[seat], 3, rng)));
      }
      later(SWAP_PICK_LIMIT_MS, () => {
        const cur = simRef.current;
        if (cur.phase === "pick" && !cur.piles[mySeat]) doPlace(mySeat, randomIds(cur.hands[mySeat], 3, rng, selRef.current));
      });
    } else if (s.phase === "take") {
      const who = takerOf(s);
      if (isLastTaker(s)) {
        randomTakes(s, rng).forEach(([from, slot], i) => later(400 + i * SWAP_LAST_STAGGER_MS * k, () => doTake(from, slot)));
      } else if (who !== mySeat) {
        randomTakes(s, rng).forEach(([from, slot], i) => later(700 * (i + 1), () => doTake(from, slot)));
      } else {
        sound("turn");
        later(SWAP_TAKE_LIMIT_MS, () => {
          const cur = simRef.current;
          if (cur.phase === "take" && takerOf(cur) === mySeat) randomTakes(cur, rng).forEach(([from, slot], i) => later(i * 120, () => doTake(from, slot)));
        });
      }
    } else if (s.phase === "decide" || s.phase === "end") {
      // 等拿到的牌都排好才進下一段
      const hold = Math.max(0, animEnd - t) + 200;
      if (s.phase === "end") later(hold, () => finish(false));
      else if (s.dealer !== mySeat) later(hold + 1500, () => finish(again));
      else {
        later(hold, () => { sound("turn"); setPhaseAt(performance.now()); setDecideOpen(true); });
        later(hold + SWAP_DECIDE_LIMIT_MS, () => { if (simRef.current.phase === "decide") { setDecideOpen(false); finish(false); } });
      }
    }
    // 只在換段時排一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseKey]);
  const [decideOpen, setDecideOpen] = useState(false);
  const selRef = useRef(sel);
  selRef.current = sel;

  // 倒數提醒：和十三支理牌一樣，剩 10 秒滴滴（只有 20 秒的選牌段；10 秒的段一開始已經有「輪到你」）、剩 3、2、1 秒各一聲滴（決策 344）
  const limit = sim.phase === "pick" ? (sim.piles[mySeat] ? SWAP_PICK_LIMIT_MS : SWAP_PICK_LIMIT_MS) : sim.phase === "take" ? (isLastTaker(sim) ? 0 : SWAP_TAKE_LIMIT_MS)
    : sim.phase === "decide" ? SWAP_DECIDE_LIMIT_MS : 0;
  const left = limit ? Math.max(0, Math.ceil((phaseAt + limit - now) / 1000)) : 0;
  const lastTick = useRef(-1);
  useEffect(() => {
    const mine = (sim.phase === "pick" && !sim.piles[mySeat]) || myTurnTake || decideOpen;
    if (mine && left !== lastTick.current && REMIND_AT.includes(left) && !(left === REMIND_DOUBLE_AT && limit <= REMIND_DOUBLE_AT * 1000)) {
      sound(left === REMIND_DOUBLE_AT ? "remind2" : "remind");
    }
    lastTick.current = left;
  }, [left, limit, sim, mySeat, myTurnTake, decideOpen, sound]);

  // ---- 畫面
  const board: SwapBoard = {
    hands: sim.hands.map((h, s) => (s === mySeat ? settled : h)),
    counts,
    currentTurn: taker >= 0 ? taker : dealer,
    drawnTileId: done && mySeat === dealer ? dealerDrawnId(sim) : null,
    done,
  };
  if (done) return <div data-dz-swap-root data-dz-swap-done>{renderBoard(board)}</div>; // 外層同一個 div：牌桌不重掛

  const pickOn = sim.phase === "pick" && !sim.piles[mySeat];
  const toggle = (id: number) => {
    if (!pickOn) return;
    if (sel.includes(id)) setSel(sel.filter((x) => x !== id));
    else if (sel.length < 3) setSel([...sel, id]);
    else { setShake(id); later(200, () => setShake(null)); }
  };

  const waitingFor = [0, 1, 2, 3].filter((s) => !sim.piles[s] && s !== mySeat);
  const cd = limit ? <SwapCountdown left={left} frac={(phaseAt + limit - now) / limit} /> : null;
  let bar: ReactNode = null;
  if (sim.phase === "pick") {
    bar = pickOn ? (
      <>
        <span className="turn-pill on mjm-status">換三張　{sel.length}/3</span>{cd}
        <button type="button" className="mjm-btn wide" disabled={sel.length !== 3} onClick={() => doPlace(mySeat, sel)} data-dz-cover>換牌</button>
      </>
    ) : <><span className="turn-pill mjm-status">{waitingFor.length > 1 ? "等待其他玩家" : `等待 ${names[waitingFor[0]] ?? ""}`}</span>{cd}</>;
  } else if (sim.phase === "take") {
    bar = taker === mySeat ? <><span className="turn-pill on mjm-status">拿牌　{isLastTaker(sim) ? 3 : sim.took.length}/3</span>{isLastTaker(sim) ? null : cd}</>
      : <><span className="turn-pill mjm-status">{names[taker]} 拿牌中</span>{cd}</>;
  } else if (sim.phase === "decide" && dealer !== mySeat && !flash) {
    bar = <><span className="turn-pill mjm-status">{names[dealer]} 決定中</span>{cd}</>;
  }

  const overlay = a && (
    <SwapOverlay a={a} phase={sim.phase} round={sim.round} taker={taker} mySeat={mySeat} piles={sim.piles} pileGeo={pileGeo} settled={settled} myIncoming={myIncoming}
      incoming={incoming} placing={placing} now={now} k={k} sel={sel} shake={shake} onToggle={toggle} onTake={doTake} bar={bar} flash={flash} />
  );

  return (
    <div className={`dz-swap${myTurnTake ? " dz-picking" : ""}`} data-dz-swap-root>
      {renderBoard(board)}
      {overlay}
      {decideOpen && sim.phase === "decide" && !flash && (
        <>
          <i data-dz-decide hidden />
          <MjClaimBanner actions={[{ type: "再換一次" }]} winLabel="" passLabel="不換" onAction={(type) => { setDecideOpen(false); finish(type !== "pass"); }} />
        </>
      )}
    </div>
  );
}

/** 量真牌桌（牌桌、中間看板、動作列、我的手牌每一格、別家牌背條）：layoutKey 變了（手牌張數、別家張數）就重量
 *  poll（真牌局換牌用）：另外每 250ms、回到前景、visualViewport 變了也重量，數值有變才更新——
 *  量的那一刻版面還在動（開局交接、iOS 回前景視窗高度還在調、字型晚到）時，疊層不會一直停在舊位置（正式站 12-24 手牌整排不見） */
export function useSwapAnchors(layoutKey: string, mySeat: number, poll = false): Anchors | null {
  const [a, setA] = useState<Anchors | null>(null);
  useLayoutEffect(() => {
    let last = "";
    const m = () => {
      const T = rc(document.querySelector("[data-mj-table]")), C = rc(document.querySelector(".mj-cb")), A = rc(document.querySelector(".mjm-action"));
      if (!T || !C || !A) { if (last !== "none") { last = "none"; setA(null); } return; }
      const hand = [...document.querySelectorAll("[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div")].map((e) => rc(e)!);
      const strip = [0, 1, 2, 3].map((s) => {
        const rel = (s - mySeat + 4) % 4;
        return rel === 1 ? rc(document.querySelector(".mjm-side.right .mjm-sidehand")) : rel === 3 ? rc(document.querySelector(".mjm-side.left .mjm-sidehand"))
          : rel === 2 ? rc(document.querySelector(".mjm-topbacks")) : null;
      });
      const next = { T, C, A, hand, strip };
      const sig = JSON.stringify(next, (_k, v) => (typeof v === "number" ? Math.round(v) : v));
      if (sig === last) return;
      last = sig;
      setA(next);
    };
    m();
    window.addEventListener("resize", m);
    if (!poll) return () => window.removeEventListener("resize", m);
    const id = window.setInterval(m, 250);
    const vv = window.visualViewport;
    const onVis = () => { if (document.visibilityState === "visible") m(); };
    vv?.addEventListener("resize", m);
    window.addEventListener("pageshow", m);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("resize", m); window.clearInterval(id); vv?.removeEventListener("resize", m);
      window.removeEventListener("pageshow", m); document.removeEventListener("visibilitychange", onVis);
    };
  }, [layoutKey, mySeat, poll]);
  return a;
}

/** 量到的位置能不能拿來畫疊層：牌桌、看板、動作列、手牌 n 格都在畫面內、大小不是 0，看板在牌桌裡面。
 *  不能用（量不到、量歪、落在畫面外）＝改用 fallbackAnchors（照畫面大小排的位置），玩家一定看得到、點得到 */
export function anchorsUsable(a: Anchors | null, n: number, vw: number, vh: number): boolean {
  if (!a) return false;
  const inView = (r: Rc | null | undefined) => !!r && r.w > 0 && r.h > 0 && r.l >= -1 && r.t >= -1 && r.r <= vw + 1 && r.b <= vh + 1;
  if (!inView(a.T) || !inView(a.C) || !inView(a.A)) return false;
  if (a.C.cy < a.T.t || a.C.cy > a.T.b || a.C.cx < a.T.l || a.C.cx > a.T.r) return false;
  if (a.hand.length < n) return false;
  for (let i = 0; i < n; i++) if (!inView(a.hand[i])) return false;
  return true;
}

const box = (l: number, t: number, w: number, h: number): Rc => ({ l, t, w, h, cx: l + w / 2, cy: t + h / 2, r: l + w, b: t + h });

/** 量不到能用的位置時的備用排法（只看畫面大小，不靠牌桌）：提示列在最上面、手牌 n 格排在最下面置中
 *  （右邊留 3 格給拿到的牌停住）、中間當牌桌放四家面前三張；別家拿到的牌飛向畫面左、上、右邊 */
export function fallbackAnchors(vw: number, vh: number, n: number, mySeat: number): Anchors {
  const tw = Math.max(16, Math.min(40, Math.floor((vw - 24) / (Math.max(n, 1) + 3.5)) - 2)), th = Math.round(tw * 1.35);
  const A = box(0, 6, vw, 40);
  const hy = vh - th - 8, x0 = Math.max(8, (vw - n * (tw + 2) - 3 * (tw + 2) - 10) / 2);
  const hand = Array.from({ length: n }, (_, i) => box(x0 + i * (tw + 2), hy, tw, th));
  const T = box(0, A.b + 6, vw, Math.max(120, hy - 8 - (A.b + 6)));
  const C = box(T.cx - 60, T.cy - 40, 120, 80);
  const strip = [0, 1, 2, 3].map((s) => {
    const rel = (s - mySeat + 4) % 4;
    return rel === 1 ? box(vw - 30, T.cy - 30, 20, 60) : rel === 3 ? box(10, T.cy - 30, 20, 60) : rel === 2 ? box(T.cx - 30, T.t, 60, 20) : null;
  });
  return { T, C, A, hand, strip };
}

/** 四家面前三張的位置：平常在看板和各家之間；輪到我拿時另外三家（還沒拿過的）放大可點 */
export function pileGeoOf(a: Anchors | null, mySeat: number, myTurnTake: boolean, took: number[], seat: number): PileGeo | null {
  if (!a) return null;
  const rel = (seat - mySeat + 4) % 4;
  const big = myTurnTake && seat !== mySeat && !took.includes(seat);
  let x: number, y: number;
  if (myTurnTake) {
    const dx = Math.min(170, a.T.w / 2 - 77);
    [x, y] = rel === 0 ? [a.T.cx, a.T.b - 23] : rel === 2 ? [a.T.cx, a.T.t + 37] : [rel === 1 ? a.T.cx + dx : a.T.cx - dx, a.T.cy + 6];
  } else {
    [x, y] = rel === 0 ? [a.T.cx, (a.C.b + a.T.b) / 2] : rel === 2 ? [a.T.cx, (a.T.t + a.C.t) / 2] : rel === 1 ? [(a.C.r + a.T.r) / 2, a.C.cy] : [(a.T.l + a.C.l) / 2, a.C.cy];
  }
  const [w, h, gap] = big ? [34, 46, 10] : [22, 30, 3];
  return { x, y, w, h, big, slot: (j: number) => ({ x: x + (j - 1) * (w + gap), y }) };
}

/** 倒數圓環（最後 5 秒變紅）；frac＝剩下的比例。
 *  live（真牌局）：外層不是每格重畫（約 0.25 秒一次），圓環自己每格只改 --p，看起來和每格重畫一樣順；數字、變紅照外層 */
export function SwapCountdown({ left, frac, live }: { left: number; frac: number; live?: { deadline: number; limit: number } }) {
  const ref = useRef<HTMLSpanElement>(null);
  const deadline = live?.deadline, limit = live?.limit;
  useEffect(() => {
    const el = ref.current;
    if (!el || deadline === undefined || !limit) return;
    let raf = requestAnimationFrame(function tick(t) {
      el.style.setProperty("--p", `${(clamp01((deadline - t) / limit) * 100).toFixed(1)}%`);
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [deadline, limit]);
  return <span ref={ref} className={`dz-cd${left <= 5 ? " hot" : ""}`} style={{ "--p": `${(clamp01(frac) * 100).toFixed(1)}%` } as CSSProperties} data-cd><b>{left}</b></span>;
}

// 滑進手牌時從哪裡出發（停在最右邊那一格），跨格保存
const slideFrom = { current: new Map<number, { x: number; y: number }>() };

/** 換三張的疊層（預覽 MjSwap、真牌局 MjSwapLive 共用）：四家面前的三張、我的手牌（重畫）、拿到的牌飛進來停住再滑進去、別家拿到的牌、我蓋牌、動作列、閃字 */
export function SwapOverlay({ a, phase, round, taker, mySeat, piles, pileGeo, settled, myIncoming, incoming, placing, now, k, sel, shake, onToggle, onTake, bar, flash }: {
  a: Anchors; phase: string; round: number; taker: number; mySeat: number; piles: ((Tile | null)[] | null)[]; pileGeo: (seat: number) => PileGeo | null;
  settled: Tile[]; myIncoming: Incoming[]; incoming: Incoming[]; placing: Placing[]; now: number; k: number; sel: number[]; shake: number | null;
  onToggle: (id: number) => void; onTake: (seat: number, slot: number) => void; bar: ReactNode; flash: Flash | null;
}) {
  const F = SWAP_FLY_MS * k, S = SWAP_STOP_MS * k, L = SWAP_SLIDE_MS * k, FD = SWAP_MARK_FADE_MS * k;
  const at = (x: number, y: number, extra?: CSSProperties): CSSProperties => ({ position: "fixed", left: x, top: y, ...extra });
  const handR = a?.hand.length ? a.hand[a.hand.length - 1] : null;
  const tw = handR?.w ?? 40, th = handR?.h ?? 54;
  const queue = myIncoming.filter((x) => now < x.t0 + F + S).sort((p, q) => p.t0 - q.t0);
  const qPos = (x: Incoming) => {
    const i = queue.indexOf(x);
    return { x: (handR ? handR.r : a?.T.cx ?? 0) + 10 + i * (tw + 2), y: handR?.t ?? 0 };
  };
  return (
    <div className="dz-ov" data-dz-swap={phase} data-dz-round={round} data-dz-taker={taker}>
      {/* 四家面前的三張 */}
      {(phase === "pick" || phase === "take") && [0, 1, 2, 3].map((seat) => {
        const g = pileGeo(seat);
        if (!g) return null;
        const p = piles[seat];
        return (
          <div key={seat} className={`dz-pile${g.big ? " big" : ""}${seat === mySeat ? " mine" : ""}`} style={at(g.x, g.y)} data-pile={seat}>
            {[0, 1, 2].map((j) => {
              const tile = p?.[j];
              const flying = seat === mySeat && placing.some((f) => f.slot === j && now < f.t0 + SWAP_PLACE_MS * k);
              const st = !p || flying ? 2 : tile ? 1 : 0;
              const can = g.big && st === 1;
              return (
                <span key={j} className={`slot s${st}${st === 1 && seat !== mySeat ? " in" : ""}`} style={{ width: g.w, height: g.h, pointerEvents: can ? "auto" : undefined, cursor: can ? "pointer" : undefined }}
                  onClick={can ? () => onTake(seat, j) : undefined} data-take={can ? `${seat}-${j}` : undefined}>
                  {st === 1 && <MjTile tile={BACK} width={g.w} height={g.h} faceDown />}
                </span>
              );
            })}
          </div>
        );
      })}
      {/* 我的手牌（排好的） */}
      {settled.map((t, i) => {
        const r = a.hand[i];
        if (!r) return null;
        const x = myIncoming.find((m) => m.tile.id === t.id);
        const sliding = x && now < x.t0 + F + S + L;
        if (sliding) {
          const q = clamp01((now - (x.t0 + F + S)) / L), e = ease(q), from = slideFrom.current.get(t.id) ?? { x: r.l, y: r.t };
          return (
            <div key={t.id} className="dz-ht mark" style={at(from.x + (r.l - from.x) * e, from.y + (r.t - from.y) * e - 12 * Math.sin(Math.PI * q), { width: r.w, height: r.h })} data-dz-in="slide" data-tile={x.tile.id}>
              <MjTile tile={t} width={r.w} height={r.h} />
            </div>
          );
        }
        const fading = x && now < x.t0 + F + S + L + FD;
        const up = sel.includes(t.id);
        return (
          <div key={t.id} className={`dz-ht hand${up ? " sel" : ""}${shake === t.id ? " shake" : ""}${fading ? " mark fade" : ""}`} style={at(r.l, r.t - (up ? 12 : 0), { width: r.w, height: r.h, pointerEvents: "auto" })}
            onClick={() => onToggle(t.id)} data-dz-hand={t.id}>
            <MjTile tile={t} width={r.w} height={r.h} />
          </div>
        );
      })}
      {/* 拿到的牌：飛到最右邊、翻開亮框停住 */}
      {queue.map((x) => {
        const q = qPos(x);
        if (now < x.t0 + F) {
          const p = ease(clamp01((now - x.t0) / F));
          return <div key={x.tile.id} className="dz-fly" style={at(x.ox + (q.x + tw / 2 - x.ox) * p, x.oy + (q.y + th / 2 - x.oy) * p - 4 * Math.sin(Math.PI * p))} data-dz-in="fly" data-tile={x.tile.id}><MjTile tile={BACK} width={tw} height={th} faceDown /></div>;
        }
        slideFrom.current.set(x.tile.id, { x: q.x, y: q.y });
        const f = clamp01((now - x.t0 - F) / (120 * k));
        const flip = f < 0.5 ? f * 2 : 2 - f * 2;
        return (
          <div key={x.tile.id} className="dz-ht mark" style={at(q.x, q.y, { width: tw, height: th, transform: flip ? `perspective(400px) rotateY(${(flip * 90).toFixed(0)}deg)` : undefined })} data-dz-in="stop" data-tile={x.tile.id}>
            <MjTile tile={f < 0.5 ? BACK : x.tile} width={tw} height={th} faceDown={f < 0.5} />
          </div>
        );
      })}
      {/* 別家拿到的牌：飛到他的牌背條 */}
      {incoming.filter((x) => x.to !== mySeat && now < x.t0 + F).map((x) => {
        const d = a.strip[x.to];
        if (!d) return null;
        const p = ease(clamp01((now - x.t0) / F));
        return <div key={x.tile.id} className="dz-fly" style={at(x.ox + (d.cx - x.ox) * p, x.oy + (d.cy - x.oy) * p)} data-dz-in="other" data-tile={x.tile.id}><MjTile tile={BACK} width={22} height={30} faceDown /></div>;
      })}
      {/* 我蓋牌：三張翻成牌背滑到面前 */}
      {placing.filter((f) => now < f.t0 + SWAP_PLACE_MS * k).map((f) => {
        const g = pileGeo(mySeat);
        if (!g) return null;
        const d = g.slot(f.slot), p = ease(clamp01((now - f.t0) / (SWAP_PLACE_MS * k)));
        const w = f.w + (g.w - f.w) * p, h = f.h + (g.h - f.h) * p;
        return <div key={f.tile.id} className="dz-fly" style={at(f.ox + (d.x - f.ox) * p, f.oy + (d.y - f.oy) * p)} data-dz-in="place" data-tile={f.tile.id}><MjTile tile={BACK} width={w} height={h} faceDown /></div>;
      })}
      {/* 動作列 */}
      {bar && <div className="dz-bar" style={at(a.A.l, a.A.t, { width: a.A.w, height: a.A.h, pointerEvents: "auto" })} data-dz-bar>{bar}</div>}
      {/* 閃字 */}
      {flash && <>
        <div className="dz-veil fixed" style={at(a.T.l, a.T.t, { width: a.T.w, height: a.T.h })} />
        <div className="dz-flash" style={at(a.T.cx, a.T.cy, { animationDuration: `${SWAP_FLASH_MS * k}ms` })} data-dz-flash={flash.text}><b>{flash.text}</b></div>
      </>}
    </div>
  );
}
