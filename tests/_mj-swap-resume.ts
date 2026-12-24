// 換三張重新整理／斷線回來＋觀戰（決策 334 第二批）：真的把 useMahjong、MjSwapLive 掛起來跑（React 19＋最小假 DOM、假頻道），
// 開局、換牌、讀狀態都走真的伺服器路由（stub-db／stub-broadcast）；觀戰拿的是 spectate/view 用的同一個 toSpectatorGameState。
// 「重新整理」＝換牌進行中重新掛一個 useMahjong（之前的事件都沒收到），只靠讀狀態接回。
//   R①：選牌（還沒選／已蓋好）、拿牌（輪到的人拿過一張後）、莊家決定 三個時間點重新整理：階段、蓋出的牌、拿到的牌、倒數都和伺服器一致，接著真的能送出操作（伺服器收下）
//   W②：同三個時間點，觀戰（watch）看到的換牌狀態、手牌、各家張數、提示列和被看的那家一樣；點拿牌、換牌鈕、換／不換都送不出任何操作
//   C③：每個時間點，畫面上自己的手牌張數、別家的張數都等於伺服器實際張數（蓋出的牌不重算、不漏算）
//   D④：換完後讀狀態：沒有換牌畫面（本人、觀戰都是）；畫面還在換牌時漏收 done＝讀狀態收掉、莊家等伺服器 paceUntil
//   O：開局動畫還在播時重新整理：先不顯示換牌（和事件一樣排隊），動畫播完自動再讀一次接上
//   N：沒開美國麻將的房：讀狀態沒有換牌欄位、手牌和摸牌格照舊
// 執行：node --import ./tests/support/register.mjs tests/_mj-swap-resume.ts
import { register } from "node:module";
import { createElement as h, useEffect } from "react";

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
let ME = 0; // 頁面是哪一位（F、U 用莊家）
const priv = () => privateChannelName("T", "p" + ME);
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
/** 下一個換牌請求怎麼壞：net＝沒送到（沒落庫）；400＝伺服器回 400（沒落庫）；lost＝送到、落庫了，但回應遺失 */
let fault: null | "net" | "400" | "lost" = null;
let swapPosts = 0;
const swapBodies: { action?: string }[] = [];
g.fetch = (async (u: unknown, init?: RequestInit) => {
  const url = "http://x" + String(u);
  const path = String(u).split("?")[0];
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (path === "/api/mahjong/state") return stateRoute(new Request(url, { headers: asSeat({ playerId: new URL(url).searchParams.get("playerId") }) }));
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
const call = async (fn: (r: Request) => Promise<Response>, body: object) => fn(new Request("http://x", { method: "POST", headers: asSeat({ roomId: "R", ...body }), body: JSON.stringify({ roomId: "R", ...body }) }));
const swapAs = (seat: number, body: object) => call(swapRoute, { playerId: "p" + seat, ...body });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "我" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { useMahjong } = await import("../hooks/useMahjong");
const MjSwapLive = (await import("../components/mahjong/opening/MjSwapLive")).default;
const { swapFromState } = await import("../components/mahjong/opening/swapLive");
const { watchSwapOf, NO_WATCH_SWAP } = await import("../app/mahjong/watch/page");
const { toSpectatorGameState } = await import("../lib/mahjong/db");
const { safeHand } = await import("../lib/mahjong/handOrder");
type Tile = import("../lib/mahjong/tiles").Tile;
type SwapLive = import("../components/mahjong/opening/swapLive").MjSwapLive;
type SwapMine = import("../components/mahjong/opening/swapLive").MjSwapMine;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (ms = 30) => { await act(async () => { await sleep(ms); }); for (let i = 0; i < 4; i++) await act(async () => { await sleep(2); }); };
const mkRoot = (el: N) => createRoot(el as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } });

// ── 某一家的 useMahjong（每次 mount＝重新整理：之前的事件一個都沒收到，只靠讀狀態） ──
type Api = ReturnType<typeof useMahjong>;
const P: { api?: Api } = {};
function Probe() { const v = useMahjong("T", "我", () => {}); useEffect(() => { P.api = v; }); return null; }
function lobby(american = true) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, ...(american ? { americanMahjong: true } : {}) } } as unknown as MahjongGameState };
  sent.length = 0;
}
async function refreshAs(seat: number) {
  ME = seat;
  const root = mkRoot(doc.body.appendChild(box()));
  await act(async () => { root.render(h(Probe)); });
  await settle();
  await act(async () => { P.api!.applyJoin({ roomId: "R", playerId: "p" + seat, privateChannel: priv() }); });
  await settle(60);
  return root;
}
const S = () => P.api!.state;

