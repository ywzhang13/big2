"use client";
// 麻將開局動畫預覽本體（只在預覽站）：真牌桌 MjBoardMobile（牌、名牌、字體都是正式站那一套）＋開局動畫疊層。
// 牌桌一開始就放「理好的牌」佔好位置（不會跳），動畫期間把真手牌、還沒抓到的牌背藏起來，由疊層重畫；播完拿掉疊層就是真牌桌。
// 順序：擲骰（MjDiceRoll）→ 抓牌／補花／理牌（MjDealAnim）→ 換三張（MjSwap，可以實際操作）。
import Link from "next/link";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import MjBoardMobile from "@/components/mahjong/MjBoardMobile";
import MjFixedRatio from "@/components/mahjong/MjFixedRatio";
import MjDealAnim, { useDealAnchors } from "@/components/mahjong/opening/MjDealAnim";
import { dealFrame, timelineOf } from "@/components/mahjong/opening/dealFrame";
import MjDiceRoll from "@/components/mahjong/opening/MjDiceRoll";
import MjSwap, { type SwapBoard, type SwapSound } from "@/components/mahjong/opening/MjSwap";
import { DICE_BACK_MS, diceMs, type DiceKind } from "@/lib/mahjong/openingTimeline";
import type { MjPlayer } from "@/hooks/useMahjong";
import type { Tile } from "@/lib/mahjong/tiles";
import { NAMES, type FlowerMode, type OpeningCase } from "./cases";

const noop = () => {};

type BoardStage = { shown: number[]; wall: number; plateFlowers: Tile[][]; done: boolean };

/** 牌桌只在「抓到幾張、剩幾張、名牌旁的花」變了才重畫（動畫每一格只重畫疊層）；換三張時由 view 決定手牌、張數、輪到誰 */
const Board = memo(function Board({ c, seat, stage, view, fd }: { c: OpeningCase; seat: number; stage: BoardStage; view?: SwapBoard; fd?: boolean }) {
  const { trace } = c;
  const players: MjPlayer[] = [0, 1, 2, 3].map((s) => ({
    id: `p${s}`, name: NAMES[s], seat: s, tileCount: view ? view.counts[s] : trace.hands[s].length, flowers: stage.plateFlowers[s], discards: [], revealed: [],
    isDealer: s === trace.dealerSeat, avatarUrl: null,
  }));
  const meDealer = seat === trace.dealerSeat;
  const ready = view ? view.done : stage.done; // 換三張還沒換完不能打牌
  return (
    <MjBoardMobile players={players} mySeat={seat} myHand={view ? view.hands[seat] : trace.hands[seat]} currentTurn={view ? view.currentTurn : trace.dealerSeat} dealerSeat={trace.dealerSeat}
      lastDiscard={null} focusDiscard={fd ? { tile: trace.hands[(seat + 1) % 4][0], from: (seat + 1) % 4 } : null} availableActions={[]} pendingAddKong={null} robKong={false} pendingFlowerRob={null} robFlower={false}
      tingSeats={[]} eyeSeats={[]} eyeOptions={[]} eyeWithTing={false} opponentHands={null} declareFx={[]} wallRemaining={stage.wall}
      hasDrawn={meDealer} needsDraw={false} needsDiscard={meDealer && ready} isMyTurn={view ? view.currentTurn === seat : meDealer} playerName={NAMES[seat]}
      drawnTileId={view ? view.drawnTileId : meDealer ? trace.drawnTileId : null} drawnSeat={null} slowDraw={null} actionNotice={null}
      onDraw={noop} onDiscard={noop} onAction={noop} dice={c.dice} doorSeat={c.doorSeat} playerScores={[0, 0, 0, 0]} dealerConsecutive={0}
      roomCode="預覽" roundLabel="東風圈 第1局" basePoints={100} fanPoints={20} onLeave={noop} />
  );
});

/** 還沒抓到的牌背藏起來（visibility: hidden 佔位，版面不跳） */
function hideBacksCss(seat: number, shown: number[]): string {
  return [1, 2, 3].map((rel) => {
    const s = (seat + rel) % 4, k = shown[s] + 1;
    const sel = rel === 2 ? `.mjm-topbacks > :nth-child(n+${k})` : `.mjm-side.${rel === 1 ? "right" : "left"} .mjm-sidehand .cell:nth-child(n+${k})`;
    return `${sel} { visibility: hidden; }`;
  }).join("\n");
}

// 音效先用現有的檔案代替（決策 336：正式音效之後再換）
const SFX: Record<SwapSound | "collide", [string, number]> = {
  tile: ["/mahjong-fx/s/tile.mp3", 0.6], tileSoft: ["/mahjong-fx/s/tile.mp3", 0.3], turn: ["/mahjong-fx/s/turn-remind.mp3", 0.6],
  tick: ["/mahjong-fx/s/heart-tick.mp3", 0.5], chime: ["/mahjong-fx/s/heart-chime.mp3", 0.6], collide: ["/mahjong-fx/s/punch1.mp3", 0.4],
};
const audios = new Map<string, HTMLAudioElement>();
function playSfx(k: keyof typeof SFX) {
  try {
    const [src, vol] = SFX[k];
    if (!audios.has(src)) audios.set(src, new Audio(src));
    const a = audios.get(src)!.cloneNode() as HTMLAudioElement;
    a.volume = vol;
    void a.play().catch(() => {});
  } catch { /* 沒有音訊就算了 */ }
}
const playTile = () => playSfx("tile");

