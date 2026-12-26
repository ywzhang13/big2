// 狗叫正式動畫（老闆 2026-12-26；小宜〈互動-狗叫-蓋章-設計規格〉v3 2-2～2-5、v4 第 9 節、v6 第 11 節）：
//   G1 視角：被叫的人（和看他的觀戰者）看正面狗（dogBarkFront）；丟的人、其他人看側面狗（dogBarkSide）；兩種都先跑（dogRun）
//   G2 時間表（v8 13-2）：跑 0～600、吠叫圖（側面、正面都一樣）從 600 到 4200 結束、最後 400 淡出；全長約 4.2 秒（超過一般 4 秒保險也不會被截）、播完不留東西
//   G3 連續圖（v7 12-2）：跑步 8 格 × 35（8×1）、側面瘋吠 28 格 × 41.67（14 欄×2 列）、正面瘋吠 30 格 × 41.67（10 欄×3 列）；
//      逐格一個關鍵影格、每段 steps(1, end) 定住，由左到右、由上到下；背景大小＝欄數×100% 列數×100%；
//      在每格中間取樣，依序出現 n 個不同的格、換列直接跳下一列第一格；瘋吠從 700 開始動、一路換格到 4200（淡出時也繼續換）；
//      起播格（v8 13-3）：側面第 4 格、正面第 8 格（iterationStart，700 之前也停在這格）
//   G4 朝向：往左跑整隻翻面（scale 第一個數是負的）、往右跑不翻；側面停下時臉朝名牌（站名牌右邊就翻面）
//   G5 大小、位置：跑步 64、側面格子 104、正面格子 139（× 縮放）；腳底線在格子 95.95%／98.01%（transform-origin 也在那）；
//      側面狗身（格子 60.54%）站名牌朝畫面中央那一側、離名牌 4、腳在名牌下緣往下 4；
//      正面狗身（格子 63.92%）站自己名牌朝中央那一側、離 20（＝v4 離 8＋格子留白，位置和換圖前一樣），腳在手牌上緣往上 4
//   G6 叫聲：看側面播 dog-bark-side、看正面播 dog-bark-front，在吠叫圖開始動（700）那一刻播一次、不循環；靜音、音量 0 都不播
//   G7 同時好幾則：正面狗最多 3 隻、往畫面中央每隻差 0.5 個狗寬排，第 4 隻退回側面
//   G8 正面狗的位置逐格管理（審伯 R1 必修 2）：0、1000、2000、4300 毫秒依序進場，還在播的狗不共用位置（4300 那隻拿回最早空出的第 1 格）；
//      中止之後位置照樣還回去
//   G9 正面狗只看畫面下方那一家的手牌（審伯 R1 必修 3）：四款 × 667×375、844×390、1280×720，別家的牌（十三支左家牌背、撿紅點海底和飛行中的牌、
//      麻將舊選擇器抓得到的東西）放得比較高也不影響；腳底在那排上緣往上 4 × 縮放；沒有手牌才用名牌下緣當備援
//   G10 只播連續圖本身（老闆 2026-12-26）：畫面不震、名牌不被頂、沒有叫聲線；跑步等速直線、1 倍、不彈跳；
//      吠叫時位置、大小、角度全程不動（沒有撲、歪頭、彈出、壓扁轉身），只有最後淡出
import type { FxKind, FxRunLog } from "../lib/social/fx/engine";
import { el, installFakeDom, type El } from "./support/fake-dom";

