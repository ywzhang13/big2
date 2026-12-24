// 換三張接真牌局（審伯 R1 三項必修）：真的把 useMahjong、MjSwapLive 掛起來跑（React 19＋最小假 DOM、假頻道），
// 事件和 API 都走真的伺服器路由（開局、換牌、讀狀態；stub-db／stub-broadcast），只有網路故障是模擬的。
//   Q 事件排隊：換牌事件在開局動畫期間收到、排隊到動畫播完才套用；分別排隊 0、6、7.45 秒，換算出的絕對期限都等於伺服器期限（不把排隊時間加回去）
//   F 送出失敗：選牌、拿牌、莊家決定各模擬「網路斷、沒落庫」「伺服器回 400」「已落庫、回應遺失」三種；
//      沒落庫＝回 false（畫面解鎖）、重試會成功；已落庫＝照伺服器狀態回 true（保持鎖定、不再送）
//   U 畫面：MjSwapLive 送出失敗後手牌完整、可以重選／重拿／重新決定；已落庫但回應遺失＝維持已完成、按不到第二次
//   X 跨局：同一頁連玩兩局（第一局換兩輪、第二局到第一輪決定），三位非莊家都看得到「決定中」和倒數
// 執行：node --import ./tests/support/register.mjs tests/_mj-swap-hook.ts
import { register } from "node:module";
import { createElement as h, useEffect } from "react";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../lib/mahjong/clientCaps"; // 照新前端 api() 帶能力標頭（美國麻將房開始／下一局沒帶會 409）

