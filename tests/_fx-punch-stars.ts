// 拳擊加「被打昏的星星」（老闆 2026-12-07：拖鞋的星星拳擊也要有）：
//   P1 我丟別人／別人丟別人：拳面打到名牌那一刻，名牌上 SLIPPER_STARS 顆星星繞圈（和飛拖鞋同一圈：位置、大小、1.2 秒），淡入淡出；
//      拳擊原本的動作和聲音不變（側面拳套飛過去出拳、punch1 一聲、名牌發光震動）；完整收尾
//   P2 別人丟我（有裂痕／沒裂痕）：拳頭打到畫面那一刻，畫面中間偏上一圈放大的星星（眼冒金星）繞約 1.2 秒，疊在白閃和裂痕上面；
//      原本的正面拳套、白閃、畫面震動、裂痕、聲音不變
//   P3 中途取消（星星繞到一半）：星星和其他東西都清掉
//   P4 飛拖鞋的星星和改之前一樣（同一個 dizzyStars，參數不變）
import type { FxKind, FxRunLog } from "../lib/mahjong/fx/engine";
import { el, installFakeDom, liveAnims, type El } from "./support/fake-dom";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321"; // 麻將送出走 mjFetch（沒有登入 session 也會送）
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
const nameOf = new WeakMap<ArrayBuffer, string>();
const asked: string[] = [];
const posts: { url: string; body: Record<string, unknown> }[] = [];
const postReply: Record<string, unknown> = {};
installFakeDom({
  fetch: async (url: string, o?: { method?: string; body?: string }) => {
    asked.push(String(url));
    if (o?.method === "POST") { posts.push({ url: String(url), body: JSON.parse(String(o.body)) }); return { ok: true, status: 200, json: async () => postReply }; }
    return {
      ok: true,
      blob: async () => new Blob(["x"]),
      text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }),
      arrayBuffer: async () => { const ab = new ArrayBuffer(8); nameOf.set(ab, String(url).replace(/^.*\/s\/|\.mp3$/g, "")); return ab; },
    };
  },
});
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
Object.assign(globalThis, { localStorage: mem(), sessionStorage: mem(), location: new URL("http://t/mahjong") });

type Shown = { k: string; t: number; frames: Keyframe[][]; opts: KeyframeAnimationOptions[]; w?: string; h?: string; above: string[] };
let shown: Shown[] = [];
const doc = (globalThis as unknown as { document: { createElement: (tag?: string) => El; querySelector: (q: string) => unknown } }).document;
doc.createElement = () => {
  const layer = el(), ap = layer.appendChild as (c: El) => El;
  layer.appendChild = (c: El) => {
    const st = c.style as Record<string, string>, k = String((c.dataset as Record<string, string>).k ?? "?");
    const old = shown.find((s) => s.k === k && layer.children.includes(c));
    if (!old) {
      const rec: Shown = { k, t: performance.now(), frames: [], opts: [], w: st?.width, h: st?.height, above: [] };
      shown.push(rec);
      const an = c.animate as (f: Keyframe[], o: KeyframeAnimationOptions) => unknown;
      c.animate = (f: Keyframe[], o: KeyframeAnimationOptions) => { rec.frames.push(f); rec.opts.push(o); return an(f, o); };
    }
    const r = ap(c);
    // 每次有東西放上來，記下這一刻由下往上的順序
    shown.forEach((s) => { if (s.k === "slipperPrint") s.above = layer.children.slice(layer.children.findIndex((x) => (x.dataset as Record<string, string>).k === "slipperPrint") + 1).map((x) => String((x.dataset as Record<string, string>).k)); });
    return r;
  };
  return layer;
};
// 名牌和畫面（震動看 class）
const PLATE = { left: 372, top: 177, width: 100, height: 36 }, PCX = PLATE.left + PLATE.width / 2, PCY = PLATE.top + PLATE.height / 2;
const cls = (name: string) => { const now = new Set<string>(), added: string[] = []; return { name, now, added, el: { ...el(), getBoundingClientRect: () => PLATE, classList: { add: (c: string) => { now.add(c); added.push(c); }, remove: (c: string) => now.delete(c) } } }; };
const plateEl = cls("plate"), stage = cls("stage");
doc.querySelector = (q: string) => (/data-fx-seat/.test(q) ? plateEl.el : /data-mj-shake/.test(q) ? stage.el : null);