installFakeDom();
type Rec = { e: El; frames: Keyframe[]; dur: number; opt: Record<string, unknown>; at: number };
const recs: Rec[] = [];
let t0 = Date.now();
{ // 記下每個元素的每一段動畫（影格、選項、開始時間）
  const g = globalThis as unknown as { Image: () => El; document: { createElement: () => El } };
  const wrap = (mkEl: () => El) => function make() {
    const e = mkEl(), an = e.animate as (f: Keyframe[], o: { duration?: number }) => unknown;
    e.animate = (f: Keyframe[], o: { duration?: number }) => { recs.push({ e, frames: f, dur: o.duration ?? 0, opt: o as Record<string, unknown>, at: Date.now() - t0 }); return an(f, o); };
    return e;
  };
  g.Image = wrap(g.Image) as typeof g.Image;
  g.document.createElement = wrap(el);
}
const starts: number[] = [], startNames: string[] = []; // 叫聲排在音訊時鐘的哪一刻（秒）、是哪個檔
type Buf = { duration: number; dog?: string };
{ // 音訊資料帶著檔名，解碼後就知道播的是哪個檔
  const g = globalThis as unknown as { fetch: (u: string) => Promise<unknown> };
  const f0 = g.fetch;
  g.fetch = async (u: string) => { const m = /\/s\/(dog-bark-[a-z]+)\.v3\.mp3$/.exec(String(u)); return m ? { ok: true, arrayBuffer: async () => ({ dog: m[1] }) } : f0(u); };
}
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  currentTime = 0; state = "running"; destination = {};
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { const p = () => ({ value: 0, setTargetAtTime() {} }); return { connect: (x: unknown) => x, threshold: p(), knee: p(), ratio: p(), attack: p(), release: p() }; }
  createGain() { return { connect: (x: unknown) => x, gain: { value: 1, setTargetAtTime() {} } }; }
  async decodeAudioData(ab: { dog?: string }): Promise<Buf> { return { duration: 1.4, dog: ab?.dog }; }
  createBufferSource() { const s = { buffer: null as unknown, loop: false, playbackRate: { value: 1 }, connect: (x: unknown) => x, start(t: number) { const b = s.buffer as Buf; if (b?.dog) { starts.push(t); startNames.push(b.dog + (s.loop ? "（循環）" : "")); } }, stop() {}, addEventListener() {} }; return s; }
};
// 名牌：自己左下、右家、對家、左家（844×390 麻將的大概位置）；手牌上緣 318
type R = { left: number; top: number; width: number; height: number };
const full = (r: R) => ({ ...r, right: r.left + r.width, bottom: r.top + r.height });
const PLATE: Record<number, R> = { 0: { left: 10, top: 300, width: 88, height: 44 }, 1: { left: 746, top: 150, width: 88, height: 44 }, 2: { left: 300, top: 10, width: 88, height: 44 }, 3: { left: 10, top: 150, width: 88, height: 44 } };
const plates = Object.fromEntries(Object.entries(PLATE).map(([s, r]) => { const e = el(); e.getBoundingClientRect = () => full(r); return [s, e]; }));
const hand = el(); hand.getBoundingClientRect = () => full({ left: 120, top: 318, width: 600, height: 58 });
const D = (globalThis as unknown as { document: Record<string, unknown> }).document;
// 畫面震動的那一層、名牌：記下被加的 class 和動畫（狗叫不能震畫面、不能頂名牌）
const shakeEl = el(), touched: string[] = [];
const spy = (e: El, who: string) => { e.classList = { add: (c: string) => touched.push(`${who}+${c}`), remove() {} } as unknown as El["classList"]; e.animate = (() => { touched.push(`${who} 動畫`); return { finished: Promise.resolve(), cancel() {} }; }) as unknown as El["animate"]; };
spy(shakeEl, "畫面"); for (const [s, e] of Object.entries(plates)) spy(e as El, `名牌${s}`);
D.querySelector = (q: string) => (q === "[data-mj-shake]" ? shakeEl : plates[/data-fx-seat="(\d)"/.exec(q)?.[1] ?? ""] ?? null);
const MJ_TILES = "[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div";
let qsa: (q: string) => El[] = (q) => (q === MJ_TILES ? [hand] : []);
D.querySelectorAll = (q: string) => qsa(q);

const E = await import("../lib/social/fx/engine");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const near = (a: number | undefined, b: number, d = 0.5) => a !== undefined && Math.abs(a - b) <= d;

await E.preloadFx();
await sleep(50); // 選配的圖和叫聲在背景載好
const layer = el();
E.setFxLayer(layer as unknown as HTMLElement);

