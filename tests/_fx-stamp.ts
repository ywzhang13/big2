// 蓋章正式動畫（老闆 2026-12-26；小宜〈互動-狗叫-蓋章-設計規格〉v4 第 3、9 節）：
//   S1 視角：被蓋的人（和看他的觀戰者）播滿版＝印章底面＋印痕＋墨點；丟的人、其他人播名牌小章＝玉獅＋小章
//   S2 大小：滿版印痕邊長＝min(畫面高 × 該款比例, 寬 50%)、中心畫面寬 50%／高 cy（v5 第 10 節：麻將 76%／44%、大老二 60%／36%、
//      十三支 72%／42%、撿紅點 64%／37%，看網址第一段）；底面寬＝邊長 × 1.134；小章 72、玉獅 56（× 縮放）
//   S3 對齊：砸中那一格，底面圖裡的印痕方框和印痕紅框四個角差 ≤ 1 像素、角度相同（四款 × 844×390、667×375、1280×720，歪 ±3°、±6°）
//   S4 角度：滿版 3～6 度、小章 4～10 度，左右都有、不會剛好正的
//   S5 時間：滿版印痕在 470 出現、停 1500、淡出 400（全長約 2370）；小章 430 出現（全長約 2330）
//   S6 印痕出現後位置不動（彈開時不跳），播完不留東西
import type { FxKind, FxRunLog } from "../lib/social/fx/engine";
import { el, installFakeDom, type El } from "./support/fake-dom";

installFakeDom();
type Rec = { e: El; frames: Keyframe[]; dur: number; at: number };
const recs: Rec[] = [];
let t0 = Date.now();
{ // 記下每個元素的每一段動畫（影格、長度、開始時間）
  const g = globalThis as unknown as { Image: () => El; document: { createElement: () => El } };
  const wrap = (mkEl: () => El) => function make() { // 要能 new（引擎用 new Image()）
    const e = mkEl(), an = e.animate as (f: Keyframe[], o: { duration?: number }) => unknown;
    e.animate = (f: Keyframe[], o: { duration?: number }) => { recs.push({ e, frames: f, dur: o.duration ?? 0, at: Date.now() - t0 }); return an(f, o); };
    return e;
  };
  g.Image = wrap(g.Image) as typeof g.Image;
  g.document.createElement = wrap(el);
}
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  currentTime = 0; state = "running"; destination = {};
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { const p = () => ({ value: 0, setTargetAtTime() {} }); return { connect: (x: unknown) => x, threshold: p(), knee: p(), ratio: p(), attack: p(), release: p() }; }
  createGain() { return { connect: (x: unknown) => x, gain: { value: 1, setTargetAtTime() {} } }; }
  async decodeAudioData() { return { duration: 1 }; }
  createBufferSource() { return { buffer: null, playbackRate: { value: 1 }, connect: (x: unknown) => x, start() {}, stop() {}, addEventListener() {} }; }
};

const E = await import("../lib/social/fx/engine");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const G = globalThis as unknown as { innerWidth: number; innerHeight: number; location?: { pathname: string } };
const near = (a: number, b: number, d = 0.5) => Math.abs(a - b) <= d;

await E.preloadFx();
await sleep(50); // 選配圖在背景載好
const layer = el();
E.setFxLayer(layer as unknown as HTMLElement);

/** rq：前幾次亂數用這幾個（蓋章滿版第一、二次亂數＝歪的方向、角度） */
async function play(kind: FxKind, to: number, w = 844, h = 390, rq: number[] = []) {
  G.innerWidth = w; G.innerHeight = h;
  recs.length = 0; t0 = Date.now();
  const n0 = E.fxLog.length, real = Math.random;
  Math.random = () => rq.length ? rq.shift()! : real();
  E.enqueueFx({ kind, from: 1, to, mySeat: 0, crack: true, muted: true });
  for (let i = 0; i < 300 && E.isFxBusy(); i++) await sleep(20);
  Math.random = real;
  return E.fxLog.slice(n0)[0];
}
const kOf = (r: Rec) => String((r.e.dataset as Record<string, string>).k ?? "");
const of = (k: string) => recs.filter((r) => kOf(r) === k);
type Tf = { tx: number; ty: number; r: number; s: number };
const parse = (t: string): Tf => {
  const m = /translate\(([-\d.e]+)px,([-\d.e]+)px\) rotate\(([-\d.e]+)deg\) scale\(([-\d.e]+)\)/.exec(t);
  if (!m) throw new Error("看不懂的 transform：" + t);
  return { tx: +m[1], ty: +m[2], r: +m[3], s: +m[4] };
};
const styleOf = (e: El) => e.style as Record<string, string>;
const px = (v: string) => parseFloat(v);
/** 元素裡 (lx, ly) 那一點在畫面上的位置（transform-origin ox, oy，單位 px） */
function mapPt(f: Tf, ox: number, oy: number, lx: number, ly: number) {
  const a = (f.r * Math.PI) / 180, dx = (lx - ox) * f.s, dy = (ly - oy) * f.s;
  return { x: f.tx + ox + dx * Math.cos(a) - dy * Math.sin(a), y: f.ty + oy + dx * Math.sin(a) + dy * Math.cos(a) };
}

