// 麻將改用私人頻道＋通行票（Supabase 方案 B 卡 M3，老馬 2026-12-07）：真的把 useMahjong、麻將觀戰頁（含聊天紀錄的觀戰頻道）掛起來跑
// （React 19＋最小假 DOM、假的 lib/realtime/client、假 fetch、手動推進的保險輪詢）。M1 的換票、計時在 tests/_realtime-client.ts
// 玩家（hooks/useMahjong.ts）
//   P1 還沒進房不拿票；join 之後 joinRoom 帶 { game:"mahjong", roomId, playerId }，拿到票才開 mj-<房號> 和座位頻道，收得到事件
//   P2 換新票（onResubscribe）：兩個舊頻道退掉、重開，事件照收
//   P3 換票被拒、狀態回 200 → 照「被踢」（kickEvent.self）；P4 狀態回 403（已不在房裡）→ 也照「被踢」
//   P5 換票被拒、狀態回 410 → 照原本的關房畫面（closed），不當成被踢
//   P6 第一次問到 500、網路斷：先不決定；下一輪保險輪詢再問到才決定
//   P7 拿票失敗：不開頻道、不當成被踢，保險輪詢照跑；卸載：頻道退掉、停止換票
// 觀戰者（app/mahjong/watch/page.tsx＋components/mahjong/MjChatLog.tsx）
//   W1 按「觀看」：joinRoom 帶 { game:"mahjong", roomId, as:"spectator", target }；拿到票開 mj-<房號>，聊天紀錄的觀戰頻道也等有票才開
//   W2 換新票：公開頻道、觀戰頻道都重開
//   W3 換票被拒：頻道都退掉、讀一次視角；回 403 → 照原本「被收回」；回 500 → 只退頻道、畫面留著靠輪詢
//   W4 讀到房間已關（410）：不再換票、頻道都退掉（關房後伺服器不收聊天和互動，最後一局不用先補換票）
//   W4b 看過最後一把結算後房間被刪：結算畫面留著，但不再換票、頻道都退掉
//   W5 離開觀戰（卸載）：頻道退掉、停止換票
//   W6 拿票失敗：公開頻道、觀戰頻道都不開
import { register } from "node:module";
import { createElement as h, useEffect } from "react";

