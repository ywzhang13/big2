"use client";
// 麻將開局動畫：抓牌 → 補花 → 理牌（決策 334／336，小宜規格 v1 第 3 節）。
// 只吃「牌局紀錄（trace）＋現在第幾毫秒（frame）」，不抓資料、不管時鐘，之後接真牌局可以原樣掛上。
// 疊在真牌桌（MjBoardMobile）上面：座標量真牌桌的元素（中央看板、手牌每一格、三家牌背每一格、名牌），
// 844、667、1280（MjFixedRatio 放大）同一套算法。播完由呼叫端拿掉這個元件，不留任何動畫物件。
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import MjTile from "@/components/mahjong/MjTile";
import type { Tile } from "@/lib/mahjong/tiles";
import type { DealFrame, FlyStack } from "./dealFrame";
import "./opening.css";

type Rc = { l: number; t: number; w: number; h: number; cx: number; cy: number; r: number; b: number };
export type DealAnchors = { C: Rc; hand: Rc[]; backs: Rc[][]; plate: (Rc | null)[]; meL: Rc | null; topRowR: number };

const rc = (e: Element | null | undefined): Rc | null => {
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { l: r.left, t: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.right, b: r.bottom };
};
const all = (sel: string) => [...document.querySelectorAll(sel)].map((e) => rc(e)!);

/** 量真牌桌；stageKey 變了（名牌旁多了花、版面可能動）就重量 */
export function useDealAnchors(mySeat: number, stageKey: string): DealAnchors | null {
  const [a, setA] = useState<DealAnchors | null>(null);
  useLayoutEffect(() => {
    const m = () => {
      const C = rc(document.querySelector(".mj-cb"));
      if (!C) return;
      const hand = all("[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div");
      const backs: Rc[][] = [0, 1, 2, 3].map((seat) => {
        const rel = (seat - mySeat + 4) % 4;
        if (rel === 1) return all(".mjm-side.right .mjm-sidehand .cell");
        if (rel === 3) return all(".mjm-side.left .mjm-sidehand .cell");
        if (rel === 2) return all(".mjm-topbacks > *");
        return [];
      });
      const plate = [0, 1, 2, 3].map((s) => rc(document.querySelector(`[data-fx-seat="${s}"]`)));
      const row = document.querySelector(".mjm-top");
      const topRowR = row ? Math.max(...[...row.children].map((c) => c.getBoundingClientRect().right)) : 0;
      setA({ C, hand, backs, plate, meL: rc(document.querySelector(".mjm-me-l")), topRowR });
    };
    m();
    window.addEventListener("resize", m);
    return () => window.removeEventListener("resize", m);
  }, [mySeat, stageKey]);
  return a;
}

/** 規格的 cubic-bezier(.2,.8,.3,1)：給 0..1 的時間比例，回傳位置比例 */
function easeOut(p: number): number {
  const [x1, y1, x2, y2] = [0.2, 0.8, 0.3, 1];
  const bx = (s: number) => 3 * x1 * s * (1 - s) ** 2 + 3 * x2 * s * s * (1 - s) + s ** 3;
  const by = (s: number) => 3 * y1 * s * (1 - s) ** 2 + 3 * y2 * s * s * (1 - s) + s ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (bx(mid) < p) lo = mid; else hi = mid; }
  return by((lo + hi) / 2);
}

const BACK: Tile = { id: -1, suit: "m", rank: 1, display: "" };
const at = (x: number, y: number, extra?: CSSProperties): CSSProperties => ({ left: x, top: y, ...extra });
const mid = (rs: Rc[]) => (rs.length ? { x: rs.reduce((n, r) => n + r.cx, 0) / rs.length, y: rs.reduce((n, r) => n + r.cy, 0) / rs.length } : null);

function Stack({ a, s, mySeat }: { a: DealAnchors; s: FlyStack; mySeat: number }) {
  const rel = (s.to - mySeat + 4) % 4;
  const cells = (rel === 0 ? a.hand : a.backs[s.to]).slice(s.slot0, s.slot0 + s.n);
  const dst = mid(cells);
  if (!dst) return null;
  const pos = (p: number) => { const k = easeOut(Math.max(0, p)); return { x: a.C.cx + (dst.x - a.C.cx) * k, y: a.C.cy + (dst.y - a.C.cy) * k, k }; };
  const cls = `dz-fly${rel === 1 || rel === 3 ? " v" : ""}`;
  const scale = (k: number) => String(rel === 0 ? 0.7 + 0.5 * k : 0.9 - 0.3 * k);
  const backs = Array.from({ length: s.n }, (_, j) => <MjTile key={j} tile={BACK} width={22} height={30} faceDown />);
  const ghosts = [0.16, 0.08].map((dp, i) => {
    const g = pos(s.p - dp);
    return s.p - dp > 0 ? <div key={i} className={cls} style={at(g.x, g.y, { scale: scale(g.k), opacity: i ? 0.4 : 0.18 })}>{backs}</div> : null;
  });
  const c = pos(s.p);
  return (
    <>
      {ghosts}
      <div className={cls} style={at(c.x, c.y, { scale: scale(c.k) })} data-dz-stack={s.key}>{backs}</div>
    </>
  );
}

