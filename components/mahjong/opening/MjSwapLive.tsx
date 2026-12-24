"use client";
// 換三張接真牌局（決策 334 第二批，玩家本人視角）：畫面全部照伺服器狀態（useMahjong 的 swap／swapMine，swapLive.ts）走，
// 疊層和預覽同一套（MjSwap 的 SwapOverlay、量牌桌、面前三張的位置、倒數圓環）；這裡只管：
//   ・伺服器狀態 → 疊層要的資料（面前三張、拿到的牌從哪一家哪一格飛過來：比對前後兩份公開進度的位置和 takenFrom）
//   ・自己的操作：選 3 張按「換牌」（先飛出去，伺服器確認後手牌照伺服器）、輪到自己時點放大的蓋牌、莊家換／不換
//   ・倒數用伺服器期限（swap.deadline 已換成 performance.now）；時間到由 useMahjong 送 timeout
// 這房沒開美國麻將就不會掛這個元件（app/mahjong/page.tsx），牌桌完全不變。
// 觀戰（watch）：mySeat＝被看的那一家，畫面和他看到的一樣（手牌、面前三張、拿到的牌、倒數），但不能操作：
//   選牌、拿牌、換／不換都不接；提示列改成「某某 換三張中／拿牌中／決定中」；不響輪到你、倒數提醒（拿牌的牌聲照響）
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import MjClaimBanner from "@/components/mahjong/MjClaimBanner";
import { SWAP_FLASH_MS, SWAP_FLY_MS, SWAP_LAST_STAGGER_MS, SWAP_PLACE_MS, SWAP_PLACE_STAGGER_MS, SWAP_SLIDE_MS, SWAP_STOP_MS } from "@/lib/mahjong/openingTimeline";
import type { Tile } from "@/lib/mahjong/tiles";
import { REMIND_AT, REMIND_DOUBLE_AT } from "@/components/thirteen/sfx";
import { anchorsUsable, BACK, fallbackAnchors, pileGeoOf, SwapCountdown, SwapOverlay, useSwapAnchors, type Flash, type Incoming, type Placing, type SwapBoard, type SwapSound } from "./MjSwap";
import { swapCounts, swapTurn, swapUi, type MjSwapLive as SwapLiveState, type MjSwapMine } from "./swapLive";
import { playOpeningSfx } from "./openingSfx";
import { ViewportLayer } from "./MjOpeningStage";
import "./swap.css";

/** 拿到的一張（飛行中）：to＝誰拿到；mine＝我拿到的第幾張（牌面等私人事件 received 到了才知道） */
type Fly = Omit<Incoming, "tile"> & { key: string; mine: number | null };
const LIMIT = { pick: 20000, take: 10000, decide: 10000 } as const;
const sfx = (k: SwapSound) => { void playOpeningSfx(k).catch(() => {}); };

/** 前後兩份公開進度比對：哪一家哪一格被誰拿走（最後一家一次拿 3 張也拆得出來）。
 *  伺服器一個請求只送一則進度：第三位拿最後一張時最後一家同時自動拿 3 張，同一家的牌可能一次少兩格，
 *  照拿牌順序配給「這次新拿了這一家」的人（換完 cur＝null：配給還沒拿過這一家的人） */
export function swapTakesBetween(prev: SwapLiveState | null, cur: SwapLiveState | null): { taker: number; from: number; slot: number }[] {
  if (!prev || prev.phase === "pick" && !cur) return [];
  if (cur && cur.round !== prev.round) return [];
  const out: { taker: number; from: number; slot: number }[] = [];
  const order = prev.takeOrder.length ? prev.takeOrder : [0, 1, 2, 3];
  for (let from = 0; from < 4; from++) {
    const gone = (prev.slots[from] ?? []).flatMap((on, slot) => (on && !(cur && cur.slots[from]?.[slot]) ? [slot] : []));
    const takers = order.filter((t) => t !== from && !prev.takenFrom[t]?.includes(from) && (!cur || cur.takenFrom[t]?.includes(from)));
    gone.forEach((slot, i) => { if (takers[i] !== undefined) out.push({ taker: takers[i], from, slot }); });
  }
  return out;
}

