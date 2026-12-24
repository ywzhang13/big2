"use client";
// 真牌局的開局動畫（決策 334／350，玩家本人視角）：擲骰（MjDiceRoll）→ 抓牌／補花／理牌（MjDealAnim），元件和預覽站同一套。
// 做法照預覽頁 OpeningLab：牌桌一開始就放「理好的牌」佔好位置，動畫期間把真手牌、還沒抓到的牌背藏起來，由疊層重畫；
// 播完（useMahjong 清掉 opening）拿掉疊層就是真牌桌。牌桌由呼叫端的 board() 畫：stage＝動畫中這一刻的看板張數、名牌旁的花（沒在播＝null）。
// 外層 div 用 display: contents（不影響牌桌版面），只用來掛 dz- 的 class，讓 dice.css／opening.css 的規則套得到牌桌。
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Tile } from "@/lib/mahjong/tiles";
import { DICE_BACK_MS, diceMs, type DiceKind } from "@/lib/mahjong/openingTimeline";
import MjDealAnim, { useDealAnchors } from "./MjDealAnim";
import MjDiceRoll from "./MjDiceRoll";
import { dealFrame, dealSfxCues, timelineOf } from "./dealFrame";
import { diceArtSrcs, diceSfxCues } from "./diceScript";
import { loadOpeningSfx, openingSfxSrcs, playOpeningSfx, sfxLeadMs } from "./openingSfx";
import type { MjOpening } from "./realDeal";

export type OpeningBoardStage = { shown: number[]; wall: number; plateFlowers: Tile[][] };

/** 聲音晚了多少以內照播（排程隔了一次重畫，第 0 毫秒的滾動聲一定已經過去一點點；同預覽頁） */
const LATE_OK = 120;
const keepImgs: HTMLImageElement[] = [];
let preloaded = false;
/** 牌桌一掛上就解碼開局音效、骰規有開再解碼豹子類的圖（爆光、金粉、×2）；檔案在大廳、等人畫面已經先下載（./preload.ts），這裡直接拿快取。同一頁只做一次 */
function usePreloadOpening(art: boolean) {
  useEffect(() => {
    if (!preloaded) { preloaded = true; for (const src of openingSfxSrcs()) void loadOpeningSfx(src); }
  }, []);
  useEffect(() => {
    if (!art) return;
    for (const src of [...diceArtSrcs("triple"), ...diceArtSrcs("redtriple")]) {
      if (keepImgs.some((i) => i.src.endsWith(src))) continue;
      const i = new Image();
      i.src = src;
      keepImgs.push(i);
      void i.decode().catch(() => {});
    }
  }, [art]);
}

type Rect = { l: number; t: number; w: number; h: number };
/** 擲骰舞台要的金框、看板骰子格（同預覽頁） */
function useDiceAnchors(key: string) {
  const [a, setA] = useState<{ T: Rect; back: { x: number; y: number } | null } | null>(null);
  useLayoutEffect(() => {
    const rc = (e: Element | null): Rect | null => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; };
    const m = () => {
      const T = rc(document.querySelector("[data-mj-table]")), d = rc(document.querySelector("[data-center-dice]"));
      if (T) setA({ T, back: d ? { x: d.l + d.w / 2, y: d.t + d.h / 2 } : null });
    };
    m();
    window.addEventListener("resize", m);
    return () => window.removeEventListener("resize", m);
  }, [key]);
  return a;
}

/**
 * 疊層的座標都是量 getBoundingClientRect 來的（畫面座標）。牌桌外層如果有 transform（例如觀戰頁 .spx-stage），裡面的 position: fixed
 * 會以那一層為原點，不是畫面左上角：先用一個 fixed 0,0 的小點量出原點，整層平移回去（本人牌桌原點就是 0,0，平移 0）
 */
export function ViewportLayer({ children, poll = false }: { children: ReactNode; poll?: boolean }) {
  const probe = useRef<HTMLElement>(null);
  const [o, setO] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const m = () => { const r = probe.current?.getBoundingClientRect(); if (r) setO((p) => (p.x === r.left && p.y === r.top ? p : { x: r.left, y: r.top })); };
    m();
    window.addEventListener("resize", m);
    // poll（換牌畫面用）：原點也每 250ms 重量（同 useSwapAnchors poll）；開局動畫不開，照舊只在掛載、resize 量
    const id = poll ? window.setInterval(m, 250) : 0;
    return () => { window.removeEventListener("resize", m); if (id) window.clearInterval(id); };
  }, [poll]);
  return (
    <>
      <i ref={probe} aria-hidden style={{ position: "fixed", left: 0, top: 0, width: 0, height: 0, pointerEvents: "none" }} />
      <div data-dz-layer style={{ position: "fixed", left: 0, top: 0, width: 0, height: 0, zIndex: 40, pointerEvents: "none", transform: `translate(${-o.x}px, ${-o.y}px)` }}>{children}</div>
    </>
  );
}

/** 牌桌只在 stage 換了（抓到幾張、剩幾張、名牌旁的花變了）或呼叫端重畫時才重畫；動畫每一格只重畫疊層 */
const Board = memo(function Board({ stage, board }: { stage: OpeningBoardStage | null; board: (s: OpeningBoardStage | null) => ReactNode }) {
  return <>{board(stage)}</>;
});

