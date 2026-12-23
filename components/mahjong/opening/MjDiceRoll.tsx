"use client";
// 擲骰（決策 336，小宜規格 v2 第 2 節）：所有效果放進舞台 .dz-stage（金框往內 2px、overflow: hidden），不會蓋到名牌和手牌。
// 元素照 diceScript 的劇本畫，掛上去後用 Web Animations 播（只動 transform／opacity）；speed＝慢放倍率，at＝停在第幾毫秒。
// 播完由呼叫端卸載。
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { Die } from "@/components/mahjong/MjBoardMobile";
import type { DiceKind } from "@/lib/mahjong/openingTimeline";
import { DICE_VALUES, DIE_STOPS, TAG, dieFaces, diceScript, type Kf } from "./diceScript";
import "./dice.css";

type Rect = { l: number; t: number; w: number; h: number };

function play(el: Element, frames: Kf[], total: number, speed: number, startAt: number, paused: boolean) {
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
  a.currentTime = startAt;
  if (paused) a.pause();
  return a;
}

export default function MjDiceRoll({ T, back, kind, speed, startAt, paused, reduced }: {
  T: Rect; // 金框
  back: { x: number; y: number } | null; // 中央看板骰子格中心（畫面座標）
  kind: DiceKind;
  speed: number;
  startAt: number; // 掛上去時已經播到第幾毫秒（停格、或晚掛上時對齊時間）
  paused: boolean;
  reduced: boolean;
}) {
  const W = T.w - 4, H = T.h - 4;
  const bx = back ? back.x - (T.l + 2) : W / 2, by = back ? back.y - (T.t + 2) : H / 2;
  const sc = diceScript(kind, W, H, { x: bx, y: by }, reduced);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const anims: (Animation | null)[] = [];
    const on = (sel: string, frames: Kf[]) => { const el = root.querySelector(sel); if (el) anims.push(play(el, frames, sc.total, speed, startAt, paused)); };
    for (const e of sc.els) on(`[data-k="${e.key}"]`, e.frames);
    for (const d of sc.dice) on(`[data-k="${d.key}"]`, d.frames);
    for (const c of sc.cubes) on(`[data-k="${c.key}"]`, c.frames);
    for (const s of sc.spans) on(`[data-k="${s.key}"]`, s.frames);
    on(`[data-k="row"]`, sc.row);
    // 減少動態：骰子不翻，先蓋一面空白，各自停住那一刻才露出點數
    root.querySelectorAll<HTMLElement>("[data-k^='blank']").forEach((b) => {
      const T = DIE_STOPS[Number(b.dataset.k!.slice(5))];
      anims.push(play(b, [{ at: 0, opacity: 1 }, { at: T - 1, opacity: 1 }, { at: T, opacity: 0 }, { at: sc.total, opacity: 0 }], sc.total, speed, startAt, paused));
    });
    return () => anims.forEach((a) => a?.cancel());
    // 劇本由 kind、尺寸決定；只在這些變了才重掛（同一次播放不重來）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, W, H, bx, by, speed, startAt, paused, reduced]);

  const vals = DICE_VALUES[kind];
  const abs = (x: number, y: number, w?: number, h?: number): CSSProperties => ({ position: "absolute", left: x, top: y, width: w, height: h });
  return (
    <div ref={ref} className={`dz-stage ${kind}`} style={{ left: T.l + 2, top: T.t + 2, width: W, height: H, background: "none" }} data-dz-stage data-dz-dice={kind}>
      {sc.els.map((e) => {
        const style = e.cls.startsWith("dz-veil") || e.cls === "dz-edge" ? undefined : abs(e.x, e.y, e.w, e.h);
        const [b0, b1] = (e.text ?? "").split("|");
        if (e.cls.startsWith("dz-badge")) return <div key={e.key} data-k={e.key} className={e.cls} style={style} data-dice-badge><b>{b0}</b><span>{b1}</span></div>;
        if (e.cls.startsWith("dz-stamp")) return <b key={e.key} data-k={e.key} className={e.cls} style={style}>{e.text}</b>;
        return <i key={e.key} data-k={e.key} className={e.cls} style={style} />;
      })}
      <div data-k="row" className={`dz-dicerow land ${kind}`} style={abs(W / 2, sc.dcy)} data-dice-row>
        {vals.map((v, i) => (
          <span key={i} data-k={`s${i}`}>
            <span data-k={`d${i}`} className="dz-die" style={{ display: "block" }}>
              <span className="dz-cube3d" data-die={i}>
                <span data-k={`c${i}`} className="dz-cube" data-faces={JSON.stringify(dieFaces(v))}>
                  {Object.entries(dieFaces(v)).map(([side, n]) => <i key={side} className={`f-${side}`}><Die value={n} size={44} /></i>)}
                </span>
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

/** 中央看板右上角的骰規小標：整局都在（骰規有中才有） */
export function DiceTag({ kind, C }: { kind: DiceKind; C: { r: number; t: number } }) {
  const t = TAG[kind];
  if (!t) return null;
  return (
    <span className={`dz-tag cb ${kind}`} style={{ left: C.r - 6, top: C.t - 5 }} data-cb-tag>
      {t[0] && <b>{t[0]}</b>}
      {t[1] && <i>{t[1]}</i>}
    </span>
  );
}