async function play(from: number, to: number, muted = true) {
  recs.length = 0; starts.length = 0; startNames.length = 0; touched.length = 0; t0 = Date.now();
  const n0 = E.fxLog.length;
  E.enqueueFx({ kind: "dog" as FxKind, from, to, mySeat: 0, crack: true, muted });
  for (let i = 0; i < 300 && E.isFxBusy(); i++) await sleep(20);
  return E.fxLog.slice(n0)[0];
}
const kOf = (r: Rec) => String((r.e.dataset as Record<string, string>).k ?? "");
const of = (k: string) => recs.filter((r) => kOf(r) === k);
const styleOf = (e: El) => e.style as Record<string, string>;
/** 會動的（影格有 transform），或位置寫死在 style、只動不透明度的（吠叫圖） */
const moves = (k: string) => of(k).filter((r) => r.frames.some((f) => "transform" in f) || (r.frames.some((f) => "opacity" in f) && !!styleOf(r.e).transform));
const sheets = (k: string) => of(k).filter((r) => r.frames.some((f) => "backgroundPosition" in f));
type Tf = { tx: number; ty: number; r: number; sx: number; sy: number };
const parse = (t: string): Tf => {
  const m = /translate\(([-\d.e]+)px,([-\d.e]+)px\) rotate\(([-\d.e]+)deg\) scale\(([-\d.e]+),([-\d.e]+)\)/.exec(t);
  if (!m) throw new Error("看不懂的 transform：" + t);
  return { tx: +m[1], ty: +m[2], r: +m[3], sx: +m[4], sy: +m[5] };
};
const tfs = (r?: Rec) => !r ? [] : r.frames.some((f) => "transform" in f) ? r.frames.map((f) => parse(String(f.transform))) : [parse(styleOf(r.e).transform)];
/** 只動不透明度：位置大小角度整段不變，最後 out 毫秒淡出 */
const fadeOnly = (r: Rec | undefined, out: number) => !!r && r.frames.every((f) => !("transform" in f)) && r.frames.length === 3 && r.frames[2].opacity === 0 && near(Number(r.frames[1].offset), (r.dur - out) / r.dur, 1e-9);
/** 正面狗第 1 格的 tx：自己名牌右緣 98＋離 20＋狗身半寬 − 格子半寬 */
const FX0 = 98 + 20 + (139 * 0.6392) / 2 - 139 / 2;
/** 連續圖逐格：關鍵影格 n＋1 個、第 i 個在 i/n、位置照欄列算、每段 steps(1, end)；在每格中間取樣得到的位置序列 */
const cellAt = (i: number, cols: number, rows: number) => `${cols > 1 ? ((i % cols) / (cols - 1)) * 100 : 0}% ${rows > 1 ? (Math.floor(i / cols) / (rows - 1)) * 100 : 0}%`;
function cellsOk(r: Rec | undefined, n: number, cols: number, rows: number, start = 0) {
  if (!r) return { ok: false, seq: [] as string[] };
  const f = r.frames;
  const keys = f.length === n + 1 && f.slice(0, n).every((x, i) => near(Number(x.offset), i / n, 1e-9) && x.easing === "steps(1, end)" && x.backgroundPosition === cellAt(i, cols, rows)) && f[n].offset === 1 && f[n].backgroundPosition === f[n - 1].backgroundPosition && r.opt.easing === "linear";
  // 取樣：第 j 格中間（進度 (j+0.5)/n）落在哪一段 → 那一段開頭的位置（steps(1, end) 整段定在開頭值）
  const seq = Array.from({ length: n }, (_, j) => { const p = (j + 0.5) / n; let k = 0; while (k + 1 < f.length && Number(f[k + 1].offset) <= p) k++; return String(f[k].backgroundPosition); });
  // 背景一開始就停在起播格（700 開始動之前顯示的那一格），動畫從起播格那一段開始
  const size = String((r.e.style as Record<string, string>).cssText).includes(` ${cellAt(start, cols, rows)}/${cols * 100}% ${rows * 100}% no-repeat`) && near(Number(r.opt.iterationStart ?? 0), start / n, 1e-9);
  return { ok: keys && size && new Set(seq).size === n && seq.every((x, i) => x === cellAt(i, cols, rows)), seq };
}
const widthOf = (e: El) => Number(/width:([\d.]+)px/.exec(String((e.style as Record<string, string>).cssText))?.[1]); // 連續圖用 cssText 一次設好