/** 還沒抓到的牌背藏起來（visibility: hidden 佔位，版面不跳；同預覽頁） */
function hideBacksCss(seat: number, shown: number[]): string {
  return [1, 2, 3].map((rel) => {
    const s = (seat + rel) % 4, k = shown[s] + 1;
    const sel = rel === 2 ? `.mjm-topbacks > :nth-child(n+${k})` : `.mjm-side.${rel === 1 ? "right" : "left"} .mjm-sidehand .cell:nth-child(n+${k})`;
    return `${sel} { visibility: hidden; }`;
  }).join("\n");
}

/**
 * opening：useMahjong 的 state.opening（沒在播＝null）；dk：這一局的骰型（骰規沒開＝none），播完後看板骰子旁的骰型名照樣留著（決策 340）。
 * art：骰規有開（先載豹子類的圖）。播與不播都是同一層外框＋同一個牌桌，開始、結束時牌桌不會重新掛載。
 */
export default function MjOpeningStage({ opening, mySeat, dk, art, board }: {
  opening: MjOpening | null;
  mySeat: number;
  dk: DiceKind;
  art: boolean;
  board: (stage: OpeningBoardStage | null) => ReactNode;
}) {
  usePreloadOpening(art);
  // 動畫播完就回一般牌桌（伺服器期限比動畫晚時 opening 還在，只剩擋打牌，見 realDeal openingActive）
  const [ended, setEnded] = useState<number | null>(null);
  const op = opening && mySeat >= 0 && ended !== opening.key ? opening : null;
  useEffect(() => {
    if (!opening) return;
    const id = window.setTimeout(() => setEnded(opening.key), Math.max(0, opening.origin + opening.total - performance.now()));
    return () => window.clearTimeout(id);
  }, [opening]);
  const fired = useRef(new Set<string>()); // 校準後（補花段加長）會重新排聲音：已經響過的不再響
  const [clock, setClock] = useState<{ key: number; t: number } | null>(null);
  useEffect(() => {
    if (!op) return;
    let raf = requestAnimationFrame(function tick(now) {
      const v = Math.min(op.total, Math.max(0, now - op.origin));
      setClock({ key: op.key, t: v });
      if (v < op.total) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [op]);
  const diceEnd = op ? diceMs(op.kind) : 0;
  // 聲音：擲骰照骰子劇本、抓牌和理牌照 dealSfxCues，全部從同一個起點排好（同預覽頁）；已經過去的不補播
  useEffect(() => {
    if (!op) return;
    const cues = [...diceSfxCues(op.kind), ...dealSfxCues(op.trace).map((q) => ({ at: diceMs(op.kind) + q.at, k: q.k }))];
    const now = performance.now();
    const ids = cues.flatMap((q) => {
      const fire = op.origin + q.at - sfxLeadMs(q.k);
      const id = `${op.key}|${q.k}|${q.at}`;
      if (fired.current.has(id) || fire < now - LATE_OK) return [];
      return [window.setTimeout(() => { fired.current.add(id); void playOpeningSfx(q.k); }, Math.max(0, fire - now))];
    });
    return () => ids.forEach((i) => window.clearTimeout(i));
  }, [op]);
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);

  // 第一格（時鐘還沒跑）當作第 0 毫秒：牌、牌背一開始就藏好，不會先閃一下理好的牌
  const t = op ? (clock?.key === op.key ? clock.t : Math.max(0, performance.now() - op.origin)) : 0;
  const rolling = !!op && t < diceEnd;
  const frame = op ? dealFrame(op.trace, mySeat, t - diceEnd) : null;
  const stageKey = frame ? `${op!.key}|${frame.shown.join(",")}|${frame.wall}|${frame.plateFlowers.map((f) => f.length).join(",")}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在 stageKey 變了才換新物件，牌桌才不會每一格重畫
  const stage = useMemo<OpeningBoardStage | null>(() => (frame ? { shown: frame.shown, wall: frame.wall, plateFlowers: frame.plateFlowers } : null), [stageKey]);
  const anchors = useDealAnchors(mySeat, stageKey);
  const da = useDiceAnchors(op ? `${op.key}|${mySeat}` : "");
  // 看板骰型名：擲骰一開始就佔位（透明），大骰子落定才展開（同預覽頁）；沒在播＝直接顯示
  const dkOn = dk !== "none" && (!op || t >= diceEnd);
  const cls = [dk !== "none" || op ? "dz-lab" : "", op ? "dz-dealing" : "", op && t < diceEnd - DICE_BACK_MS ? "dz-rolling" : "", rolling ? "dz-dicefly" : "",
    dkOn ? "dz-dk-on" : "", dkOn && (reduced || !op) ? "dz-dk-now" : ""].filter(Boolean).join(" ");
  return (
    <div className={cls || undefined} style={{ display: "contents" }} data-dk={dk === "none" ? undefined : dk}
      data-mj-opening={frame ? (rolling ? "dice" : frame.phase) : undefined}>
      {frame && <style>{hideBacksCss(mySeat, frame.shown)}</style>}
      <Board stage={stage} board={board} />
      {op && frame && (
        <ViewportLayer>
          {!rolling && anchors && (
            <MjDealAnim a={anchors} frame={frame} mySeat={mySeat} flowers={op.trace.flowers} pillMs={timelineOf(op.trace).flowerEnd - timelineOf(op.trace).flowerStart} />
          )}
          {rolling && da && (
            <MjDiceRoll key={op.key} T={da.T} back={da.back} kind={op.kind} values={op.values} speed={1} startAt={0} paused={false} origin={op.origin} reduced={reduced} />
          )}
        </ViewportLayer>
      )}
    </div>
  );
}