const FAKE_RT = "data:text/javascript," + encodeURIComponent("export const getRealtimeClient = () => globalThis.__rt;");
register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, n) => s === "@/lib/realtime/client" ? { url: ${JSON.stringify(FAKE_RT)}, shortCircuit: true } : n(/^next\\/(navigation|link|image|dynamic)$/.test(s) ? s + ".js" : s, c);`));
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";

const results: string[] = [];
const cerr = console.error;
console.error = (...a: unknown[]) => { if (!/\[mj\] swap failed|not wrapped in act/.test(String(a[0]))) cerr(...a); };
const ok = (c: boolean, m: string, detail?: unknown) => results.push(`${c ? "✅" : "❌"} ${m}${c || detail === undefined ? "" : `\n   ${JSON.stringify(detail)}`}`);

// ── 最小假 DOM（同 _mj-realtime-authz.ts）；換牌畫面要量的幾個位置給固定大小 ──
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
const { POST: start } = await import("./support/mj-start-all");
const { POST: swapRoute } = await import("../app/api/mahjong/swap/route");
const { GET: stateRoute } = await import("../app/api/mahjong/state/route");
const { rooms } = await import("./support/stub-db");
const { sent } = await import("./support/stub-broadcast");
const { asSeat } = await import("./support/stub-auth");
const { paceClock } = await import("../lib/mahjong/pace");
const { seatRng } = await import("../lib/mahjong/gameLogic");
const { privateChannelName } = await import("../lib/account/access");
type MahjongGameState = import("../lib/mahjong/gameState").MahjongGameState;
const T0 = Date.now(); // 伺服器時鐘從現在開始（頁面有些地方拿手機時鐘比伺服器時間，兩邊要對得上）
let now = T0;
let realClock = true; // Q：伺服器時鐘跟著真實時間走（開局動畫要真的播完）；F 之後手動撥
const R0 = performance.now();
paceClock.now = () => (realClock ? T0 + (performance.now() - R0) : now);
paceClock.sleep = async (ms: number) => { now += ms; };
seatRng.next = () => 0.999999; // 不打亂座位：座位 i＝p{i}，莊家 p0
const st = () => rooms.R.game_state as MahjongGameState;
const PUB = "mj-T";
let ME = 0; // 頁面是哪一位（F、U 用莊家）
const priv = () => privateChannelName("T", "p" + ME);
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
/** 下一個換牌請求怎麼壞：net＝沒送到（沒落庫）；400＝伺服器回 400（沒落庫）；lost＝送到、落庫了，但回應遺失 */
let fault: null | "net" | "400" | "lost" = null;
let swapPosts = 0;
/** Q 用：開局後、開局事件送到前，讀狀態的回應先壓著（廣播先到、輪詢後回）。
 *  不壓的話，高負載時保險輪詢會剛好落在這段空檔、先從狀態接上開局動畫，Q 量的就變成另一種順序（那種順序只播一次另有 _mj-opening-once.ts 驗） */
let stateGate: Promise<void> | null = null;
const swapBodies: { action?: string }[] = [];
g.fetch = (async (u: unknown, init?: RequestInit) => {
  const url = "http://x" + String(u);
  const path = String(u).split("?")[0];
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (path === "/api/mahjong/state") { if (stateGate) await stateGate; return stateRoute(new Request(url, { headers: asSeat({ playerId: new URL(url).searchParams.get("playerId") }) })); }
  if (path === "/api/mahjong/swap") {
    swapPosts++; swapBodies.push(body);
    const f = body.action === "timeout" ? null : fault;
    fault = null;
    if (f === "net") throw new TypeError("fetch failed");
    if (f === "400") return json(400, { error: "模擬 400" });
    const r = await swapRoute(new Request(url, { method: "POST", headers: asSeat(body), body: JSON.stringify(body) }));
    if (f === "lost") throw new TypeError("fetch failed (response lost)");
    return r;
  }
  return json(200, { ok: true });
}) as typeof fetch;
const call = async (fn: (r: Request) => Promise<Response>, body: object) => fn(new Request("http://x", { method: "POST", headers: { ...asSeat({ roomId: "R", ...body }), [MJ_CLIENT_HEADER]: MJ_CLIENT_CAPS }, body: JSON.stringify({ roomId: "R", ...body }) }));
const swapAs = (seat: number, body: object) => call(swapRoute, { playerId: "p" + seat, ...body });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "我" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { useMahjong } = await import("../hooks/useMahjong");
const MjSwapLive = (await import("../components/mahjong/opening/MjSwapLive")).default;
const { reduceSwapPublic, reduceSwapHand } = await import("../components/mahjong/opening/swapLive");
type SwapLive = import("../components/mahjong/opening/swapLive").MjSwapLive;
type SwapPublicMsg = import("../components/mahjong/opening/swapLive").SwapPublicMsg;
type SwapHandMsg = import("../components/mahjong/opening/swapLive").SwapHandMsg;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (ms = 30) => { await act(async () => { await sleep(ms); }); for (let i = 0; i < 4; i++) await act(async () => { await sleep(2); }); };
const mkRoot = () => createRoot(doc.body.appendChild(box()) as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } });

// ── 玩家 p0（莊家）的 useMahjong ──
type Api = ReturnType<typeof useMahjong>;
const P: { api?: Api } = {};
function Probe() { const v = useMahjong("T", "我", () => {}); useEffect(() => { P.api = v; }); return null; }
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

// ---- Q 事件排隊：同一則 mj_swap 在開局動畫期間收到、排隊 0／6／7.45 秒，換算出的期限都等於伺服器期限
for (const Q of [0, 6000, 7450]) {
  lobby();
  const root = await mount();
  let openGate = () => {};
  stateGate = new Promise((r) => { openGate = r; });
  await call(start, { playerId: "p0" });
  // 最長的開局動畫（紅豹子＋補花兩輪＝7.45 秒）：頁面只看 mj_game_start 的 paceUntil−serverNow 決定動畫多長
  const gs = sent.find((e) => e.event === "mj_game_start")!.payload as { paceUntil: number; serverNow: number };
  // 多留 1.5 秒：高負載時從開局到送出開局事件會吃掉一段，不留的話排不滿 7.45 秒（動畫長短本身不在這裡驗）
  gs.paceUntil = gs.serverNow + 7450 + 1500;
  st().paceUntil = gs.paceUntil;
  const iSwap = sent.findIndex((e) => e.event === "mj_swap");
  const msg = sent[iSwap].payload as unknown as SwapPublicMsg;
  await deliver((e) => e.event === "mj_swap"); // 開局、發牌先到：開局動畫開始、事件開始排隊
  stateGate = null; openGate();
  const until = S().opening?.until ?? 0;
  const L = until - performance.now();
  if (Q > 0) await sleep(Math.max(0, L - Q)); else await sleep(L + 50);
  // 這一刻收到 mj_swap
  const fn = liveCh(PUB)!.hs.mj_swap;
  const recvAt = performance.now();
  await act(async () => { fn({ event: "mj_swap", payload: msg }); });
  const queuedNow = !S().swap; // 動畫還在播：事件排隊中、還沒套用
  await sleep(Math.max(0, until - performance.now()) + 80);
  await settle();
  const sw = S().swap;
  const want = recvAt + (msg.deadline! - msg.serverNow!);
  const err = sw ? Math.abs(sw.deadline - want) : Infinity;
  ok((Q === 0 || (queuedNow && L > Q - 100)) && !!sw && err < 40,
    `Q 開局動畫 ${(L / 1000).toFixed(2)} 秒、mj_swap 排隊 ${(Q / 1000).toFixed(2)} 秒後才套用：倒數期限＝收到時刻＋伺服器剩餘時間（差 ${err.toFixed(0)}ms），沒有把排隊時間加回去`,
    { L, queuedNow, err });
  if (Q === 7450) {
    // 拿牌啟用時間（readyAt）和到期送 timeout 的時刻也跟著同一個期限
    ok(sw!.readyAt === sw!.deadline - 20000, `Q 選牌段 readyAt＝期限−20 秒（${(sw!.readyAt - recvAt).toFixed(0)}ms），不因排隊延後`);
  }
  await act(async () => { root.unmount(); });
  await settle();
}

realClock = false; now = T0 + (performance.now() - R0); // 之後手動撥（讀狀態的 serverNow 是真實時間，兩邊不能差太多）
// ---- F 送出失敗（hook）：選牌、拿牌、莊家決定
lobby();
await call(start, { playerId: "p0" });
const D = st().dealerSeat, others = [0, 1, 2, 3].filter((k) => k !== D);
ME = D;
const rootF = await mount();
// 進房時開局動畫正在播（讀狀態接上）；開局、發牌事件是進房前的，不會再收到，之後只收換牌事件
await deliver((e) => !e.event.startsWith("mj_swap"));
for (let i = 0; i < 200 && S().opening; i++) await sleep(50);
await sleep(80);
await settle();
now = st().paceUntil! + 1;
const myIds = () => S().myHand.map((t) => t.id);
{
  const pick = myIds().slice(0, 3);
  for (const f of ["net", "400"] as const) {
    fault = f;
    const r = await P.api!.swapPick(pick);
    await deliver(); await settle();
    ok(r === false && st().swap!.piles[D].length === 0 && pick.every((id) => myIds().includes(id)),
      `F 選牌送出${f === "net" ? "時網路斷（沒落庫）" : "被伺服器回 400"}：回 false（解鎖），重新讀狀態後手牌完整`, { r, piles: st().swap!.piles[D].length });
  }
  fault = "lost";
  const n0 = swapPosts;
  const r = await P.api!.swapPick(pick);
  await deliver(); await settle();
  ok(r === true && st().swap!.piles[D].length === 3 && swapPosts - n0 === 1 && pick.every((id) => !myIds().includes(id)),
    "F 選牌已落庫、回應遺失：照伺服器手牌（3 張已不在）回 true（保持鎖定、不再送）", { r, posts: swapPosts - n0 });
}
// 另外三家也選好 → 拿牌（莊家 p0 先拿）
for (const k of others) await swapAs(k, { action: "pick", tileIds: st().players[k].hand.filter((t) => t.suit !== "f").slice(0, 3).map((t) => t.id) });
now = Math.max(now, st().swap!.startAt + 1);
await deliver();
{
  const before = st().players[D].hand.length;
  for (const f of ["net", "400"] as const) {
    fault = f;
    const r = await P.api!.swapTake(others[0], 0);
    await deliver();
    ok(r === false && st().swap!.takenFrom[D].length === 0 && st().players[D].hand.length === before,
      `F 拿牌送出${f === "net" ? "時網路斷（沒落庫）" : "被伺服器回 400"}：回 false（解鎖可重拿），伺服器沒拿走`, { r });
  }
  fault = "lost";
  const r = await P.api!.swapTake(others[0], 0);
  await deliver();
  ok(r === true && st().swap!.takenFrom[D].length === 1 && st().players[D].hand.length === before + 1,
    "F 拿牌已落庫、回應遺失：照伺服器手牌（多一張）回 true（保持鎖定、不再送）", { r });
  const r2 = await P.api!.swapTake(others[1], 0);
  ok(r2 === true && st().swap!.takenFrom[D].length === 2, "F 解鎖後重拿下一家：成功");
}
await P.api!.swapTake(others[2], 0);
for (const k of st().swap!.takeOrder.slice(1, 3)) {
  for (let i = 0; i < 3 && st().swap?.phase === "take"; i++) {
    const w = st().swap!;
    const from = [0, 1, 2, 3].find((f) => f !== k && !w.takenFrom[k].includes(f) && w.piles[f].some(Boolean))!;
    await swapAs(k, { action: "take", fromSeat: from, index: w.piles[from].findIndex(Boolean) });
  }
}
await deliver();
{
  ok(st().swap?.phase === "decide" && S().swap?.phase === "decide", `F 第一輪換完：伺服器和頁面都在莊家決定（${st().swap?.phase}／${S().swap?.phase}）`);
  for (const f of ["net", "400"] as const) {
    fault = f;
    const r = await P.api!.swapDecide(false);
    await deliver();
    ok(r === false && st().swap?.phase === "decide", `F 莊家決定送出${f === "net" ? "時網路斷（沒落庫）" : "被伺服器回 400"}：回 false（解鎖可重按），伺服器還在決定`, { r });
  }
  fault = "lost";
  const n0 = swapPosts;
  const r = await P.api!.swapDecide(true);
  await deliver();
  const decides = swapBodies.slice(n0 - swapPosts).filter((b) => b.action === "decide").length;
  ok(r === true && st().swap?.round === 2 && decides === 1, `F 莊家決定已落庫、回應遺失：照伺服器（已進第二輪）回 true，決定只送了 ${decides} 次`, { r, round: st().swap?.round });
}
await act(async () => { rootF.unmount(); });
await settle();

// ---- U／X 畫面（MjSwapLive）：照伺服器真流程產生的事件餵給頁面；送出結果由測試決定
type LiveProps = Parameters<typeof MjSwapLive>[0];
type Board = Parameters<LiveProps["renderBoard"]>[0];
/** 一家的頁面：照收到順序套用公開 mj_swap、本人 mj_swap_hand（收到時刻＝現在） */
class Seat {
  s = { status: "playing", myHand: [] as import("../lib/mahjong/tiles").Tile[], drawnTileId: null as number | null, eyeOptions: [] as number[], eyeWithTing: false, availableActions: [] as { type: string }[], swap: null as SwapLive | null, swapMine: null as import("../components/mahjong/opening/swapLive").MjSwapMine | null, swapReadyAt: 0 };
  board: Board = null;
  el = doc.body.appendChild(box());
  root = createRoot(this.el as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } });
  calls: string[] = [];
  answer: (kind: string) => Promise<boolean> = async () => true;
  constructor(public seat: number) {}
  pump(from: number) {
    const ch = privateChannelName("T", "p" + this.seat);
    for (let i = from; i < sent.length; i++) {
      const e = sent[i] as { event: string; channel?: string; payload: unknown };
      // 收到時刻往前撥 5 秒：上一段動畫（readyAt）已經播完，不用真的等
      if (e.channel === PUB && e.event === "mj_swap") this.s = reduceSwapPublic(this.s, e.payload as SwapPublicMsg, performance.now() - 5000);
      else if (e.channel === ch && e.event === "mj_swap_hand") this.s = reduceSwapHand(this.s, e.payload as unknown as SwapHandMsg);
    }
  }
  async render() {
    const props: LiveProps = {
      swap: this.s.swap, mine: this.s.swapMine, readyAt: this.s.swapReadyAt, mySeat: this.seat, dealer: st().dealerSeat, names: ["莊", "一", "二", "三"],
      myHand: this.s.myHand, drawnTileId: this.s.drawnTileId,
      onPick: (ids) => { this.calls.push("pick:" + ids.join(",")); return this.answer("pick"); },
      onTake: (f, k) => { this.calls.push(`take:${f}-${k}`); return this.answer("take"); },
      onDecide: (a) => { this.calls.push("decide:" + a); return this.answer("decide"); },
      renderBoard: (b) => { this.board = b; return null; },
    };
    await act(async () => { this.root.render(h(MjSwapLive, props)); });
    await settle(40);
  }
}
const allNodes = (n: N): N[] => [n, ...n.childNodes.flatMap(allNodes)];
const propsOf = (n: N) => { const k = Object.keys(n).find((x) => x.startsWith("__reactProps$")); return (k ? (n as unknown as Record<string, unknown>)[k] : {}) as Record<string, unknown>; };
const nodes = () => allNodes(doc.body);
const byAttr = (a: string) => nodes().filter((n) => a in n.attrs || propsOf(n)[a] != null);
const byClass = (c: RegExp) => nodes().filter((n) => c.test(String(propsOf(n).className ?? "")));
const click = async (n: N | undefined) => { const f = n && (propsOf(n).onClick ?? propsOf(n).onPointerDown) as ((e: unknown) => void) | undefined; if (f) await act(async () => { f({ preventDefault() {}, stopPropagation() {}, currentTarget: n, target: n }); }); await settle(40); };
const barText = () => nodes().filter((n) => "data-dz-bar" in n.attrs || "data-dz-bar" in propsOf(n)).map((n) => n.textContent).join("|");

// U：莊家的畫面——選牌、拿牌、決定，送出失敗都能重來
try {
  lobby();
  await call(start, { playerId: "p0" });
  now = st().paceUntil! + 1;
  const D = st().dealerSeat, others = [0, 1, 2, 3].filter((k) => k !== D);
  const me = new Seat(D);
  const mark = sent.map((e) => e.event).lastIndexOf("mj_game_start");
  const g0 = st();
  me.s.myHand = g0.players[D].hand.filter((t) => t.suit !== "f");
  me.pump(mark);
  await me.render();
  const handN = () => me.board?.hands?.[D]?.length ?? -1;
  const n16 = handN();
  const pickThree = async () => { for (const t of byClass(/\bdz-ht\b.*\bhand\b|\bhand\b.*\bdz-ht\b/).slice(0, 3)) await click(t); await click(byAttr("data-dz-cover")[0]); };
  me.answer = async () => false; // 沒落庫
  await pickThree();
  ok(me.calls.length === 1 && handN() === n16 && /換三張/.test(barText()), `U 選牌送出失敗：手牌回到 ${handN()} 張（原 ${n16}）、換牌鈕又出現，可以重選`, { calls: me.calls, hand: handN(), bar: barText() });
  me.answer = async () => true;
  await pickThree();
  ok(me.calls.length === 2 && handN() === n16 - 3, `U 重選再按換牌：送出第二次，三張蓋出（手牌 ${handN()}）`, me.calls);
  await click(byAttr("data-dz-cover")[0]);
  ok(me.calls.length === 2, "U 已送出、伺服器收下：再按也不會送第二次");
  // 讓伺服器真的照這 3 張選，另外三家也選 → 拿牌
  const picked = (me.calls[1] ?? me.calls[0]).slice(5).split(",").map(Number);
  await swapAs(D, { action: "pick", tileIds: picked });
  for (const k of others) await swapAs(k, { action: "pick", tileIds: st().players[k].hand.filter((t) => t.suit !== "f").slice(0, 3).map((t) => t.id) });
  now = Math.max(now, st().swap!.startAt + 1);
  me.pump(mark); await me.render();
  const takes = () => byAttr("data-take");
  me.answer = async () => false;
  const t1 = takes().length;
  await click(takes()[0]);
  ok(me.calls.length === 3 && takes().length === t1, `U 拿牌送出失敗：可點的蓋牌還是 ${takes().length} 個（解鎖），可以重拿`, me.calls);
  me.answer = async () => true;
  await click(takes()[0]);
  ok(me.calls.length === 4 && me.calls[3] === me.calls[2], `U 重拿同一格：送出（${me.calls[3]}）`, me.calls);
  await click(takes()[0]);
  ok(me.calls.length === 4, "U 同一家已送出、還沒收到伺服器進度：再點不會送第二次");
  // 伺服器照做完第一輪
  const [f0, s0] = (me.calls[3] ?? me.calls[2]).slice(5).split("-").map(Number);
  await swapAs(D, { action: "take", fromSeat: f0, index: s0 });
  for (const f of others.filter((x) => x !== f0)) await swapAs(D, { action: "take", fromSeat: f, index: st().swap!.piles[f].findIndex(Boolean) });
  for (const k of st().swap!.takeOrder.slice(1, 3)) for (let i = 0; i < 3 && st().swap?.phase === "take"; i++) {
    const w = st().swap!;
    const from = [0, 1, 2, 3].find((f) => f !== k && !w.takenFrom[k].includes(f) && w.piles[f].some(Boolean))!;
    await swapAs(k, { action: "take", fromSeat: from, index: w.piles[from].findIndex(Boolean) });
  }
  me.pump(mark); await me.render();
  await sleep(1700); await settle(); // 第二輪不會有閃字；這裡只等畫面時鐘
  const decideBtn = () => nodes().filter((n) => n.nodeName === "BUTTON" && /再換一次/.test(n.textContent))[0];
  ok(st().swap?.phase === "decide" && !!decideBtn(), `U 第一輪換完：莊家看到「再換一次／不換」（${st().swap?.phase}）`);
  me.answer = async () => false;
  await click(decideBtn());
  ok(me.calls.at(-1) === "decide:true" && !!decideBtn(), "U 莊家決定送出失敗：按鈕又出現，可以重按");
  me.answer = async () => true;
  const nCalls = me.calls.length;
  await click(decideBtn());
  ok(me.calls.length === nCalls + 1 && !decideBtn(), "U 重按送出、伺服器收下：按鈕收起、不會送第二次");
  await act(async () => { me.root.unmount(); });
  await settle();
} catch (e) { ok(false, `U 畫面流程中斷：${String(e).slice(0, 120)}`); }

// X 跨局：同一頁連玩兩局（第一局換兩輪、第二局到第一輪決定），三位非莊家都看得到「決定中」和倒數
{
  lobby();
  await call(start, { playerId: "p0" });
  now = st().paceUntil! + 1;
  const seats = [0, 1, 2, 3].filter((k) => k !== st().dealerSeat).map((k) => new Seat(k));
  const handOf = (k: number) => st().players[k].hand.filter((t) => t.suit !== "f");
  let mark = sent.map((e) => e.event).lastIndexOf("mj_game_start");
  for (const s of seats) { s.s.myHand = handOf(s.seat); s.pump(mark); await s.render(); }
  const sync = async () => { for (const s of seats) { s.s = { ...s.s, swap: null, swapMine: null }; s.pump(mark); await s.render(); } };
  const round = async () => {
    for (const k of [0, 1, 2, 3]) await swapAs(k, { action: "pick", tileIds: handOf(k).slice(0, 3).map((t) => t.id) });
    now = Math.max(now, st().swap!.startAt + 1);
    for (const k of st().swap!.takeOrder.slice(0, 3)) for (let i = 0; i < 3 && st().swap?.phase === "take"; i++) {
      const w = st().swap!;
      const from = [0, 1, 2, 3].find((f) => f !== k && !w.takenFrom[k].includes(f) && w.piles[f].some(Boolean))!;
      await swapAs(k, { action: "take", fromSeat: from, index: w.piles[from].findIndex(Boolean) });
    }
  };
  // 每一家掛在自己的容器：三家同時掛著（不卸載、不重掛），各看自己容器裡的提示列和倒數
  const seeDecide = async () => {
    for (const s of seats) await s.render();
    return seats.map((s) => allNodes(s.el).filter((n) => "data-dz-bar" in n.attrs || propsOf(n)["data-dz-bar"] != null).map((n) => n.textContent).join("|")
      + (allNodes(s.el).some((n) => "data-cd" in n.attrs || propsOf(n)["data-cd"] != null) ? "⏱" : ""));
  };
  await round();
  await sync();
  const g1 = await seeDecide();
  ok(g1.every((t) => t.startsWith(["莊", "一", "二", "三"][st().dealerSeat] + " 決定中") && t.includes("⏱")), `X 第一局第一輪決定：三位非莊家都看到「莊 決定中」和倒數：${JSON.stringify(g1)}`);
  await swapAs(st().dealerSeat, { action: "decide", again: true });
  await sync(); // 第二輪開始：閃「再換一次」
  await round();
  await sync();
  ok(st().swap === undefined || st().swap === null, `X 第一局換兩輪完成（伺服器 ${st().swapDone?.rounds} 輪）`);
  await sleep(1700);
  // 第二局：同一頁
  const s0 = st();
  s0.status = "finished"; rooms.R.status = "finished";
  s0.winners = [{ seat: s0.dealerSeat, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s0.winner = s0.winners![0];
  s0.nextGameReady = [];
  const { POST: nextGame } = await import("../app/api/mahjong/next-game/route");
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  now = st().paceUntil! + 1;
  mark = sent.map((e) => e.event).lastIndexOf("mj_game_start");
  for (const s of seats) s.s.myHand = handOf(s.seat);
  await sync();
  await round();
  await sync();
  const d2 = st().dealerSeat;
  const g2 = await seeDecide();
  const nonDealer = seats.filter((s) => s.seat !== d2);
  ok(st().swap?.phase === "decide" && g2.filter((_, i) => seats[i].seat !== d2).every((t) => /決定中/.test(t) && t.includes("⏱")) && nonDealer.length >= 2,
    `X 第二局第一輪決定（莊家座位 ${d2}）：非莊家都看到「決定中」和倒數，上一局的閃字不擋：${JSON.stringify(g2)}`);
  for (const s of seats) await act(async () => { s.root.unmount(); });
}

const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
