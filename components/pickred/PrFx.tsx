"use client";
// 撿紅點特效演出（小宜〈特效素材和動畫規格〉assets-ready/fx/README.md §3～§5，老闆素材 2026-12-09）：
//   吃 A 三級（0.9 秒，三張一樣大、只放圖，決策 53）、雙紅五（1.4 秒，只放無字版圖，決策 58）：畫在 844×390 的舞台裡，pointer-events: none。
//   通殺／拚零分（第二版分鏡 §5，決策 51）：5 秒、五個鏡頭——①牌桌上三家金幣飛向贏家＋集氣光（舞台座標，量名牌位置）
//   ②閃光換景、贏家特寫砸入 ③三家反應格依序砸入 ④第二次閃光切全景＋晃 ⑤聚光、字樣砸下、贏家名字和分數 → 淡出。
//   ②～⑤是蓋滿畫面的一層（portal 到 body：舞台有 transform，裡面的 position: fixed 會跟著舞台走）；字樣落地（2970）後點一下跳到淡出。
//   圖手機用 .m、寬螢幕用 .d（照十三支 th-fx-* 的分法）；時長表 FX_MS 給 PrPlay 排節奏、測試用。
import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { FINALE_WORD_AT } from "./sfx";

export type FxKind = "a-red" | "a-spade" | "a-club" | "red5" | "tongsha" | "zero";
/** 通殺、拚零分：5 秒；系統開「減少動態效果」時 2 秒簡化版（README §5-2） */
export const FINALE_MS = 5000, FINALE_MS_RM = 2000;
export const FX_MS: Record<FxKind, number> = { "a-red": 900, "a-spade": 900, "a-club": 900, red5: 1400, tongsha: FINALE_MS, zero: FINALE_MS };
const IMG: Record<FxKind, string> = {
  "a-red": "pr-fx-a-red.v1", "a-spade": "pr-fx-a-spade.v1", "a-club": "pr-fx-a-club.v1", red5: "pr-fx-red5.v2", tongsha: "pr-fx-tongsha.v1", zero: "pr-fx-zero.v1",
};
const big = () => typeof window !== "undefined" && window.matchMedia?.("(min-width: 1100px)").matches;
const md = (desk: boolean) => (desk ? "d" : "m");
export const fxSrc = (k: FxKind, desk = false) => `/tiles/pickred/fx/${IMG[k]}.${md(desk)}.webp`;
/** 通殺、拚零分第二版的分鏡圖：特寫、三家反應格、字樣（全景就是 fxSrc） */
export type FinalePart = "hero" | "cut1" | "cut2" | "cut3" | "word";
export const FINALE_PARTS: FinalePart[] = ["hero", "cut1", "cut2", "cut3", "word"];
/** 特寫、三家反應格換老闆 12-09 補的 v2（決策 78，fx-v2/README §1：尺寸和 v1 一樣，只換檔名）；字樣沒有新圖，照用 v1 */
const PART_V: Record<FinalePart, "v1" | "v2"> = { hero: "v2", cut1: "v2", cut2: "v2", cut3: "v2", word: "v1" };
export const finaleSrc = (k: "tongsha" | "zero", part: FinalePart, desk = false) => `/tiles/pickred/fx/pr-fx-${k}-${part}.${PART_V[part]}.${md(desk)}.webp`;
const TH = (name: string, desk: boolean) => `/tiles/thirteen/fx/th-fx-${name}.v1.${md(desk)}.webp`; // 十三支現有的集氣光、煙火、十字星（只引用）
/** 進牌桌先載三張 A 和雙紅五；通殺、拚零分的圖等這一局快打完再載（README §5-2） */
export const FX_EARLY: FxKind[] = ["a-red", "a-spade", "a-club", "red5"];
export const FX_LATE: FxKind[] = ["tongsha", "zero"];
export function preloadFx(kinds: FxKind[]): void {
  if (typeof window === "undefined") return;
  const d = big(), list: string[] = [];
  for (const k of kinds) {
    list.push(fxSrc(k, d));
    if (k === "tongsha" || k === "zero") list.push(...FINALE_PARTS.map((p) => finaleSrc(k, p, d)), TH("burst", d), TH(k === "tongsha" ? "fireworks" : "hrstar", d), ...MONEY.map((n) => moneySrc(n, d)));
  }
  for (const src of list) { const im = new Image(); im.decoding = "async"; im.src = src; }
}
/** 會飛的錢（決策 78，fx-v2/README §2、§3）：取代美金金幣。古錢正面、斜面一個隔一個；通殺金幣雨前層每 5 個夾 1 個金元寶、每 7 個夾 1 個銀元寶 */
const MONEY = ["pr-fx-cash.v1", "pr-fx-cash-tilt.v1", "pr-fx-ingot-gold.v1", "pr-fx-ingot-silver.v1"] as const;
type Money = (typeof MONEY)[number];
const moneySrc = (n: Money, desk: boolean) => `/tiles/pickred/fx/${n}.${md(desk)}.webp`;
const coinOf = (i: number): Money => MONEY[i % 2];
/** 每個錢的角度（照序號算，畫面每次一樣）：古錢隨便轉；元寶限正負 15 度（倒過來很怪） */
const spin = (i: number) => (i * 67) % 360;
const tip = (i: number) => ((i * 7) % 31) - 15;