/** 別家補花膠囊：沿用牌桌補花膠囊的樣式（.mjm-flowerfx），位置規則同 MjFlowerFx；長度＝整段補花（照慢放倍率） */
function Pill({ a, seat, mySeat, tiles, durMs }: { a: DealAnchors; seat: number; mySeat: number; tiles: Tile[]; durMs: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current, p = a.plate[seat];
    if (!el || !p) return;
    const w = el.offsetWidth, h = el.offsetHeight, rel = (seat - mySeat + 4) % 4;
    let x = rel === 3 ? p.r + 8 + w / 2 : rel === 1 ? p.l - 8 - w / 2 : a.topRowR + 8 + w / 2, y = p.cy;
    if (rel === 2 && x + w / 2 > window.innerWidth - 4) { x = p.cx; y = p.b + 8 + h / 2; }
    x = Math.min(Math.max(x, w / 2 + 4), window.innerWidth - w / 2 - 4);
    y = Math.min(Math.max(y, h / 2 + 4), window.innerHeight - h / 2 - 4);
    el.style.setProperty("--ffx-x", `${x}px`);
    el.style.setProperty("--ffx-y", `${y}px`);
  }, [a, seat, mySeat]);
  const k = durMs / 1000;
  return (
    <div ref={ref} className="mjm-flowerfx" style={{ "--ffx-delay": "0s", "--ffx-dur": `${k}s` } as CSSProperties} data-flower-fx-seat={seat} aria-hidden>
      <span className="tiles">
        {tiles.slice(0, 3).map((t, i) => (
          <span key={t.id} className="ffx-tile" style={{ "--ffx-tile-delay": `${(i * 0.08 * k).toFixed(3)}s` } as CSSProperties}>
            <MjTile tile={t} width={18} height={24} />
          </span>
        ))}
        {tiles.length > 3 && <span className="more ffx-tile">+{tiles.length - 3}</span>}
      </span>
      <span className="lb">補花</span>
    </div>
  );
}

export default function MjDealAnim({ a, frame, mySeat, flowers, pillMs }: {
  a: DealAnchors;
  frame: DealFrame;
  mySeat: number;
  /** 每家這一局補到的花（別家膠囊用） */
  flowers: Tile[][];
  /** 別家膠囊播多久（實際毫秒，已乘慢放） */
  pillMs: number;
}) {
  const fl = (dst: { x: number; y: number }, src: { x: number; y: number }, p: number) => {
    const k = easeOut(p);
    return { x: src.x + (dst.x - src.x) * k, y: src.y + (dst.y - src.y) * k };
  };
  return (
    <div className="dz-ov" data-dz-ov data-dz-phase={frame.phase} data-dz-shown={frame.shown.join(",")}>
      {frame.slots.map((s, i) => {
        const r = a.hand[i];
        if (!r || s.hidden) return null;
        return (
          <div key={i} className={`dz-ht${s.glow ? " glow" : ""}${s.mark ? " mark" : ""}`} data-dz-slot={i} data-dz-back={s.back ? 1 : 0}
            style={at(r.l, r.t - s.lift, { width: r.w, height: r.h, transform: s.flip ? `perspective(400px) rotateY(${(s.flip * 90).toFixed(1)}deg)` : undefined })}>
            <MjTile tile={s.tile} width={r.w} height={r.h} faceDown={s.back} />
            {s.glow && s.lift >= 14 && <span className="mj-flower-label">補花</span>}
          </div>
        );
      })}
      {frame.stacks.map((s) => <Stack key={s.key} a={a} s={s} mySeat={mySeat} />)}
      {frame.flowerFly.map((f) => {
        const r = a.hand[f.slot];
        if (!r) return null;
        const slot = { x: r.cx, y: r.cy };
        const tag = a.meL ? { x: a.meL.r - 16, y: a.meL.cy } : slot;
        const c = f.dir === "out" ? fl(tag, slot, f.p) : fl(slot, { x: a.C.cx, y: a.C.cy }, f.p);
        const sc = f.dir === "out" ? 1 - 0.55 * f.p : 0.6 + 0.4 * f.p;
        return (
          <div key={f.key} className="dz-ff" style={at(c.x, c.y, { scale: String(sc) })} data-dz-ff={f.dir}>
            <MjTile tile={f.tile} width={r.w} height={r.h} />
          </div>
        );
      })}
      {frame.pill && flowers.map((tiles, seat) => (seat !== mySeat && tiles.length > 0
        ? <Pill key={seat} a={a} seat={seat} mySeat={mySeat} tiles={tiles} durMs={pillMs} /> : null))}
    </div>
  );
}