type Played = { name: string; when: number; stoppedAt: number | null };
let played: Played[] = [];
const T0 = performance.now();
const acNow = () => (performance.now() - T0) / 1000;
const param = (value = 0) => ({ value, setTargetAtTime(v: number) { this.value = v; } });
const node = () => ({ connect: (x: unknown) => x });
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  get currentTime() { return acNow(); }
  state = "running"; destination = node();
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
  createGain() { return { ...node(), gain: param(1) }; }
  async decodeAudioData(ab: ArrayBuffer) { return { name: (nameOf.get(ab) ?? "?").replace(/\.v\d+$/, "") }; }
  createBufferSource() {
    let rec: Played | null = null;
    const s = { buffer: null as { name: string } | null, playbackRate: param(1), connect(g: unknown) { return g; },
      start(when: number) { rec = { name: s.buffer?.name ?? "?", when, stoppedAt: null }; played.push(rec); },
      stop() { if (!rec) throw new Error("InvalidStateError"); rec.stoppedAt ??= acNow(); } };
    return s;
  }
};

const E = await import("../lib/mahjong/fx/engine");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms: number) { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await sleep(20); } return true; }
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const keys = () => [...new Set(shown.map((s) => s.k))].join("、");
const xy = (k: Keyframe) => { const m = /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(String(k.transform)); return m ? { x: +m[1], y: +m[2] } : { x: NaN, y: NaN }; };
const lastOp = (s: Shown) => Number(s.frames.at(-1)?.at(-1)?.opacity ?? 1);
async function playOne(kind: FxKind, to: number, from = 1) {
  played = []; shown = []; plateEl.added.length = 0; stage.added.length = 0;
  const n0 = E.fxLog.length;
  ok(E.enqueueFx({ kind, from, to, mySeat: 0, crack: true, muted: false }), `收下${E.FX_LABEL[kind]}`);
  await until(() => !E.isFxBusy(), 8000);
  return E.fxLog.slice(n0)[0];
}

ok(await E.preloadFx(), "假 DOM 上預載完成");
E.setFxLayer(el() as unknown as HTMLElement);
const stars = () => shown.filter((s) => s.k === "star" && s.frames[0].length > 3); // 繞圈的星星（排除打中時的星芒 burst）
const pts = (s: Shown) => s.frames[0].map(xy);
const center = (ss: Shown[]) => { const p = ss.flatMap((s) => pts(s).map((q, i) => ({ x: q.x + parseFloat(s.w!) / 2, y: q.y + parseFloat(s.h!) / 2, i }))); const xs = p.map((q) => q.x), ys = p.map((q) => q.y); return { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, wx: Math.max(...xs) - Math.min(...xs), wy: Math.max(...ys) - Math.min(...ys) }; };

// ---------- P1 我丟別人／別人丟別人 ----------
for (const [to, from, name] of [[2, 1, "旁觀"], [2, 0, "發送者"]] as const) {
  const r = await playOne("punch", to, from);
  ok(clean(r) && r!.ms < 2500 && r!.ms * 1.2 < 3900, `P1 ${name}：完整播完、沒有殘留（${r?.ms}ms、動畫 ${r?.done}/${r?.anims}），慢 1.2 倍也在 4 秒內`);
  ok(keys() === "gloveSide、star6、star", `P1 ${name}：側面拳套飛過去、打中的星芒照舊、名牌上星星（${keys()}）`);
  const st = stars(), g = shown.find((s) => s.k === "gloveSide")!;
  const hit = g.t + Number(g.opts[0].duration) + 115, p1 = played.filter((p) => p.name === "punch1");
  ok(p1.length === 1 && played.length === 1 && Math.abs(p1[0].when * 1000 + T0 - hit) < 60, `P1 ${name}：聲音照舊，只有 punch1 一聲，在拳面打到名牌那一刻`);
  ok(st.length === E.SLIPPER_STARS && st.every((s) => Math.abs(s.t - hit) < 60), `P1 ${name}：拳面打到那一刻冒出 ${st.length} 顆星星`);
  ok(st.every((s) => Number(s.opts[0].duration) === 1200 && Number(s.frames[0][0].opacity) === 0 && lastOp(s) === 0), `P1 ${name}：星星繞 1.2 秒（和飛拖鞋一樣），淡入淡出`);
  const c = center(st);
  ok(Math.abs(c.cx - PCX) < 2 && c.cy < PCY && c.cy > PCY - 40 && c.wx > 50 && c.wy < c.wx * 0.5, `P1 ${name}：星星繞在名牌上方一點、扁的一圈（中心 ${c.cx.toFixed(0)},${c.cy.toFixed(0)}，名牌 ${PCX},${PCY}；寬 ${c.wx.toFixed(0)}、高 ${c.wy.toFixed(0)}）`);
  ok(plateEl.added.includes("mjfx-glow-hit") && plateEl.added.includes("mjfx-shk") && plateEl.now.size === 0 && stage.added.length === 0, `P1 ${name}：名牌發光、震動照舊，播完拿掉`);
  ok(g.frames.length === 2 && Number(g.opts[0].duration) === 340 && Number(g.opts[1].duration) === 520, `P1 ${name}：拳套動作照舊（飛 340ms、出拳 520ms）`);
}

