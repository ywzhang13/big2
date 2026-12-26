// 十三支丟道具補播的邊界（審伯 2026-12-04 審 4902f54 的三項必修）。真的元件（SocialFxMenu）＋真的播放引擎＋真的送收，假 DOM、假時鐘、假網路。
//   A 該播的一個都不少（R1）：補播剛清空、動畫還在播時又收到；同時 5 則輕組；輕重組混合；動畫比平常晚結束 → 各播一次、順序對、引擎沒有丟掉任何一則
//   B 只屬於這一局（R2）：換局、換房、離場、切到背景再回來，舊的都不再出現（含重組在引擎裡排隊的）；同一局進結算照樣播完
//   C 關閉某人的互動：他丟給我、還沒播的拿掉，重新開啟不補；別人丟的、他丟別人的照播
//   D 換局或切背景之後才回來的舊送出：回應先到、廣播先到、只有廣播，都不播；冷卻照算；新的照常
//   E 素材卡住或失敗（R3）：亮牌圖和音效、互動圖、互動音效各自卡住都有上限；時間到能重試、恢復後能播；失敗時名牌下更正、不停在「已送出」；晚到的不補播、不蓋掉正在用的圖
//   素材直接失敗、和麻將互相切換的載入：用子程序各跑一次全新的引擎（F 開頭）
import { execFile } from "node:child_process";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { FxKind } from "../lib/social/fx/engine";
import type { EffectEvent } from "../lib/social/events";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 假時鐘（Date.now、performance.now 一起走） ──
let now = 1_800_000_000_000, id = 0, slowMo = 1;
const T0 = now;
const timers = new Map<number, { at: number; f: () => void; every?: number }>();
Date.now = () => now;
performance.now = () => now - T0;
Object.assign(globalThis, {
  setTimeout: (f: () => void, ms = 0) => { timers.set(++id, { at: now + Math.max(0, ms), f }); return id; }, clearTimeout: (i: number) => { timers.delete(i); },
  setInterval: (f: () => void, ms: number) => { timers.set(++id, { at: now + ms, f, every: ms }); return id; }, clearInterval: (i: number) => { timers.delete(i); },
});
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((r) => setImmediate(r)); };
async function step(ms: number): Promise<void> {
  for (const to = now + ms; now < to;) {
    const end = Math.min(to, now + 50);
    await act(async () => {
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        const [k, t] = next;
        now = Math.max(now, t.at);
        if (t.every) t.at += t.every; else timers.delete(k);
        t.f();
      }
      now = end; await flush();
    });
  }
}

// ── 最小假 DOM（React 掛得起來、引擎的動畫跑得完） ──
type Anim = { finished: Promise<void>; ready: Promise<void>; startTime: number; cancel: () => void };
class N {
  childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; nodeValue = ""; namespaceURI = "http://www.w3.org/1999/xhtml"; dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} }; classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  complete = true; naturalWidth = 100; naturalHeight = 100; offsetWidth = 10; offsetHeight = 10; src = ""; live = new Set<Anim>();
  constructor(public nodeType: number, public nodeName: string) {}
  get tagName() { return this.nodeName; }
  get ownerDocument() { return doc; }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): N | null { const c = this.parentNode?.childNodes; return c?.[c.indexOf(this) + 1] ?? null; }
  set textContent(t: string) { this.childNodes = []; if (t) this.appendChild(text(t)); }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((c) => c.textContent).join(""); }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  insertBefore(c: N, b: N | null) { c.parentNode?.removeChild(c); this.childNodes.splice(b ? this.childNodes.indexOf(b) : this.childNodes.length, 0, c); c.parentNode = this; return c; }
  appendChild(c: N) { return this.insertBefore(c, null); }
  removeChild(c: N) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
  remove() { this.parentNode?.removeChild(this); } after() {}
  replaceChildren() { this.childNodes.slice().forEach((c) => c.remove()); }
  all(attr: string): N[] { return [...(attr in this.attrs ? [this] : []), ...this.childNodes.flatMap((c) => c.all(attr))]; }
  contains(x: unknown): boolean { return x === this || this.childNodes.some((c) => c.contains(x)); }
  addEventListener() {} removeEventListener() {} focus() {} decode = async () => {};
  get isConnected() { return true; }
  querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  animate(_f: unknown, o: { duration?: number }): Anim {
    let done!: () => void, bad!: (e: Error) => void;
    const a: Anim = { finished: new Promise<void>((r, j) => { done = r; bad = j; }), ready: Promise.resolve(), startTime: 0, cancel: () => { clearTimeout(t); this.live.delete(a); bad(new Error("AbortError")); } };
    a.finished.catch(() => {});
    const t = setTimeout(() => { this.live.delete(a); done(); }, (o.duration ?? 0) * slowMo);
    this.live.add(a);
    return a;
  }
  getAnimations(o?: { subtree?: boolean }): Anim[] { return [...this.live, ...(o?.subtree ? this.childNodes.flatMap((c) => c.getAnimations(o)) : [])]; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
type L = (e: unknown) => void;
const heard = new Map<string, Set<L>>();
const listen = { addEventListener: (t: string, f: L) => { heard.set(t, (heard.get(t) ?? new Set()).add(f)); }, removeEventListener: (t: string, f: L) => { heard.get(t)?.delete(f); } };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible", images: [], readyState: "complete", timeline: { currentTime: 0 }, ...listen,
  // 名牌量得到框（提示文字才有地方放）
  querySelector: (s: string) => (/data-fx-seat/.test(s) ? { getBoundingClientRect: () => ({ left: 10, top: 10, right: 98, bottom: 48, width: 88, height: 38 }), classList: { add() {}, remove() {} }, animate: () => new N(1, "I").animate(0, {}) } : null) });