// ── 畫面（MjSwapLive）：玩家照 hook 的狀態畫、觀戰照 spectate 狀態畫（watch）；記下牌桌拿到的手牌／張數、送出的操作 ──
type LiveProps = Parameters<typeof MjSwapLive>[0];
type Board = Parameters<LiveProps["renderBoard"]>[0];
const allNodes = (n: N): N[] => [n, ...n.childNodes.flatMap(allNodes)];
const propsOf = (n: N) => { const k = Object.keys(n).find((x) => x.startsWith("__reactProps$")); return (k ? (n as unknown as Record<string, unknown>)[k] : {}) as Record<string, unknown>; };
const has = (n: N, a: string) => a in n.attrs || propsOf(n)[a] != null;
const click = async (n: N | undefined) => { const f = n && (propsOf(n).onClick ?? propsOf(n).onPointerDown) as ((e: unknown) => void) | undefined; if (f) await act(async () => { f({ preventDefault() {}, stopPropagation() {}, currentTarget: n, target: n }); }); await settle(40); };
type View = { swap: SwapLive | null; mine: SwapMine | null; readyAt: number; myHand: Tile[]; drawnTileId: number | null };
class Screen {
  board: Board = null;
  el = doc.body.appendChild(box());
  root = mkRoot(this.el);
  calls: string[] = [];
  last: [View, Pick<LiveProps, "onPick" | "onTake" | "onDecide"> | null] | null = null;
  constructor(public seat: number, public watch: boolean) {}
  /** 先收起來（疊層 portal 到 body，同時掛兩個畫面會混在一起）；之後 again() 用同一份資料再畫 */
  async hide() { await act(async () => { this.root.render(null); }); await settle(); }
  async again() { if (this.last) await this.render(...this.last); }
  async render(v: View, live: Pick<LiveProps, "onPick" | "onTake" | "onDecide"> | null = null) {
    this.last = [v, live];
    const rec = (k: string) => async () => { this.calls.push(k); return true; };
    const props: LiveProps = {
      swap: v.swap, mine: v.mine, readyAt: v.readyAt, mySeat: this.seat, dealer: st().dealerSeat, names: ["莊", "一", "二", "三"], myHand: v.myHand, drawnTileId: v.drawnTileId,
      onPick: live?.onPick ?? rec("pick"), onTake: live?.onTake ?? rec("take"), onDecide: live?.onDecide ?? rec("decide"),
      renderBoard: (b) => { this.board = b; return null; }, watch: this.watch,
    };
    await act(async () => { this.root.render(h(MjSwapLive, props)); });
    await settle(40);
  }
  nodes() { return allNodes(doc.body).filter((n) => { for (let p: N | null = n; p; p = p.parentNode) if (p === this.el) return true; return false; }).concat(this.portal()); }
  /** 疊層在 ViewportLayer（portal 到 body）：同一時間只掛一個畫面，body 上其他節點都是它的 */
  portal() { return allNodes(doc.body).filter((n) => { for (let p: N | null = n; p; p = p.parentNode) if (p === this.el) return false; return true; }); }
  bar() { return this.nodes().filter((n) => has(n, "data-dz-bar")).map((n) => n.textContent).join("|"); }
  takes() { return this.nodes().filter((n) => has(n, "data-take")); }
  cover() { return this.nodes().find((n) => has(n, "data-dz-cover")); }
  decideBtn() { return this.nodes().find((n) => n.nodeName === "BUTTON" && /再換一次/.test(n.textContent)); }
  async unmount() { await act(async () => { this.root.unmount(); }); this.el.parentNode?.removeChild(this.el); await settle(); }
}
const hookView = (): View => ({ swap: S().swap ?? null, mine: S().swapMine ?? null, readyAt: S().swapReadyAt ?? 0, myHand: S().myHand, drawnTileId: S().drawnTileId });
/** 觀戰最近一次換算的時刻和當時伺服器說的剩餘時間（W② 用自己的換算時刻比伺服器，不拿兩頁的換算結果互比：兩頁收到回應的時間不同，電腦忙時差超過 150ms） */
let watchAt = 0, watchSrvLeft = NaN;
const watchView = (seat: number): View => {
  const gs = toSpectatorGameState(st(), "p" + seat);
  watchAt = performance.now();
  const sw = (gs as { swap?: { deadline?: number; serverNow?: number } | null }).swap; // 換牌那一則自帶的伺服器時間（和本人收到的事件、讀狀態同一個換算）
  watchSrvLeft = sw?.deadline != null && sw.serverNow != null ? sw.deadline - sw.serverNow : NaN;
  const w = watchSwapOf(gs, NO_WATCH_SWAP, false, watchAt);
  return { swap: w.swap, mine: w.mine, readyAt: w.readyAt, myHand: safeHand(gs.hand), drawnTileId: gs.myDrawnTileId ?? null };
};
const ids = (ts: { id: number }[] | undefined) => (ts ?? []).map((t) => t.id).sort((a, b) => a - b).join(",");
const handOf = (k: number) => st().players[k].hand.filter((t) => t.suit !== "f");
const pub = (sw: SwapLive | null) => sw && JSON.stringify([sw.round, sw.phase, sw.picked, sw.slots, sw.takerSeat, sw.takeOrder, sw.takenFrom, sw.deciderSeat]);