/** 通殺、拚零分要的人和分數（PrPlay 從這局的結算算好給）：三家順序＝贏家的下家、對家、上家；分數是乘過底分的實際數字 */
export interface FinaleCast { winners: { seat: number; name: string }[]; win: number; losers: { seat: number; name: string; amount: number }[] }
/** 從這局的結算排出演出要的人：贏家（通殺、零分一家；雙零分兩家）和其他幾家（從第一個贏家的下家起算，跳過贏家） */
export function finaleCast(r: { kind: string; final: readonly number[]; items: readonly ({ key: string; seat?: number; seats?: number[] })[] }, names: readonly string[]): FinaleCast | null {
  const it = r.items.find((x) => x.key === r.kind);
  const ws = it?.seats ?? (it?.seat !== undefined ? [it.seat] : []);
  if (!ws.length) return null;
  const order = [1, 2, 3].map((k) => (ws[0] + k) % 4).filter((s) => !ws.includes(s));
  return { winners: ws.map((s) => ({ seat: s, name: names[s] })), win: r.final[ws[0]], losers: order.map((s) => ({ seat: s, name: names[s], amount: r.final[s] })) };
}
const cut10 = (n: string) => (Array.from(n).length > 10 ? `${Array.from(n).slice(0, 10).join("")}…` : n);
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export default function PrFx({ kind, cast, onSkip }: { kind: FxKind; cast?: FinaleCast; onSkip?: () => void }) {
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
  return <Finale kind={kind} cast={cast} desk={desk} onSkip={onSkip} />;
}

type V = CSSProperties & Record<`--${string}`, string | number>;
/** 金幣雨的位置（照序號算，不用亂數，畫面每次一樣） */
const rain = (n: number, start: number, gap: number, size: [number, number]) => Array.from({ length: n }, (_, i) => ({
  left: (i * 37 + 7) % 100, s: size[0] + ((i * 5) % (size[1] - size[0] + 1)), delay: start + ((i * 173) % gap),
}));
/** 拚零分：金幣從三個富人身上沿弧線吸進碗（README §5-4，畫面比例） */
const RICH: [number, number][] = [[18, 45], [68, 33], [85, 45]];