const setHidden = (v: boolean) => act(async () => { doc.hidden = v; heard.get("visibilitychange")?.forEach((f) => f({})); await flush(); });
// 假網路：每個網址可以卡住、失敗；中斷請求（signal）會馬上失敗；放行卡住的＝release
// （late＝中斷不了的，放行後照樣回來，像已經在解碼的圖）
let mode: (u: string) => "ok" | "hang" | "late" | "fail" | "slow" | "drip" = () => "ok";
const imgs: N[] = []; // 建過的圖
const capped: string[] = []; // 有上限（可以中斷）的請求
// 慢但有在前進：每 10 秒來一小段，一個檔 50 秒才收完
const slow = async (u: string) => {
  let n = 0;
  return new Response(new ReadableStream<Uint8Array>({ pull: (c) => new Promise<void>((r) => setTimeout(() => { c.enqueue(new TextEncoder().encode(n ? " " : /json/.test(u) ? '{"w":1,"h":1,"fr":30,"op":9}' : "x")); if (++n === 5) c.close(); r(); }, 10_000)) }, { highWaterMark: 0 }));
};
// 每 10 秒漏一點、永遠不結束；dripEnd＝最後才全部收完（舊請求晚到）
let dripEnd = false;
const drip = async () => new Response(new ReadableStream<Uint8Array>({ pull: (c) => new Promise<void>((r) => setTimeout(() => { if (dripEnd) c.close(); else c.enqueue(new TextEncoder().encode(" ")); r(); }, 10_000)) }, { highWaterMark: 0 }));
const asked: string[] = [], stuck: { u: string; go: () => void }[] = [];
const body = () => ({ ok: true, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(8) });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, Node: N, Element: N, location: new URL("http://t/thirteen"), innerWidth: 852, innerHeight: 393, ...listen,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, getComputedStyle: () => ({ getPropertyValue: () => "" }), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  Image: class extends N { constructor() { super(1, "IMG"); imgs.push(this); } }, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  AudioContext: class { state = "running"; currentTime = 0; destination = {}; createGain = () => ({ gain: { value: 1, setTargetAtTime() {} }, connect: (x: unknown) => x }); addEventListener() {} resume = async () => {};
    createDynamicsCompressor = () => ({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect: (x: unknown) => x }); createBufferSource = () => ({ playbackRate: {}, connect: (x: unknown) => x, start() {}, stop() {}, addEventListener() {} }); decodeAudioData = async () => ({ duration: 1 }); },
  lottie: { loadAnimation: () => ({ addEventListener: (e: string, f: () => void) => { if (e === "DOMLoaded") f(); }, setSpeed() {}, playSegments() {}, goToAndStop() {}, destroy() {} }) },
  fetch: (u: string, o?: { signal?: AbortSignal }) => { asked.push(String(u)); if (o?.signal) capped.push(String(u)); const m = mode(String(u));
    return m === "slow" ? slow(String(u)) : m === "drip" ? drip() : m === "ok" ? Promise.resolve(body()) : m === "fail" ? Promise.reject(new Error("斷線")) : new Promise((go, bad) => { stuck.push({ u: String(u), go: () => go(body()) }); if (m === "hang") o?.signal?.addEventListener("abort", () => bad(new Error("中斷"))); }); } });
const warn = console.warn; console.warn = () => {};

const E = await import("../lib/social/fx/engine"), F = await import("../lib/social/fx/transport"), Menu = (await import("../components/social/SocialFxMenu")).default, B = await import("../lib/social/fx/block");
const { ASSET_WAIT_MS } = await import("../lib/social/fx/replay");

// 送出：假的 API，一筆一筆手動回
type Res = { status: number; body: Record<string, unknown> };
const posts: { body: Record<string, unknown>; resolve: (r: Res) => void }[] = [];
F.__testSocialFx({ now: () => now, post: (_u, b) => new Promise((resolve) => posts.push({ body: b as Record<string, unknown>, resolve })) });
const API: Record<FxKind, string> = { love: "heart", cash: "money", egg: "egg", slipper: "water", punch: "punch", clap: "clap", dog: "dog", stamp: "stamp" };
let evNo = 0;
const ev = (kind: FxKind, from = 1, to = 0): EffectEvent => ({ id: `e${++evNo}`, effect: API[kind], from: `p${from}`, fromName: "", fromSeat: from, to: `p${to}`, toName: "", toSeat: to, ts: now }) as EffectEvent;
const recv = (kind: FxKind, from = 1, to = 0) => act(async () => { F.receiveSocialFx(ev(kind, from, to)); await flush(); });