/** ① 讀狀態接回的內容和伺服器一致：階段、各家位置、自己蓋出的牌、拿到的牌、倒數、手牌 */
function checkResume(tag: string, seat: number) {
  const w = st().swap!;
  const sw = S().swap;
  const left = sw ? sw.deadline - performance.now() : NaN;
  const srvLeft = w.deadline - now;
  const srvPile = w.piles[seat].filter((t): t is Tile => !!t);
  const pubOk = !!sw && sw.phase === w.phase && sw.round === w.round && JSON.stringify(sw.picked) === JSON.stringify(w.piles.map((p) => p.length === 3))
    && JSON.stringify(sw.slots) === JSON.stringify(w.piles.map((p) => p.map((t) => t !== null))) && JSON.stringify(sw.takenFrom) === JSON.stringify(w.takenFrom)
    && sw.takerSeat === (w.phase === "take" ? w.takeOrder[w.takerIdx] : null);
  const mineOk = ids(S().swapMine?.myPile) === ids(srvPile) && ids(S().swapMine?.received) === ids(w.received[seat]);
  const handOk = ids(S().myHand) === ids(handOf(seat)) && S().drawnTileId === null && S().availableActions.length === 0;
  ok(pubOk && mineOk && handOk && Math.abs(left - srvLeft) < 150,
    `R① ${tag}：重新整理後階段 ${sw?.phase}（伺服器 ${w.phase}）、蓋出 ${S().swapMine?.myPile.length ?? "?"} 張、拿到 ${S().swapMine?.received.length ?? "?"} 張、手牌 ${S().myHand.length} 張、倒數剩 ${(left / 1000).toFixed(2)} 秒（伺服器 ${(srvLeft / 1000).toFixed(2)}）都一致，沒有摸牌格和動作`,
    { pubOk, mineOk, handOk, left, srvLeft, myPile: ids(S().swapMine?.myPile), srvPile: ids(srvPile), hand: S().myHand.length, srvHand: handOf(seat).length });
}
/** ③ 牌桌上的張數＝伺服器實際張數（自己＝手牌、別家＝swapCounts） */
function checkCounts(tag: string, seat: number, b: Board, who: string) {
  const real = [0, 1, 2, 3].map((k) => handOf(k).length);
  const shown = [0, 1, 2, 3].map((k) => (k === seat ? b?.hands[seat]?.length ?? -1 : b?.counts[k] ?? -1));
  ok(JSON.stringify(shown) === JSON.stringify(real),
    `C③ ${tag}（${who}）：牌桌張數 ${shown.join("/")}＝伺服器 ${real.join("/")}（蓋出的不重算、不漏算）`, { shown, real });
}
/** ② 觀戰看到的和被看的那家一樣、送不出任何操作 */
async function checkWatch(tag: string, seat: number, player: Screen) {
  const v = watchView(seat);
  const playerBoard = player.board, playerBar = player.bar();
  await player.hide();
  const scr = new Screen(seat, true);
  await scr.render(v);
  const parts = { pub: pub(v.swap) === pub(S().swap ?? null), deadline: !!v.swap === !!S().swap && (!v.swap || Math.abs(v.swap.deadline - watchAt - watchSrvLeft) < 150),
    mine: JSON.stringify(v.mine) === JSON.stringify(S().swapMine), hand: ids(scr.board?.hands[seat]) === ids(playerBoard?.hands[seat]),
    counts: JSON.stringify(scr.board?.counts) === JSON.stringify(playerBoard?.counts), turn: scr.board?.currentTurn === playerBoard?.currentTurn };
  const same = Object.values(parts).every(Boolean);
  checkCounts(tag, seat, scr.board, "觀戰");
  // 能點的都點一遍：拿牌的蓋牌、手牌（選牌）、換牌鈕、換／不換
  for (const t of scr.takes()) await click(t);
  for (const t of scr.nodes().filter((n) => /\bdz-ht\b/.test(String(propsOf(n).className ?? ""))).slice(0, 3)) await click(t);
  await click(scr.cover());
  await click(scr.decideBtn());
  const posts = swapPosts;
  // 提示列：被看的那家能操作時改成「某某 換三張中／拿牌中／決定中」，在等別人時和他一樣
  ok(same && scr.calls.length === 0 && !scr.cover() && !scr.decideBtn() && swapPosts === posts && (/^[莊一二三] /.test(scr.bar()) || scr.bar() === playerBar),
    `W② ${tag}：觀戰看到的換牌狀態、手牌、張數、輪到誰和被看的那家一樣；提示列「${scr.bar()}」；點遍拿牌／選牌／換牌鈕都沒送出（${scr.calls.length} 次）、沒有換牌鈕和換／不換`,
    { parts, calls: scr.calls, cover: !!scr.cover(), decide: !!scr.decideBtn(), bar: scr.bar(), playerBar, w: [v.mine, S().swapMine, scr.board?.hands[seat]?.length, playerBoard?.hands[seat]?.length] });
  await scr.unmount();
  await player.again();
}
const live = { onPick: (x: number[]) => P.api!.swapPick(x), onTake: (f: number, k: number) => P.api!.swapTake(f, k), onDecide: (a: boolean) => P.api!.swapDecide(a) };