export default function MjSwapLive({ swap, mine, readyAt, mySeat, dealer, names, myHand, drawnTileId, onPick, onTake, onDecide, renderBoard, watch = false }: {
  swap: SwapLiveState | null;
  mine: MjSwapMine | null;
  /** 換完後莊家最早能打的時間（最後一家拿牌動畫播完） */
  readyAt: number;
  mySeat: number;
  dealer: number;
  names: string[];
  myHand: Tile[];
  drawnTileId: number | null;
  /** 回 true＝伺服器已收下（或回應遺失但照伺服器狀態已經生效）；false＝沒生效，解除鎖定讓玩家重試 */
  onPick: (ids: number[]) => Promise<boolean>;
  onTake: (from: number, slot: number) => Promise<boolean>;
  onDecide: (again: boolean) => Promise<boolean>;
  renderBoard: (b: SwapBoard | null) => ReactNode;
  /** 觀戰：只看不能操作（mySeat＝被看的那一家） */
  watch?: boolean;
}) {
  const [now, setNow] = useState(() => performance.now());
  const [flies, setFlies] = useState<Fly[]>([]);
  const [placing, setPlacing] = useState<Placing[]>([]);
  const [pending, setPending] = useState<number[]>([]); // 按了換牌、伺服器還沒確認的 3 張
  const [sel, setSel] = useState<number[]>([]);
  const [shake, setShake] = useState<number | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [sent, setSent] = useState<string>(""); // 這一段已經送出的操作（避免連點）
  const [decideTry, setDecideTry] = useState(0); // 莊家決定送出失敗幾次：換 key 重掛按鈕（MjClaimBanner 按過同一組就不再顯示）
  const prevRef = useRef<SwapLiveState | null>(null);
  const F = SWAP_FLY_MS, S = SWAP_STOP_MS, L = SWAP_SLIDE_MS;
  const animEnd = Math.max(0, ...flies.map((x) => x.t0 + (x.to === mySeat ? F + S + L + 400 : F)), ...placing.map((p) => p.t0 + SWAP_PLACE_MS), flash ? flash.t0 + SWAP_FLASH_MS : 0);
  const active = !!swap || now < Math.max(animEnd, readyAt);

  // 時鐘：換牌中、動畫還沒播完才跑。飛牌／蓋牌／閃字播放中每格更新；其他時候（選牌、等人）最多 0.25 秒一次，
  // 而且剛好在倒數跳秒、這一段可以操作（readyAt）、換完可以打（readyAt）那一刻醒來，數字、提示、提醒聲不會晚
  // （每格重畫整個換牌畫面＋牌桌，舊手機換牌時很鈍；倒數圓環自己每格轉，見 SwapCountdown live）
  const anim = now < animEnd;
  const swDeadline = swap?.deadline, swReady = swap?.readyAt;
  useEffect(() => {
    if (!active) return;
    if (anim) {
      let raf = requestAnimationFrame(function tick(t) { setNow(t); raf = requestAnimationFrame(tick); });
      return () => cancelAnimationFrame(raf);
    }
    let id = 0;
    const tick = () => {
      const t = performance.now();
      setNow(t);
      let wait = 250;
      if (swDeadline !== undefined && swDeadline > t) wait = Math.min(wait, ((swDeadline - t) % 1000) + 1);
      for (const at of [swReady, readyAt]) if (at !== undefined && at > t) wait = Math.min(wait, at - t + 1);
      id = window.setTimeout(tick, wait);
    };
    tick();
    return () => window.clearTimeout(id);
  }, [active, anim, swDeadline, swReady, readyAt]);

  // ---- 量牌桌（和預覽同一套）
  const settledHand = useMemo(() => {
    const hide = new Set(pending);
    for (const f of flies) if (f.to === mySeat && f.mine != null && now < f.t0 + F + S) { const t = mine?.received[f.mine]; if (t) hide.add(t.id); }
    return myHand.filter((t) => !hide.has(t.id));
  }, [myHand, pending, flies, mine, now, mySeat, F, S]);
  const counts = swap ? swapCounts(swap, dealer).map((c, s) => (s === mySeat ? settledHand.length : c - flies.filter((x) => x.to === s && now < x.t0 + F).length)) : null;
  // poll：換牌期間持續重量（量完版面才動也跟得上）；量不到、量歪、落在畫面外＝raw：改照畫面大小排（fallbackAnchors），
  // 手牌、提示列、倒數、面前三張（含輪到我拿時可點的三家）都一定在畫面內、點得到
  const measured = useSwapAnchors(`${settledHand.map((t) => t.id).join(",")}|${counts?.join(",")}|${!!swap}`, mySeat, true);
  const hasWin = typeof window !== "undefined";
  const raw = hasWin && !anchorsUsable(measured, settledHand.length, window.innerWidth, window.innerHeight);
  const a = raw ? fallbackAnchors(window.innerWidth, window.innerHeight, settledHand.length, mySeat) : hasWin ? measured : null;
  const turn = swapTurn(swap, mySeat, now);
  const myTurnTake = turn === "take";
  const took = swap?.takenFrom[mySeat] ?? [];
  const pileGeo = (seat: number) => pileGeoOf(a, mySeat, myTurnTake, took, seat);

  // ---- 伺服器進度變了：誰從哪一格拿走 → 飛行動畫；第二輪開始閃「再換一次」；輪到自己響一聲
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = swap;
    const t0 = performance.now();
    const takes = swapTakesBetween(prev, swap);
    if (prev && prev.round !== swap?.round && swap?.round === 2) { setFlash({ text: "再換一次", t0 }); sfx("hintSmall"); }
    // 每一輪（含新的一局）開始選牌：上一段送出過的操作鎖、上一局殘留的閃字都清掉
    if (swap?.phase === "pick" && prev?.phase !== "pick") { setPending([]); setSel([]); setSent(""); if (swap.round === 1) setFlash(null); }
    if (!takes.length) return;
    const batch = takes.length > 1;
    // 我拿到的是這一輪第幾張（＝mine.received 的位置）：照伺服器 takenFrom 的順序算（received 和 takenFrom 同步加），
    // 重新整理、中途進來觀戰時已經拿過的不會重算；換完（cur＝null，最後一家自動拿 3 張）接在上一份已拿的張數後面
    let doneK = prev?.takenFrom[mySeat]?.length ?? 0;
    const mineAt = (from: number) => (swap ? swap.takenFrom[mySeat]?.indexOf(from) ?? -1 : doneK++);
    const add = takes.map((x, i): Fly => {
      const g = pileGeoOf(a, mySeat, false, [], x.from)?.slot(x.slot) ?? { x: 0, y: 0 };
      return { key: `${prev!.round}-${x.from}-${x.slot}`, to: x.taker, t0: t0 + (batch ? i * SWAP_LAST_STAGGER_MS : 0), ox: g.x, oy: g.y, mine: x.taker === mySeat ? mineAt(x.from) : null };
    });
    setFlies((xs) => [...xs.filter((f) => t0 < f.t0 + F + S + L + 400), ...add]);
    add.forEach((f) => setTimeout(() => sfx(f.to === mySeat ? "tile" : "tileSoft"), f.t0 - t0 + F));
    // a 只拿來算飛出去的位置：量到哪就用哪，不用跟著重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swap]);
  // 按了換牌：伺服器確認（自己已選好）就不用再藏；手牌照伺服器
  useEffect(() => { if (swap?.picked[mySeat]) setPending([]); }, [swap, mySeat]);
  const turnKey = swap ? `${swap.round}-${swap.phase}-${swap.takerSeat}-${turn}` : "";
  useEffect(() => { if (turn && !watch) sfx("turn"); setSent(""); }, [turnKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // 倒數提醒（和預覽一樣：剩 10 秒滴滴只給 20 秒的選牌段，剩 3、2、1 秒各一聲）
  const limit = swap ? LIMIT[swap.phase] : 0;
  const left = swap ? Math.max(0, Math.ceil((swap.deadline - now) / 1000)) : 0;
  const lastTick = useRef(-1);
  useEffect(() => {
    if (turn && !watch && left !== lastTick.current && REMIND_AT.includes(left) && !(left === REMIND_DOUBLE_AT && limit <= REMIND_DOUBLE_AT * 1000)) sfx(left === REMIND_DOUBLE_AT ? "remind2" : "remind");
    lastTick.current = left;
  }, [left, limit, turn, watch]);

  if (!active) return <div data-dz-swap-root style={{ display: "contents" }}>{renderBoard(null)}</div>; // 同一個 div：換完牌桌不重掛

  const board: SwapBoard = {
    hands: [0, 1, 2, 3].map((s) => (s === mySeat ? settledHand : [])),
    counts: counts ?? [],
    currentTurn: swap?.phase === "take" && swap.takerSeat != null ? swap.takerSeat : dealer,
    drawnTileId: swap ? null : drawnTileId,
    done: !swap,
  };

  // ---- 自己的操作
  const pickOn = !watch && swapUi(swap, mySeat, now, pending.length > 0).bar === "pick";
  const toggle = (id: number) => {
    if (!pickOn) return;
    if (sel.includes(id)) setSel(sel.filter((x) => x !== id));
    else if (sel.length < 3) setSel([...sel, id]);
    else { setShake(id); setTimeout(() => setShake(null), 200); }
  };
  const cover = () => {
    if (!pickOn || sel.length !== 3) return;
    const t0 = performance.now();
    if (a) setPlacing(sel.map((id, i) => {
      const at = settledHand.findIndex((t) => t.id === id);
      const r = a.hand[at] ?? a.hand[a.hand.length - 1];
      return { tile: settledHand[at], slot: i, t0: t0 + i * SWAP_PLACE_STAGGER_MS, ox: r.cx, oy: r.cy - 12, w: r.w, h: r.h };
    }));
    setTimeout(() => sfx("tile"), SWAP_PLACE_MS + 2 * SWAP_PLACE_STAGGER_MS);
    const ids = sel;
    setPending(ids);
    setSel([]);
    void onPick(ids).then((ok) => { if (!ok) { setPending([]); setPlacing([]); } });
  };
  const take = (from: number, slot: number) => {
    const k = `${swap?.round}-${from}`;
    if (watch || !myTurnTake || sent.includes(`|${k}|`) || took.includes(from)) return;
    setSent((x) => `${x}|${k}|`);
    void onTake(from, slot).then((ok) => { if (!ok) setSent((x) => x.replace(`|${k}|`, "")); });
  };

  // ---- 面前三張：別家只有位置（牌背）；自己蓋出的照私人事件，按了還沒確認先當作三張都在
  const piles = [0, 1, 2, 3].map((s) => {
    if (!swap) return null;
    if (s === mySeat && pending.length && !swap.picked[s]) return [BACK, BACK, BACK];
    if (!swap.picked[s]) return null;
    const sl = swap.slots[s]?.length ? swap.slots[s] : [true, true, true];
    return sl.map((on) => (on ? BACK : null));
  });
  const incoming: Incoming[] = flies.map((f) => ({ ...f, tile: f.mine != null ? mine?.received[f.mine] ?? { ...BACK, id: -100 - f.mine } : { ...BACK, id: -1000 - flies.indexOf(f) } }));
  const myIncoming = incoming.filter((x) => x.to === mySeat && x.tile.id >= 0);

  const cd = swap && limit ? <SwapCountdown left={left} frac={(swap.deadline - now) / limit} live={{ deadline: swap.deadline, limit }} /> : null;
  const ui = swapUi(swap, mySeat, now, pending.length > 0);
  // 「再換一次」只在播的那 1 秒多擋住別的提示；過期的閃字不影響之後（含下一局）
  const showFlash = flash && now < flash.t0 + SWAP_FLASH_MS ? flash : null;
  let bar: ReactNode = null;
  if (swap && watch && ui.bar === "pick") {
    bar = <><span className="turn-pill on mjm-status">{names[mySeat]} 換三張中</span>{cd}</>;
  } else if (swap && watch && ui.bar === "take") {
    bar = <><span className="turn-pill on mjm-status">{names[mySeat]} 拿牌中　{took.length}/3</span>{cd}</>;
  } else if (swap && ui.bar === "pick") {
    bar = (
      <>
        <span className="turn-pill on mjm-status">換三張　{sel.length}/3</span>{cd}
        <button type="button" className="mjm-btn wide" disabled={sel.length !== 3} onClick={cover} data-dz-cover>換牌</button>
      </>
    );
  } else if (swap && ui.bar === "pickWait") {
    const waitingFor = [0, 1, 2, 3].filter((s) => !swap.picked[s] && s !== mySeat);
    bar = <><span className="turn-pill mjm-status">{waitingFor.length !== 1 ? "等待其他玩家" : `等待 ${names[waitingFor[0]] ?? ""}`}</span>{cd}</>;
  } else if (swap && ui.bar === "take") {
    bar = <><span className="turn-pill on mjm-status">拿牌　{took.length}/3</span>{cd}</>;
  } else if (swap && ui.bar === "takeWait") {
    bar = <><span className="turn-pill mjm-status">{names[swap.takerSeat ?? dealer]} 拿牌中</span>{cd}</>;
  } else if (swap && (ui.bar === "decideWait" || watch && ui.bar === "decide") && !showFlash) {
    bar = <><span className="turn-pill mjm-status">{names[swap.deciderSeat ?? dealer]} 決定中</span>{cd}</>;
  }

  return (
    <div className={`dz-swap${myTurnTake ? " dz-picking" : ""}${raw ? " dz-raw" : ""}`} data-dz-swap-root data-dz-live={swap?.phase ?? "done"} data-dz-watch={watch ? "" : undefined}
      data-dz-raw={raw ? "" : undefined} style={{ display: "contents" }}>
      {renderBoard(board)}
      <ViewportLayer poll>
        {/* raw：手牌底下墊暗底（排在疊層前面、不設 z-index＝在牌底下） */}
        {raw && a && <div className="dz-raw-bg" style={{ position: "fixed", left: 0, top: (a.hand[0]?.t ?? a.T.b) - 6, width: "100vw", bottom: 0 }} />}
        {a && <SwapOverlay a={a} phase={swap?.phase ?? "end"} round={swap?.round ?? 1} taker={swap?.takerSeat ?? -1} mySeat={mySeat} piles={piles} pileGeo={pileGeo}
          settled={settledHand} myIncoming={myIncoming} incoming={incoming} placing={placing} now={now} k={1} sel={sel} shake={shake}
          onToggle={toggle} onTake={take} bar={bar} flash={showFlash} />}
      </ViewportLayer>
      {!watch && ui.bar === "decide" && !showFlash && sent !== "decide" && (
        <>
          <i data-dz-decide hidden />
          <MjClaimBanner key={decideTry} actions={[{ type: "再換一次" }]} winLabel="" passLabel="不換"
            onAction={(type) => { setSent("decide"); void onDecide(type !== "pass").then((ok) => { if (!ok) { setSent((x) => (x === "decide" ? "" : x)); setDecideTry((n) => n + 1); } }); }} />
        </>
      )}
    </div>
  );
}