const players = [0, 1, 2, 3].map((seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat }));
const keyOf = (s: number) => ["b", "r", "t", "l"][s], placement = () => ({ side: "left", align: "top" }) as const;
let preload: () => Promise<boolean> = () => E.preloadFxGently(Promise.resolve());
type P = { hand?: string; hold?: boolean; enabled?: boolean; roomId?: string };
let layer: () => N = () => doc;
async function mount(p: P = {}) {
  const box = new N(1, "DIV"), root = createRoot(box as unknown as HTMLElement), use = () => preload();
  let cur: P = p;
  const draw = (x: P = {}) => { cur = { ...cur, ...x }; return act(async () => { root.render(h(Menu, { players, mySeat: 0, enabled: cur.enabled ?? true, desk: false, hand: cur.hand ?? "1", roomId: cur.roomId ?? "R", effectUrl: "/x", keyOf, placement, hold: cur.hold ?? false, preload: use })); await flush(); }); };
  await draw();
  layer = () => box.all("data-fx-layer")[0];
  return { box, draw, note: () => box.all("data-fx-note").map((n) => n.textContent).join(), done: () => act(async () => { root.unmount(); await flush(); }) };
}
let mark = 0;
const from = () => { mark = E.fxLog.length; };
/** from() 之後播了什麼（照開始的時間排）；dropped 不算播 */
const log = () => E.fxLog.slice(mark), played = () => log().filter((x) => !x.dropped && !x.aborted).sort((a, b) => a.at - b.at).map((x) => x.kind).join(), lost = () => log().filter((x) => x.dropped).map((x) => `${x.kind}:${x.dropped}`).join();