function Finale({ kind, cast, desk, onSkip }: { kind: "tongsha" | "zero"; cast?: FinaleCast; desk: boolean; onSkip?: () => void }) {
  const rm = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [skippable, setSkippable] = useState(false);
  const [skip, setSkip] = useState(false);
  // 牌桌引子：開演那一刻量四家名牌的中心（舞台座標）；這個元件只在牌局中途掛上（不會在伺服器畫），牌桌已經在畫面上
  const [pts] = useState(() => {
    const out: Record<number, { x: number; y: number }> = {};
    const st = typeof document !== "undefined" ? document.querySelector<HTMLElement>(".pr-stage") : null;
    if (!st) return out;
    const r = st.getBoundingClientRect(), k = r.width / st.offsetWidth;
    for (const el of st.querySelectorAll<HTMLElement>("[data-gp-seat]")) {
      const b = el.getBoundingClientRect();
      out[Number(el.dataset.gpSeat)] = { x: (b.left + b.width / 2 - r.left) / k, y: (b.top + b.height / 2 - r.top) / k };
    }
    return out;
  });
  useEffect(() => {
    const t = setTimeout(() => setSkippable(true), rm ? 0 : FINALE_WORD_AT);
    return () => clearTimeout(t);
  }, [rm]);
  // 集氣光是黑底圖、靠 screen 疊在桌布上；桌布鋪在舞台外面（滿版，決策 141），舞台有 transform 疊不到，
  // 所以演出時在舞台最底下墊一張和螢幕那張完全重疊的桌布（舞台本來就在螢幕正中央）
  const [mat] = useState(() => {
    const st = typeof document !== "undefined" ? document.querySelector<HTMLElement>(".pr-stage") : null;
    if (!st) return null;
    const s = st.getBoundingClientRect().width / st.offsetWidth, w = window.innerWidth / s, h = window.innerHeight / s;
    return { width: w, height: h, left: (st.offsetWidth - w) / 2, top: (st.offsetHeight - h) / 2 };
  });
  const ts = kind === "tongsha";
  const k = desk ? 1.5 : 1; // 蓋滿畫面那層的錢：桌機放大 1.5 倍（README §3）；牌桌引子在舞台裡，跟著舞台縮放
  const winners = cast?.winners ?? [], losers = cast?.losers ?? [];
  // ① 金幣：通殺三家同時出發、每家 6 枚每 50 一枚、飛 380；拚零分三家輪流（0、150、300）、每家 5 枚每 40 一枚、飛 300
  const flights = losers.flatMap((l, li) => {
    const from = pts[l.seat], w = winners[li % Math.max(1, winners.length)], to = w && pts[w.seat];
    if (!from || !to) return [];
    return Array.from({ length: ts ? 6 : 5 }, (_, i) => ({ key: `${l.seat}-${i}`, i: li * 6 + i, from, to, t: ts ? i * 50 : li * 150 + i * 40, d: ts ? 380 : 300 }));
  });
  const cells = winners.length > 1 ? [20, 53] : [4.5, 36, 67.5];
  const cutLeft = ts ? [55.2, 53.6, 52] : [4, 5.6, 7.2];
  const plates = `${losers.map((l) => `.pr-root [data-gp-seat="${l.seat}"]`).join(",")}`;
  const wins = winners.map((w) => `.pr-root [data-gp-seat="${w.seat}"] .gp-sc`).join(",");
  const who = winners.length > 1 ? `${winners.map((w) => cut10(w.name)).join("・")}　各 ${signed(cast!.win)}` : winners[0] ? `${cut10(winners[0].name)}　${signed(cast!.win)}` : "";
  const end = () => { if (skip) return; setSkip(true); onSkip?.(); };
  const full = (
    <div className={`pr-fv is-${kind}${rm ? " is-rm" : ""}${skip ? " is-skip" : ""}`} data-pr-fx={kind} onClick={skippable ? end : undefined} style={{ pointerEvents: skippable ? "auto" : "none" }}>
      <div className="pr-fv-flash" />
      <div className="pr-fv-bg"><div className="pr-fv-rays" /></div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="pr-fv-burst" src={TH("burst", desk)} alt="" draggable={false} />
      <div className="pr-fv-hero" data-pr-shot="2">
        <div className="pr-fv-heroin">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={finaleSrc(kind, "hero", desk)} alt="" draggable={false} />
        </div>
      </div>
      {losers.slice(0, cells.length).map((l, i) => {
        const t = 1100 + i * 200;
        return (
          <div key={l.seat} className="pr-fv-cut" data-pr-shot={i === 0 ? "3" : undefined} style={{ left: `${cutLeft[i]}vw`, top: `${cells[i]}vh`, animation: `pr-fv-slide${ts ? "" : "-l"} 160ms cubic-bezier(.2,.8,.3,1) ${t}ms both, pr-fv-off 1ms linear 2150ms forwards` }}>
            <div className="pr-fv-cutin" style={{ animationDelay: `${t + 160}ms` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={finaleSrc(kind, `cut${i + 1}` as FinalePart, desk)} alt="" draggable={false} />
              <div className="pr-fv-cuttx"><b>{cut10(l.name)}</b><i>{signed(l.amount)}</i></div>
              <div className="pr-fv-cutflash" style={{ animationDelay: `${t + 280}ms` }} />
            </div>
          </div>
        );
      })}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="pr-fv-pano" data-pr-shot="4" src={fxSrc(kind, desk)} alt="" draggable={false} />
      {ts && rain(12, 2300, 1100, [26, 26]).map((c, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={`f${i}`} className="pr-fv-rain is-far pr-coin" src={moneySrc(coinOf(i), desk)} alt="" draggable={false} style={{ left: `${c.left}vw`, width: c.s * k, rotate: `${spin(i)}deg`, animationDelay: `${c.delay}ms` }} />
      ))}
      {!ts && Array.from({ length: 14 }, (_, i) => {
        const [x, y] = RICH[i % 3];
        return (
          <div key={`s${i}`} className="pr-fv-suck" style={{ "--x0": `${x}vw`, "--y0": `${y}vh`, "--x1": "53vw", "--y1": "47vh", animationDelay: `${2450 + i * 60}ms` } as V}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="pr-coin" src={moneySrc(coinOf(i), desk)} alt="" draggable={false} style={{ rotate: `${spin(i)}deg`, animationDelay: `${2450 + i * 60}ms` }} />
          </div>
        );
      })}
      <div className="pr-fv-spot" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {ts ? <img className="pr-fv-fw" src={TH("fireworks", desk)} alt="" draggable={false} /> : <img className="pr-fv-star" src={TH("hrstar", desk)} alt="" draggable={false} />}
      {ts && rain(8, 2600, 700, [26, 28]).map((c, i) => {
        const n: Money = (i + 1) % 5 === 0 ? "pr-fx-ingot-gold.v1" : (i + 1) % 7 === 0 ? "pr-fx-ingot-silver.v1" : coinOf(i);
        const ingot = n !== "pr-fx-cash.v1" && n !== "pr-fx-cash-tilt.v1";
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={`n${i}`} className={`pr-fv-rain is-near ${ingot ? "pr-ingot" : "pr-coin"}`} src={moneySrc(n, desk)} alt="" draggable={false}
            style={{ left: `${(c.left * 7) % 100}vw`, width: (ingot ? 39 + (i % 4) : c.s) * k, rotate: `${ingot ? tip(i) : spin(i)}deg`, animationDelay: `${c.delay}ms` }} />
        );
      })}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="pr-fv-word" data-pr-shot="5" src={finaleSrc(kind, "word", desk)} alt="" draggable={false} />
      {who && <div className="pr-fv-who" data-pr-fv-who>{who}</div>}
    </div>
  );
  return (
    <>
      {/* ① 牌桌上（舞台座標）：三家變灰（通殺）、金幣飛向贏家、贏家集氣光、贏家分數彈 */}
      <div className={`pr-fx pr-fvt is-${kind}${rm ? " is-rm" : ""}`} aria-hidden>
        {!rm && <style>{`${ts && plates ? `${plates}{animation:pr-fv-gray ${FINALE_MS}ms linear both}` : ""}${wins ? `${wins}{display:inline-block;animation:${ts ? "pr-fv-pop 300ms ease-out 630ms" : "pr-fv-pop3 600ms linear"} both}` : ""}`}</style>}
        {mat && <div className="pr-fvt-mat" style={mat} />}
        {winners.map((w) => pts[w.seat] && (
          <div key={w.seat} className="pr-fvt-at" data-pr-shot="1" style={{ left: pts[w.seat].x, top: pts[w.seat].y }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="pr-fvt-glow" src={TH("burst", desk)} alt="" draggable={false} />
            {!ts && <i className="pr-fvt-swirl" />}
          </div>
        ))}
        {flights.map((f) => (
          <div key={f.key} className="pr-fvt-coin" style={{ "--x0": `${f.from.x}px`, "--y0": `${f.from.y}px`, "--x1": `${f.to.x}px`, "--y1": `${f.to.y}px`, animationDuration: `${f.d}ms`, animationDelay: `${f.t}ms` } as V}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="pr-coin" src={moneySrc(coinOf(f.i), desk)} alt="" draggable={false} style={{ rotate: `${spin(f.i)}deg`, animationDuration: `${f.d}ms`, animationDelay: `${f.t}ms` }} />
          </div>
        ))}
      </div>
      {typeof document !== "undefined" && createPortal(full, document.body)}
    </>
  );
}