type Rect = { l: number; t: number; w: number; h: number; r: number };
/** 擲骰舞台要的金框、中央看板、看板骰子格 */
function useDiceAnchors(key: string) {
  const [a, setA] = useState<{ T: Rect; C: Rect; back: { x: number; y: number } | null } | null>(null);
  useLayoutEffect(() => {
    const rc = (e: Element | null): Rect | null => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, r: r.right }; };
    const m = () => {
      const T = rc(document.querySelector("[data-mj-table]")), C = rc(document.querySelector(".mj-cb")), d = rc(document.querySelector("[data-center-dice]"));
      if (T && C) setA({ T, C, back: d ? { x: d.l + d.w / 2, y: d.t + d.h / 2 } : null });
    };
    m();
    window.addEventListener("resize", m);
    return () => window.removeEventListener("resize", m);
  }, [key]);
  return a;
}

function Lab({ c, seat, dealer, flowers, deck, speed, at, dice, rm, again, fd }: Props) {
  const tl = useMemo(() => timelineOf(c.trace), [c]);
  const diceEnd = diceMs(dice);
  const total = diceEnd + tl.end;
  const [run, setRun] = useState(0);
  const [t, setT] = useState(at ?? 0);
  const [sound, setSound] = useState(false);
  const [panel, setPanel] = useState(false);
  const [reduced, setReduced] = useState(rm);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(rm || mq.matches);
  }, [rm]);

  // 時鐘：重播就從 0 開始；慢放＝時間乘倍率；at＝停在那一格
  useEffect(() => {
    if (at != null) { setT(at); return; }
    const start = performance.now();
    const w = window as unknown as { __mjOpening?: { run: number; start: number; speed: number; end: number } };
    w.__mjOpening = { run, start, speed, end: total };
    setT(0);
    let raf = requestAnimationFrame(function tick(now) {
      const v = Math.min(total, (now - start) * speed);
      setT(v);
      if (v < total) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [run, speed, at, total]);

  const rolling = t < diceEnd;
  const frame = dealFrame(c.trace, seat, t - diceEnd);
  const done = frame.phase === "done";
  const stageKey = `${frame.shown.join(",")}|${frame.wall}|${frame.plateFlowers.map((f) => f.length).join(",")}|${done}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在 stageKey 變了才換新物件，牌桌才不會每一格重畫
  const stage = useMemo<BoardStage>(() => ({ shown: frame.shown, wall: frame.wall, plateFlowers: frame.plateFlowers, done }), [stageKey]);
  const anchors = useDealAnchors(seat, stageKey);
  const da = useDiceAnchors(`${seat}|${dealer}`);

  // 音效（要先按過「重播」才有聲音，瀏覽器規定）：每落一疊、蓋牌、翻開各一聲落牌聲
  const prev = useRef({ landed: 0, phase: frame.phase });
  useEffect(() => {
    const landed = frame.shown.reduce((a, b) => a + b, 0);
    const p = prev.current;
    if (sound && !rolling && (landed > p.landed || (frame.phase !== p.phase && (frame.phase === "cover" || frame.phase === "open")))) playTile();
    prev.current = { landed, phase: frame.phase };
  });

  const q = (patch: Record<string, string | number | null>) => {
    const base: Record<string, string | number | null> = { seat, dealer, flowers, deck, speed: speed === 1 ? null : speed, dice: dice === "none" ? null : dice, again: again ? null : 0, rm: rm ? 1 : null };
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...base, ...patch })) if (v != null && !(k === "deck" && v === 0)) sp.set(k, String(v));
    return `?${sp.toString()}`;
  };
  const opt = (key: string, label: string, href: string, on: boolean) => (
    <Link key={key} href={href} replace scroll={false} className={on ? "on" : undefined}>{label}</Link>
  );

  const sfx = (k: SwapSound) => { if (sound) playSfx(k); };
  // 骰子相撞（深色三種）、骰規章蓋下去各一聲
  useEffect(() => {
    if (!sound || at != null || dice === "none") return;
    const ids = [window.setTimeout(() => playSfx(dice === "triple" || dice === "redtriple" ? "collide" : "tile"), 900 / speed),
      window.setTimeout(() => playSfx("chime"), 1450 / speed)];
    return () => ids.forEach((i) => window.clearTimeout(i));
  }, [run, sound, at, dice, speed]);

  // 看板骰型名：擲骰一開始就佔位（透明），大骰子落定（diceEnd）才展開；減少動態或停格在落定之後＝直接出現、不播展開
  const dkOn = dice !== "none" && t >= diceEnd;
  const cls = ["dz-lab", done ? "" : "dz-dealing", t < diceEnd - DICE_BACK_MS ? "dz-rolling" : "", rolling ? "dz-dicefly" : "",
    dkOn ? "dz-dk-on" : "", dkOn && (reduced || at != null) ? "dz-dk-now" : ""].filter(Boolean).join(" ");
  // 我是誰：莊家／第二家（莊家下家）／最後一家（莊家上家）
  const role = (d: number) => (d === seat ? "莊家" : (d + 1) % 4 === seat ? "第二家" : (d + 3) % 4 === seat ? "最後一家" : "第三家");
  return (
    <div className={cls} data-opening-lab data-run={run} data-dk={dice === "none" ? undefined : dice} onPointerDown={() => setSound(true)}>
      {!done && <style>{hideBacksCss(seat, frame.shown)}</style>}
      {done ? (
        <MjSwap key={run} hands={c.trace.hands} dealer={c.trace.dealerSeat} mySeat={seat} names={NAMES} again={again} speed={speed} seed={c.seed + run}
          sound={sfx} renderBoard={(b) => <Board c={c} seat={seat} stage={stage} view={b} fd={fd} />} />
      ) : <Board c={c} seat={seat} stage={stage} fd={fd} />}
      {!done && !rolling && anchors && (
        <MjDealAnim a={anchors} frame={frame} mySeat={seat} flowers={c.trace.flowers} pillMs={(tl.flowerEnd - tl.flowerStart) / speed} />
      )}
      {rolling && da && (
        <MjDiceRoll key={run} T={da.T} back={da.back} kind={dice} speed={speed} startAt={at ?? 0} paused={at != null} reduced={reduced} />
      )}
      <div style={S.bar} data-opening-ctl>
        <button type="button" style={S.btn} onClick={() => { setSound(true); setT(0); setRun((r) => r + 1); }} data-replay>↻ 重播</button>
        <button type="button" style={S.btn} onClick={() => setPanel((v) => !v)} aria-expanded={panel}>⚙</button>
      </div>
      {panel && (
        <div style={S.panel} className="dz-lab-panel">
          <style>{`.dz-lab-panel a{display:inline-block;padding:4px 9px;margin:2px;border-radius:8px;border:1px solid rgba(240,214,138,.5);color:#F0D68A;text-decoration:none;font-size:13px}.dz-lab-panel a.on{background:var(--btn-gold);color:var(--gold-ink)}.dz-lab-panel b{display:inline-block;width:3.2em;color:#C9A96E;font-size:12px}`}</style>
          <div><b>骰規</b>{(["none", "straight", "red", "triple", "redtriple"] as const).map((k) => opt(k, { none: "沒中", straight: "順子", red: "全紅", triple: "豹子", redtriple: "紅豹子" }[k], q({ dice: k === "none" ? null : k }), k === dice))}</div>
          <div><b>我是</b>{([["莊家", seat], ["第二家", (seat + 3) % 4], ["最後一家", (seat + 1) % 4]] as const).map(([n, d]) => opt(n, n, q({ dealer: d }), role(dealer) === n))}</div>
          <div><b>再換</b>{opt("a1", "莊家再換一次", q({ again: null }), again)}{opt("a0", "莊家不換", q({ again: 0 }), !again)}
            {opt("rm", "減少動態", q({ rm: rm ? null : 1 }), rm)}</div>
          <div><b>我坐</b>{NAMES.map((n, s) => opt(`s${s}`, n, q({ seat: s }), s === seat))}</div>
          <div><b>莊家</b>{NAMES.map((n, s) => opt(`d${s}`, n, q({ dealer: s }), s === dealer))}</div>
          <div><b>花</b>{(["many", "few", "none"] as const).map((m) => opt(m, { many: "花多", few: "花少", none: "沒花" }[m], q({ flowers: m, deck: 0 }), m === flowers))}
            {opt("deck", "換一副", q({ deck: deck + 1 }), false)}</div>
          <div><b>速度</b>{[1, 0.5, 0.25].map((v) => opt(`v${v}`, `${v}×`, q({ speed: v === 1 ? null : v }), v === speed))}</div>
        </div>
      )}
    </div>
  );
}

const S: Record<string, CSSProperties> = {
  bar: { position: "fixed", right: 6, top: 6, zIndex: 80, display: "flex", gap: 6 },
  btn: { height: 30, padding: "0 10px", borderRadius: 15, border: "1px solid rgba(240,214,138,.6)", background: "rgba(20,16,10,.85)", color: "#F0D68A", fontSize: 13, fontWeight: 700 },
  panel: { position: "fixed", right: 6, top: 42, zIndex: 80, padding: "8px 10px", borderRadius: 12, background: "rgba(20,16,10,.94)", border: "1px solid rgba(240,214,138,.5)", maxWidth: "calc(100vw - 12px)" },
};

type Props = { c: OpeningCase; seat: number; dealer: number; flowers: FlowerMode; deck: number; speed: number; at: number | null; dice: DiceKind; rm: boolean; again: boolean; fd: boolean };

export default function OpeningLab(p: Props) {
  return <MjFixedRatio><Lab {...p} /></MjFixedRatio>;
}
