"use client";
// 撿紅點特效演出（小宜〈特效素材和動畫規格〉assets-ready/fx/README.md §3～§5，老闆素材 2026-12-09）：
//   吃 A 三級（0.9 秒，三張一樣大、只放圖，決策 53）、雙紅五（1.4 秒，只放無字版圖，決策 58）、通殺／拚零分漫畫（3.6 秒現有版，分鏡重做是下一張卡）。
//   畫在 844×390 的舞台裡，全部 pointer-events: none；只有漫畫演出字樣落地後（1300）點一下跳到淡出。
//   圖手機用 .m、寬螢幕用 .d（照十三支 th-fx-* 的分法）；時長表 FX_MS 給 PrPlay 排節奏、測試用。
import { useEffect, useState } from "react";

export type FxKind = "a-red" | "a-spade" | "a-club" | "red5" | "tongsha" | "zero";
export const FX_MS: Record<FxKind, number> = { "a-red": 900, "a-spade": 900, "a-club": 900, red5: 1400, tongsha: 3600, zero: 3600 };
const IMG: Record<FxKind, string> = {
  "a-red": "pr-fx-a-red.v1", "a-spade": "pr-fx-a-spade.v1", "a-club": "pr-fx-a-club.v1", red5: "pr-fx-red5.v2", tongsha: "pr-fx-tongsha.v1", zero: "pr-fx-zero.v1",
};
const big = () => typeof window !== "undefined" && window.matchMedia?.("(min-width: 1100px)").matches;
export const fxSrc = (k: FxKind, desk = false) => `/tiles/pickred/fx/${IMG[k]}.${desk ? "d" : "m"}.webp`;
/** 進牌桌先載三張 A 和雙紅五；漫畫兩張等這一局快打完再載（README §2） */
export const FX_EARLY: FxKind[] = ["a-red", "a-spade", "a-club", "red5"];
export const FX_LATE: FxKind[] = ["tongsha", "zero"];
export function preloadFx(kinds: FxKind[]): void {
  if (typeof window === "undefined") return;
  for (const k of kinds) { const im = new Image(); im.decoding = "async"; im.src = fxSrc(k, big()); }
}
const COIN = "/mahjong-fx/cash-coin.webp";

/** 漫畫的金幣雨：位置照序號算（不用亂數，畫面每次一樣） */
const rain = (n: number) => Array.from({ length: n }, (_, i) => {
  const left = i % 2 ? 20 + ((i * 53) % 90) : 734 + ((i * 29) % 90); // 落在漫畫格外面的左右兩側
  return { left, s: 14 + ((i * 5) % 9), delay: 600 + i * 90 };
});

export default function PrFx({ kind, onSkip }: { kind: FxKind; onSkip?: () => void }) {
  const desk = big();
  const src = fxSrc(kind, desk);
  if (kind === "a-red" || kind === "a-spade" || kind === "a-club" || kind === "red5") {
    return (
      <div className={`pr-fx ${kind === "red5" ? "pr-fx5" : "pr-fxa"}`} data-pr-fx={kind} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={kind === "red5" ? "pr-fx5-img" : "pr-fxa-img"} src={src} alt="" draggable={false} />
      </div>
    );
  }
  return <Comic kind={kind} src={src} onSkip={onSkip} />;
}

/** 通殺、拚零分：壓暗 → 漫畫格砸進來（白閃）→ 舞台晃 → 金幣雨 →（字樣圖到了才有）蓋章 → 停留 → 淡出（README §5） */
function Comic({ kind, src, onSkip }: { kind: "tongsha" | "zero"; src: string; onSkip?: () => void }) {
  const [skippable, setSkippable] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSkippable(true), 1300); return () => clearTimeout(t); }, []);
  return (
    <div className={`pr-fx pr-fxc is-${kind}`} data-pr-fx={kind} onClick={skippable ? onSkip : undefined} style={{ pointerEvents: skippable ? "auto" : "none" }}>
      <div className="pr-fxc-dim" />
      <div className="pr-fxc-panel">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" draggable={false} />
        <div className="pr-fxc-flash" />
      </div>
      {rain(kind === "tongsha" ? 14 : 6).map((c, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={i} className="pr-fxc-coin" src={COIN} alt="" draggable={false} style={{ left: c.left, width: c.s, height: c.s, animationDelay: `${c.delay}ms` }} />
      ))}
      {/* 字樣圖（pr-fx-tongsha-word／pr-fx-zero-word）還沒到：先不放字，不用系統字頂（README §5） */}
    </div>
  );
}
