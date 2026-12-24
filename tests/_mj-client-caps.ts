// 前端能力標頭（決策 334 上線門檻，審伯上版總審必修 1）：麻將頁每個請求都帶 x-mj-client，美國麻將房的開始、同意、下一局伺服器才放行；
// 沒重新整理的舊分頁（沒帶）收到 409 client_outdated，畫面提示「請重新整理網頁」。真的把 useMahjong 掛起來、開始和同意走真的伺服器路由。
//   H 新版分頁：每個請求都帶標頭；房主開始、閒家同意都成功
//   O 舊分頁（拿掉標頭）：開始、同意、下一局都回 409 client_outdated，hook 回「請重新整理網頁」；等人畫面的開始鈕也照這個提示
//   F 新玩法凍結（MJ_NEW_RULES=freeze，回退用）：開始、同意、下一局回 409 rules_frozen，畫面照伺服器的中文提示（不是「請再按一次」）
//   伺服器擋法全走真路由（d36ab50 合進來後，這支測試不再自己模仿伺服器判斷）
// 執行：node --import ./tests/support/register.mjs tests/_mj-client-caps.ts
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
const { POST: startRoute } = await import("../app/api/mahjong/start/route");
const { POST: confirmRoute } = await import("../app/api/mahjong/start-confirm/route");
const { POST: nextRoute } = await import("../app/api/mahjong/next-game/route");
const { MJ_CLIENT_HEADER, MJ_CLIENT_CAPS, OUTDATED_BODY } = await import("../lib/mahjong/clientCaps");
const { FROZEN_ROOM_BODY } = await import("../lib/mahjong/rulesFreeze");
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
let ME = 0; // 頁面是哪一位（p0＝房主）
const priv = () => privateChannelName("T", "p" + ME);
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
/** 頁面送出的每個請求：路徑和前端能力標頭 */
const seen: { path: string; caps: string | null }[] = [];
/** 模擬沒重新整理的舊分頁：請求不帶前端能力標頭 */
let oldTab = false;
const GATED: Record<string, (r: Request) => Promise<Response>> = { "/api/mahjong/start": startRoute, "/api/mahjong/start-confirm": confirmRoute, "/api/mahjong/next-game": nextRoute };
g.fetch = (async (u: unknown, init?: RequestInit) => {
  const url = "http://x" + String(u);
  const path = String(u).split("?")[0];
  const hdrs = new Headers(init?.headers);
  if (oldTab) hdrs.delete(MJ_CLIENT_HEADER);
  const caps = hdrs.get(MJ_CLIENT_HEADER);
  seen.push({ path, caps });
  const raw = init?.body ? String(init.body) : "";
  const pid = path === "/api/mahjong/state" ? new URL(url).searchParams.get("playerId") : (JSON.parse(raw || "{}") as { playerId?: string }).playerId;
  const req = new Request(url, { method: init?.method ?? "GET", headers: { ...asSeat({ playerId: pid }), ...(caps ? { [MJ_CLIENT_HEADER]: caps } : {}) }, ...(raw ? { body: raw } : {}) });
  if (path === "/api/mahjong/state") return stateRoute(req);
  const route = GATED[path];
  if (!route) return json(200, { ok: true });
  return route(req);
}) as typeof fetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "我" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { useMahjong, isClientOutdated, CLIENT_OUTDATED_MSG, rulesFrozenMessage } = await import("../hooks/useMahjong");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (ms = 30) => { await act(async () => { await sleep(ms); }); for (let i = 0; i < 4; i++) await act(async () => { await sleep(2); }); };
const mkRoot = () => createRoot(doc.body.appendChild(box()) as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } });

// ── 玩家 p0（莊家）的 useMahjong ──
type Api = ReturnType<typeof useMahjong>;
const P: { api?: Api } = {};
function Probe() { const v = useMahjong("T", "我", () => {}); useEffect(() => { P.api = v; }); return null; }
function lobby() {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, americanMahjong: true } } as unknown as MahjongGameState };
  sent.length = 0;
}
async function mount() {
  const root = mkRoot();
  await act(async () => { root.render(h(Probe)); });
  await settle();
  await act(async () => { P.api!.applyJoin({ roomId: "R", playerId: "p" + ME, privateChannel: priv() }); });
  await settle();
  return root;
}


