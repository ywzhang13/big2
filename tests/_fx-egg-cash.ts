// 互動特效「丟雞蛋」「砸錢」換新素材、新動畫（老闆 2026-12-07）：
//   G1 旁觀：蛋飛過去 → 砸中那一刻蛋液、蛋殼 6 片、短流痕、蛋黃；egg-crack1 一聲、排在砸中那一刻；流痕由上往下露出約 1.2 秒、整張 0.88 透明
//   G2 被丟的人：蛋愈飛愈大 → 蛋液 → 長流痕好幾條（約 2 秒露出）、蛋黃；動畫慢 1.2 倍也在保險 4 秒內自己播完（沒被中止）
//   G3 飛到一半中止：破蛋聲不響、動畫全部收掉；G4 不再載 Lottie，音效用剪掉開頭靜音的新檔
//   C1 砸錢旁觀（12-07 第三版：打中就貼在名牌上）：鈔票 14 張（平、捲輪流）＋金幣 3 枚照 CASH_SEQ 混著飛、走拋物線；
//      打中後貼在名牌範圍附近、彈一下停住、不往下掉，位置隨機散開；全部丟完停約 1 秒，17 個在 CASH_END 一起淡出；
//      聲音 swish 14、貼上的輕「叮」3、輕「啪」14，沒有「碰」；沒有金幣迸出、鈔票堆
//   C2 被丟的人：多一圈名牌金光（兩圈）和金色暗角；動畫慢 1.2 倍也在保險 4 秒內
//   C3 飛到一半中止：之後一聲都不響（排好的聲音也停掉）、不再發射；C4 載新的鈔票、金幣圖和剪過的 coin-1／coin-3，不載迸出、鈔票堆和舊素材
//   C5 預覽頁的「目前版」＝正式站 0b0fb65（setPreviewCashV0）：舊鈔票、金幣堆、舊音效照樣播；關掉後回到修改版
// 假 DOM、假 AudioContext 沿用 tests/_fx-love-rhythm.ts 的寫法，在 node 裡跑真的 engine.ts。
import type { FxKind, FxRunLog } from "../lib/mahjong/fx/engine";
import { el, installFakeDom, liveAnims, type El } from "./support/fake-dom";

const nameOf = new WeakMap<ArrayBuffer, string>();
const asked: string[] = [];
installFakeDom({
  fetch: async (url: string) => {
    asked.push(String(url));
    return {
      ok: true,
      blob: async () => new Blob(["x"]),
      arrayBuffer: async () => { const ab = new ArrayBuffer(8); nameOf.set(ab, String(url).replace(/^.*\/s\/|\.mp3$/g, "")); return ab; },
    };
  },
});
// 記下每一張放進特效層的圖（哪一張、什麼時候、動畫的關鍵格和長度）
type Shown = { k: string; t: number; frames: Keyframe[][]; opts: KeyframeAnimationOptions[]; w?: string; h?: string };
let shown: Shown[] = [];
const doc = (globalThis as unknown as { document: { createElement: () => El } }).document;
doc.createElement = () => {
  const layer = el(), ap = layer.appendChild as (c: El) => El;
  layer.appendChild = (c: El) => {
    const st = c.style as Record<string, string>;
    const rec: Shown = { k: String((c.dataset as Record<string, string>).k ?? "?"), t: performance.now(), frames: [], opts: [], w: st?.width, h: st?.height };
    shown.push(rec);
    const an = c.animate as (f: Keyframe[], o: KeyframeAnimationOptions) => unknown;
    c.animate = (f: Keyframe[], o: KeyframeAnimationOptions) => { rec.frames.push(f); rec.opts.push(o); return an(f, o); };
    return ap(c);
  };
  return layer;
};
type Played = { name: string; when: number; stoppedAt: number | null };
let played: Played[] = [];
const T0 = performance.now();
const acNow = () => (performance.now() - T0) / 1000;
const heard = (p: Played, now = acNow()) => p.when <= now && (p.stoppedAt === null || p.when < p.stoppedAt);
const param = (value = 0) => ({ value, setTargetAtTime(v: number) { this.value = v; } });
const node = () => ({ connect: (x: unknown) => x });
class FakeAC {
  get currentTime() { return acNow(); }
  state = "running"; destination = node();
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
  createGain() { return { ...node(), gain: param(1) }; }
  async decodeAudioData(ab: ArrayBuffer) { return { name: (nameOf.get(ab) ?? "?").replace(/\.v\d+$/, "") }; }
  createBufferSource() {
    let rec: Played | null = null;
    const s = { buffer: null as { name: string } | null, playbackRate: param(1),
      connect(g: unknown) { return g; },
      start(when: number) { rec = { name: s.buffer?.name ?? "?", when, stoppedAt: null }; played.push(rec); },
      stop() { if (!rec) throw new Error("InvalidStateError"); rec.stoppedAt ??= acNow(); } };
    return s;
  }
}
(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAC;

const E = await import("../lib/mahjong/fx/engine");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms: number) { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await sleep(20); } return true; }
const job = (kind: FxKind, from = 1, to = 0) => ({ kind, from, to, mySeat: 0, crack: true, muted: false });
const clean = (r: FxRunLog) => !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const idle = () => until(() => !E.isFxBusy(), 8000);
const acMs = (p: Played) => p.when * 1000 + T0; // 音訊時鐘換成 performance.now
const keys = (a: Shown[]) => a.map((s) => s.k);
const count = (a: Shown[], k: string | RegExp) => a.filter((s) => (typeof k === "string" ? s.k === k : k.test(s.k))).length;
const lastOp = (s: Shown) => Number(s.frames.at(-1)?.at(-1)?.opacity ?? 1);
async function playOne(kind: FxKind, to: number) {
  played = []; shown = [];
  const n0 = E.fxLog.length;
  ok(E.enqueueFx(job(kind, 1, to)), `收下${E.FX_LABEL[kind]}（${to === 0 ? "被丟的人" : "旁觀"}）`);
  await idle();
  return E.fxLog.slice(n0)[0];
}
/** 由上往下露出：clip-path 從 inset(0 0 100% 0) 到 inset(0 0 0% 0)，露完那一格在 reveal 毫秒；整張透明度 EGG_DRIP_OP */
function revealOf(s: Shown) {
  const f = s.frames[0] ?? [], o = s.opts[0] ?? {};
  const full = f.findIndex((x) => x.clipPath === "inset(0 0 0% 0)");
  return { from: f[0]?.clipPath, at: full > 0 ? Number(f[full].offset) * Number(o.duration) : NaN, op: f[0]?.opacity };
}

