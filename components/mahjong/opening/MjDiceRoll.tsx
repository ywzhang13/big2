"use client";
// 擲骰（決策 336，小宜規格 v2 第 2 節）：所有效果放進舞台 .dz-stage（金框往內 2px、overflow: hidden），不會蓋到名牌和手牌。
// 元素照 diceScript 的劇本畫，掛上去後用 Web Animations 播（只動 transform／opacity）；speed＝慢放倍率，at＝停在第幾毫秒。
// 播完由呼叫端卸載。
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { Die } from "@/components/mahjong/MjBoardMobile";
import type { DiceKind } from "@/lib/mahjong/openingTimeline";
import { DICE_VALUES, DIE_STOPS, dieFaces, diceScript, type Kf } from "./diceScript";
import { createDieGl, type DieGl } from "./diceGl";
import "./dice.css";

type Rect = { l: number; t: number; w: number; h: number };
/** 骰子的「芯」：六個圓角面拼起來，角和邊會缺一塊、露出底下的牌桌（老闆說的破圖）；裡面墊一顆小 1px 的方角實心，翻到哪個角度都補滿 */
const CORE = ["front", "back", "right", "left", "top", "bottom"] as const;

function play(el: Element, frames: Kf[], total: number, speed: number, startAt: number, paused: boolean, origin: number | null) {
  if (frames.length === 0) return null;
  const sorted = [...frames].sort((a, b) => a.at - b.at);
  const kfs: Keyframe[] = sorted.map((f) => {
    const k: Keyframe = { offset: Math.min(1, Math.max(0, f.at / total)) };
    if (f.opacity != null) k.opacity = f.opacity;
    if (f.transform != null) k.transform = f.transform;
    if (f.easing) k.easing = f.easing;
    return k;
  });
  const a = el.animate(kfs, { duration: total, fill: "both" });
  a.playbackRate = speed;
  // 起點對齊預覽頁的時鐘（和聲音同一個起點）：動畫第 0 毫秒＝origin 那一刻；沒給（停格）就從 startAt 開始
  if (origin != null && !paused) a.startTime = origin;
  else a.currentTime = startAt;
  if (paused) a.pause();
  return a;
}