// ---------- S1、S2、S3、S5、S6：滿版（四款 × 844×390、667×375、1280×720，歪 −3、＋3、−6、＋6 輪流） ----------
const PATH = { mahjong: "/mahjong", big2: "/big2/room/1", thirteen: "/thirteen/watch/1", pickred: "/pickred" } as const;
const TILT: [number, number[]][] = [[-3, [0, 0]], [3, [0.9, 0]], [-6, [0, 1 - 1e-9]], [6, [0.9, 1 - 1e-9]]];
let ci = 0;
for (const game of ["mahjong", "big2", "thirteen", "pickred"] as const) for (const [w, h] of [[844, 390], [667, 375], [1280, 720]]) {
  G.location = { pathname: PATH[game] };
  const [want, rq] = TILT[ci++ % TILT.length];
  const r = await play("stamp", 0, w, h, [...rq]);
  const kinds = [...new Set(recs.map(kOf))];
  const dots = new Set(of("inkDot").map((x) => x.e)).size;
  ok(r?.view === "victim" && clean(r) && kinds.includes("stampBottom") && kinds.includes("stampPrint") && !kinds.includes("stampBody") && !kinds.includes("stampPrintS") && dots >= 6 && dots <= 8,
    `S1 ${game} ${w} 被蓋的人播滿版：印章底面＋印痕＋墨點 ${dots} 顆，沒有玉獅和小章（${kinds.join("、")}）`);
  const R = { mahjong: [0.76, 0.44], big2: [0.6, 0.36], thirteen: [0.72, 0.42], pickred: [0.64, 0.37] }[game];
  const S = Math.min(h * R[0], w * 0.5), C = { x: w / 2, y: h * R[1] };
  const pr = of("stampPrint")[0], prEl = pr.e, pw = px(styleOf(prEl).width);
  const pf = parse(styleOf(prEl).transform);
  ok(near(pw, S * 1.098) && near(pf.tx + pw / 2, C.x) && near(pf.ty + pw / 2, C.y), `S2 ${game} ${w} 印痕邊長 ${S.toFixed(1)}（畫面高 ${R[0] * 100}%）、圖顯示 ${pw.toFixed(1)}（×1.098）、中心 (${(pf.tx + pw / 2).toFixed(1)}, ${(pf.ty + pw / 2).toFixed(1)})＝寬 50%／高 ${R[1] * 100}%`);
  const btm = of("stampBottom"), bEl = btm[0].e, bw = px(styleOf(bEl).width), bh = px(styleOf(bEl).height);
  ok(near(bw, S * 1.134) && styleOf(bEl).transformOrigin === "50% 60.38%", `S2 ${w} 底面寬＝印痕邊長 × 1.134（${bw.toFixed(1)}×${bh.toFixed(1)}），錨點 50%／60.38%（${styleOf(bEl).transformOrigin}）`);
  // 砸中那一格＝砸中那段的最後一格（倍率 1.00）
  const slam = btm.find((x) => x.frames.length === 2 && /scale\(1.35\)/.test(String(x.frames[0].transform)))!;
  const hit = parse(String(slam.frames[1].transform));
  const B = E.STAMP_BOTTOM_BOX, side = B.s * bw;
  const boxC = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => mapPt(hit, bw * 0.5, bh * E.STAMP_BOTTOM_OY, B.x * bw + u * side, B.y * bh + v * side));
  const prC = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => mapPt(pf, pw / 2, pw / 2, (pw - S) / 2 + u * S, (pw - S) / 2 + v * S));
  const diff = Math.max(...boxC.map((p, i) => Math.hypot(p.x - prC[i].x, p.y - prC[i].y)));
  ok(hit.s === 1 && near(hit.r, pf.r, 1e-9) && near(pf.r, want, 1e-3) && diff <= 1, `S3 ${game} ${w} 歪 ${want}°：砸中那一格底面方框和印痕紅框四角最大差 ${diff.toFixed(2)} 像素、角度相同（${hit.r.toFixed(2)}°）`);
  const shown = recs.filter((x) => x.e === prEl);
  ok(shown.length === 1 && near(shown[0].at, 470, 60) && shown[0].dur === 1900 && near(Number(shown[0].frames[1].offset), 1500 / 1900, 1e-9) && near(r!.ms, 2370, 120),
    `S5 ${game} ${w} 印痕在 ${shown[0]?.at}ms 出現（規格 470）、停 1500、淡出 400，全長 ${r?.ms}ms（規格 2370）`);
  ok(shown.every((x) => x.frames.every((f) => f.transform === undefined)), `S6 ${game} ${w} 印痕出現後只動不透明度、位置不動（彈開時不跳）`);
  const pop = btm[btm.length - 1], pe = parse(String(pop.frames[1].transform));
  ok(pop.dur === 220 && near(pe.s, 1.45) && near(pe.r, hit.r + 8, 1e-9) && pop.frames[1].opacity === 0, `S5 ${game} ${w} 底面彈開 220：放大到 1.45、再轉 8°、淡出`);
  const fly = btm.find((x) => x.dur === 380)!, f0 = parse(String(fly.frames[0].transform)), f1 = parse(String(fly.frames[1].transform));
  ok(near(f0.s, 0.12) && near(f1.s, 1.35) && near(f0.r, hit.r - 18, 1e-9) && near(f1.r, hit.r, 1e-9), `S5 ${game} ${w} 底面飛來 380：0.12 → 1.35 倍、角度從歪斜 −18° 轉到歪斜`);
}