realClock = false;
// ════ 一局：選牌 → 拿牌 → 莊家決定 → 第二輪不換 → 換完 ════
lobby();
now = Date.now();
await call(start, { playerId: "p0" });
now = st().paceUntil! + 500; // 開局動畫已播完（換牌時鐘）
st().paceUntil = Date.now() - 1; // 讀狀態外層的 serverNow 是真實時間：開局期限也撥到已過，才不會被當成開局動畫還在播
const D = st().dealerSeat, others = [0, 1, 2, 3].filter((k) => k !== D);

// ── 選牌：還沒選的莊家（17 張）重新整理 → 選 3 張按換牌 → 伺服器收下 ──
{
  const root = await refreshAs(D);
  checkResume("選牌・莊家還沒選", D);
  const me = new Screen(D, false);
  await me.render(hookView(), live);
  checkCounts("選牌・莊家還沒選", D, me.board, "本人");
  ok(!!me.cover() && /換三張/.test(me.bar()), `R① 選牌・莊家還沒選：看得到換牌鈕、提示列「${me.bar()}」`);
  await checkWatch("選牌・莊家還沒選", D, me);
  for (const t of me.nodes().filter((n) => /\bdz-ht\b/.test(String(propsOf(n).className ?? "")) && /\bhand\b/.test(String(propsOf(n).className ?? ""))).slice(0, 3)) await click(t);
  await click(me.cover());
  await settle(80);
  ok(st().swap!.piles[D].length === 3 && handOf(D).length === 14, `R① 選牌・莊家重新整理後按換牌：伺服器收下（蓋出 ${st().swap!.piles[D].length} 張、手牌剩 ${handOf(D).length}）`);
  await me.unmount();
  await act(async () => { root.unmount(); }); await settle();
}
// ── 選牌：已蓋好的莊家（14＋3）、還沒選的閒家（16） 再重新整理一次 ──
{
  const root = await refreshAs(D);
  checkResume("選牌・莊家已蓋好", D);
  const me = new Screen(D, false);
  await me.render(hookView(), live);
  checkCounts("選牌・莊家已蓋好", D, me.board, "本人");
  ok(!me.cover() && /等待/.test(me.bar()), `R① 選牌・莊家已蓋好：沒有換牌鈕、提示列「${me.bar()}」`);
  await checkWatch("選牌・莊家已蓋好", D, me);
  await me.unmount();
  await act(async () => { root.unmount(); }); await settle();
}
const X = others[0];
{
  const root = await refreshAs(X);
  checkResume("選牌・閒家還沒選", X);
  const me = new Screen(X, false);
  await me.render(hookView(), live);
  checkCounts("選牌・閒家還沒選", X, me.board, "本人");
  await checkWatch("選牌・閒家還沒選", X, me);
  await me.unmount();
  await act(async () => { root.unmount(); }); await settle();
}
for (const k of others) await swapAs(k, { action: "pick", tileIds: handOf(k).slice(0, 3).map((t) => t.id) });
now = Math.max(now, st().swap!.startAt + 1);
// ── 拿牌：第一位拿牌的人拿過一張後重新整理 → 接著點下一家的蓋牌 → 伺服器收下 ──
{
  const w = st().swap!;
  const T = w.takeOrder[w.takerIdx];
  const f0 = [0, 1, 2, 3].find((f) => f !== T)!;
  await swapAs(T, { action: "take", fromSeat: f0, index: 0 });
  now += 2000; // 拿牌倒數走了 2 秒
  const root = await refreshAs(T);
  checkResume("拿牌・拿過一張", T);
  const me = new Screen(T, false);
  await me.render(hookView(), live);
  checkCounts("拿牌・拿過一張", T, me.board, "本人");
  ok(me.takes().length > 0 && /拿牌/.test(me.bar()) && !me.takes().some((n) => String(propsOf(n)["data-take"]).startsWith(`${f0}-`)),
    `R① 拿牌・拿過一張：可點 ${me.takes().length} 個蓋牌（已拿過的那家不能再點）、提示列「${me.bar()}」`);
  await checkWatch("拿牌・拿過一張", T, me);
  // 另外拿牌中的人重新整理（不是輪到的那家）：看到「某某 拿牌中」、沒有可點的
  const Y = [0, 1, 2, 3].find((k) => k !== T)!;
  const before = st().swap!.takenFrom[T].length;
  await click(me.takes()[0]);
  await settle(80);
  ok(st().swap!.takenFrom[T].length === before + 1, `R① 拿牌・重新整理後點蓋牌：伺服器收下（這一輪拿了 ${st().swap!.takenFrom[T].length} 張）`);
  await me.unmount();
  await act(async () => { root.unmount(); }); await settle();
  const r2 = await refreshAs(Y);
  checkResume("拿牌・等別人拿", Y);
  const other = new Screen(Y, false);
  await other.render(hookView(), live);
  checkCounts("拿牌・等別人拿", Y, other.board, "本人");
  ok(other.takes().length === 0 && /拿牌中/.test(other.bar()), `R① 拿牌・等別人拿：沒有可點的蓋牌、提示列「${other.bar()}」`);
  await checkWatch("拿牌・等別人拿", Y, other);
  await other.unmount();
  await act(async () => { r2.unmount(); }); await settle();
}
// 拿完第一輪 → 莊家決定
for (const k of st().swap!.takeOrder.slice(0, 3)) for (let i = 0; i < 3 && st().swap?.phase === "take" && st().swap!.takeOrder[st().swap!.takerIdx] === k; i++) {
  const w = st().swap!;
  const from = [0, 1, 2, 3].find((f) => f !== k && !w.takenFrom[k].includes(f) && w.piles[f].some(Boolean))!;
  await swapAs(k, { action: "take", fromSeat: from, index: w.piles[from].findIndex(Boolean) });
}
ok(st().swap?.phase === "decide", `（準備）第一輪換完、伺服器在莊家決定（${st().swap?.phase}）`);
now = st().swap!.deadline - 10000 + 1000; // 最後一家拿牌動畫已播完、決定倒數走了 1 秒
{
  const nd = others[1];
  const rN = await refreshAs(nd);
  checkResume("決定・閒家", nd);
  const o = new Screen(nd, false);
  await o.render(hookView(), live);
  checkCounts("決定・閒家", nd, o.board, "本人");
  ok(/決定中/.test(o.bar()) && !o.decideBtn(), `R① 決定・閒家：提示列「${o.bar()}」、沒有換／不換`);
  await o.unmount();
  await act(async () => { rN.unmount(); }); await settle();
  const root = await refreshAs(D);
  checkResume("決定・莊家", D);
  const me = new Screen(D, false);
  await me.render(hookView(), live);
  checkCounts("決定・莊家", D, me.board, "本人");
  const t0 = performance.now();
  await sleep(1700); await settle(); now += performance.now() - t0; // 重新整理不會再閃「再換一次」，這裡只等畫面時鐘（伺服器時鐘跟著實際經過的時間走）
  ok(!!me.decideBtn(), "R① 決定・莊家：重新整理後看得到「再換一次／不換」");
  await checkWatch("決定・莊家", D, me);
  const shown = { swap: S().swap ?? null, swapMine: S().swapMine ?? null }; // 按不換之前畫面上的換牌狀態
  await click(me.nodes().find((n) => n.nodeName === "BUTTON" && /不換/.test(n.textContent)));
  await settle(80);
  ok(!st().swap && !!st().swapDone, `R① 決定・莊家重新整理後按不換：伺服器收下、換牌結束（swap ${st().swap ? st().swap!.phase : "無"}）`);
  await me.unmount();
  // D④：畫面還在換牌（決定中）、沒收到 done 事件 → 讀狀態收掉換牌畫面
  const g = (await (await stateRoute(new Request(`http://x/api/mahjong/state?roomId=R&playerId=p${D}`, { headers: asSeat({ playerId: "p" + D }) }))).json()).gameState;
  const at = performance.now();
  const r = swapFromState({ ...shown, swapReadyAt: 0, drawnTileId: null }, g, at);
  const wantReady = g.paceUntil > g.serverNow ? at + g.paceUntil - g.serverNow : 0;
  ok(!!shown.swap && !g.swap && !g.mySwap && r.swap === null && !r.swapping && Math.abs(r.swapReadyAt - wantReady) < 1 && r.drawnTileId === (g.myDrawnTileId ?? null),
    `D④ 畫面還在決定、漏收 done：讀狀態（沒有 swap／mySwap）收掉換牌畫面，莊家等伺服器 paceUntil（${((r.swapReadyAt - at) / 1000).toFixed(2)} 秒）、摸牌格照伺服器（${r.drawnTileId}）`);
  await act(async () => { root.unmount(); }); await settle();
}
// ── D④ 換完後重新整理／觀戰中途進來：沒有換牌畫面 ──
{
  for (const k of [D, X]) {
    const root = await refreshAs(k);
    const me = new Screen(k, false);
    await me.render(hookView(), live);
    const rootAttr = me.nodes().find((n) => has(n, "data-dz-swap-root"));
    ok(!S().swap && me.board === null && !me.bar() && !!rootAttr && !has(rootAttr, "data-dz-live") && ids(S().myHand) === ids(handOf(k)),
      `D④ 換完後重新整理（${k === D ? "莊家" : "閒家"}）：沒有換牌畫面（牌桌照一般畫、沒有提示列），手牌 ${S().myHand.length} 張＝伺服器`);
    await me.unmount();
    await act(async () => { root.unmount(); }); await settle();
    const v = watchView(k);
    const scr = new Screen(k, true);
    await scr.render(v);
    ok(v.swap === null && scr.board === null && !scr.bar(), `D④ 換完後觀戰進來（看${k === D ? "莊家" : "閒家"}）：沒有換牌畫面`);
    await scr.unmount();
  }
}