export default function MjDiceRoll({ T, back, kind, speed, startAt, paused, origin = null, reduced, values }: {
  T: Rect; // 金框
  back: { x: number; y: number } | null; // 中央看板骰子格中心（畫面座標）
  kind: DiceKind;
  speed: number;
  startAt: number; // 掛上去時已經播到第幾毫秒（停格、或晚掛上時對齊時間）
  paused: boolean;
  /** 動畫第 0 毫秒在 performance.now 的哪一刻（document.timeline 同一個時間基準）；和聲音排程同一個起點 */
  origin?: number | null;
  reduced: boolean;
  /** 三顆骰子停下來的點數（真牌局＝伺服器的骰子）；沒給＝預覽用的示範點數 */
  values?: readonly [number, number, number];
}) {
  const W = T.w - 4, H = T.h - 4;
  const bx = back ? back.x - (T.l + 2) : W / 2, by = back ? back.y - (T.t + 2) : H / 2;
  const sc = diceScript(kind, W, H, { x: bx, y: by }, reduced);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const anims: (Animation | null)[] = [];
    const on = (sel: string, frames: Kf[]) => { const el = root.querySelector(sel); if (el) anims.push(play(el, frames, sc.total, speed, startAt, paused, origin)); };
    for (const e of sc.els) on(`[data-k="${e.key}"]`, e.frames);
    for (const d of sc.dice) on(`[data-k="${d.key}"]`, d.frames);
    for (const c of sc.cubes) on(`[data-k="${c.key}"]`, c.frames);
    for (const s of sc.spans) on(`[data-k="${s.key}"]`, s.frames);
    on(`[data-k="row"]`, sc.row);
    // 減少動態：骰子不翻，先蓋一面空白，各自停住那一刻才露出點數
    root.querySelectorAll<HTMLElement>("[data-k^='blank']").forEach((b) => {
      const T = DIE_STOPS[Number(b.dataset.k!.slice(5))];
      anims.push(play(b, [{ at: 0, opacity: 1 }, { at: T - 1, opacity: 1 }, { at: T, opacity: 0 }, { at: sc.total, opacity: 0 }], sc.total, speed, startAt, paused, origin));
    });
    return () => anims.forEach((a) => a?.cancel());
    // 劇本由 kind、尺寸決定；只在這些變了才重掛（同一次播放不重來）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, W, H, bx, by, speed, startAt, paused, origin, reduced]);

  // 圓角骰子（diceGl）：每一格讀 .dz-cube 當下的角度畫出整顆骰子；三顆都建得起來才把 CSS 六片藏起來（不支援 WebGL 就照舊用 CSS 立方體）
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const vals = values ?? DICE_VALUES[kind]; // 真牌局畫伺服器的點數
    const pairs: { gl: DieGl; cube: Element }[] = [];
    for (let i = 0; i < 3; i++) {
      const cv = root.querySelector<HTMLCanvasElement>(`canvas[data-gl-die="${i}"]`), cube = root.querySelector(`[data-k="c${i}"]`);
      const gl = cv && cube ? createDieGl(cv, dieFaces(vals[i])) : null;
      if (!gl || !cube) break;
      pairs.push({ gl, cube });
    }
    if (pairs.length < 3) { pairs.forEach((p) => p.gl.dispose()); return; }
    const draw = () => { for (const p of pairs) p.gl.draw(getComputedStyle(p.cube).transform); };
    draw();
    root.dataset.dzGl = "1";
    let raf = requestAnimationFrame(function loop() { draw(); raf = requestAnimationFrame(loop); });
    return () => { cancelAnimationFrame(raf); delete root.dataset.dzGl; pairs.forEach((p) => p.gl.dispose()); };
    // values 每次重新算陣列，用字串比對才不會每格重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, values?.join()]);

  const vals = values ?? DICE_VALUES[kind];
  const abs = (x: number, y: number, w?: number, h?: number): CSSProperties => ({ position: "absolute", left: x, top: y, width: w, height: h });
  return (
    <div ref={ref} className={`dz-stage ${kind}`} style={{ left: T.l + 2, top: T.t + 2, width: W, height: H, background: "none" }} data-dz-stage data-dz-dice={kind}>
      {sc.els.map((e) => {
        const style = e.cls.startsWith("dz-veil") || e.cls === "dz-edge" ? undefined : abs(e.x, e.y, e.w, e.h);
        // 決策 359：「×2」金字（骰型名不上舞台，只在中央看板）
        if (e.cls.startsWith("dz-reveal")) return (
          <div key={e.key} data-k={e.key} className={e.cls} style={{ ...style, ...(e.vars as CSSProperties) }} data-dice-reveal>
            {/* eslint-disable-next-line @next/next/no-img-element -- 素材已經壓好、先載過，不經過 next/image */}
            <img className="dz-x2" src={e.src} alt="×2" draggable={false} />
          </div>
        );
        // eslint-disable-next-line @next/next/no-img-element -- 素材已經壓好、先載過，不經過 next/image（要 WAAPI 直接動這一層）
        if (e.cls.startsWith("dz-art")) return <img key={e.key} data-k={e.key} className={e.cls} style={style} src={e.src} alt="" draggable={false} data-dz-art />;
        return <i key={e.key} data-k={e.key} className={e.cls} style={style} />;
      })}
      <div data-k="row" className={`dz-dicerow land ${kind}`} style={abs(W / 2, sc.dcy)} data-dice-row>
        {vals.map((v, i) => (
          <span key={i} data-k={`s${i}`}>
            <span data-k={`d${i}`} className="dz-die" style={{ display: "block" }}>
              <span className="dz-cube3d" data-die={i}>
                <span data-k={`c${i}`} className="dz-cube" data-faces={JSON.stringify(dieFaces(v))}>
                  {Object.entries(dieFaces(v)).map(([side, n]) => <i key={side} className={`f-${side}`}><Die value={n} size={44} /></i>)}
                  {CORE.map((side) => <b key={side} className={`f-${side}`} />)}
                </span>
                <canvas className="dz-gl" data-gl-die={i} aria-hidden />
              </span>
              {reduced && <i data-k={`blank${i}`} className="dz-blank" />}
              <i className="shadow" />
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
