// 互動特效「丟雞蛋」「砸錢」換新素材、新動畫（老闆 2026-12-07）：
//   G1 旁觀：蛋飛過去 → 砸中那一刻蛋液、蛋殼 6 片、短流痕、蛋黃；egg-crack1 一聲、排在砸中那一刻；流痕由上往下露出約 1.2 秒、整張 0.88 透明
//   G2 被丟的人：蛋愈飛愈大 → 蛋液 → 長流痕好幾條（約 2 秒露出）、蛋黃；動畫慢 1.2 倍也在保險 4 秒內自己播完（沒被中止）
//   G3 飛到一半中止：破蛋聲不響、動畫全部收掉；G4 不再載 Lottie，音效用剪掉開頭靜音的新檔
//   C1 砸錢旁觀：鈔票 7 張（平、捲輪流）＋金幣 3 枚照 CASH_SEQ 混著飛；swish 7、叮 3（在金幣砸中時）、碰 1（金幣迸出那一刻）；鈔票堆出現到淡出約 1.5 秒
//   C2 被丟的人：多一圈名牌金光（兩圈）和金色暗角；動畫慢 1.2 倍也在保險 4 秒內
//   C3 飛到一半中止：之後一聲都不響、不會迸出；C4 載新的鈔票、金幣圖和剪過的 coin-1／coin-3，不再載舊鈔票、金幣堆、coin-stack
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
type Shown = { k: string; t: number; frames: Keyframe[][]; opts: KeyframeAnimationOptions[] };
let shown: Shown[] = [];
const doc = (globalThis as unknown as { document: { createElement: () => El } }).document;
doc.createElement = () => {
  const layer = el(), ap = layer.appendChild as (c: El) => El;
  layer.appendChild = (c: El) => {
    const rec: Shown = { k: String((c.dataset as Record<string, string>).k ?? "?"), t: performance.now(), frames: [], opts: [] };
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
{
  const r = await playOne("cash", 2);
  ok(!!r && clean(r) && r.ms * 1.2 < 3900, `C1 旁觀：完整播完、沒有殘留，動畫慢 1.2 倍也在 4 秒內、留 0.1 秒餘裕（${r?.ms}ms、動畫 ${r?.done}/${r?.anims}、殘留 ${r?.left}）`);
  const fly = shown.filter((s) => /^(billFlat|billCurl|coin)$/.test(s.k));
  ok(fly.map((s) => (s.k === "coin" ? "c" : "b")).join("") === E.CASH_SEQ && E.CASH_SEQ.length === 10, `C1 照順序飛出 ${fly.length} 個（${fly.map((s) => s.k).join("、")}）`);
  ok(count(shown, "billFlat") === 4 && count(shown, "billCurl") === 3 && count(shown, "coin") === 3, "C1 鈔票平的 4、捲的 3（輪流）、金幣 3");
  const bills = fly.filter((s) => s.k !== "coin").map((s) => s.k);
  ok(bills.every((k, i) => k === (i % 2 ? "billCurl" : "billFlat")), "C1 鈔票平的、捲的輪流");
  ok(count(shown, "coinBurst") === 1 && count(shown, "cashPile") === 1 && count(shown, "cashRing") === 0 && count(shown, "vignette") === 0, "C1 最後金幣迸出 1、鈔票堆 1；旁觀沒有金光圈、暗角");
  const swish = played.filter((p) => p.name === "bill-swish"), coin = played.filter((p) => /^coin-[123]$/.test(p.name)), thud = played.filter((p) => p.name === "thud");
  ok(swish.length === 7 && coin.length === 3 && thud.length === 1 && played.length === 11, `C1 聲音：swish ${swish.length}、叮 ${coin.length}、碰 ${thud.length}，沒有別的（共 ${played.length}）`);
  // 叮：在金幣砸中那一刻（飛 300～340ms 之後）；碰：在金幣迸出那一刻
  const coins = fly.filter((s) => s.k === "coin");
  const dt = coin.map((p, i) => acMs(p) - coins[i].t);
  ok(dt.every((d) => d >= 290 && d <= 380), `C1 叮聲在金幣砸中時（發射後 ${dt.map((d) => Math.round(d)).join("／")}ms）`);
  const bu = shown.find((s) => s.k === "coinBurst")!;
  ok(Math.abs(acMs(thud[0]) - bu.t) <= 30 && coin.every((p) => acMs(p) <= acMs(thud[0])), `C1 碰聲在金幣迸出那一刻（差 ${Math.round(acMs(thud[0]) - bu.t)}ms），在所有叮聲之後`);
  const pile = shown.find((s) => s.k === "cashPile")!, pf = pile.frames[0], dur = Number(pile.opts[0].duration);
  const hold = (Number(pf[2].offset) - Number(pf[1].offset)) * dur;
  ok(Math.abs(hold - E.CASH_PILE_MS) <= 1 && Math.abs(Number(pf[2].offset) * dur - 1500) <= 1 && Number(pf[1].opacity) === 1 && Number(pf.at(-1)!.opacity) === 0 && Math.abs(pile.t - bu.t) <= 5, `C1 鈔票堆和迸出同時出現、停 ${Math.round(hold)}ms 再淡出`);
  ok(shown.filter((s) => s.k !== "cashRing").every((s) => s.frames.length > 0 && lastOp(s) === 0), "C1 鈔票、金幣、迸出、鈔票堆最後都淡出");
}

// ---------- C2 被丟的人 ----------
{
  const r = await playOne("cash", 0);
  ok(!!r && clean(r) && r.ms * 1.2 < 3900, `C2 被丟的人：完整播完，動畫慢 1.2 倍也在 4 秒內、留 0.1 秒餘裕（${r?.ms}ms）`);
  ok(count(shown, "cashRing") === 2 && count(shown, "vignette") === 1, `C2 名牌金光圈 ${count(shown, "cashRing")} 圈、金色暗角 ${count(shown, "vignette")}`);
  const swish = played.filter((p) => p.name === "bill-swish").length, coin = played.filter((p) => /^coin-[123]$/.test(p.name)).length, thud = played.filter((p) => p.name === "thud").length;
  ok(swish === 7 && coin === 3 && thud === 1, `C2 聲音一樣：swish ${swish}、叮 ${coin}、碰 ${thud}`);
}

// ---------- C3 飛到一半中止 ----------
{
  played = []; shown = [];
  E.enqueueFx(job("cash", 1, 2));
  await sleep(400);
  E.abortFx();
  const n = played.length;
  await idle();
  await sleep(1500);
  ok(played.length === n && played.filter((p) => p.name === "thud").length === 0 && liveAnims() === 0, `C3 發射 0.4 秒時中止：之後一聲都沒響（前 ${n}、後 ${played.length}）、動畫全部收掉（剩 ${liveAnims()}）`);
  ok(count(shown, "coinBurst") === 0 && count(shown, "cashPile") === 0, "C3 中止後不會迸出、不出鈔票堆");
}

// ---------- C4 砸錢素材 ----------
ok(["cash-bill-flat.webp", "cash-bill-curl.webp", "cash-coin.webp", "cash-coin-burst.webp", "cash-pile.webp", "s/coin-1.v2.mp3", "s/coin-3.v2.mp3", "s/coin-2.mp3"].every((f) => asked.some((u) => u.endsWith("/" + f))), "C4 載新的鈔票、金幣、迸出、鈔票堆，coin-1／coin-3 用剪過的 v2");
ok(!asked.some((u) => /bill-classic|bill-green|coins-stack|coin-stack|\/s\/coin-[13]\.mp3$/.test(u)), "C4 不再載舊鈔票、金幣堆、coin-stack、沒剪過的 coin-1／coin-3");

// ---------- G4 素材 ----------
ok(!asked.some((u) => /lottie/.test(u)), "G4 不再載 Lottie（lottie_light、lottie-egg-broken）");
ok(asked.some((u) => /\/egg-whole\.webp$/.test(u)) && asked.some((u) => /\/s\/egg-crack1\.v2\.mp3$/.test(u)) && !asked.some((u) => /\/s\/egg-crack1\.mp3$/.test(u)), "G4 載新的蛋圖、剪掉開頭靜音的 egg-crack1.v2");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
