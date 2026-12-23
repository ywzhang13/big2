"use client";
// 麻將開局動畫預覽本體（只在預覽站）：真牌桌 MjBoardMobile（牌、名牌、字體都是正式站那一套）＋開局動畫疊層。
// 牌桌一開始就放「理好的牌」佔好位置（不會跳），動畫期間把真手牌、還沒抓到的牌背藏起來，由疊層重畫；播完拿掉疊層就是真牌桌。
import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import MjBoardMobile from "@/components/mahjong/MjBoardMobile";
import MjFixedRatio from "@/components/mahjong/MjFixedRatio";
import MjDealAnim, { useDealAnchors } from "@/components/mahjong/opening/MjDealAnim";
import { dealFrame, timelineOf } from "@/components/mahjong/opening/dealFrame";
import type { MjPlayer } from "@/hooks/useMahjong";
import type { Tile } from "@/lib/mahjong/tiles";
import { NAMES, type FlowerMode, type OpeningCase } from "./cases";

const noop = () => {};

type BoardStage = { shown: number[]; wall: number; plateFlowers: Tile[][]; done: boolean };

/** 牌桌只在「抓到幾張、剩幾張、名牌旁的花」變了才重畫（動畫每一格只重畫疊層） */
const Board = memo(function Board({ c, seat, stage }: { c: OpeningCase; seat: number; stage: BoardStage }) {
  const { trace } = c;
  const players: MjPlayer[] = [0, 1, 2, 3].map((s) => ({
    id: `p${s}`, name: NAMES[s], seat: s, tileCount: trace.hands[s].length, flowers: stage.plateFlowers[s], discards: [], revealed: [],
    isDealer: s === trace.dealerSeat, avatarUrl: null,
  }));
  const meDealer = seat === trace.dealerSeat;
  return (
    <MjBoardMobile players={players} mySeat={seat} myHand={trace.hands[seat]} currentTurn={trace.dealerSeat} dealerSeat={trace.dealerSeat}
      lastDiscard={null} focusDiscard={null} availableActions={[]} pendingAddKong={null} robKong={false} pendingFlowerRob={null} robFlower={false}
      tingSeats={[]} eyeSeats={[]} eyeOptions={[]} eyeWithTing={false} opponentHands={null} declareFx={[]} wallRemaining={stage.wall}
      hasDrawn={meDealer} needsDraw={false} needsDiscard={meDealer && stage.done} isMyTurn={meDealer} playerName={NAMES[seat]}
      drawnTileId={meDealer ? trace.drawnTileId : null} drawnSeat={null} slowDraw={null} actionNotice={null}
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

let tileAudio: HTMLAudioElement | null = null;
function playTile() {
  try {
    tileAudio ??= new Audio("/mahjong-fx/s/tile.mp3");
    const a = tileAudio.cloneNode() as HTMLAudioElement;
    a.volume = 0.6;
    void a.play().catch(() => {});
  } catch { /* 沒有音訊就算了 */ }
}

function Lab({ c, seat, dealer, flowers, deck, speed, at }: Props) {
  const tl = useMemo(() => timelineOf(c.trace), [c]);
  const [run, setRun] = useState(0);
  const [t, setT] = useState(at ?? 0);
  const [sound, setSound] = useState(false);
  const [panel, setPanel] = useState(false);

  // 時鐘：重播就從 0 開始；慢放＝時間乘倍率；at＝停在那一格
  useEffect(() => {
    if (at != null) { setT(at); return; }
    const start = performance.now();
    const w = window as unknown as { __mjOpening?: { run: number; start: number; speed: number; end: number } };
    w.__mjOpening = { run, start, speed, end: tl.end };
    let raf = requestAnimationFrame(function tick(now) {
      const v = Math.min(tl.end, (now - start) * speed);
      setT(v);
      if (v < tl.end) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [run, speed, at, tl.end]);

  const frame = dealFrame(c.trace, seat, t);
  const done = frame.phase === "done";
  const stageKey = `${frame.shown.join(",")}|${frame.wall}|${frame.plateFlowers.map((f) => f.length).join(",")}|${done}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在 stageKey 變了才換新物件，牌桌才不會每一格重畫
  const stage = useMemo<BoardStage>(() => ({ shown: frame.shown, wall: frame.wall, plateFlowers: frame.plateFlowers, done }), [stageKey]);
  const anchors = useDealAnchors(seat, stageKey);

  // 音效（要先按過「重播」才有聲音，瀏覽器規定）：每落一疊、蓋牌、翻開各一聲落牌聲
  const prev = useRef({ landed: 0, phase: frame.phase });
  useEffect(() => {
    const landed = frame.shown.reduce((a, b) => a + b, 0);
    const p = prev.current;
    if (sound && (landed > p.landed || (frame.phase !== p.phase && (frame.phase === "cover" || frame.phase === "open")))) playTile();
    prev.current = { landed, phase: frame.phase };
  });

  const q = (patch: Record<string, string | number | null>) => {
    const base: Record<string, string | number | null> = { seat, dealer, flowers, deck, speed: speed === 1 ? null : speed };
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...base, ...patch })) if (v != null && !(k === "deck" && v === 0)) sp.set(k, String(v));
    return `?${sp.toString()}`;
  };
  const opt = (key: string, label: string, href: string, on: boolean) => (
    <Link key={key} href={href} replace scroll={false} className={on ? "on" : undefined}>{label}</Link>
  );

  return (
    <div className={done ? undefined : "dz-dealing"} data-opening-lab data-run={run}>
      {!done && <style>{hideBacksCss(seat, frame.shown)}</style>}
      <Board c={c} seat={seat} stage={stage} />
      {!done && anchors && (
        <MjDealAnim a={anchors} frame={frame} mySeat={seat} flowers={c.trace.flowers} pillMs={(tl.flowerEnd - tl.flowerStart) / speed} />
      )}
      <div style={S.bar} data-opening-ctl>
        <button type="button" style={S.btn} onClick={() => { setSound(true); setRun((r) => r + 1); }} data-replay>↻ 重播</button>
        <button type="button" style={S.btn} onClick={() => setPanel((v) => !v)} aria-expanded={panel}>⚙</button>
      </div>
      {panel && (
        <div style={S.panel} className="dz-lab-panel">
          <style>{`.dz-lab-panel a{display:inline-block;padding:4px 9px;margin:2px;border-radius:8px;border:1px solid rgba(240,214,138,.5);color:#F0D68A;text-decoration:none;font-size:13px}.dz-lab-panel a.on{background:var(--btn-gold);color:var(--gold-ink)}.dz-lab-panel b{display:inline-block;width:3.2em;color:#C9A96E;font-size:12px}`}</style>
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

type Props = { c: OpeningCase; seat: number; dealer: number; flowers: FlowerMode; deck: number; speed: number; at: number | null };

export default function OpeningLab(p: Props) {
  return <MjFixedRatio><Lab {...p} /></MjFixedRatio>;
}