const { POST: startAll } = await import("./support/mj-start-all");
/** 下一局要「這局打完」才走得到伺服器的檢查：用新前端把真房開起來（沒凍結），再把這局標成打完（第一局，圈數還沒完） */
async function finishedHand(): Promise<number> {
  const freeze = process.env.MJ_NEW_RULES;
  delete process.env.MJ_NEW_RULES;
  lobby();
  const r = await startAll(new Request("http://x", { method: "POST", headers: asSeat({ roomId: "R", playerId: "p0" }), body: JSON.stringify({ roomId: "R", playerId: "p0" }) }));
  (rooms.R.game_state as unknown as { status: string }).status = "finished";
  if (freeze !== undefined) process.env.MJ_NEW_RULES = freeze;
  return r.status;
}
const allCaps = (from: number) => seen.slice(from).length > 0 && seen.slice(from).every((x) => x.caps === MJ_CLIENT_CAPS);

// ── H 新版分頁 ──
lobby();
ME = 0;
let mark = seen.length;
let root = await mount();
let startErr: unknown = null;
await act(async () => { try { await P.api!.startGame(); } catch (e) { startErr = e; } });
await settle();
ok(!startErr && !!rooms.R.game_state && !!(rooms.R as unknown as { game_state: { startConfirm?: unknown } }).game_state.startConfirm,
  "H 房主（新版）按開始：伺服器收下、進入開局確認", { startErr: String(startErr) });
ok(allCaps(mark) && seen.slice(mark).some((x) => x.path === "/api/mahjong/start"),
  `H 房主頁面送出的 ${seen.length - mark} 個請求（讀狀態、開始）都帶 ${MJ_CLIENT_HEADER}: ${MJ_CLIENT_CAPS}`, seen.slice(mark));
await act(async () => { root.unmount(); }); await settle();
ME = 1;
mark = seen.length;
root = await mount();
await act(async () => { P.api!.refreshState(); }); await settle();
let r1: { ok: boolean; message?: string } = { ok: false };
await act(async () => { r1 = await P.api!.confirmStart(); }); await settle();
const ready = (rooms.R.game_state as unknown as { startConfirm?: { readyIds?: string[] } }).startConfirm?.readyIds ?? [];
ok(r1.ok && ready.includes("p1") && allCaps(mark), `H 閒家（新版）按同意：成功、伺服器記下 p1（${ready.join(",")}），請求都帶標頭`, { r1, ready, seen: seen.slice(mark) });
await act(async () => { root.unmount(); }); await settle();

// ── O 舊分頁（沒帶標頭）──
lobby();
oldTab = true;
ME = 0;
root = await mount();
startErr = null;
await act(async () => { try { await P.api!.startGame(); } catch (e) { startErr = e; } });
await settle();
ok(isClientOutdated(startErr) && !(rooms.R.game_state as unknown as { startConfirm?: unknown }).startConfirm,
  "O 房主（舊分頁）按開始：409 client_outdated、沒有進入開局確認（等人畫面照 isClientOutdated 顯示「請重新整理網頁」）", { startErr: String(startErr) });
await act(async () => { root.unmount(); }); await settle();
oldTab = false;
const hostStart = await startRoute(new Request("http://x", { method: "POST", headers: { ...asSeat({ roomId: "R", playerId: "p0" }), [MJ_CLIENT_HEADER]: MJ_CLIENT_CAPS }, body: JSON.stringify({ roomId: "R", playerId: "p0" }) }));
oldTab = true;
ME = 1;
root = await mount();
await act(async () => { P.api!.refreshState(); }); await settle();
let r2: { ok: boolean; message?: string } = { ok: true };
await act(async () => { r2 = await P.api!.confirmStart(); }); await settle();
const ready2 = (rooms.R.game_state as unknown as { startConfirm?: { readyIds?: string[] } }).startConfirm?.readyIds ?? [];
ok(hostStart.status === 200 && !r2.ok && r2.message === CLIENT_OUTDATED_MSG && !ready2.includes("p1"),
  `O 閒家（舊分頁）按同意：提示「${r2.message}」，不算進同意（${ready2.join(",")}）`, { status: hostStart.status, r2, ready2 });
const finO = await finishedHand();
let n2: string | null = null;
await act(async () => { n2 = await P.api!.nextGame(); }); await settle();
ok(finO === 200 && n2 === CLIENT_OUTDATED_MSG && ((rooms.R.game_state as unknown as { nextGameReady?: string[] }).nextGameReady ?? []).length === 0, `O 舊分頁按下一局：提示「${n2}」`);
await act(async () => { root.unmount(); }); await settle();
oldTab = false;