// ---------- 側面（右家叫左家：往左跑；我是旁觀） ----------
{
  const r = await play(1, 3);
  const run = moves("dogRun")[0], bark = moves("dogBarkSide")[0];
  ok(r?.kind === "dog" && r.view === "bystander" && r.lane === "light" && clean(r), `G1 旁觀：輕組、完整收尾（${r?.view}）`);
  ok(!!run && !!bark && !of("dogBarkFront").length, "G1 旁觀看側面：跑步 → 側面瘋吠，沒有正面狗");
  ok(!!r && r.ms >= 4150 && r.ms < 4800, `G2 全長約 4.2 秒、沒被 4 秒保險截掉（${r?.ms}ms）`);
  ok(run?.dur === 600 && near(run.at, 0, 30), `G2 跑 0～600（${run?.at}＋${run?.dur}）`);
  ok(bark?.dur === 3600 && near(bark.at, 600, 40) && E.DOG_END === 4200, `G2 側面瘋吠 600 起到 4200（${bark?.at}＋${bark?.dur}）`);
  ok(!of("barkLine").length && !touched.length, `G10 側面：沒有叫聲線、畫面不震、名牌沒被頂（${touched.join("、") || "都沒有"}）`);
  const rs = sheets("dogRun")[0], bs = sheets("dogBarkSide")[0];
  const rc = cellsOk(rs, 8, 8, 1), bc = cellsOk(bs, 28, 14, 2, 4);
  ok(rs?.dur === 8 * 35 && near(Number(rs.opt.iterations), 600 / 280, 1e-6) && rc.ok, `G3 跑步 8 格 × 35（8×1 逐格）、跑 600（${rs?.dur}×${rs?.opt.iterations}）`);
  ok(near(bs?.dur, 28 * 1000 / 24, 1e-6) && bs.opt.delay === 100 && near(Number(bs.opt.iterations), 3500 / (28 * 1000 / 24), 1e-6), `G3 側面瘋吠 28 格 × 41.67、700 才開始動、換到 4200（${bs?.dur}×${bs?.opt.iterations}、delay ${bs?.opt.delay}）`);
  ok(bc.ok, `G3 側面 14 欄×2 列、從第 4 格起播：每格中間取樣依序 28 個不同的格，第 13→14 格跳到第 2 列第一格（${bc.seq[13]} → ${bc.seq[14]}）`);
  const rt = run ? tfs(run) : [];
  ok(rt.length === 2 && rt.every((f) => f.sx === -1 && f.sy === 1), "G4 往左跑：整隻翻面（不會倒退跑）");
  ok(rt.length === 2 && run?.opt.easing === "linear" && rt.every((f) => f.r === 0), `G10 跑步：只有起點、終點兩格、等速直線、1 倍、不歪不彈跳（${rt.length} 格、${run?.opt.easing}）`);
  const bt = tfs(bark);
  ok(bt[0]?.sx === -1, "G4 停在左家名牌右邊（朝畫面中央那一側）→ 臉朝左（翻面）");
  ok(fadeOnly(bark, 400) && bt[0]?.sy === 1 && bt[0]?.r === 0, "G10 側面吠叫：位置、大小、角度全程不動（沒有撲、煞車、後退），只有最後 400 淡出");
  // 位置：左家名牌 10～98、下緣 194；格子 104、狗身 104×60.54%＝62.96：中心 x＝98＋4＋31.48＝133.48，腳 y＝194＋4＝198 → translate(81.48, 198－99.79)
  ok(bt.every((f) => near(f.ty, 198 - 104 * 0.9595, 0.01)) && !!bark && !!run && widthOf(bark.e) === 104 && widthOf(run.e) === 64 && /transform-origin:50% 95\.95%/.test(String(styleOf(bark.e).cssText)), `G5 側面格子 104（跑步 64）、腳底線 95.95% 在名牌下緣往下 4（ty ${bt[0]?.ty}、寬 ${bark && widthOf(bark.e)}）`);
  const xs = bt.map((f) => f.tx);
  ok(xs.length === 1 && near(xs[0], 98 + 4 + 104 * 0.6054 / 2 - 52, 0.01), `G5 狗身站名牌右邊、離 4（中心 133.48；tx ${xs[0]?.toFixed(2)}）`);
  ok(layer.children.length === 0, "G2 播完特效層沒有留東西");
}
// ---------- 側面往右跑（左家叫右家） ----------
{
  await play(3, 1);
  const rt = tfs(moves("dogRun")[0]), bt = tfs(moves("dogBarkSide")[0]);
  ok(rt.every((f) => f.sx > 0), "G4 往右跑：不翻面");
  ok(bt[0]?.sx > 0, "G4 停在右家名牌左邊 → 臉朝右（不翻）");
  // 右家名牌 746～834：中心 x＝746－4－31.48＝710.52 → tx 658.52
  ok(near(bt[0]?.tx, 746 - 4 - 104 * 0.6054 / 2 - 52, 0.01), `G5 狗身站右家名牌左邊、離 4（tx ${bt[0]?.tx}）`);
}
// ---------- 正面（右家叫我） ----------
{
  const r = await play(1, 0);
  const front = moves("dogBarkFront")[0];
  ok(r?.view === "victim" && clean(r) && !!front && !of("dogBarkSide").length && !!moves("dogRun").length, "G1 被叫的人看正面：跑步 → 正面瘋吠，沒有側面瘋吠");
  ok(front?.dur === 3600 && near(front.at, 600, 40), `G2 正面狗 600 出現到 4200（${front?.at}＋${front?.dur}）`);
  ok(moves("dogRun").length === 1, `G10 沒有壓扁轉身：跑步圖只有跑那一段（${moves("dogRun").map((x) => x.dur).join("、")}）`);
  const fs = sheets("dogBarkFront")[0];
  const fc = cellsOk(fs, 30, 10, 3, 8);
  ok(near(fs?.dur, 30 * 1000 / 24, 1e-6) && fs.opt.delay === 100 && near(Number(fs.opt.iterations), 3500 / 1250, 1e-6), `G3 正面瘋吠 30 格 × 41.67、700 才開始動、換到 4200（${fs?.dur}×${fs?.opt.iterations}、delay ${fs?.opt.delay}）`);
  ok(fc.ok, `G3 正面 10 欄×3 列、從第 8 格起播：每格中間取樣依序 30 個不同的格，換列直接跳（${fc.seq[9]} → ${fc.seq[10]}、${fc.seq[19]} → ${fc.seq[20]}）`);
  ok(!of("barkLine").length && !touched.length, `G10 正面：沒有叫聲線、畫面不震（原本第 3、6 聲會震）、名牌沒動（${touched.join("、") || "都沒有"}）`);
  const ft = tfs(front);
  // 自己名牌 10～98，格子 139、狗身 139×63.92%＝88.85：中心 x＝98＋20＋44.42＝162.42、腳 y＝318－4＝314 → translate(92.92, 314－136.23)
  // （v4：格子 112、離 8、中心 162、腳底線 98.9% → 腳 312.8；狗身中心差 0.42、腳差 1.2，都在 2 以內）
  ok(ft.every((f) => near(f.tx, FX0) && near(f.ty, 314 - 139 * 0.9801, 0.01)) && !!front && widthOf(front.e) === 139 && /transform-origin:50% 98\.01%/.test(String(styleOf(front.e).cssText)), `G5 正面格子 139、狗身離自己名牌 20、腳底線 98.01% 在手牌上緣往上 4（${ft[0]?.tx}, ${ft[0]?.ty}）`);
  ok(fadeOnly(front, 400) && ft[0]?.sx === 1 && ft[0]?.sy === 1 && ft[0]?.r === 0, `G10 正面吠叫：1 倍、不歪、位置不動（沒有彈出、撲、歪頭、縮小），只有最後 400 淡出（${ft[0]?.sx}, ${ft[0]?.r}°）`);
}
// ---------- 叫聲 ----------
{
  await play(1, 3, false);
  ok(starts.length === 1 && near(starts[0], 0.7, 0.03) && E.DOG_BARK_AT === 700 && startNames[0] === "dog-bark-side", `G6 看側面：dog-bark-side 在 700 那一刻播一次、不循環（${starts.map((s, i) => `${startNames[i]}@${s.toFixed(3)}`).join("、") || "沒播"}）`);
  await play(1, 0, false);
  ok(starts.length === 1 && near(starts[0], 0.7, 0.03) && startNames[0] === "dog-bark-front", `G6 看正面：dog-bark-front 在 700 那一刻播一次、不循環（${starts.map((s, i) => `${startNames[i]}@${s.toFixed(3)}`).join("、") || "沒播"}）`);
  await play(1, 3, true);
  ok(starts.length === 0, "G6 互動音效靜音：不播");
  E.setFxVolume(0);
  await play(1, 3, false);
  ok(starts.length === 0, "G6 音量 0：不播");
  E.setFxVolume(1);
}
// ---------- 同時 4 則都叫我 ----------
{
  recs.length = 0; t0 = Date.now();
  for (const f of [1, 2, 3, 1]) E.enqueueFx({ kind: "dog" as FxKind, from: f, to: 0, mySeat: 0, crack: true, muted: true });
  for (let i = 0; i < 300 && E.isFxBusy(); i++) await sleep(20);
  const fr = moves("dogBarkFront").map((x) => tfs(x)[0]?.tx).sort((a, b) => (a ?? 0) - (b ?? 0)), sd = moves("dogBarkSide").length;
  ok(fr.length === 3 && sd === 1 && near((fr[1] ?? 0) - (fr[0] ?? 0), 56) && near((fr[2] ?? 0) - (fr[1] ?? 0), 56), `G7 正面最多 3 隻、往中央每隻差 56（${fr.join("、")}），第 4 隻側面（${sd}）`);
  await play(1, 0);
  ok(moves("dogBarkFront").length === 1, "G7 前面的播完後，下一則照樣是正面（計數有還回去）");
}

