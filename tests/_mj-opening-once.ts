// 開局動畫只播一次（阿哲 2026-12-24 另案）：讀狀態（保險輪詢、回前景、網路恢復）和開局廣播誰先到，同一局都只開始一次開局動畫，
// 莊家只擋到伺服器期限，排隊的換牌事件放行後倒數照伺服器期限算（不延後）。真的把 useMahjong 掛起來、事件和讀狀態都走真的伺服器路由。
//   A 讀狀態先到：開局後先讀狀態（狀態接上動畫、開始排隊），開局、發牌、換牌事件後到（排隊到動畫播完才處理）
//   B 廣播先到：開局、發牌、換牌事件先到（事件開始播），動畫播到一半讀狀態回來
//   C 對照：只有廣播、不讀狀態（原本的正常順序）
// 執行：node --import ./tests/support/register.mjs tests/_mj-opening-once.ts
import { register } from "node:module";
import { createElement as h, useEffect } from "react";

const FAKE_RT = "data:text/javascript," + encodeURIComponent("export const getRealtimeClient = () => globalThis.__rt;");
register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, n) => s === "@/lib/realtime/client" ? { url: ${JSON.stringify(FAKE_RT)}, shortCircuit: true } : n(/^next\\/(navigation|link|image|dynamic)$/.test(s) ? s + ".js" : s, c);`));
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";

const results: string[] = [];
const cerr = console.error;
console.error = (...a: unknown[]) => { if (!/not wrapped in act/.test(String(a[0]))) cerr(...a); };
const ok = (c: boolean, m: string, detail?: unknown) => results.push(`${c ? "✅" : "❌"} ${m}${c || detail === undefined ? "" : `\n   ${JSON.stringify(detail)}`}`);

// ── 最小假 DOM（同 _mj-swap-hook.ts） ──
class N {
  childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; style = { setProperty() {} }; nodeValue = ""; namespaceURI = "http://www.w3.org/1999/xhtml"; dataset = {};
  classList = { add() {}, remove() {}, toggle() {} };
  constructor(public nodeType: number, public nodeName: string) {}
  get tagName() { return this.nodeName; }
  get ownerDocument() { return doc; }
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
  addEventListener() {} removeEventListener() {} focus() {}
  getAnimations() { return []; } replaceChildren(...c: N[]) { this.childNodes = []; c.forEach((x) => this.appendChild(x)); } querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; } contains() { return false; } animate() { return { finished: Promise.resolve(), cancel() {}, onfinish: null }; }
  getBoundingClientRect() { return { left: 100, top: 100, right: 140, bottom: 150, width: 40, height: 50 }; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const box = () => new N(1, "DIV");
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible",
  // 換牌畫面量牌桌、看板、提示列、手牌、各家手牌條的位置（useSwapAnchors）
  querySelector: (s: string) => (/data-mj-table|mj-cb|mjm-action|mjm-sidehand|mjm-topbacks/.test(s) ? box() : null),
  querySelectorAll: (s: string) => (/data-mj-myhand/.test(s) ? Array.from({ length: 17 }, box) : []) });
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL("http://t/mahjong#room=T"), history: { state: null, replaceState() {} }, innerWidth: 844, innerHeight: 390,
  localStorage: store(), sessionStorage: store(), addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }) });
const g = globalThis as unknown as Record<string, unknown>;
g.Image = class { onload: (() => void) | null = null; onerror: (() => void) | null = null; decode() { return Promise.resolve(); } set src(_v: string) {} };
g.requestAnimationFrame = (f: (t: number) => void) => setTimeout(() => f(performance.now()), 16);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
g.setInterval = (() => 0) as unknown as typeof setInterval; // 保險輪詢不跑（要讀狀態的地方都是明確觸發）
g.clearInterval = (() => {}) as unknown as typeof clearInterval;

// ── 假頻道 ──
type Handler = (m: { event: string; payload: unknown }) => void;
type FakeCh = { topic: string; hs: Record<string, Handler>; removed: boolean };
const rt = { chans: [] as FakeCh[] };
const liveCh = (topic: string) => rt.chans.filter((c) => !c.removed && c.topic === topic).at(-1);
g.__rt = {
  joinRoom: async () => [],
  channel: (topic: string) => {
    const c: FakeCh = { topic, hs: {}, removed: false };
    rt.chans.push(c);
    const ch = { on: (_t: string, f: { event: string }, fn: Handler) => { c.hs[f.event] = fn; return ch; }, subscribe: (cb?: (s: string) => void) => { cb?.("SUBSCRIBED"); return ch; }, __c: c };
    return ch;
  },
  removeChannel: (ch: { __c: FakeCh }) => { ch.__c.removed = true; },
  leaveRoom: () => {},
  getChannels: () => [],
};

// ── 真伺服器路由（stub-db／stub-broadcast）＋可以插入網路故障 ──

// ── 真伺服器路由（stub-db／stub-broadcast） ──
const { POST: start } = await import("./support/mj-start-all");
const { GET: stateRoute } = await import("../app/api/mahjong/state/route");
const { rooms } = await import("./support/stub-db");
const { sent } = await import("./support/stub-broadcast");
const { asSeat } = await import("./support/stub-auth");
const { paceClock } = await import("../lib/mahjong/pace");
const { seatRng } = await import("../lib/mahjong/gameLogic");
const { privateChannelName } = await import("../lib/account/access");
type MahjongGameState = import("../lib/mahjong/gameState").MahjongGameState;
const T0 = Date.now(); // 伺服器時鐘從現在開始（頁面有些地方拿手機時鐘比伺服器時間，兩邊要對得上）
// 伺服器時鐘跟著真實時間走（開局動畫要真的播完）
const R0 = performance.now();
paceClock.now = () => T0 + (performance.now() - R0);
seatRng.next = () => 0.999999; // 不打亂座位：座位 i＝p{i}，莊家 p0
const st = () => rooms.R.game_state as MahjongGameState;
const PUB = "mj-T";
const ME = 0; // 頁面是莊家 p0
const priv = () => privateChannelName("T", "p" + ME);
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
g.fetch = (async (u: unknown) => {
  const url = "http://x" + String(u);
  if (String(u).split("?")[0] === "/api/mahjong/state") return stateRoute(new Request(url, { headers: asSeat({ playerId: new URL(url).searchParams.get("playerId") }) }));
  return json(200, { ok: true });
}) as typeof fetch;
const call = async (fn: (r: Request) => Promise<Response>, body: object) => fn(new Request("http://x", { method: "POST", headers: asSeat({ roomId: "R", ...body }), body: JSON.stringify({ roomId: "R", ...body }) }));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "我" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { useMahjong } = await import("../hooks/useMahjong");
type SwapPublicMsg = import("../components/mahjong/opening/swapLive").SwapPublicMsg;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (ms = 30) => { await act(async () => { await sleep(ms); }); for (let i = 0; i < 4; i++) await act(async () => { await sleep(2); }); };
const mkRoot = () => createRoot(doc.body.appendChild(box()) as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } });

// ── 玩家 p0（莊家）的 useMahjong ──
type Api = ReturnType<typeof useMahjong>;
const P: { api?: Api } = {};
/** 這一頁出現過的開局動畫（key 不同＝重新開始播一次；校準只改 until、key 不變） */
const keys: number[] = [];
function Probe() {
  const v = useMahjong("T", "我", () => {});
  useEffect(() => { P.api = v; const k = v.state.opening?.key; if (k !== undefined && !keys.includes(k)) keys.push(k); });
  return null;
}
let read = 0;
/** 把伺服器廣播（從 read 開始）照順序送進頁面的頻道；skip 的事件不送（留給測試自己挑時間送） */
async function deliver(skip: (e: { event: string; channel?: string }) => boolean = () => false) {
  for (; read < sent.length; read++) {
    const e = sent[read] as { event: string; channel?: string; payload: unknown };
    if (skip(e)) continue;
    const topic = e.channel === PUB ? PUB : e.channel === priv() ? priv() : null;
    const fn = topic ? liveCh(topic)?.hs[e.event] : undefined;
    if (fn) await act(async () => { fn({ event: e.event, payload: e.payload }); });
  }
  await settle();
}
function lobby() {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, americanMahjong: true } } as unknown as MahjongGameState };
  sent.length = 0; read = 0;
}
async function mount() {
  const root = mkRoot();
  await act(async () => { root.render(h(Probe)); });
  await settle();
  await act(async () => { P.api!.applyJoin({ roomId: "R", playerId: "p" + ME, privateChannel: priv() }); });
  await settle();
  return root;
}

const S = () => P.api!.state;
type SwapPublicMsgT = SwapPublicMsg;

async function run(order: "A" | "B" | "C") {
  keys.length = 0;
  lobby();
  const root = await mount();
  await call(start, { playerId: "p0" });
  const pace = st().paceUntil!;
  const swapMsg = sent.find((e) => e.event === "mj_swap")?.payload as unknown as SwapPublicMsgT | undefined;
  let recvAt = 0;
  if (order === "A") {
    await act(async () => { P.api!.refreshState(); });
    await settle();
    recvAt = performance.now();
    await deliver();
  } else {
    recvAt = performance.now();
    await deliver();
    if (order === "B") {
      await sleep(1200);
      await act(async () => { P.api!.refreshState(); });
      await settle();
    }
  }
  const startedKeys = keys.length;
  // 伺服器期限換成頁面時鐘（paceClock＝T0＋經過的真實時間）
  const deadline = R0 + (pace - T0);
  let clearedAt = 0;
  for (let i = 0; i < 400; i++) { if (!S().opening) { clearedAt = performance.now(); break; } await sleep(25); }
  await sleep(300);
  await settle();
  const sw = S().swap;
  const swErr = sw && swapMsg?.deadline && swapMsg.serverNow ? Math.abs(sw.deadline - (recvAt + (swapMsg.deadline - swapMsg.serverNow))) : Infinity;
  ok(startedKeys >= 1 && keys.length === 1,
    `${order} 開局動畫只開始一次（出現過 ${keys.length} 個：${JSON.stringify(keys)}）`, { keys });
  ok(clearedAt > 0 && clearedAt - deadline < 700,
    `${order} 莊家擋到伺服器期限就放行（期限後 ${(clearedAt - deadline).toFixed(0)}ms 清掉開局，門檻 700ms），不會多擋一整段動畫`, { clearedAt, deadline });
  ok(!!sw && swErr < 300,
    `${order} 換牌倒數照伺服器期限算（差 ${swErr.toFixed(0)}ms），沒有因為重播而延後`, { sw: !!sw, swErr });
  await act(async () => { root.unmount(); });
  await settle();
}

for (const o of ["A", "B", "C"] as const) await run(o);

const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