// ---------- P2 別人丟我 ----------
for (const crack of [true, false]) {
  const name = crack ? "有裂痕" : "沒裂痕";
  played = []; shown = []; plateEl.added.length = 0; stage.added.length = 0;
  const n0 = E.fxLog.length;
  ok(E.enqueueFx({ kind: "punch", from: 2, to: 0, mySeat: 0, crack, muted: false }), `收下拳擊（${name}）`);
  await until(() => !E.isFxBusy(), 8000);
  const r = E.fxLog.slice(n0)[0];
  ok(clean(r) && r!.ms < 2800 && r!.ms * 1.2 < 3900, `P2 ${name}：完整播完、沒有殘留（${r?.ms}ms）`);
  const want = crack ? "gloveFront、flash、crack、crackWrap、star" : "gloveFront、flash、star";
  ok(keys() === want, `P2 ${name}：正面拳套、白閃${crack ? "、裂痕" : ""}、星星（${keys()}）`);
  const g = shown.find((s) => s.k === "gloveFront")!, hit = g.t + Number(g.opts[0].duration), st = stars();
  const p2 = played.filter((p) => p.name === "punch2");
  ok(p2.length === 1 && Math.abs(p2[0].when * 1000 + T0 - hit) < 60 && played.length === (crack ? 3 : 1), `P2 ${name}：聲音照舊（punch2${crack ? "＋玻璃碎兩聲" : ""}）`);
  ok(st.length === E.SLIPPER_STARS && st.every((s) => Math.abs(s.t - hit) < 60 && Number(s.opts[0].duration) === 1200 && Number(s.frames[0][0].opacity) === 0 && lastOp(s) === 0), `P2 ${name}：拳頭打到畫面那一刻冒出 ${st.length} 顆星星，繞 1.2 秒、淡入淡出`);
  const c = center(st), C = { x: innerWidth / 2, y: innerHeight / 2 };
  ok(Math.abs(c.cx - C.x) < 2 && c.cy < C.y && c.cy > C.y - innerHeight * 0.25 && c.wx > Math.min(innerWidth, innerHeight) * 0.6 && c.wy < c.wx * 0.5, `P2 ${name}：星星繞在畫面中間偏上、放大的扁圈（中心 ${c.cx.toFixed(0)},${c.cy.toFixed(0)}，寬 ${c.wx.toFixed(0)}、高 ${c.wy.toFixed(0)}）`);
  ok(st.length > 0 && st.every((s) => parseFloat(s.w!) > 25), `P2 ${name}：星星比名牌上的大（每顆 ${st[0] ? parseFloat(st[0].w!).toFixed(0) : "?"}px）`);
  const idx = (k: string) => shown.findIndex((s) => s.k === k);
  ok(idx("star") > idx("flash") && (!crack || idx("star") > idx("crackWrap")), `P2 ${name}：星星疊在白閃${crack ? "和裂痕" : ""}上面`);
  ok(stage.added.includes("mjfx-shk") && stage.now.size === 0 && plateEl.added.length === 0, `P2 ${name}：畫面震動照舊、播完拿掉`);
}

// ---------- P3 中途取消 ----------
for (const [to, at, name] of [[2, 900, "名牌上星星繞到一半"], [0, 900, "自己畫面星星繞到一半"]] as const) {
  played = []; shown = []; plateEl.added.length = 0; stage.added.length = 0;
  E.enqueueFx({ kind: "punch", from: 1, to, mySeat: 0, crack: true, muted: false });
  await sleep(at);
  const during = stars().length;
  E.abortFx();
  await sleep(50);
  const r = E.fxLog.at(-1)!;
  ok(during === E.SLIPPER_STARS && r.aborted && r.left === 0 && liveAnims() === 0 && plateEl.now.size === 0 && stage.now.size === 0, `P3 ${name}取消：星星（${during} 顆）和其他東西都清掉、震動拿掉`);
}

// ---------- P4 飛拖鞋的星星不變 ----------
{
  await playOne("slipper", 2, 1);
  const st = stars(), c = center(st);
  ok(st.length === E.SLIPPER_STARS && st.every((s) => Number(s.opts[0].duration) === 1200) && Math.abs(c.cx - PCX) < 2 && c.cy < PCY && c.wx > 50, `P4 飛拖鞋：名牌上一樣 ${st.length} 顆、繞 1.2 秒`);
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