// ---------- G8：錯開進場，位置不共用 ----------
{
  const G = globalThis as unknown as { innerWidth: number; innerHeight: number };
  G.innerWidth = 844; G.innerHeight = 390;
  recs.length = 0; t0 = Date.now();
  const enter: number[] = [];
  for (const [i, at] of [0, 1000, 2000, 4300].entries()) {
    await sleep(Math.max(0, at - (Date.now() - t0)));
    enter.push(Date.now() - t0);
    E.enqueueFx({ kind: "dog" as FxKind, from: [1, 2, 3, 1][i], to: 0, mySeat: 0, crack: true, muted: true });
  }
  for (let i = 0; i < 300 && E.isFxBusy(); i++) await sleep(20);
  // 每隻正面狗：哪一格（照 x：FX0、＋56、＋112）、什麼時候在畫面上（進場到 4200 結束）
  const dogs = moves("dogBarkFront").map((x) => ({ slot: Math.round((tfs(x)[0]!.tx - FX0) / 56), from: x.at - 600, to: x.at - 600 + 4200 })).sort((a, b) => a.from - b.from);
  const clash = dogs.some((a, i) => dogs.some((b, j) => i < j && a.slot === b.slot && a.from < b.to && b.from < a.to));
  ok(dogs.length === 4 && !clash, `G8 0／1000／2000／4300 進場：還在播的狗不共用位置（格 ${dogs.map((d) => d.slot).join("、")}，進場 ${enter.join("、")}）`);
  ok(dogs[3]?.slot === 0, `G8 4300 那隻拿回最早空出的第 1 格（${dogs[3]?.slot}；只數隻數會拿到第 3 格，和 2000 那隻疊在一起）`);
  // 中止：播到一半全部收掉，下一隻照樣從第 1 格開始；連叫 4 隻第 4 隻退回側面
  for (const f of [1, 2]) E.enqueueFx({ kind: "dog" as FxKind, from: f, to: 0, mySeat: 0, crack: true, muted: true });
  await sleep(900);
  E.abortFx();
  for (let i = 0; i < 100 && E.isFxBusy(); i++) await sleep(20);
  recs.length = 0;
  for (const f of [1, 2, 3, 1]) E.enqueueFx({ kind: "dog" as FxKind, from: f, to: 0, mySeat: 0, crack: true, muted: true });
  for (let i = 0; i < 300 && E.isFxBusy(); i++) await sleep(20);
  const xs = moves("dogBarkFront").map((x) => tfs(x)[0]?.tx).sort((a, b) => (a ?? 0) - (b ?? 0));
  ok(xs.length === 3 && near(xs[0], FX0) && near(xs[1], FX0 + 56) && near(xs[2], FX0 + 112) && moves("dogBarkSide").length === 1, `G8 中止後 3 格都還回來（${xs.join("、")}），第 4 隻照樣退回側面（${moves("dogBarkSide").length}）`);
}
// ---------- G9：只看下方那一家的手牌 ----------
{
  const G = globalThis as unknown as { innerWidth: number; innerHeight: number; location?: { pathname: string } };
  const box = (r: R, extra: Record<string, unknown> = {}) => { const e = el(); e.getBoundingClientRect = () => full(r); Object.assign(e.style as object, extra); return e; };
  const PATH = { mahjong: "/mahjong", big2: "/big2/room/1", thirteen: "/thirteen", pickred: "/pickred" } as const;
  for (const game of ["mahjong", "big2", "thirteen", "pickred"] as const) for (const [w, h] of [[844, 390], [667, 375], [1280, 720]]) {
    G.innerWidth = w; G.innerHeight = h; G.location = { pathname: PATH[game] };
    const sc = E.fxScale(w, h), foot = 139 * sc * 0.9801; // 格子左上到腳底線
    Object.assign(PLATE[0], { left: 10, top: h - 90, width: 88, height: 44 });
    const top = h - Math.round(60 * sc); // 自己那排上緣
    const mine = box({ left: 150, top, width: 500, height: 50 });
    const other = box({ left: 30, top: Math.round(h * 0.3), width: 40, height: h * 0.7 - 2 }); // 別家：上緣比較高、下緣也碰到畫面下方
    const seatMe = box({ left: 0, top: 0, width: 10, height: 10 }, { transform: "rotate(0deg)" }), seatL = box({ left: 0, top: 0, width: 10, height: 10 }, { transform: "rotate(90deg)" });
    seatMe.querySelectorAll = (q: string) => (q === "[data-th-hand] img" ? [mine] : []);
    seatL.querySelectorAll = (q: string) => (q === "[data-th-hand] img" ? [other] : []);
    const prMine = box({ left: 150, top, width: 500, height: 50 }, { zIndex: "20" }), prSea = box({ left: 300, top: Math.round(h * 0.4), width: 60, height: h * 0.6 - 2 }, { zIndex: "10" }), prFly = box({ left: 400, top: 20, width: 60, height: h - 24 }, { zIndex: "41" });
    const MAP: Record<string, El[]> = {
      [MJ_TILES]: game === "mahjong" ? [mine] : [], ".dz-ht.hand": [other], // 舊選擇器抓得到別的東西
      "[data-b2-hand]": game === "big2" ? [mine] : [],
      ".th-seat2": game === "thirteen" ? [seatL, seatMe] : [], "[data-th-hand] img": game === "thirteen" ? [other, mine] : [],
      ".pr-card[data-card]": game === "pickred" ? [prSea, prFly, prMine] : [], "[data-card]": game === "pickred" ? [prSea, prFly, prMine] : [],
    };
    qsa = (q) => MAP[q] ?? [];
    await play(1, 0);
    const y = (tfs(moves("dogBarkFront")[0])[0]?.ty ?? NaN) + foot;
    ok(near(y, top - 4 * sc, 0.01), `G9 ${game} ${w}×${h}：腳底＝自己那排上緣 ${top} − 4×${sc.toFixed(3)}（實際 ${y.toFixed(2)}；別家的牌上緣 ${Math.round(h * 0.3)} 不影響）`);
    qsa = () => [];
    await play(1, 0);
    const y2 = (tfs(moves("dogBarkFront")[0])[0]?.ty ?? NaN) + foot;
    ok(near(y2, h - 90 + 44 - 4 * sc, 0.01), `G9 ${game} ${w}×${h}：沒有手牌時用名牌下緣當備援（${y2.toFixed(2)}）`);
  }
  G.location = undefined;
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