ok(await E.preloadFx(), "假 DOM 上預載完成");
E.setFxLayer(el() as unknown as HTMLElement);

// ---------- G1 旁觀 ----------
{
  const r = await playOne("egg", 2);
  ok(!!r && clean(r), `G1 旁觀：完整播完、沒有殘留（動畫 ${r?.done}/${r?.anims}、殘留 ${r?.left}、${r?.ms}ms）`);
  const egg = shown.find((s) => s.k === "eggWhole"), splat = shown.find((s) => /^splat[AB]$/.test(s.k));
  const after = shown.filter((s) => s !== egg);
  ok(keys(shown)[0] === "eggWhole" && !!splat && after.every((s) => s.t >= splat.t - 5), `G1 先飛整顆蛋，砸中後才出現其他的（${keys(shown).join("、")}）`);
  ok(!!egg && !!splat && splat.t - egg.t >= 470, `G1 蛋飛了 ${egg && splat ? Math.round(splat.t - egg.t) : "?"}ms 才砸開`);
  ok(count(shown, /^splat[AB]$/) === 1 && count(shown, /^shell[1-6]$/) === 6 && new Set(keys(shown).filter((k) => k.startsWith("shell"))).size === 6, "G1 蛋液 1 張（a 或 b）、蛋殼 1～6 各一片");
  ok(count(shown, "dripShort") === 1 && count(shown, "yolk") === 1 && count(shown, "dripLong") === 0, "G1 短流痕 1 條、蛋黃 1 顆，沒有長流痕");
  const d = revealOf(shown.find((s) => s.k === "dripShort")!);
  ok(d.from === "inset(0 0 100% 0)" && Math.abs(d.at - E.EGG_REVEAL) <= 1 && d.op === E.EGG_DRIP_OP, `G1 短流痕由上往下露出 ${Math.round(d.at)}ms、透明度 ${d.op}`);
  const y = shown.find((s) => s.k === "yolk")!, yf = y.frames[0];
  const ty = (i: number) => Number(/translate\([^,]+,([-\d.]+)px/.exec(String(yf[i].transform))?.[1]);
  ok(ty(1) > ty(0) && ty(2) === ty(1) && String(yf[0].easing).startsWith("cubic-bezier(.25,.6"), `G1 蛋黃往下滑 ${(ty(1) - ty(0)).toFixed(1)}px、愈滑愈慢（ease-out），滑完停住`);
  ok(after.every((s) => s.frames.length > 0 && lastOp(s) === 0), "G1 蛋液、蛋殼、流痕、蛋黃最後都淡出");
  const crack = played.filter((p) => p.name === "egg-crack1");
  ok(crack.length === 1 && played.length === 1 && Math.abs(acMs(crack[0]) - splat!.t) <= 30, `G1 egg-crack1 只響一聲、在砸中那一刻（差 ${crack[0] ? Math.round(acMs(crack[0]) - splat!.t) : "?"}ms），沒有別的聲音`);
}

// ---------- G2 被丟的人 ----------
{
  const r = await playOne("egg", 0);
  ok(!!r && clean(r) && r.ms * 1.2 < 4000, `G2 被丟的人：動畫慢 1.2 倍也在保險 4 秒內自己播完（${r?.ms}ms、動畫 ${r?.done}/${r?.anims}、中止 ${r?.aborted}）`);
  ok(count(shown, "eggWhole") === 1 && count(shown, /^splat[AB]$/) === 1 && count(shown, "dripLong") === E.EGG_STREAKS && count(shown, "yolk") === 1, `G2 蛋、蛋液、長流痕 ${count(shown, "dripLong")} 條、蛋黃（${keys(shown).join("、")}）`);
  ok(count(shown, /^shell/) === 0 && count(shown, "dripShort") === 0, "G2 沒有名牌上那套蛋殼、短流痕");
  const fly = shown.find((s) => s.k === "eggWhole")!.frames[0], sc = (k: Keyframe) => Number(/scale\(([\d.]+)\)/.exec(String(k.transform))?.[1]);
  ok(sc(fly.at(-1)!) > sc(fly[0]) * 3, `G2 蛋朝鏡頭飛來、愈飛愈大（${sc(fly[0]).toFixed(2)} → ${sc(fly.at(-1)!).toFixed(2)} 倍）`);
  const ds = shown.filter((s) => s.k === "dripLong").map(revealOf);
  ok(ds.every((d) => d.from === "inset(0 0 100% 0)" && Math.abs(d.at - E.EGG_ME_REVEAL) <= 1 && d.op === E.EGG_DRIP_OP), `G2 長流痕都由上往下露出約 2 秒（${ds.map((d) => Math.round(d.at)).join("／")}ms）`);
  const crack = played.filter((p) => p.name === "egg-crack1");
  ok(crack.length === 1 && played.length === 1, `G2 egg-crack1 一聲（${played.map((p) => p.name).join("、")}）`);
}

// ---------- G3 飛到一半中止 ----------
{
  played = []; shown = [];
  E.enqueueFx(job("egg", 1, 2));
  await sleep(200);
  E.abortFx();
  await idle();
  await sleep(600);
  ok(played.filter(heard).length === 0 && liveAnims() === 0, `G3 蛋飛到一半中止：破蛋聲沒響（${played.length} 聲）、動畫全部收掉（剩 ${liveAnims()}）`);
  ok(count(shown, /^splat/) === 0, "G3 中止後不會再砸開");
}

// ---------- C1 砸錢旁觀 ----------
/** 關鍵格裡的位置（translate 的 x、y）和最後一個 scale */
const xy = (k: Keyframe) => { const m = /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(String(k.transform)); return m ? { x: +m[1], y: +m[2] } : { x: NaN, y: NaN }; };
const scl = (k: Keyframe) => Number(/scale\(([-\d.]+)\)$/.exec(String(k.transform))?.[1]);
/** 某一格是第幾毫秒 */
const msOf = (s: Shown, k: Keyframe) => Number(k.offset) * Number(s.opts[0].duration);
// 砸錢要量「貼在名牌上」：給名牌一個位置（四家都放在畫面中間同一塊，起點、終點差不多同一點，方便直接量拋物線拱多高）
const PLATE = { left: 372, top: 177, width: 100, height: 36 }, PCX = PLATE.left + PLATE.width / 2, PCY = PLATE.top + PLATE.height / 2;
const gdoc = (globalThis as unknown as { document: { querySelector: (q: string) => unknown } }).document;
const qs0 = gdoc.querySelector;
gdoc.querySelector = (q: string) => (/data-fx-seat/.test(q) ? { ...el(), getBoundingClientRect: () => PLATE } : qs0(q));
const PIECE = /^(billFlat|billCurl|coin)$/;
{
  const r = await playOne("cash", 2);
  ok(!!r && clean(r) && r.ms * 1.2 < 3900, `C1 旁觀：完整播完、沒有殘留，動畫慢 1.2 倍也在 4 秒內、留 0.1 秒餘裕（${r?.ms}ms、動畫 ${r?.done}/${r?.anims}、殘留 ${r?.left}）`);
  const fly = shown.filter((s) => PIECE.test(s.k));
  ok(fly.map((s) => (s.k === "coin" ? "c" : "b")).join("") === E.CASH_SEQ && E.CASH_SEQ.length === 17, `C1 照順序飛出 ${fly.length} 個（${fly.map((s) => s.k).join("、")}）`);
  ok(count(shown, "billFlat") === 7 && count(shown, "billCurl") === 7 && count(shown, "coin") === 3, "C1 鈔票平的 7、捲的 7（輪流）、金幣 3，貼上的物件共 17");
  const bills = fly.filter((s) => s.k !== "coin").map((s) => s.k);
  ok(bills.every((k, i) => k === (i % 2 ? "billCurl" : "billFlat")), "C1 鈔票平的、捲的輪流");
  ok(!shown.some((s) => /coinBurst|cashPile/.test(s.k)) && count(shown, "cashRing") === 0 && count(shown, "vignette") === 0, "C1 沒有金幣迸出、鈔票堆；旁觀沒有金光圈、暗角");
  // 動作：一個物件一段動畫（飛＋貼上＋淡出）、逐格取樣（每格 ≤ 40ms）、等速；第一格、最後一格都是透明（淡入淡出）
  const one = fly.every((s) => s.frames.length === 1 && s.opts[0].easing === "linear");
  const dense = fly.every((s) => { const f = s.frames[0], d = Number(s.opts[0].duration); return f.slice(1).every((k, i) => (Number(k.offset) - Number(f[i].offset)) * d <= 40); });
  ok(one && dense, `C1 每個物件一段等速動畫、逐格取樣每格 ≤ 40ms（${fly.map((s) => s.frames[0]?.length).join("／")} 格），飛過去和貼上之間不換動畫`);
  ok(fly.every((s) => Number(s.frames[0][0].opacity) === 0 && lastOp(s) === 0), "C1 每個物件從透明淡入、最後淡出（沒有瞬間出現、消失）");
  // 重力拋物線：只看前 250ms（鈔票、金幣都還在飛、剛過最高點）。鈔票拱 40～70px、金幣 10～22px（照 844×390 的 1 倍）
  const rise = fly.map((s) => { const f = s.frames[0].filter((k) => msOf(s, k) <= 250).map(xy); return f[0].y - Math.min(...f.map((p) => p.y)); });
  const billRise = rise.filter((_, i) => fly[i].k !== "coin"), coinRise = rise.filter((_, i) => fly[i].k === "coin");
  ok(billRise.every((d) => d > 20) && coinRise.every((d) => d > 3) && Math.min(...billRise) > Math.max(...coinRise), `C1 走重力拋物線：鈔票拱起 ${billRise.map((d) => d.toFixed(0)).join("／")}px、金幣比較直 ${coinRise.map((d) => d.toFixed(0)).join("／")}px`);
  const gaps = fly.slice(1).map((s, i) => s.t - fly[i].t);
  ok(Math.max(...gaps) - Math.min(...gaps) > 15, `C1 發射間隔不一樣（${gaps.map((g) => g.toFixed(0)).join("／")}ms）`);
  // 貼上：淡出前的最後 0.6 秒，位置完全不動（不往下掉）、彈跳已停（大小 1 倍）；中心在名牌範圍附近（可略超出邊緣）
  const center = (s: Shown, k: Keyframe) => { const p = xy(k), w = parseFloat(String((s as Shown & { w: number }).w)), h = parseFloat(String((s as Shown & { h: number }).h)); return { x: p.x + w / 2, y: p.y + h / 2 }; };
  const still = fly.map((s) => {
    const d = Number(s.opts[0].duration), win = s.frames[0].filter((k) => msOf(s, k) >= d - E.CASH_FADE - 600 && msOf(s, k) <= d - E.CASH_FADE);
    const ps = win.map((k) => center(s, k));
    return { n: win.length, still: ps.every((p) => Math.abs(p.x - ps[0].x) < 0.01 && Math.abs(p.y - ps[0].y) < 0.01), s1: win.every((k) => Math.abs(scl(k) - 1) < 0.02), p: ps[0] };
  });
  ok(still.every((x) => x.n >= 15 && x.still && x.s1), `C1 貼上後停住不往下掉：淡出前 0.6 秒位置不動、大小回到 1 倍（${still.map((x) => x.n).join("／")} 格）`);
  const near = still.every((x) => Math.abs(x.p.x - PCX) <= PLATE.width * 0.55 + 0.5 && Math.abs(x.p.y - PCY) <= PLATE.height * 0.6 + 0.5);
  ok(near, `C1 17 個都貼在名牌範圍附近（相對名牌中心 ${still.map((x) => `${(x.p.x - PCX).toFixed(0)},${(x.p.y - PCY).toFixed(0)}`).join("／")}）`);
  ok(new Set(still.map((x) => `${x.p.x.toFixed(0)},${x.p.y.toFixed(0)}`)).size >= 8, "C1 每個貼的位置隨機、散開（不是疊在同一點）");
  // 貼上時彈一下：打中後放大超過 1.06 倍再回到 1 倍（飛行中最大 1 倍）
  ok(fly.every((s) => Math.max(...s.frames[0].map(scl)) > 1.06), `C1 貼上時彈一下（最大 ${fly.map((s) => Math.max(...s.frames[0].map(scl)).toFixed(2)).join("／")} 倍）`);
  // 一起淡出：17 個在同一刻收完（整段 CASH_END），淡出開始前都還是完全不透明
  const ends = fly.map((s) => s.t + Number(s.opts[0].duration) - fly[0].t);
  ok(ends.every((e) => Math.abs(e - E.CASH_END) <= 40), `C1 17 個一起在整段 ${E.CASH_END}ms 時收完（${ends.map((e) => Math.round(e)).join("／")}ms）`);
  const opAt = (s: Shown, ms: number) => { const f = s.frames[0], d = Number(s.opts[0].duration); return Number(f.reduce((b, k) => (Math.abs(Number(k.offset) * d - ms) < Math.abs(Number(b.offset) * d - ms) ? k : b)).opacity); };
  ok(fly.every((s) => opAt(s, Number(s.opts[0].duration) - E.CASH_FADE - 20) > 0.99), `C1 淡出前全部完全不透明，最後 ${E.CASH_FADE}ms 一起淡出`);
  const lastHitAbs = Math.max(...fly.map((s) => s.t - fly[0].t + (s.k === "coin" ? 310 : 440)));
  ok(E.CASH_END - E.CASH_FADE - lastHitAbs >= 900, `C1 全部丟完後名牌上停約 1 秒才淡出（最後打中最晚 ${Math.round(lastHitAbs)}ms、淡出 ${E.CASH_END - E.CASH_FADE}ms）`);
  const swish = played.filter((p) => p.name === "bill-swish"), coin = played.filter((p) => /^coin-[123]$/.test(p.name)), tile = played.filter((p) => p.name === "tile");
  ok(swish.length === 14 && coin.length === 3 && tile.length === 14 && played.length === 31, `C1 聲音：swish ${swish.length}、貼上的叮 ${coin.length}、貼上的啪 ${tile.length}，沒有碰或別的（共 ${played.length}：${[...new Set(played.map((p) => p.name))].join("、")}）`);
  const coins = fly.filter((s) => s.k === "coin"), billS = fly.filter((s) => s.k !== "coin");
  const dc = coin.map((p, i) => acMs(p) - coins[i].t), dt = tile.map((p, i) => acMs(p) - billS[i].t);
  ok(dc.every((d) => d >= 245 && d <= 320) && dt.every((d) => d >= 355 && d <= 450), `C1 貼上聲在打中那一刻（金幣 ${dc.map((d) => Math.round(d)).join("／")}ms、鈔票 ${dt.map((d) => Math.round(d)).join("／")}ms）`);
}

// ---------- C2 被丟的人 ----------
{
  const r = await playOne("cash", 0);
  ok(!!r && clean(r) && r.ms * 1.2 < 3900, `C2 被丟的人：完整播完，動畫慢 1.2 倍也在 4 秒內、留 0.1 秒餘裕（${r?.ms}ms）`);
  ok(count(shown, "cashRing") === 2 && count(shown, "vignette") === 1, `C2 名牌金光圈 ${count(shown, "cashRing")} 圈、金色暗角 ${count(shown, "vignette")}`);
  ok(count(shown, PIECE) === 17 && !shown.some((s) => /coinBurst|cashPile/.test(s.k)), "C2 一樣貼 17 個，沒有迸出、鈔票堆");
  const swish = played.filter((p) => p.name === "bill-swish").length, coin = played.filter((p) => /^coin-[123]$/.test(p.name)).length, tile = played.filter((p) => p.name === "tile").length;
  ok(swish === 14 && coin === 3 && tile === 14 && played.length === 31, `C2 聲音一樣：swish ${swish}、叮 ${coin}、啪 ${tile}`);
}

// ---------- C3 飛到一半中止 ----------
{
  played = []; shown = [];
  E.enqueueFx(job("cash", 1, 2));
  await sleep(400);
  E.abortFx();
  const n = played.length, at = performance.now();
  await idle();
  await sleep(1500);
  const late = played.filter((p) => acMs(p) > at + 5 && heard(p));
  ok(played.length === n && late.length === 0 && liveAnims() === 0, `C3 發射 0.4 秒時中止：之後一聲都沒響（排好還沒到點的 ${played.filter((p) => acMs(p) > at + 5).length} 聲也停掉）、動畫全部收掉（剩 ${liveAnims()}）`);
  ok(count(shown, PIECE) < 17, `C3 中止後不再發射（只飛出 ${count(shown, PIECE)} 個）`);
}
gdoc.querySelector = qs0;

// ---------- C4 砸錢素材 ----------
ok(["cash-bill-flat.webp", "cash-bill-curl.webp", "cash-coin.webp", "s/coin-1.v2.mp3", "s/coin-3.v2.mp3", "s/coin-2.mp3"].every((f) => asked.some((u) => u.endsWith("/" + f))), "C4 載新的鈔票、金幣，coin-1／coin-3 用剪過的 v2");
ok(!asked.some((u) => /cash-coin-burst|cash-pile/.test(u)), "C4 不載金幣迸出、鈔票堆（已拿掉）");
ok(!asked.some((u) => /bill-classic|bill-green|coins-stack|coin-stack|\/s\/coin-[13]\.mp3$/.test(u)), "C4 正式遊戲不載舊鈔票、金幣堆、coin-stack、沒剪過的 coin-1／coin-3");

// ---------- C5 預覽頁的目前版（正式站 0b0fb65） ----------
{
  await E.preloadPreviewCashV0();
  ok(["s/coin-stack.mp3", "s/coin-1.mp3", "s/coin-3.mp3"].every((f) => asked.some((u) => u.endsWith("/" + f))), "C5 預覽頁另外載目前版的舊音效（coin-stack、沒剪過的 coin-1／coin-3）");
  E.setPreviewCashV0(true);
  const r = await playOne("cash", 2);
  E.setPreviewCashV0(false);
  const swish = played.filter((p) => p.name === "bill-swish").length, coin = played.filter((p) => /^coin-[123]$/.test(p.name)).length, stack = played.filter((p) => p.name === "coin-stack").length;
  ok(!!r && clean(r) && swish === 10 && coin === 10 && stack === 1 && played.length === 21, `C5 目前版照正式站播完（${r?.ms}ms、swish ${swish}、叮 ${coin}、金幣堆 ${stack}）`);
  ok(count(shown, "v0-billA") === 5 && count(shown, "v0-billB") === 5 && count(shown, "v0-coins") === 1 && count(shown, PIECE) === 0, "C5 目前版是舊鈔票兩種各 5 張、最後金幣堆 1，不用新素材");
  ok(shown.filter((s) => /^v0-bill/.test(s.k)).every((s) => s.frames.length === 2), "C5 目前版每張鈔票兩段動畫（飛過去、打中後彈開落下）");
  const r2 = await playOne("cash", 2);
  ok(!!r2 && clean(r2) && count(shown, PIECE) === 17 && !shown.some((s) => s.k.startsWith("v0-")), "C5 關掉後回到修改版");
}

// ---------- G4 素材 ----------
ok(!asked.some((u) => /lottie/.test(u)), "G4 不再載 Lottie（lottie_light、lottie-egg-broken）");
ok(asked.some((u) => /\/egg-whole\.webp$/.test(u)) && asked.some((u) => /\/s\/egg-crack1\.v2\.mp3$/.test(u)) && !asked.some((u) => /\/s\/egg-crack1\.mp3$/.test(u)), "G4 載新的蛋圖、剪掉開頭靜音的 egg-crack1.v2");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