// ════ O：開局動畫還在播時重新整理（真實時鐘）：先不顯示換牌，播完自動接上 ════
{
  lobby();
  realClock = true;
  await call(start, { playerId: "p0" });
  const left = st().paceUntil! - paceClock.now();
  const root = await refreshAs(1);
  const during = { opening: !!S().opening, swap: S().swap ?? null };
  for (let i = 0; i < 300 && S().opening; i++) await sleep(50);
  await sleep(300); await settle(80);
  ok(left > 1000 && during.opening && during.swap === null && S().swap?.phase === "pick" && ids(S().myHand) === ids(handOf(1)),
    `O 開局動畫還剩 ${(left / 1000).toFixed(1)} 秒時重新整理：動畫播放中沒有換牌畫面（${during.swap ? "有" : "無"}），播完自動接上選牌（${S().swap?.phase}）`, { left, during: !!during.swap, op: during.opening });
  await act(async () => { root.unmount(); }); await settle();
  realClock = false;
}

// ════ A（審伯 R1）：接回後繼續拿牌，飛入的牌面要是這次新拿的那張 ════
// 本人（重新整理＝重掛 hook 讀狀態，之後照事件更新）／觀戰（每次拉 spectate 狀態）× 第一輪／第二輪：
//   第一位拿牌的人：已拿 0／1／2 張時各重掛一次再拿下一張；第二位：掛一次連拿 3 張（不重掛）；最後一家：掛著等前一家拿完、自動拿 3 張
{
  const { reduceSwapPublic, reduceSwapHand } = await import("../components/mahjong/opening/swapLive");
  type SwapPublicMsg = import("../components/mahjong/opening/swapLive").SwapPublicMsg;
  type SwapHandMsg = import("../components/mahjong/opening/swapLive").SwapHandMsg;
  type Fields = import("../components/mahjong/opening/swapLive").SwapClientFields;
  const tileAttr = (n: N) => Number(propsOf(n)["data-tile"] ?? n.attrs["data-tile"]);
  const flying = (scr: Screen) => scr.nodes().filter((n) => { const k = propsOf(n)["data-dz-in"] ?? n.attrs["data-dz-in"]; return k === "fly" || k === "stop"; }).map(tileAttr);
  /** 一個畫面（本人或觀戰）掛在某一家：自己管怎麼拿到更新後的資料 */
  class Feed {
    scr: Screen; f: Fields | null = null; w = NO_WATCH_SWAP; hand: Tile[] = []; mark = 0;
    constructor(public seat: number, public mode: "本人" | "觀戰") { this.scr = new Screen(seat, mode === "觀戰"); }
    async mount() {
      this.mark = sent.length;
      if (this.mode === "本人") {
        const root = await refreshAs(this.seat);
        this.f = { ...S(), swap: S().swap ?? null, swapMine: S().swapMine ?? null, swapReadyAt: S().swapReadyAt ?? 0 } as Fields;
        await act(async () => { root.unmount(); }); await settle();
      } else {
        const gs = toSpectatorGameState(st(), "p" + this.seat);
        this.w = watchSwapOf(gs, NO_WATCH_SWAP, false); this.hand = safeHand(gs.hand);
      }
      await this.scr.render(this.view());
    }
    /** 伺服器動過之後：本人照收到的事件更新（公開 mj_swap、自己的 mj_swap_hand），觀戰重拉一次狀態 */
    async update() {
      if (this.mode === "本人") {
        const ch = privateChannelName("T", "p" + this.seat);
        for (; this.mark < sent.length; this.mark++) {
          const e = sent[this.mark] as { event: string; channel?: string; payload: unknown };
          if (e.channel === "mj-T" && e.event === "mj_swap") this.f = reduceSwapPublic(this.f!, e.payload as SwapPublicMsg, performance.now());
          else if (e.channel === ch && e.event === "mj_swap_hand") this.f = reduceSwapHand(this.f!, e.payload as unknown as SwapHandMsg);
        }
      } else {
        const gs = toSpectatorGameState(st(), "p" + this.seat);
        this.w = watchSwapOf(gs, this.w, false, performance.now(), this.hand); this.hand = safeHand(gs.hand);
      }
      await this.scr.render(this.view());
    }
    view(): View {
      return this.mode === "本人" ? { swap: this.f!.swap ?? null, mine: this.f!.swapMine ?? null, readyAt: this.f!.swapReadyAt ?? 0, myHand: this.f!.myHand, drawnTileId: this.f!.drawnTileId }
        : { swap: this.w.swap, mine: this.w.mine, readyAt: this.w.readyAt, myHand: this.hand, drawnTileId: null };
    }
  }
  const recvOf = (k: number) => st().swap?.received[k] ?? st().swapDone?.received[k] ?? [];
  /** 這一步拿到的牌 newIds：正在飛／停的就是這幾張；先前拿到的都還在整理後的手牌、這幾張不在；手牌＋飛的＝伺服器 */
  function checkFly(tag: string, fd: Feed, before: number) {
    const got = recvOf(fd.seat).slice(before).map((t) => t.id);
    const old = recvOf(fd.seat).slice(0, before).map((t) => t.id);
    const fl = flying(fd.scr);
    const hand = (fd.scr.board?.hands[fd.seat] ?? []).map((t) => t.id);
    const okFly = JSON.stringify([...fl].sort((a, b) => a - b)) === JSON.stringify([...got].sort((a, b) => a - b));
    const okHand = old.every((id) => hand.includes(id)) && got.every((id) => !hand.includes(id)) && ids([...hand, ...got].map((id) => ({ id }))) === ids(handOf(fd.seat));
    ok(got.length > 0 && okFly && okHand, `A ${tag}：飛入 ${fl.join(",")}＝這次新拿的 ${got.join(",")}；先前拿到的 ${old.join(",") || "（無）"} 留在手牌、新牌飛行停留時不在手牌`, { fl, got, old, hand: hand.length, srv: handOf(fd.seat).length });
  }
  const takeOne = async (k: number) => {
    const w = st().swap!;
    const from = [0, 1, 2, 3].find((f) => f !== k && !w.takenFrom[k].includes(f) && w.piles[f].some(Boolean))!;
    await swapAs(k, { action: "take", fromSeat: from, index: w.piles[from].findIndex(Boolean) });
  };
  const pickAll = async () => {
    for (const k of [0, 1, 2, 3]) await swapAs(k, { action: "pick", tileIds: handOf(k).slice(0, 3).map((t) => t.id) });
    now = Math.max(now, st().swap!.startAt + 1);
  };
  for (const mode of ["本人", "觀戰"] as const) for (const round of [1, 2]) {
    lobby();
    now = Date.now();
    await call(start, { playerId: "p0" });
    now = st().paceUntil! + 500;
    st().paceUntil = Date.now() - 1;
    await pickAll();
    if (round === 2) {
      for (const k of st().swap!.takeOrder.slice(0, 3)) while (st().swap?.phase === "take" && st().swap!.takeOrder[st().swap!.takerIdx] === k) await takeOne(k);
      await swapAs(st().dealerSeat, { action: "decide", again: true });
      await pickAll();
    }
    const [T, U, V, Z] = st().swap!.takeOrder;
    const tag = `${mode}・第${round}輪`;
    // 第一位：已拿 0／1／2 張時各重掛一次，再拿下一張
    for (let n = 0; n < 3; n++) {
      const fd = new Feed(T, mode);
      await fd.mount();
      await takeOne(T);
      await fd.update();
      checkFly(`${tag} 第一位已拿 ${n} 張時${mode === "本人" ? "重新整理" : "觀戰進場"}、再拿第 ${n + 1} 張`, fd, n);
      await fd.scr.unmount();
    }
    // 第二位：掛一次、連拿 3 張不重掛
    {
      const fd = new Feed(U, mode);
      await fd.mount();
      // 真的牌局一張拿完、動畫播完才輪到下一張：這裡也等上一張飛完、停完、滑進去再拿
      for (let n = 0; n < 3; n++) { if (n) { await sleep(1700); await settle(); } await takeOne(U); await fd.update(); checkFly(`${tag} 第二位不重掛連拿第 ${n + 1} 張`, fd, n); }
      await fd.scr.unmount();
    }
    // 最後一家：掛著看第三位拿完，最後一張拿完時自動拿 3 張
    {
      const fd = new Feed(Z, mode);
      await fd.mount();
      for (let n = 0; n < 3; n++) { await takeOne(V); await fd.update(); }
      checkFly(`${tag} 最後一家自動拿 3 張（${st().swap ? st().swap!.phase : "換完"}）`, fd, 0);
      await fd.scr.unmount();
    }
  }
}