G.location = undefined;
{ // 認款：網址第一段，認不出來（或沒有網址）照麻將
  const m = { "/big2": "big2", "/big2/watch/9": "big2", "/thirteen/preview/x": "thirteen", "/pickred/room/3": "pickred", "/mahjong/watch": "mahjong", "/": "mahjong", "/records": "mahjong" } as const;
  const bad = Object.entries(m).filter(([p, g]) => E.stampGame(p) !== g);
  ok(!bad.length && E.stampGame() === "mahjong", `S2 認款：${Object.keys(m).length} 種網址都對、沒有網址照麻將${bad.length ? "（錯：" + bad.map((b) => b[0]).join("、") + "）" : ""}`);
}

// ---------- S1、S2、S5：名牌小章（丟的人、其他人） ----------
for (const [to, who] of [[2, "其他人"], [1, "丟的人（蓋自己旁邊那家以外）"]] as const) {
  const r = await play("stamp", to === 1 ? 3 : to);
  const kinds = [...new Set(recs.map(kOf))];
  ok(r?.view !== "victim" && clean(r) && kinds.includes("stampBody") && kinds.includes("stampPrintS") && !kinds.includes("stampBottom") && !kinds.includes("inkDot"),
    `S1 ${who}播名牌小章：玉獅＋小章，沒有底面和墨點（${r?.view}：${kinds.join("、")}）`);
}
{
  const r = await play("stamp", 2);
  const ps = of("stampPrintS")[0], pw = px(styleOf(ps.e).width), body = of("stampBody")[0].e;
  ok(near(pw, 72 * 1.098) && near(px(styleOf(body).width), 56) && styleOf(body).transformOrigin === "50% 100%", `S2 844 小章 72（圖 ${pw.toFixed(1)}）、玉獅寬 ${px(styleOf(body).width)}`);
  ok(near(ps.at, 430, 60) && ps.dur === 1900 && near(r!.ms, 2330, 120), `S5 小章在 ${ps.at}ms 出現（規格 430）、停 1500、淡出 400，全長 ${r?.ms}ms（規格 2330）`);
  const r2 = await play("stamp", 2, 667, 375), b2 = px(styleOf(of("stampBody")[0].e).width);
  ok(clean(r2) && near(b2, 56 * E.fxScale(667, 375)), `S2 667 小章跟著縮放：玉獅寬 ${b2.toFixed(1)}（規格 44）`);
}

// ---------- S4：角度 ----------
{
  let lo = 0, hi = 0;
  const seq = [0, 0, 0.99, 0.999, 0.6, 0.5];
  const fake = () => seq.shift() ?? 0.5;
  const a = [E.nextStampTilt(true, fake), E.nextStampTilt(true, fake), E.nextStampTilt(false, fake)];
  ok(near(a[0], -3, 1e-9) && near(a[1], 5.997, 1e-3) && near(a[2], 7, 1e-9), `S4 假亂數：滿版 −3°、＋6° 以內，小章 ＋4～10°（${a.map((x) => x.toFixed(2)).join("、")}）`);
  const big = Array.from({ length: 2000 }, () => E.nextStampTilt(true)), small = Array.from({ length: 2000 }, () => E.nextStampTilt(false));
  for (const x of big) if (x < 0) lo++; else hi++;
  ok(big.every((x) => Math.abs(x) >= 3 && Math.abs(x) <= 6) && small.every((x) => Math.abs(x) >= 4 && Math.abs(x) <= 10) && lo > 800 && hi > 800,
    `S4 2000 次：滿版都在 3～6 度、小章 4～10 度，左右都有（左 ${lo}、右 ${hi}），不會剛好正的`);
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