const FAKE_RT = "data:text/javascript," + encodeURIComponent("export const getRealtimeClient = () => globalThis.__rt;");
// 頁面裡的 "next/navigation" 等沒寫副檔名，node 直接跑要補 .js（同 _spectate-countdown.ts）；共用連線換成假的
register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, n) => s === "@/lib/realtime/client" ? { url: ${JSON.stringify(FAKE_RT)}, shortCircuit: true } : n(/^next\\/(navigation|link|image|dynamic)$/.test(s) ? s + ".js" : s, c);`));

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 最小假 DOM（同 _spectate-countdown.ts） ──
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
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible", querySelector: () => null, querySelectorAll: () => [] });
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
// 假裝手機橫拿：MjFixedRatio 才不會當成平板去套放大（決策 366 起只有手機橫拿／直拿不套），其他查詢照舊回 false
const PHONE_LANDSCAPE = "(orientation: landscape) and (max-height: 500px)";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL("http://t/mahjong/watch?code=1234"), history: { state: null, replaceState() {} }, innerWidth: 1280, innerHeight: 800,
  localStorage: store(), sessionStorage: store(), addEventListener() {}, removeEventListener() {}, matchMedia: (q: string) => ({ matches: q === PHONE_LANDSCAPE, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }) });
const g = globalThis as unknown as Record<string, unknown>;
// 結算畫面會預載圖片、量尺寸、排動畫：給最小的替身
g.Image = class { onload: (() => void) | null = null; onerror: (() => void) | null = null; decode() { return Promise.resolve(); } set src(_v: string) {} };
g.requestAnimationFrame = (f: (t: number) => void) => setTimeout(() => f(Date.now()), 16);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
// 時鐘可以往前撥（保險輪詢看「離上次補抓多久」）
const realNow = Date.now.bind(Date);
let passed = 0;
Date.now = () => realNow() + passed;
const intervals = new Map<number, () => void>();
let nextTimer = 1;
g.setInterval = ((fn: () => void) => { const id = nextTimer++; intervals.set(id, fn); return id; }) as unknown as typeof setInterval;
g.clearInterval = ((id: number) => void intervals.delete(id)) as unknown as typeof clearInterval;

// ── 假 lib/realtime/client ──
type Handler = (m: { event: string; payload: unknown }) => void;
type FakeCh = { topic: string; hs: Record<string, Handler>; removed: boolean };
type JoinOpts = { onRevoked?: () => void; onResubscribe?: () => void };
const rt = { joins: [] as unknown[], opts: null as JoinOpts | null, chans: [] as FakeCh[], left: 0, fail: false };
const live = () => rt.chans.filter((c) => !c.removed).map((c) => c.topic).sort();
const liveCh = (topic: string) => rt.chans.filter((c) => !c.removed && c.topic === topic).at(-1);
const resetRt = () => { rt.joins = []; rt.opts = null; rt.chans = []; rt.left = 0; rt.fail = false; };
g.__rt = {
  joinRoom: async (req: unknown, opts: JoinOpts) => {
    rt.joins.push(req); rt.opts = opts;
    if (rt.fail) throw Object.assign(new Error("realtime ticket 403 forbidden"), { status: 403 });
    return [];
  },
  channel: (topic: string) => {
    const c: FakeCh = { topic, hs: {}, removed: false };
    rt.chans.push(c);
    const ch = { on: (_t: string, f: { event: string }, fn: Handler) => { c.hs[f.event] = fn; return ch; }, subscribe: (cb?: (s: string) => void) => { cb?.("SUBSCRIBED"); return ch; }, __c: c };
    return ch;
  },
  removeChannel: (ch: { __c: FakeCh }) => { ch.__c.removed = true; },
  leaveRoom: () => { rt.left++; },
  getChannels: () => [],
};

// ── 假伺服器 ──
type Mode = "ok" | "final" | "403" | "404" | "410" | "500" | "net";
const srv = { state: "ok" as Mode, view: "500" as Mode };
let stateCalls = 0, viewCalls = 0;
const ROOM = "00000000-0000-4000-8000-0000000000aa";
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const answer = (mode: Mode, body: () => unknown) => {
  if (mode === "net") throw new TypeError("fetch failed");
  if (mode === "500") return json(500, { error: "server_error" });
  if (mode === "403") return json(403, { error: "forbidden" });
  if (mode === "404") return json(404, { error: "room_not_found" });
  if (mode === "410") return json(410, { error: "room_closed", players: [] });
  if (mode === "final") return json(200, finalView());
  return json(200, body());
};
/** 整場最後一把的結算（看過這份，之後房間被刪也留在結算畫面） */
const tiles = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ id: from + i, suit: "wan", value: (i % 9) + 1 }));
const finalView = () => ({ target: { playerId: "p0", name: "玩家0", seat: 0 }, spectatorCounts: {}, gameState: {
  status: "finished", currentTurn: 0, dealerSeat: 0, lastDiscard: null, wallCount: 0, hasDrawn: false, gameOver: true, hand: tiles(16, 100),
  players: [0, 1, 2, 3].map((seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, tileCount: 16, flowers: [], discards: [], revealed: [], isDealer: seat === 0 })),
  winner: { seat: 0, score: { fans: [], totalFan: 1 } }, allHands: [], playerScores: [10, -10, 0, 0], roundInfo: { currentRound: 0, currentGame: 3, dealerConsecutive: 0 },
} });
const lookup = () => ({ roomId: ROOM, code: "1234", serverNow: Date.now(),
  players: [0, 1, 2, 3].map((seat) => ({ playerId: `p${seat}`, name: `玩家${seat}`, seat, viewerCount: 0, status: seat === 0 ? "approved" : "available", expiresAt: null, cooldownUntil: null, canRequest: seat !== 0 })) });
g.fetch = (async (u: unknown) => {
  const path = String(u).split("?")[0];
  if (path === "/api/mahjong/state") { stateCalls++; return answer(srv.state, () => ({ roomId: ROOM, code: "1234", status: "waiting", gameState: null })); }
  if (path === "/api/mahjong/spectate/view") { viewCalls++; return answer(srv.view, () => ({})); }
  if (path === "/api/mahjong/spectate/room") return json(200, lookup());
  if (path === "/api/mahjong/chat/history") return json(200, { messages: [], spectatorChannel: "mj-1234-s-me" });
  return json(200, { ok: true });
}) as typeof fetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "觀戰者" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { useMahjong } = await import("../hooks/useMahjong");
const WatchPage = (await import("../app/mahjong/watch/page")).default;

const all = (n: N): N[] => [n, ...n.childNodes.flatMap(all)];
const mkRoot = () => { const box = new N(1, "DIV"); return { box, root: createRoot(box as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } }) }; };
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const tick = async () => { await act(async () => { for (const f of [...intervals.values()]) f(); }); await settle(); };
/** 頻道來一個事件；觀戰頁連發只補抓一次（150 毫秒後讀），等它讀完 */
const fire = async (topic: string, event: string) => { await act(async () => { const c = liveCh(topic)!; (c.hs[event] ?? c.hs["*"])({ event, payload: {} }); }); await act(async () => { await new Promise((r) => setTimeout(r, 250)); }); await settle(); };

// ── 玩家 ──
type Api = ReturnType<typeof useMahjong>;
const P: { api?: Api; auth: number[] } = { auth: [] };
function Probe() { const v = useMahjong("1234", "我", (s) => { P.auth.push(s); }); useEffect(() => { P.api = v; }); return null; }
const PRIV = "mj-1234-p-me";
async function mountPlayer(join = true) {
  resetRt(); srv.state = "ok"; P.auth = [];
  const { root } = mkRoot();
  await act(async () => { root.render(h(Probe)); });
  await settle();
  const before = rt.joins.length;
  if (join) { await act(async () => { P.api!.applyJoin({ roomId: ROOM, playerId: "me", privateChannel: PRIV }); }); await settle(); }
  return { root, before };
}

// P1、P2、P3
{
  const { root, before } = await mountPlayer();
  ok(before === 0, `P1 還沒進房不拿票（joinRoom ${before} 次）`);
  ok(JSON.stringify(rt.joins) === JSON.stringify([{ game: "mahjong", roomId: ROOM, playerId: "me" }]), `P1 joinRoom 帶 game、roomId、playerId 一次：${JSON.stringify(rt.joins)}`);
  ok(JSON.stringify(live()) === JSON.stringify(["mj-1234", PRIV]), `P1 拿到票開房間頻道和座位頻道：${JSON.stringify(live())}`);
  let n = stateCalls;
  await fire("mj-1234", "mj_start_confirm");
  ok(stateCalls > n, `P1 收得到房間頻道的事件（補抓 ${stateCalls - n} 次）`);
  ok(["mj_deal_hand", "mj_chat", "mj_effect"].every((e) => e in liveCh(PRIV)!.hs), "P1 座位頻道掛上手牌、聊天、互動事件");

  const old = rt.chans.filter((c) => !c.removed);
  await act(async () => { rt.opts?.onResubscribe?.(); });
  await settle();
  ok(old.every((c) => c.removed) && JSON.stringify(live()) === JSON.stringify(["mj-1234", PRIV]) && !old.includes(liveCh("mj-1234")!), `P2 onResubscribe：兩個舊頻道退掉、重開：${JSON.stringify(live())}`);
  ok(Object.keys(liveCh(PRIV)!.hs).sort().join() === Object.keys(old.find((c) => c.topic === PRIV)!.hs).sort().join(), "P2 新座位頻道掛上一樣的事件");
  n = stateCalls;
  await fire("mj-1234", "mj_start_confirm");
  ok(stateCalls > n && rt.joins.length === 1, `P2 新頻道收得到事件（補抓 ${stateCalls - n} 次），沒有重拿票`);

  await act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(live().length === 0, `P3 換票被拒：頻道都退掉：${JSON.stringify(live())}`);
  ok(P.api!.kickEvent?.self === true && !P.api!.closed, `P3 狀態回 200 → 照被踢（kickEvent ${JSON.stringify(P.api!.kickEvent)}）`);
  await act(async () => { root.unmount(); });
}

// P4 狀態回 403
{
  const { root } = await mountPlayer();
  srv.state = "403";
  await act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(P.api!.kickEvent?.self === true && live().length === 0, `P4 換票被拒、狀態回 403 → 照被踢（${JSON.stringify(P.api!.kickEvent)}）`);
  await act(async () => { root.unmount(); });
}

// P5 狀態回 410
{
  const { root } = await mountPlayer();
  srv.state = "410";
  await act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(!!P.api!.closed && P.api!.kickEvent === null, `P5 換票被拒、狀態回 410 → 關房畫面（closed ${!!P.api!.closed}），不當成被踢`);
  await act(async () => { root.unmount(); });
}

// P6 500、網路斷 → 等下一輪
for (const mode of ["500", "net"] as const) {
  const { root } = await mountPlayer();
  srv.state = mode;
  await act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  const first = P.api!.kickEvent;
  srv.state = "ok";
  await tick();
  ok(first === null && P.api!.kickEvent?.self === true, `P6 換票被拒、第一次問到 ${mode}：先不決定（${JSON.stringify(first)}）；下一輪問到 200 → 照被踢`);
  await act(async () => { root.unmount(); });
}

// P7 拿票失敗、卸載
{
  resetRt(); rt.fail = true; srv.state = "ok";
  const { root } = mkRoot();
  await act(async () => { root.render(h(Probe)); });
  await settle();
  rt.fail = true;
  await act(async () => { P.api!.applyJoin({ roomId: ROOM, playerId: "me", privateChannel: PRIV }); });
  await settle();
  const n = stateCalls;
  passed += 6000; // 沒有頻道＝斷線：每 5 秒補抓
  await tick();
  ok(rt.joins.length === 1 && live().length === 0 && P.api!.kickEvent === null, `P7 拿票失敗：不開頻道（${JSON.stringify(live())}）、不當成被踢`);
  ok(stateCalls > n, `P7 沒票時保險輪詢照跑（補抓 ${stateCalls - n} 次）`);
  await act(async () => { root.unmount(); });
  ok(rt.left >= 1, `P7 卸載：停止換票（leaveRoom ${rt.left} 次）`);
}
{
  const { root } = await mountPlayer();
  await act(async () => { root.unmount(); });
  ok(live().length === 0 && rt.left >= 1, `P7 卸載：頻道退掉（${JSON.stringify(live())}）、停止換票（leaveRoom ${rt.left} 次）`);
}

// ── 觀戰者 ──
const SPX = "mj-1234-s-me";
const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
/** React 掛在節點上的 props（假 DOM 沒有事件派送，直接呼叫 onClick） */
const propsOf = (n: N) => (n as unknown as Record<string, { onClick?: () => void }>)[Object.keys(n).find((k) => k.startsWith("__reactProps$"))!];
async function openWatch(failTicket = false) {
  resetRt(); srv.view = "500"; rt.fail = failTicket;
  const { box, root } = mkRoot();
  await act(async () => { root.render(h(AppRouterContext.Provider, { value: router as never }, h(WatchPage))); });
  for (let i = 0; i < 100 && !all(box).some((n) => n.attrs["data-spectate-watch"] === "0"); i++) await settle();
  const btn = all(box).find((n) => n.attrs["data-spectate-watch"] === "0");
  if (btn) { await act(async () => { propsOf(btn).onClick?.(); }); await settle(); await settle(); }
  return { box, root, found: !!btn };
}

// W1、W2、W3（500）
{
  const w = await openWatch();
  ok(w.found, "W1 前提：選人畫面有「觀看」玩家0 的按鈕");
  ok(JSON.stringify(rt.joins) === JSON.stringify([{ game: "mahjong", roomId: ROOM, as: "spectator", target: "p0" }]), `W1 joinRoom 帶 game、roomId、as:"spectator"、target 一次：${JSON.stringify(rt.joins)}`);
  ok(JSON.stringify(live()) === JSON.stringify(["mj-1234", SPX]), `W1 拿到票開公開頻道和聊天紀錄的觀戰頻道：${JSON.stringify(live())}`);
  ok(["mj_chat", "mj_effect"].every((e) => e in liveCh(SPX)!.hs), "W1 觀戰頻道掛上聊天、互動");
  let n = viewCalls;
  await fire("mj-1234", "mj_discard");
  ok(viewCalls > n, `W1 收得到公開頻道的事件（讀視角 ${viewCalls - n} 次）`);

  const old = rt.chans.filter((c) => !c.removed);
  await act(async () => { rt.opts?.onResubscribe?.(); });
  await settle();
  ok(old.every((c) => c.removed) && JSON.stringify(live()) === JSON.stringify(["mj-1234", SPX]), `W2 onResubscribe：公開頻道、觀戰頻道都重開：${JSON.stringify(live())}`);
  n = viewCalls;
  await fire("mj-1234", "mj_discard");
  ok(viewCalls > n && rt.joins.length === 1, `W2 新頻道收得到事件，沒有重拿票`);

  n = viewCalls;
  await act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(live().length === 0 && viewCalls > n, `W3 換票被拒、視角回 500：頻道都退掉、讀一次視角（${viewCalls - n} 次）`);
  ok(rt.left === 0, `W3 回 500：不算被收回，還在觀戰頁（leaveRoom ${rt.left} 次）`);
  await act(async () => { w.root.unmount(); });
  ok(live().length === 0 && rt.left >= 1, `W5 離開觀戰：頻道退掉、停止換票（leaveRoom ${rt.left} 次）`);
}

// W3（403 被收回）
{
  const w = await openWatch();
  srv.view = "403";
  await act(async () => { rt.opts?.onRevoked?.(); });
  await settle(); await settle();
  const txt = w.box.textContent;
  ok(live().length === 0 && rt.left >= 1, `W3 換票被拒、視角回 403：頻道都退掉、不再換票（leaveRoom ${rt.left} 次）`);
  ok(/收回/.test(txt), `W3 回 403 → 照原本「被收回」的畫面（${/收回/.test(txt) ? "有" : "沒有"}「收回」字樣）`);
  await act(async () => { w.root.unmount(); });
}

// W4 房間已關
{
  const w = await openWatch();
  srv.view = "410";
  await fire("mj-1234", "mj_room_closed");
  ok(live().length === 0 && rt.left >= 1, `W4 讀到房間已關（410）：頻道都退掉、不再換票（leaveRoom ${rt.left} 次）：${JSON.stringify(live())}`);
  await act(async () => { w.root.unmount(); });
}

// W4b 已經看過最後一把的結算、房間才被刪（404）：結算畫面留著（同現在），但不再換票、頻道都退掉
{
  const w = await openWatch();
  srv.view = "final";
  await fire("mj-1234", "mj_game_over");
  const before = live().length;
  srv.view = "404";
  passed += 30_000; await tick();
  ok(!all(w.box).some((n) => "data-spectate-list" in n.attrs), "W4b 前提：結算畫面留著，沒有被退回選人畫面");
  ok(before === 2 && live().length === 0 && rt.left >= 1 && rt.joins.length === 1, `W4b 看過結算後房間被刪：畫面留著，不再換票、頻道都退掉（之前 ${before} 個、之後 ${JSON.stringify(live())}，leaveRoom ${rt.left} 次）`);
  await act(async () => { w.root.unmount(); });
}

// W6 拿票失敗：公開頻道、聊天紀錄的觀戰頻道都不開（沒票訂閱私人頻道會被拒），靠保險輪詢
{
  const w = await openWatch(true);
  ok(rt.joins.length === 1 && live().length === 0, `W6 拿票失敗：公開頻道、觀戰頻道都不開：${JSON.stringify(live())}`);
  await act(async () => { w.root.unmount(); });
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