// ════ N：沒開美國麻將的房：讀狀態不帶換牌、畫面照舊 ════
{
  lobby(false);
  now = Date.now();
  await call(start, { playerId: "p0" });
  now = st().paceUntil! + 500;
  st().paceUntil = Date.now() - 1;
  const D2 = st().dealerSeat;
  const root = await refreshAs(D2);
  const g = (await (await stateRoute(new Request(`http://x/api/mahjong/state?roomId=R&playerId=p${D2}`, { headers: asSeat({ playerId: "p" + D2 }) }))).json()).gameState;
  ok(!st().swap && !g.swap && !g.mySwap && !S().swap && !S().swapMine && ids(S().myHand) === ids(handOf(D2)) && S().drawnTileId === (g.myDrawnTileId ?? null),
    `N 沒開美國麻將：狀態沒有換牌欄位、畫面沒有換牌，手牌 ${S().myHand.length} 張、摸牌格 ${S().drawnTileId} 照伺服器`);
  const w = watchSwapOf(toSpectatorGameState(st(), "p" + D2), NO_WATCH_SWAP, false);
  ok(w === NO_WATCH_SWAP, "N 沒開美國麻將：觀戰的換牌狀態不動（沒有換牌畫面）");
  await act(async () => { root.unmount(); }); await settle();
}

console.log(results.join("\n"));
const bad = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - bad}/${results.length} 通過`);
process.exit(bad ? 1 : 0);
