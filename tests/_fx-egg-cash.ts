// 互動特效「丟雞蛋」「砸錢」換新素材、新動畫（老闆 2026-12-07）：
//   G1 旁觀：蛋飛過去、放大成影片第一格那顆蛋 → 砸中那一刻接 A 支透明影片（播一次）→ ended 後換最後一格靜止圖（同位置、先放圖再拿影片）停留、淡出；
//      egg-crack1 一聲在砸中那一刻；整段（飛行＋影片＋停留＋淡出）≤3.3 秒
//   G2 被丟的人：B 支在畫面中間大尺寸播、正方形不變形；砸中那一下畫面輕震、播完拿掉；慢 1.2 倍也在保險 4 秒內
//   G3 飛到一半中止：破蛋聲不響、影片不播；影片播到一半、靜止圖停留中中止：影片、靜止圖、畫面輕震都停掉拿掉，不改播 Lottie
//   G4 素材：預載蛋圖、A／B 兩支 WebM 和靜止圖、退回版 Lottie，不再載第一版影片和 39de1c8 那批圖；G5 影片被擋或卡住：退回 Lottie 破蛋
//   C1 砸錢旁觀（12-07 第三版：打中就貼在名牌上）：鈔票 14 張（平、捲輪流）＋金幣 3 枚照 CASH_SEQ 混著飛、走拋物線；
//      打中後貼在名牌範圍附近、彈一下停住、不往下掉，位置隨機散開；全部丟完停約 1 秒，17 個在 CASH_END 一起淡出；
//      聲音 swish 14、貼上的輕「叮」3、輕「啪」14，沒有「碰」；沒有金幣迸出、鈔票堆
//   C2 被丟的人：多一圈名牌金光（兩圈）和金色暗角；動畫慢 1.2 倍也在保險 4 秒內
//   C3 飛到一半中止：之後一聲都不響（排好的聲音也停掉）、不再發射；C4 載新的鈔票、金幣圖和剪過的 coin-1／coin-3，不載迸出、鈔票堆和舊素材
//   C5 預覽對照用的「目前版」開關已拿掉（定案）
//   C6 貼在名牌上的大小縮 10%（老闆 2026-12-08）：停住後是 CASH_STUCK＝0.9 倍（改前 1 倍），旁觀、被丟的人、發送者都一樣；打中那一刻仍是 1 倍（飛行不變）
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
      text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }),
      arrayBuffer: async () => { const ab = new ArrayBuffer(8); nameOf.set(ab, String(url).replace(/^.*\/s\/|\.mp3$/g, "")); return ab; },
    };
  },
});
// 記下每一張放進特效層的圖（哪一張、什麼時候、動畫的關鍵格和長度）
type Shown = { k: string; t: number; frames: Keyframe[][]; opts: KeyframeAnimationOptions[]; w?: string; h?: string; css?: string; set?: string; videoIn?: boolean };
let shown: Shown[] = [];
const doc = (globalThis as unknown as { document: { createElement: (tag?: string) => El } }).document;
// 假 <video>：videoMode＝ok 正常播（EGG_VIDEO_MS 後 ended）、reject 被擋（play 被拒）、hang 叫了不播（play 一直沒回）
type Vid = { el: El; plays: number; pauses: number; ended: number; readonly parent: El | null };
const vids: Vid[] = [];
let videoMode: "ok" | "reject" | "hang" = "ok";
/** 影片只有一個（預載時建的、重複用）：每項測試前把計數歸零 */
const resetVid = () => vids.forEach((v) => { v.plays = 0; v.pauses = 0; v.ended = 0; });
function fakeVideo(e: El) {
  const on = new Map<string, Set<() => void>>();
  const fire = (t: string) => [...(on.get(t) ?? [])].forEach((f) => f());
  let endT: ReturnType<typeof setTimeout> | undefined;
  const rec: Vid = { el: e, plays: 0, pauses: 0, ended: 0, get parent() { return e.parent; } };
  vids.push(rec);
  Object.assign(e, {
    currentTime: 0, setAttribute() {},
    addEventListener(t: string, f: () => void, o?: { once?: boolean }) {
      const g = o?.once ? () => { on.get(t)?.delete(g); f(); } : f;
      if (!on.has(t)) on.set(t, new Set());
      on.get(t)!.add(g);
    },
    removeEventListener(t: string, f: () => void) { on.get(t)?.delete(f); },
    load() { setTimeout(() => fire("loadeddata"), 5); },
    play() {
      if (videoMode === "reject") return Promise.reject(new Error("NotAllowedError"));
      if (videoMode === "hang") return new Promise(() => {});
      rec.plays++;
      endT = setTimeout(() => { rec.ended++; fire("ended"); }, E.EGG_VIDEO_MS);
      return Promise.resolve();
    },
    pause() { clearTimeout(endT); rec.pauses++; },
  });
}
doc.createElement = (tag?: string) => {
  const layer = el(), ap = layer.appendChild as (c: El) => El;
  if (tag === "video") fakeVideo(layer);
  layer.appendChild = (c: El) => {
    const st = c.style as Record<string, string>;
    const ds = c.dataset as Record<string, string>;
    // videoIn：放進來那一刻影片還在不在同一層（靜止圖要先放、影片後拿，中間不會空一格）
    const rec: Shown = { k: String(ds.k ?? "?"), t: performance.now(), frames: [], opts: [], w: st?.width, h: st?.height, css: st?.cssText, set: ds.set, videoIn: layer.children.some((x) => (x.dataset as Record<string, string>).k === "eggVideo") };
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

ok(await E.preloadFx(), "假 DOM 上預載完成");
E.setFxLayer(el() as unknown as HTMLElement);

const askedAtPreload = asked.slice(); // 預載時抓了哪些檔（C5 的預覽目前版會另外抓舊檔，G4 只看這份）

// ---------- G1 旁觀（A 支影片＋靜止圖） ----------
/** 最後一格的 scale */
const lastScale = (s: Shown) => Number(/scale\(([\d.]+)\)/.exec(String(s.frames[0]?.at(-1)?.transform))?.[1]);
const vidOf = (k: string) => vids.find((v) => (v.el.dataset as Record<string, string>).set === k);
/** 畫面輕震：假的 [data-mj-shake]，記下加過、還留著哪些 class */
const stage = { added: [] as string[], now: new Set<string>() };
const stageEl = { ...el(), classList: { add: (c: string) => { stage.added.push(c); stage.now.add(c); }, remove: (c: string) => { stage.now.delete(c); } } };
const docQ = (globalThis as unknown as { document: { querySelector: (q: string) => unknown } }).document;
const qsEgg = docQ.querySelector;
docQ.querySelector = (q: string) => (q === "[data-mj-shake]" ? stageEl : qsEgg(q));
{
  resetVid();
  const r = await playOne("egg", 2);
  ok(!!r && clean(r) && r.ms <= 3300 && r.ms * 1.2 < 3900, `G1 旁觀：完整播完、沒有殘留，整段（飛行＋影片＋停留＋淡出）≤3.3 秒、慢 1.2 倍也在 4 秒內（${r?.ms}ms、動畫 ${r?.done}/${r?.anims}、殘留 ${r?.left}）`);
  const egg = shown.find((s) => s.k === "eggWhole"), vid = shown.find((s) => s.k === "eggVideo"), still = shown.find((s) => s.k === "eggStill");
  ok(keys(shown).join("、") === "eggWhole、eggVideo、eggStill", `G1 先飛整顆蛋，砸中接影片、播完換靜止圖，沒有 Lottie（${keys(shown).join("、")}）`);
  ok(vid?.set === "a", `G1 旁觀播 A 支（名牌用）（${vid?.set}）`);
  ok(!!egg && !!vid && vid.t - egg.t >= 470, `G1 蛋飛了 ${egg && vid ? Math.round(vid.t - egg.t) : "?"}ms 才接影片`);
  ok(!!egg && Math.abs(lastScale(egg) - (150 * 0.45) / 26) < 0.02, `G1 蛋飛到時放大成影片第一格那顆蛋的大小（${egg ? lastScale(egg).toFixed(2) : "?"} 倍）`);
  const v = vidOf("a");
  ok(!!v && v.plays === 1 && v.parent === null && v.pauses >= 1 && v.ended === 1, `G1 影片播一次、播完自己結束（ended）、暫停並從畫面拿掉（播 ${v?.plays}、ended ${v?.ended}、還在畫面上 ${v?.parent !== null}）`);
  ok(!!still && !!vid && Math.abs(still.t - vid.t - E.EGG_VIDEO_MS) <= 40, `G1 影片播完（${E.EGG_VIDEO_MS}ms）才換靜止圖（${still && vid ? Math.round(still.t - vid.t) : "?"}ms）`);
  ok(!!still && !!vid && still.css === vid.css && still.videoIn === true, `G1 靜止圖和影片同一個位置、大小，先放圖再拿影片（不會跳、不會空一格）（${still?.css}）`);
  const sf = still?.frames[0] ?? [], so = still?.opts[0];
  ok(sf.length === 3 && Number(sf[0].opacity) === 1 && Number(sf[1].opacity) === 1 && Number(sf[2].opacity) === 0 && Number(so?.duration) === E.EGG_HOLD + E.EGG_FADE && Math.abs(Number(sf[1].offset) * Number(so?.duration) - E.EGG_HOLD) < 1, `G1 靜止圖停 ${E.EGG_HOLD}ms 再淡出 ${E.EGG_FADE}ms`);
  ok(stage.added.length === 0, "G1 旁觀不震整個畫面（只抖名牌）");
  const crack = played.filter((p) => p.name === "egg-crack1");
  ok(crack.length === 1 && played.length === 1 && Math.abs(acMs(crack[0]) - vid!.t) <= 30, `G1 egg-crack1 只響一聲、在砸中那一刻（差 ${crack[0] && vid ? Math.round(acMs(crack[0]) - vid.t) : "?"}ms）`);
}

// ---------- G2 被丟的人（B 支影片） ----------
{
  resetVid();
  const r = await playOne("egg", 0);
  ok(!!r && clean(r) && r.ms <= 3300 && r.ms * 1.2 < 3900, `G2 被丟的人：整段 ≤3.3 秒、慢 1.2 倍也在 4 秒內自己播完（${r?.ms}ms、中止 ${r?.aborted}）`);
  const vid = shown.find((s) => s.k === "eggVideo");
  ok(keys(shown).join("、") === "eggWhole、eggVideo、eggStill" && vid?.set === "b" && vidOf("b")?.plays === 1 && (vidOf("a")?.plays ?? 0) === 0, `G2 被丟的人播 B 支（全螢幕用），播完換靜止圖（${keys(shown).join("、")}、${vid?.set}）`);
  const m = /left:([-\d.]+)px;top:([-\d.]+)px;width:([\d.]+)px;height:([\d.]+)px/.exec(String(vid?.css));
  const [l, t, w, h] = m ? m.slice(1).map(Number) : [NaN, NaN, NaN, NaN];
  ok(Math.abs(l + w / 2 - 844 / 2) < 1 && Math.abs(t + h / 2 - 390 * 0.47) < 1 && w > 400, `G2 影片在畫面中間大尺寸播（${Math.round(w)}×${Math.round(h)}）`);
  ok(w === h, "G2 影片是正方形，不拉變形");
  // 只縮不放：B 支原圖 1280，畫在畫面上的寬度（CSS px）不超過 1280；小螢幕照畫面縮小
  const g = globalThis as unknown as { innerWidth: number; innerHeight: number };
  const [w0, h0] = [g.innerWidth, g.innerHeight], shook0 = stage.added.slice();
  const widths: number[] = [];
  for (const [iw, ih] of [[3840, 2160], [1280, 720], [390, 844]]) {
    g.innerWidth = iw; g.innerHeight = ih;
    resetVid(); shown = [];
    await playOne("egg", 0);
    const mm = /width:([\d.]+)px/.exec(String(shown.find((x) => x.k === "eggVideo")?.css));
    widths.push(mm ? +mm[1] : NaN);
  }
  g.innerWidth = w0; g.innerHeight = h0;
  ok(widths[0] === 1280 && widths[1] > 800 && widths[1] <= 1280 && widths[2] <= 390 * 0.95 + 0.01, `G2 被丟的人影片寬度只縮不放：4K 螢幕 ${widths[0]}（上限 1280）、1280×720 ${Math.round(widths[1])}、手機直向 390 寬 ${Math.round(widths[2])}`);
  stage.added = shook0; // 上面為了量尺寸多播了幾次，輕震的紀錄還原成第一次那一則的
  ok(stage.added.join() === "mjfx-shk-s" && stage.now.size === 0, `G2 砸中那一下畫面輕震一次、播完拿掉（${stage.added.join("、")}）`);
  stage.added.length = 0;
}

// ---------- G3 中止 ----------
{
  // 飛到一半中止：破蛋聲不響、不接影片
  resetVid(); played = []; shown = [];
  E.enqueueFx(job("egg", 1, 2));
  await sleep(200);
  E.abortFx();
  await idle();
  await sleep(600);
  ok(played.filter(heard).length === 0 && liveAnims() === 0 && vids.every((v) => v.plays === 0), `G3 蛋飛到一半中止：破蛋聲沒響、動畫全部收掉、影片沒開始播（剩 ${liveAnims()}）`);
  // 影片播到一半中止：影片馬上暫停、拿掉，畫面輕震拿掉，不換靜止圖、不退回 Lottie
  resetVid(); played = []; shown = []; stage.added.length = 0;
  const n0 = E.fxLog.length;
  E.enqueueFx(job("egg", 1, 0));
  await sleep(800);
  const v = vidOf("b"), playing = !!v && v.plays === 1 && v.parent !== null, shook = stage.now.has("mjfx-shk-s");
  E.abortFx();
  const n = played.length;
  await idle();
  await sleep(600);
  ok(playing && v.parent === null && v.pauses >= 1 && v.ended === 0, `G3 影片播到一半中止：馬上暫停、從畫面拿掉（中止前在播 ${playing}、之後還在畫面上 ${v?.parent !== null}）`);
  ok(shook && stage.now.size === 0, `G3 畫面輕震中止時也拿掉（中止前在震 ${shook}）`);
  ok(played.length === n && liveAnims() === 0 && count(shown, "eggLottie") === 0 && count(shown, "eggStill") === 0 && E.fxLog.slice(n0)[0]?.left === 0, "G3 中止後不再響、沒有殘留、不換靜止圖、不改播 Lottie");
  // 靜止圖停留中中止：靜止圖的淡出取消、拿掉
  resetVid(); played = []; shown = [];
  const n1 = E.fxLog.length;
  E.enqueueFx(job("egg", 1, 2));
  await sleep(480 + E.EGG_VIDEO_MS + 300);
  const st = shown.find((s) => s.k === "eggStill");
  E.abortFx();
  await idle();
  const r = E.fxLog.slice(n1)[0];
  ok(!!st && liveAnims() === 0 && !!r && r.aborted && r.left === 0, `G3 靜止圖停留中中止：淡出取消、拿掉，沒有殘留（中止前有靜止圖 ${!!st}、殘留 ${r?.left}）`);
}

// ---------- G5 影片播不起來：退回正式站原本的 Lottie 破蛋 ----------
for (const mode of ["reject", "hang"] as const) {
  resetVid();
  videoMode = mode;
  const r = await playOne("egg", 2);
  videoMode = "ok";
  const v = vidOf("a");
  ok(!!r && clean(r) && count(shown, "eggLottie") === 1 && count(shown, "eggStill") === 0, `G5 影片${mode === "reject" ? "被擋（play 被拒）" : "叫了不播（卡住）"}：改播 Lottie 破蛋、完整播完沒有殘留（${keys(shown).join("、")}、${r?.ms}ms）`);
  ok(!!v && v.parent === null && v.pauses >= 1, `G5 播不起來的影片暫停並從畫面拿掉（不會留空白或黑框）`);
  const vi = shown.findIndex((s) => s.k === "eggVideo"), li = shown.findIndex((s) => s.k === "eggLottie");
  const late = mode === "hang" && li >= 0 && vi >= 0 ? shown[li].t - shown[vi].t : 0;
  ok(vi >= 0 && li > vi && (mode === "reject" ? shown[li]!.t - shown[vi]!.t < 30 : late >= E.EGG_VIDEO_START_MS - 5 && late < E.EGG_VIDEO_START_MS + 60), `G5 試過影片才退回${mode === "hang" ? `（等 ${Math.round(late)}ms）` : "（馬上）"}`);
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
  // 重力拋物線：量「比起點到落點那條直線高多少」（arc），不量「比起點高多少」（落點比起點低時會量不到，老柯 2026-12-07 抓到約 5% 會隨機失敗）。
  // 飛行段＝位置還沒停在落點的那幾格；拋物線的重力加速度 g 用飛行段頭、中、尾三點算（取樣不等距也準），arc＝g·fly²／8。
  // fly 只知道落在「最後一格飛行」和「第一格停住」之間（每格 ≤ 40ms），所以算出上下限：鈔票拱 40～70px、金幣 10～22px（844×390 的 1 倍）
  const arcOf = (s: Shown) => {
    const f = s.frames[0], p = f.map(xy), end = p[p.length - 1];
    let last = p.length - 1;
    while (last > 0 && Math.abs(p[last].x - end.x) < 1e-6 && Math.abs(p[last].y - end.y) < 1e-6) last--;
    const t = (i: number) => msOf(s, f[i]), m = Math.floor(last / 2);
    if (last < 2) return { lo: 0, hi: 0 };
    const g = (2 * ((p[last].y - p[m].y) / (t(last) - t(m)) - (p[m].y - p[0].y) / (t(m) - t(0)))) / (t(last) - t(0));
    const fly0 = t(last) - t(0), fly1 = t(last + 1) - t(0);
    return { lo: (g * fly0 * fly0) / 8, hi: (g * fly1 * fly1) / 8 };
  };
  const arcs = fly.map(arcOf);
  const billArc = arcs.filter((_, i) => fly[i].k !== "coin"), coinArc = arcs.filter((_, i) => fly[i].k === "coin");
  const fmt = (a: { lo: number; hi: number }[]) => a.map((d) => `${d.lo.toFixed(0)}～${d.hi.toFixed(0)}`).join("／");
  ok(billArc.every((d) => d.lo > 20) && coinArc.every((d) => d.lo > 4) && Math.min(...billArc.map((d) => d.lo)) > Math.max(...coinArc.map((d) => d.hi)), `C1 走重力拋物線（比起點到落點的直線高）：鈔票 ${fmt(billArc)}px、金幣比較直 ${fmt(coinArc)}px`);
  const gaps = fly.slice(1).map((s, i) => s.t - fly[i].t);
  ok(Math.max(...gaps) - Math.min(...gaps) > 15, `C1 發射間隔不一樣（${gaps.map((g) => g.toFixed(0)).join("／")}ms）`);
  // 貼上：淡出前的最後 0.6 秒，位置完全不動（不往下掉）、彈跳已停（大小 CASH_STUCK 倍）；中心在名牌範圍附近（可略超出邊緣）
  const center = (s: Shown, k: Keyframe) => { const p = xy(k), w = parseFloat(String((s as Shown & { w: number }).w)), h = parseFloat(String((s as Shown & { h: number }).h)); return { x: p.x + w / 2, y: p.y + h / 2 }; };
  const still = fly.map((s) => {
    const d = Number(s.opts[0].duration), win = s.frames[0].filter((k) => msOf(s, k) >= d - E.CASH_FADE - 600 && msOf(s, k) <= d - E.CASH_FADE);
    const ps = win.map((k) => center(s, k));
    return { n: win.length, still: ps.every((p) => Math.abs(p.x - ps[0].x) < 0.01 && Math.abs(p.y - ps[0].y) < 0.01), s1: win.every((k) => Math.abs(scl(k) - E.CASH_STUCK) < 0.02), p: ps[0] };
  });
  ok(still.every((x) => x.n >= 15 && x.still && x.s1), `C1 貼上後停住不往下掉：淡出前 0.6 秒位置不動、大小停在 ${E.CASH_STUCK} 倍（${still.map((x) => x.n).join("／")} 格）`);
  const near = still.every((x) => Math.abs(x.p.x - PCX) <= PLATE.width * 0.55 + 0.5 && Math.abs(x.p.y - PCY) <= PLATE.height * 0.6 + 0.5);
  ok(near, `C1 17 個都貼在名牌範圍附近（相對名牌中心 ${still.map((x) => `${(x.p.x - PCX).toFixed(0)},${(x.p.y - PCY).toFixed(0)}`).join("／")}）`);
  ok(new Set(still.map((x) => `${x.p.x.toFixed(0)},${x.p.y.toFixed(0)}`)).size >= 8, "C1 每個貼的位置隨機、散開（不是疊在同一點）");
  // 貼上時彈一下：打中後放大超過停住大小的 1.06 倍再停住（飛行中最大 1 倍）
  ok(fly.every((s) => Math.max(...s.frames[0].map(scl)) > E.CASH_STUCK * 1.06), `C1 貼上時彈一下（最大是停住大小的 ${fly.map((s) => (Math.max(...s.frames[0].map(scl)) / E.CASH_STUCK).toFixed(2)).join("／")} 倍）`);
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

// ---------- C6 貼在名牌上縮 10% ----------
{
  const settle = (s: Shown) => { const d = Number(s.opts[0].duration); return s.frames[0].filter((k) => { const t = Number(k.offset) * d; return t >= d - E.CASH_FADE - 300 && t <= d - E.CASH_FADE; }).map(scl); };
  for (const [to, from, name] of [[2, 1, "旁觀"], [0, 1, "被丟的人"], [2, 0, "發送者"]] as const) {
    played = []; shown = [];
    const n0 = E.fxLog.length;
    E.enqueueFx({ kind: "cash", from, to, mySeat: 0, crack: true, muted: false });
    await until(() => !E.isFxBusy(), 8000);
    const r = E.fxLog[n0], fly = shown.filter((s) => PIECE.test(s.k)), ss = fly.flatMap(settle);
    // 飛行過程沒縮：打中前最後一格（位置停住的前一格）還是快 1 倍（飛行中是 0.6／0.7 → 1 倍）
    const hitMax = fly.map((s) => { const f = s.frames[0], end = xy(f.at(-1)!), i = f.findIndex((k) => { const p = xy(k); return Math.abs(p.x - end.x) < 0.01 && Math.abs(p.y - end.y) < 0.01; }); return i > 0 ? scl(f[i - 1]) : NaN; });
    ok(!!r && clean(r) && fly.length === 17 && ss.length > 17 * 5 && ss.every((v) => Math.abs(v - E.CASH_STUCK) < 0.005) && E.CASH_STUCK === 0.9,
      `C6 ${name}：17 個停在名牌上的大小都是 ${E.CASH_STUCK} 倍（量到 ${Math.min(...ss).toFixed(3)}～${Math.max(...ss).toFixed(3)}，改前是 1 倍）`);
    ok(hitMax.every((m) => m > 0.93), `C6 ${name}：飛行不變，打中前最後一格是 ${Math.min(...hitMax).toFixed(2)}～${Math.max(...hitMax).toFixed(2)} 倍（接近 1 倍，打中後才縮）`);
  }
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

// ---------- C5 預覽對照版已拿掉（老闆 2026-12-07 定案） ----------
ok(!("setPreviewCashV0" in E) && !("setPreviewEggV0" in E) && !("preloadPreviewCashV0" in E), "C5 引擎不再有預覽頁的「目前版」開關（定案後拿掉）");

// ---------- G4 素材 ----------
ok(["egg-whole.webp", "egg-v4-a.webm", "egg-v4-b.webm", "egg-v4-a-last.webp", "egg-v4-b-last.webp"].every((f) => askedAtPreload.some((u) => u.endsWith("/" + f))) && !askedAtPreload.some((u) => /hevc/.test(u)), "G4 載新的蛋圖、A／B 兩支 WebM 和最後一格靜止圖（不是 Safari 不抓 HEVC）");
ok(!askedAtPreload.some((u) => /\/egg-splat(-hevc)?\.(webm|mov)$/.test(u)), "G4 不再載第一版影片（egg-splat.webm／egg-splat-hevc.mov）");
ok(["lottie-egg-broken.json", "egg-lottie-whole.webp"].every((f) => askedAtPreload.some((u) => u.endsWith("/" + f))), "G4 退回版的 Lottie 破蛋也預載好（影片播不起來時接得上）");
ok(!askedAtPreload.some((u) => /egg-(splat-[ab]|shell-|drip-|yolk-)/.test(u)), "G4 不再載 39de1c8 那批蛋液、蛋殼、流痕、蛋黃圖");
ok(askedAtPreload.some((u) => /\/s\/egg-crack1\.v2\.mp3$/.test(u)) && !askedAtPreload.some((u) => /\/s\/egg-crack1\.mp3$/.test(u)), "G4 破蛋聲用剪掉開頭靜音的 egg-crack1.v2");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