// ── F 新玩法凍結（新版分頁、美國麻將房）──
lobby();
ME = 0;
process.env.MJ_NEW_RULES = "freeze";
root = await mount();
startErr = null;
await act(async () => { try { await P.api!.startGame(); } catch (e) { startErr = e; } });
await settle();
ok(rulesFrozenMessage(startErr) === FROZEN_ROOM_BODY.error && !(rooms.R.game_state as unknown as { startConfirm?: unknown }).startConfirm,
  `F 房主按開始（凍結中）：409 rules_frozen、沒有進入開局確認，等人畫面顯示「${rulesFrozenMessage(startErr)}」`, { startErr: String(startErr) });
await act(async () => { root.unmount(); }); await settle();
delete process.env.MJ_NEW_RULES;
const hostStart3 = await startRoute(new Request("http://x", { method: "POST", headers: { ...asSeat({ roomId: "R", playerId: "p0" }), [MJ_CLIENT_HEADER]: MJ_CLIENT_CAPS }, body: JSON.stringify({ roomId: "R", playerId: "p0" }) }));
process.env.MJ_NEW_RULES = "freeze";
ME = 1;
root = await mount();
await act(async () => { P.api!.refreshState(); }); await settle();
let r3: { ok: boolean; message?: string } = { ok: true };
await act(async () => { r3 = await P.api!.confirmStart(); }); await settle();
const ready3 = (rooms.R.game_state as unknown as { startConfirm?: { readyIds?: string[] } }).startConfirm?.readyIds ?? [];
ok(hostStart3.status === 200 && !r3.ok && r3.message === FROZEN_ROOM_BODY.error && !ready3.includes("p1"),
  `F 閒家按同意（凍結中）：提示「${r3.message}」，不算進同意（${ready3.join(",")}）`, { status: hostStart3.status, r3, ready3 });
const finF = await finishedHand();
let n3: string | null = null;
await act(async () => { n3 = await P.api!.nextGame(); }); await settle();
ok(finF === 200 && n3 === FROZEN_ROOM_BODY.error && ((rooms.R.game_state as unknown as { nextGameReady?: string[] }).nextGameReady ?? []).length === 0, `F 按下一局（凍結中）：提示「${n3}」`);
await act(async () => { root.unmount(); }); await settle();
delete process.env.MJ_NEW_RULES;

// ── 判斷本身：只有 409＋client_outdated 才算；別的 409（舊一輪、已開局）照原本處理 ──
const e = (status: number, body: object) => Object.assign(new Error(JSON.stringify(body)), { status });
ok(isClientOutdated(e(409, OUTDATED_BODY)) && !isClientOutdated(e(409, { error: "stale_confirm" })) && !isClientOutdated(e(400, OUTDATED_BODY)) && !isClientOutdated(null) && !isClientOutdated(new Error("x")),
  "I isClientOutdated：只認 409 client_outdated（stale_confirm、400、沒有 status 都不算）");
ok(rulesFrozenMessage(e(409, FROZEN_ROOM_BODY)) === FROZEN_ROOM_BODY.error && rulesFrozenMessage(e(409, OUTDATED_BODY)) === null && rulesFrozenMessage(e(400, FROZEN_ROOM_BODY)) === null
  && rulesFrozenMessage(Object.assign(new Error("not json"), { status: 409 })) === null && rulesFrozenMessage(null) === null,
  "I rulesFrozenMessage：只認 409 rules_frozen（client_outdated、400、不是 JSON、null 都回 null）");
const { readFileSync } = await import("node:fs");
const page = readFileSync("app/mahjong/page.tsx", "utf8");
ok(/if \(isClientOutdated\(e\)\) return \{ ok: false, message: CLIENT_OUTDATED_MSG \}/.test(page), "P 等人畫面的開始鈕：收到 client_outdated 顯示「請重新整理網頁」（不是「開局失敗，請再按一次」）");
ok(/const frozen = rulesFrozenMessage\(e\);[^\n]*\n\s*if \(frozen\) return \{ ok: false, message: frozen \}/.test(page), "P 等人畫面的開始鈕：收到 rules_frozen 顯示伺服器的中文提示");

const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