// ---------- F 全新的引擎各跑一種（子程序） ----------
const one = process.env.TOSS_CASE;
const settle = async <T,>(p: Promise<T>, ms: number): Promise<T | "還在等"> => { let v: T | "還在等" = "還在等"; void p.then((x) => { v = x; }); await step(ms); return v; };
if (one === "fail") {
  preload = () => E.preloadFxGently(Promise.reject(new Error("亮牌圖失敗")));
  mode = (u) => (/heart-glossy/.test(u) ? "fail" : "ok");
  const a = await mount();
  await step(1000);
  ok(asked.some((u) => /heart-glossy/.test(u)) && !E.isFxReady(), "F1 亮牌圖失敗：不等，直接抓互動素材");
  from();
  await recv("love", 0, 2);
  await step(1000);
  ok(/沒播出/.test(a.note()), `F1 互動圖直接失敗：馬上更正「${a.note()}」`);
  mode = () => "ok";
  await recv("cash", 1, 0);
  await step(8000);
  ok(played() === "cash" && lost() === "", `F1 網路恢復：下一則自動重新載好、照播，放棄的不補（${played()}）`);
} else if (one === "mj-after") { // 十三支分批載到一半卡住 → 進麻將
  mode = (u) => (/heart-glossy/.test(u) ? "hang" : "ok");
  const g = E.preloadFxGently(Promise.resolve());
  await step(1000);
  mode = () => "ok";
  const m = E.preloadFx();
  ok(await settle(m, E.BATCH_MAX_MS + 3000) === true && E.isFxReady(), "F2 十三支那批卡住就進麻將：到上限後麻將照原本的方式重新載好");
  ok(await g === true && asked.filter((u) => /cash-bill-flat/.test(u)).length === 1, "F2 兩邊拿到同一個結果，已經載好的不重抓");
} else if (one === "mj-before") { // 麻將載到一半卡住 → 進十三支
  mode = (u) => (/heart-glossy/.test(u) ? "hang" : "ok");
  const m = E.preloadFx();
  await step(1000);
  const n = asked.length;
  ok(E.preloadFx() === m && asked.length === n, "F3 麻將重複呼叫：同一次載入，不重抓");
  mode = () => "ok";
  const g = E.preloadFxGently(Promise.resolve());
  ok(await settle(g, 5000) === "還在等" && asked.length === n, "F3 麻將還在載就進十三支：先等麻將那次，不重複下載");
  ok(await settle(g, E.BEFORE_MAX_MS) === true && E.isFxReady(), "F3 麻將那次一直卡住：到上限後十三支自己載好");
}
/** 恢復網路後真的播得出來（十三支畫面收一則愛心） */
const plays = async () => { const a = await mount(); from(); await recv("love", 1, 0); await step(4000); const good = played() === "love" && lost() === "", l = log()[0]; await a.done(); return good && l.notReady === 0 ? l : null; };
const count = (re: RegExp) => asked.filter((u) => re.test(u)).length;
const never = new Promise<never>(() => {});
const THREE_MIN = 180_000; // 總上限照驗收寫死，不跟著引擎的常數走
const LIMIT = 8_000 + 2 * E.BATCH_MAX_MS + E.SOUNDS_WAIT_MS + 2_000; // 等畫面的圖＋卡住那批＋再載一次＋等音效
const [way, what] = (one ?? "").split(":");
const STUCK: Record<string, RegExp> = { heart: /heart-glossy/, egg: /egg-whole/, clap: /clap-anim/, all: /./, sound: /\/s\// };
if (way === "x-before" || way === "x-batch" || way === "x-back") {
  // X 十三支、麻將互相切換，素材永遠不回應。x-before＝還在等亮牌素材時進麻將；x-batch＝下載互動圖（或音效）時進麻將；x-back＝麻將先載 → 十三支 → 又回麻將
  const name = `X ${{ "x-before": "等亮牌素材時進麻將", "x-batch": "下載到一半進麻將", "x-back": "麻將 → 十三支 → 麻將" }[way]}，${what} 卡住`;
  const re = STUCK[what], sound = what === "sound";
  mode = (u) => (re.test(u) ? "late" : "ok");
  if (way === "x-back") { void E.preloadFx(); await step(1500); }
  const g = E.preloadFxGently(way === "x-before" ? never : Promise.resolve());
  await step(way === "x-batch" ? 4000 : 1000);
  ok(!E.isFxReady() && (way === "x-before" ? asked.length === 0 : count(re) > 0), `${name}：切換時還沒載好`);
  const m = E.preloadFx(), r = await settle(m, sound ? E.SOUNDS_WAIT_MS + 3000 : LIMIT + (way === "x-back" ? E.BEFORE_MAX_MS : 0)); // 音效卡住：圖好了之後最多再等 10 秒
  ok(r === sound && E.isFxReady() === sound && await settle(g, 100) === sound, sound ? `${name}：音效不擋，動畫照播` : `${name}：時間到就結束（${r}）`);
  const fresh = (u: string) => !re.test(u) && !/\/(icon-dog\.v2|dog-(run\.v2|bark-side\.v8|bark-front\.v8)|stamp-(bottom|print|body|print-s)\.v2)\.webp$|\/s\/dog-bark-(side|front)\.v3\.mp3$/.test(u); // 狗叫的 3 張連續圖和 2 個叫聲、蓋章的 4 張圖是選配、背景載，網路恢復後才第一次抓，不算重抓
  const n = count(re), others = asked.filter(fresh).length;
  await step(sound ? E.BEFORE_MAX_MS : 1000);
  // 還是卡住時再進麻將：一樣會結束
  const again = await settle(E.preloadFx(), LIMIT);
  ok(again === sound && count(re) > n, `${name}：網路還沒好就再進一次麻將，會重新抓，也一樣會結束（${again}）`);
  await step(sound ? E.BATCH_MAX_MS : 0);
  mode = () => "ok";
  const snd = count(/\/s\//);
  ok(await settle(E.preloadFx(), 10_000) === true && E.isFxReady(), `${name}：網路恢復後再呼叫就載好`);
  ok(what === "all" || asked.filter(fresh).length === others, `${name}：已經載好的沒有重抓`);
  const l = await plays();
  ok(!!l && l.sounds > 0 && (!sound || count(/\/s\//) > snd), `${name}：之後收到的愛心照播、有聲音`);
  // 舊的請求這時才全部回來
  const old = new Set(imgs), total = asked.length;
  await act(async () => { stuck.splice(0).forEach((x) => x.go()); await flush(); });
  await step(2000);
  const a = await mount();
  from(); await recv("love", 1, 0); await step(400);
  const used = layer().childNodes.flatMap(function all(x: N): N[] { return [...(x.nodeName === "IMG" ? [x] : []), ...x.childNodes.flatMap(all)]; });
  await step(4000);
  ok(E.isFxReady() && asked.length === total && used.length > 0 && used.every((i) => old.has(i)) && played() === "love", `${name}：舊的請求晚到，不蓋掉正在用的圖、不重播`);
  await a.done();
} else if (way === "slow") {
  // S 慢但有在前進：一個檔 50 秒，比上限久，不能被當成卡住
  mode = () => "slow";
  if (what === "thirteen") ok(await settle(E.preloadFxGently(Promise.resolve()), 720_000) === true, "S1 十三支分批載、每批 50 秒：照樣載完，沒有被上限中斷");
  else if (what === "cross") { void E.preloadFxGently(never); await step(1000); ok(await settle(E.preloadFx(), 90_000) === true, "S2 十三支切麻將、一次載 50 秒：照樣載完"); }
  else { // 麻將那次一個檔一個檔慢慢好（全部要 2 分鐘），中間進十三支再回來
    let k = 0;
    const real = globalThis.fetch;
    globalThis.fetch = ((u: string) => { const at = ++k * 3000; return new Promise((go) => { setTimeout(() => go(real(u)), at); }); }) as typeof fetch;
    mode = () => "ok";
    void E.preloadFx(); await step(2000);
    void E.preloadFxGently(Promise.resolve()); await step(1000);
    ok(await settle(E.preloadFx(), 120_000) === true, "S3 麻將那次要載 2 分鐘、有在前進：不放棄，圖都好了就能播");
    void E.preloadFx(); // 音效還在背景陸續好，這時再進一次牌桌
    await step(300_000);
  }
  ok(new Set(asked).size === asked.length, `S ${what}：沒有一個檔重抓（共 ${asked.length} 個）`);
} else if (way === "drip") {
  // T 總上限：每 10 秒漏一點資料、永遠不結束，有收到資料也不能延長
  const [route, kind] = what.split("-"), name = `T ${{ thirteen: "十三支分批載入", before: "等亮牌素材時切麻將", batch: "下載到一半切麻將", back: "麻將 → 十三支 → 麻將", again: "切過之後再進麻將" }[route]}，${kind} 一直漏資料`, re = STUCK[kind];
  mode = (u) => (re.test(u) ? "drip" : "ok");
  if (route === "back") { void E.preloadFx(); await step(1500); }
  const g = E.preloadFxGently(route === "before" ? never : Promise.resolve());
  if (route !== "thirteen") await step(route === "batch" ? 100_000 : 1000);
  let p = route === "thirteen" ? g : E.preloadFx();
  if (route === "again") { await settle(p, THREE_MIN); p = E.preloadFx(); }
  ok(await settle(p, THREE_MIN + 1000) === false && !E.isFxReady(), `${name}：最多 3 分鐘就結束`);
  const others = asked.filter((u) => !re.test(u)).length, n = count(re);
  mode = () => "ok";
  ok(await settle(route === "thirteen" ? E.preloadFxGently(Promise.resolve()) : E.preloadFx(), 15_000) === true && count(re) > n, `${name}：鎖解開了，網路恢復後重試成功`);
  ok(kind === "all" || count(re) === n + 1 && asked.filter((u) => !re.test(u) && !/\/s\//.test(u)).length === new Set(asked.filter((u) => !re.test(u) && !/\/s\//.test(u))).size && (others > 0 || route !== "back"), `${name}：已載好的圖沒有重抓`);
  const l = await plays(), old = new Set(imgs), total = asked.length;
  dripEnd = true; // 舊的請求這時才收完
  await step(25_000);
  const a = await mount();
  from(); await recv("love", 1, 0); await step(400);
  const used = layer().childNodes.flatMap(function all(x: N): N[] { return [...(x.nodeName === "IMG" ? [x] : []), ...x.childNodes.flatMap(all)]; });
  await step(4000);
  ok(!!l && l.sounds > 0 && asked.length === total && used.length > 0 && used.every((i) => old.has(i)) && played() === "love", `${name}：之後照播；舊的請求晚到，不覆蓋、不重播`);
  await a.done();
} else if (one === "drip-rush") {
  // T 切進麻將時第一批還在慢慢載、後面的一直漏資料：從切進麻將算起還是 3 分鐘，前一批載完不能再延長
  mode = (u) => (/clap-anim/.test(u) ? "drip" : /heart-glossy/.test(u) ? "slow" : "ok");
  void E.preloadFxGently(Promise.resolve());
  await step(1000);
  ok(await settle(E.preloadFx(), THREE_MIN + 1000) === false, "T 切進麻將後前一批才載完：總上限不會再延長");
  mode = () => "ok";
  ok(await settle(E.preloadFx(), 15_000) === true && count(/heart-glossy/) === 1, "T 切進麻將後前一批才載完：恢復後重試成功，載好的不重抓");
} else if (one === "drip-sound") {
  // T 音效一直漏資料：不擋動畫，3 分鐘後放掉，恢復後補得到
  mode = (u) => (/\/s\//.test(u) ? "drip" : "ok");
  void E.preloadFxGently(never);
  await step(1000);
  ok(await settle(E.preloadFx(), E.SOUNDS_WAIT_MS + 3000) === true, "T 音效一直漏資料：不擋動畫");
  mode = () => "ok";
  await step(THREE_MIN);
  void E.preloadFx();
  await step(1000);
  ok(((await plays())?.sounds ?? 0) > 0, "T 音效一直漏資料：最多 3 分鐘就放掉，恢復後補載、有聲音");
} else if (one === "direct") {
  // M 沒進過十三支、直接打麻將：照原本的，同時全部開始、不加上限、不中斷
  mode = (u) => (/heart-glossy/.test(u) ? "late" : "ok");
  const m = E.preloadFx();
  await step(1000);
  const n = asked.length;
  ok(n > 35 && asked[0].endsWith("heart-glossy.png") && capped.length === 0, `M1 等畫面的圖好了就一次全部開始（${n} 個檔），沒有加上限`);
  ok(await settle(m, 100_000) === "還在等" && asked.length === n, "M1 一直等原本那次，不重抓");
  await act(async () => { stuck.splice(0).forEach((x) => x.go()); await flush(); });
  ok(await settle(m, 100) === true && E.isFxReady(), "M1 回來就載好");
} else if (one === "mj-table") {
  // M2 真的麻將牌桌元件：切過來時載失敗，恢復後收到互動就重新載，之後的播得出來、選單可以按
  const MjFx = (await import("../components/mahjong/MjFx")).default, T = await import("../lib/mahjong/fx/transport");
  mode = (u) => (/heart-glossy/.test(u) ? "late" : "ok");
  void E.preloadFxGently(never);
  await step(1000);
  const box = new N(1, "DIV"), root = createRoot(box as unknown as HTMLElement);
  await act(async () => { root.render(h(MjFx, { players, mySeat: 0, desk: false, suspended: false, hand: "1", roomId: "M" } as Parameters<typeof MjFx>[0])); await flush(); });
  await step(LIMIT);
  mode = () => "ok";
  from();
  await act(async () => { T.receiveFx(ev("love", 1, 0)); await flush(); });
  await step(5000);
  ok(E.isFxReady(), "M2 麻將牌桌：切過來時載失敗，恢復後收到互動就自動重新載好");
  await act(async () => { T.receiveFx(ev("love", 2, 0)); await flush(); });
  await step(4000);
  ok(played() === "love", `M2 之後收到的照播（${played()}）`);
}
if (one) end();
const CASES = ["fail", "mj-after", "mj-before", ...["heart", "egg", "clap", "all"].map((w) => `x-batch:${w}`), "x-batch:sound", "x-before:heart", "x-before:sound", "x-back:heart", "x-back:all", "x-back:sound", "slow:thirteen", "slow:cross", "slow:mj",
  ...["thirteen", "before", "batch", "back", "again"].flatMap((r) => [`drip:${r}-heart`, `drip:${r}-all`]), "drip-rush", "drip-sound", "direct", "mj-table"];
// 子程序同時跑 4 個
const outs: string[][] = [];
let nextCase = 0;
await Promise.all([0, 1, 2, 3].map(async () => {
  while (nextCase < CASES.length) {
    const i = nextCase++;
    outs[i] = await new Promise<string[]>((done) => execFile(process.execPath, ["--import", "./tests/support/register.mjs", "tests/_th-toss-limits.ts"], { env: { ...process.env, TOSS_CASE: CASES[i] } }, (err, out, bad) => {
      const lines = out.split("\n").filter((l) => /^[✅❌]/u.test(l));
      done(lines.length && (!err || lines.some((l) => l.startsWith("❌"))) ? lines : [...lines, `❌ F ${CASES[i]} 沒跑完：${bad.slice(0, 400)}`]);
    }));
  }
}));
results.push(...outs.flat());

// ---------- E 素材（要在「載好」之前驗，所以排最前面） ----------
{
  // E1 亮牌圖、音效一直不回來：到上限就開始抓互動素材
  mode = () => "ok";
  preload = () => E.preloadFxGently(new Promise(() => {}));
  mode = (u) => (/heart-glossy/.test(u) ? "late" : "ok"); // 第一批也卡住
  const a = await mount();
  await recv("love", 0, 2);
  await step(ASSET_WAIT_MS - 1000);
  const early = a.note();
  await step(1500);
  ok(early === "" && /沒播出/.test(a.note()), `E0 亮牌圖還卡著就按：等到 ${ASSET_WAIT_MS / 1000} 秒就更正，不用等整段載入失敗`);
  await step(E.BEFORE_MAX_MS - ASSET_WAIT_MS - 1500);
  ok(!asked.some((u) => /heart-glossy|egg-whole|clap-anim/.test(u)), "E1 亮牌圖還沒好、還沒到上限：互動素材先不抓");
  await step(2500);
  ok(asked.filter((u) => /heart-glossy/.test(u)).length === 1, "E1 亮牌圖和音效一直卡住：等到上限就開始抓互動素材");

  // E2 互動圖卡住：按了先「已送出」，等到上限更正；逾時後重試
  from();
  await recv("love", 0, 2); // 自己丟給對家（API 回應當成收到）
  await recv("cash", 1, 0); // 別人丟我
  ok(a.note() === "" && played() === "", "E2 素材還沒好：先收著，不播也不丟");
  await step(ASSET_WAIT_MS + 1000);
  ok(/沒播出/.test(a.note()) && played() === "", `E2 等太久：名牌下更正「${a.note()}」`);
  await step(5000);
  ok(a.note() === "", "E2 更正提示會自己收掉");
  // 中斷的第一次（到 BATCH_MAX_MS）已經放棄：再收到一則就重試，這次網路好了
  const before = asked.filter((u) => /heart-glossy/.test(u)).length, again = asked.filter((u) => /cash-bill-flat/.test(u)).length;
  mode = (u) => (/\/s\//.test(u) ? "hang" : "ok"); // 圖好了，音效全部卡住
  await recv("clap", 1, 0);
  await step(3000);
  ok(asked.filter((u) => /heart-glossy/.test(u)).length === before + 1 && asked.filter((u) => /cash-bill-flat/.test(u)).length === again, "E3 逾時後再呼叫會重新抓卡住的那張，已經載好的不重抓");
  ok(!E.isFxReady(), "E4 音效卡住：先等一下");
  await step(E.SOUNDS_WAIT_MS + 1000);
  ok(E.isFxReady(), "E4 音效一直卡住：到上限就當好了，動畫照播");
  await step(4000);
  ok(played() === "clap" && lost() === "", `E5 恢復後：等著的照播，先前放棄的兩則不會補播（播了 ${played()}）`);

  // E6 第一次卡住的請求這時才回來：不重播、不換掉正在用的圖
  await recv("love", 1, 0);
  await step(200);
  const busyBefore = E.isFxBusy(), old = new Set(imgs);
  await act(async () => { stuck.splice(0).forEach((s) => s.go()); await flush(); });
  await step(4000);
  const last = log()[log().length - 1];
  ok(busyBefore && played() === "clap,love" && last.notReady === 0 && last.left === 0, "E6 舊請求晚到：正在播的不受影響、沒有重播");
  from();
  for (let i = 0; i < 4; i++) await recv("love", 1 + (i % 3), 0);
  await step(400);
  const used = layer().childNodes.flatMap(function all(n: N): N[] { return [...(n.nodeName === "IMG" ? [n] : []), ...n.childNodes.flatMap(all)]; });
  ok(used.length > 0 && imgs.length > old.size && used.every((i) => old.has(i)), `E6 晚到的那批圖不會換掉正在用的（用到 ${used.length} 張都是原本那批）`);
  await step(4000);
  ok(log().length === 4 && log().every((x) => x.notReady === 0 && x.imgs > 0), "E6 之後 4 則愛心的圖都還是準備好的（池子沒有被舊的蓋掉）");
  await a.done();
}

// ---------- A 一個都不少 ----------
{
  const a = await mount({ hold: true });
  from();
  for (let i = 0; i < 4; i++) await recv("clap", 1 + (i % 3), 0);
  await step(1000);
  ok(played() === "" && !E.isFxBusy(), "A1 全壘打播放中：4 則拍手先排著");
  await a.draw({ hold: false });
  for (let i = 0; i < 100 && timers.size && E.fxLog.length - mark === 0; i++) await step(50); // 第一則播完（第四則剛開始不久）
  await recv("love", 2, 0);
  await step(9000);
  ok(played() === "clap,clap,clap,clap,love" && lost() === "", `A1 4 則拍手補播、尾端又收到愛心：5 則依序播出，沒有丟掉（${played()}${lost()}）`);

  from();
  await a.draw({ hold: true });
  for (let i = 0; i < 4; i++) await recv("clap", 1 + (i % 3), 0);
  await a.draw({ hold: false });
  let love = false;
  for (let i = 0; i < 400; i++) { // 第四則剛開始、佇列剛清空的那一刻
    await step(50);
    if (!love && starts() === 4) { love = true; await recv("love", 2, 0); }
  }
  ok(love && played() === "clap,clap,clap,clap,love" && lost() === "", `A2 第四則剛開始就收到愛心：5 則依序播出（${played()}${lost()}）`);

  from();
  for (let i = 0; i < 6; i++) { await recv(i % 2 ? "love" : "clap", 1 + (i % 3), 0); await step(50); }
  await step(14000);
  ok(played() === "clap,love,clap,love,clap,love" && lost() === "", `A3 沒有在等、同時湧進 6 則輕組：先播 4 則，其他等空位（${played()}${lost()}）`);

  from();
  // 動畫慢 1.1 倍（不是 1.2）：砸錢第三版整段 3 秒，在這個假時鐘下每次等待都被 50ms 一格往後推，原速就要 3.25～3.55 秒；
  // 慢 1.2 倍會偶爾超過引擎 4 秒一定收尾的保險、被記成 aborted 不算播完（約 10 次錯 1 次）。慢 1.1 倍實測最多 3.75 秒
  slowMo = 1.1;
  await a.draw({ hold: true });
  const mixed: FxKind[] = ["clap", "love", "egg", "cash", "clap", "clap", "clap", "clap", "slipper", "punch", "love"];
  for (const [i, k] of mixed.entries()) await recv(k, 1 + (i % 3), 0);
  await a.draw({ hold: false });
  await step(3000);
  await recv("cash", 1, 0); // 補播途中新來的排最後
  await step(60000);
  slowMo = 1;
  ok(played() === [...mixed, "cash"].join() && lost() === "", `A4 輕重組混合、動畫比平常慢 1.1 倍、途中又來一則：照順序全部播完（${played()}${lost()}）`);

  from();
  await recv("egg", 1, 0);
  await step(200);
  await recv("love", 2, 0);
  await step(100);
  ok(starts() === 2, "A5 平常（沒有在等）：雞蛋播到一半收到愛心，馬上疊著播，不用排隊");
  await step(6000);
  await a.done();
}

// ---------- B 只屬於這一局 ----------
for (const [name, go] of [
  ["換局", (a: Awaited<ReturnType<typeof mount>>) => a.draw({ hand: "2", hold: false })],
  ["換房", (a: Awaited<ReturnType<typeof mount>>) => a.draw({ roomId: "R2", hold: false })],
  ["切到背景再回來", async (a: Awaited<ReturnType<typeof mount>>) => { await setHidden(true); await step(1000); await recv("cash", 3, 0); await setHidden(false); await a.draw({ hold: false }); }],
  ["離場再進來", async (a: Awaited<ReturnType<typeof mount>>) => { await a.done(); const b = await mount(); await step(8000); await b.done(); }],
] as const) {
  const a = await mount({ hold: true });
  from();
  for (const k of ["love", "egg", "clap"] as const) await recv(k, 1, 0);
  await go(a);
  await step(8000);
  ok(played() === "" && log().length === 0, `B1 ${name}：排著的 3 則都不再出現（播了「${played()}」）`);
  if (name !== "離場再進來") {
    await recv("love", 2, 0);
    await step(4000);
    ok(played() === "love", `B1 ${name}之後新收到的照常播`);
    await a.done();
  }
}
{
  const a = await mount();
  from();
  for (const k of ["egg", "slipper", "punch"] as const) await recv(k, 1, 0);
  await step(300);
  await a.draw({ hand: "2" });
  await step(12000);
  ok(played() === "egg" && lost() === "", `B2 換局時引擎裡還在排隊的重組也拿掉，正在播的播完（${played()}）`);
  from();
  await a.draw({ hold: true });
  for (const k of ["love", "egg", "clap"] as const) await recv(k, 1, 0);
  await a.draw({ hold: false, enabled: false }); // 進結算：不能再丟，排著的照樣播
  await step(12000);
  ok(played() === "love,egg,clap", `B3 同一局進結算：排著的照樣播完（${played()}）`);
  await a.done();
}

// ---------- C 關閉互動 ----------
{
  const a = await mount({ hold: true });
  from();
  await recv("love", 1, 0); await recv("cash", 2, 0); await recv("clap", 1, 3); await recv("egg", 1, 0); await recv("slipper", 3, 0);
  await act(async () => { B.setFxBlocked("p1", true); await flush(); });
  await act(async () => { B.setFxBlocked("p1", false); await flush(); });
  await a.draw({ hold: false });
  await step(14000);
  ok(played() === "cash,clap,slipper", `C1 關掉再打開 1 號：他丟給我的兩則拿掉不補播，他丟別人的、別人丟我的照播（${played()}）`);
  from();
  await recv("egg", 2, 0); await recv("slipper", 1, 0); await recv("punch", 3, 0);
  await step(200);
  await act(async () => { B.setFxBlocked("p1", true); await flush(); });
  await act(async () => { B.setFxBlocked("p1", false); await flush(); });
  await step(12000);
  ok(played() === "egg,punch", `C2 在引擎裡排隊的重組也一樣（${played()}）`);
  await a.done();
}

// ---------- D 舊的送出請求晚到 ----------
for (const [name, away] of [["換局", (a: Awaited<ReturnType<typeof mount>>) => a.draw({ hand: "2" })], ["切到背景再回來", async () => { await setHidden(true); await setHidden(false); }]] as const) {
  for (const order of ["回應先到", "廣播先到"] as const) {
    const a = await mount({ hand: "1" });
    posts.length = 0; from();
    now += 20_000;
    const sending = F.sendSocialFx("love", 2);
    await away(a);
    const e = ev("love", 0, 2), reply = async () => { posts[0].resolve({ status: 200, body: { effect: e, cooldownMs: 5000 } }); await sending; };
    if (order === "廣播先到") { await act(async () => { F.receiveSocialFx(e); await flush(); }); await act(reply); }
    else { await act(reply); await act(async () => { F.receiveSocialFx(e); await flush(); }); }
    await step(4000);
    ok(played() === "" && F.socialFxCooldownLeft("love") > 0, `D1 ${name}後舊的送出才回來（${order}）：不播，冷卻照伺服器的算（還有 ${F.socialFxCooldownLeft("love")}ms）`);
    now += 20_000;
    const s2 = F.sendSocialFx("cash", 2);
    await act(async () => { posts[1].resolve({ status: 200, body: { effect: ev("cash", 0, 2), cooldownMs: 5000 } }); await s2; await flush(); });
    await step(4000);
    ok(played() === "cash", `D1 ${name}後新送的照常播一次`);
    await a.done();
  }
}

// 舊的送出一直卡著、離場再進來又丟同一個人同一種：新的要播一次
{
  const a = await mount();
  posts.length = 0; now += 20_000;
  void F.sendSocialFx("love", 2);
  await a.done();
  const b = await mount();
  from();
  const s = F.sendSocialFx("love", 2), e = ev("love", 0, 2);
  await act(async () => { F.receiveSocialFx(e); await flush(); });
  await act(async () => { posts[1].resolve({ status: 200, body: { effect: e, cooldownMs: 5000 } }); await s; });
  await step(4000);
  ok(played() === "love", `D2 舊的送出還卡著、離場再進來丟同樣的：新的照播一次（${played()}）`);
  await act(async () => { posts[0].resolve({ status: 200, body: { effect: ev("love", 0, 2), cooldownMs: 5000 } }); await flush(); });
  await step(4000);
  ok(played() === "love", "D2 卡著的那筆最後才回來：不播");
  await b.done();
}

/** 已經開始播幾則（含還在播的） */
function starts(): number { return E.fxLog.slice(mark).filter((x) => !x.dropped).length + layer().childNodes.length; }

end();
function end(): never {
  console.warn = warn;
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("❌")).length;
  console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
  process.exit(failed ? 1 : 0);
}
