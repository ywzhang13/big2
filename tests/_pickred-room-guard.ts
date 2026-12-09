// 撿紅點正式房間：審伯對 245b6ac 的兩項必修（老馬 2026-12-09）。真的把 usePickredRoom、PrLeaveVote 掛起來跑
// （React 19＋最小假 DOM、假的 lib/realtime/client、假 fetch、手動推進的 setInterval；同 tests/_mj-realtime-authz.ts 的寫法）
// R1 舊房間的牌局動作回應不影響現在：送出動作後「離房／換房／同房重新入座」，舊請求再回 200（帶新版 view）、410、網路錯誤，
//    現在的畫面、關房狀態都不變，也不會提早交出現在這房收集中的那批事件、不會多抓一次 state；正常出牌只更新畫面一次
// R2 解散投票的重新確認：呼叫端每 5 秒重畫（每次給新的 onCheck）時，發起者在前景照樣約每 10 秒送一次；
//    超過 3 分鐘一路都在送（卡住的人不計票要靠這個）；分頁在背景不送；同時只有一個計時器；投票結束（卸載）就清掉；不是發起者不建
import { register } from "node:module";
import { createElement as h, useEffect } from "react";

const FAKE_RT = "data:text/javascript," + encodeURIComponent("export const getRealtimeClient = () => globalThis.__rt;");
register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, n) => s === "@/lib/realtime/client" ? { url: ${JSON.stringify(FAKE_RT)}, shortCircuit: true } : n(/^next\\/(navigation|link|image|dynamic)$/.test(s) ? s + ".js" : s, c);`));

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 最小假 DOM ──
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
  querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; } contains() { return false; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible", querySelector: () => null, querySelectorAll: () => [] });
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL("http://t/pickred"), history: { state: null, replaceState() {} }, innerWidth: 1280, innerHeight: 800,
  localStorage: store(), sessionStorage: store(), addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }) });
const g = globalThis as unknown as Record<string, unknown>;

// setInterval 換成手動推進的假時鐘（setTimeout 照真的：合併事件、補抓的延遲要真的過）
let clock = 0;
const intervals = new Map<number, { fn: () => void; ms: number; next: number }>();
let nextTimer = 1;
g.setInterval = ((fn: () => void, ms: number) => { const id = nextTimer++; intervals.set(id, { fn, ms, next: clock + ms }); return id; }) as unknown as typeof setInterval;
g.clearInterval = ((id: number) => void intervals.delete(id)) as unknown as typeof clearInterval;
const checkTimers = () => [...intervals.values()].filter((t) => t.ms === 10000).length;

// ── 假 lib/realtime/client ──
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

// ── 假伺服器 ──
const ROOM_A = "00000000-0000-4000-8000-0000000000aa", ROOM_B = "00000000-0000-4000-8000-0000000000bb";
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const gameView = (code: string, sv: number) => ({ status: "playing", code, sv, settings: { baseScore: 1, totalHands: 4, double130: false }, me: 0,
  players: [0, 1, 2, 3].map((seat) => ({ seat, name: `玩家${seat}`, playerId: `p${seat}` })), match: null, nextReady: [], hand: null, leaveVote: null });
let stateCalls = 0;
let actReply: { resolve: (r: Response) => void; reject: (e: unknown) => void } | null = null;
g.fetch = (async (u: unknown) => {
  const url = String(u), path = url.split("?")[0];
  if (path === "/api/pickred/state") { stateCalls++; const room = new URL(url, "http://t").searchParams.get("roomId"); return json(200, gameView(room === ROOM_B ? "2222" : "1111", 10)); }
  if (path === "/api/pickred/play") return new Promise<Response>((resolve, reject) => { actReply = { resolve, reject }; });
  return json(200, { ok: true });
}) as typeof fetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "我" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { usePickredRoom } = await import("../components/pickred/usePickredRoom");
const PrLeaveVote = (await import("../components/pickred/PrLeaveVote")).default;
type Join = import("../components/pickred/usePickredRoom").PrJoin;
type Room = ReturnType<typeof usePickredRoom>;

const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mkRoot = () => createRoot(new N(1, "DIV") as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 畫面壞掉：${String(e)}`); } });

// ── R1 ──
const H: { room?: Room; batches: number; views: unknown[] } = { batches: 0, views: [] };
function Probe({ join }: { join: Join | null }) {
  const room = usePickredRoom(join, () => { H.batches++; });
  useEffect(() => { H.room = room; });
  useEffect(() => { H.views.push(room.view); }, [room.view]);
  return null;
}
const joinA = (): Join => ({ roomId: ROOM_A, code: "1111", playerId: "me", seat: 0, channel: "pr-1111-p-me" });
const joinB = (): Join => ({ roomId: ROOM_B, code: "2222", playerId: "me", seat: 0, channel: "pr-2222-p-me" });
type Reply = "ok" | "410" | "net";
const send = (kind: Reply) => {
  const r = actReply!; actReply = null;
  if (kind === "net") r.reject(new TypeError("fetch failed"));
  else if (kind === "410") r.resolve(json(410, { error: "room_closed", record: { roomCode: "1111", endReason: "completed", players: [] } }));
  else r.resolve(json(200, { sv: 99, view: gameView("1111", 99) }));
};

const SWITCHES: [string, () => Join | null][] = [["離房", () => null], ["換房", joinB], ["同房重新入座", joinA]];
for (const [label, next] of SWITCHES) {
  for (const reply of ["ok", "410", "net"] as Reply[]) {
    const root = mkRoot();
    H.batches = 0;
    await act(async () => { root.render(h(Probe, { join: joinA() })); });
    await wait(60);
    let res: { ok: boolean; error?: string } | null = null;
    let p: Promise<void> = Promise.resolve();
    await act(async () => { p = H.room!.act("play", { cardId: 1 }).then((r) => { res = r; }); });
    // 換掉 join（離房／換房／同房重新入座），等新的那份 state 到
    const nj = next();
    await act(async () => { root.render(h(Probe, { join: nj })); });
    await wait(60);
    const viewBefore = H.room!.view, closedBefore = H.room!.closed;
    // 現在這房正在收集一批 sv 99 的事件：舊回應帶 sv 99 也不能讓它提早交出去
    const topic = nj ? `pr-${nj.code}` : null;
    if (topic) await act(async () => { liveCh(topic)!.hs.pr_play({ event: "pr_play", payload: { sv: 99, seat: 1 } }); });
    const calls = stateCalls;
    await act(async () => { send(reply); await p; });
    const earlyBatches = H.batches;
    ok(H.room!.view === viewBefore, `R1 ${label}後舊請求回 ${reply}：畫面不變（sv ${(viewBefore as { sv?: number } | null)?.sv ?? "無"} → ${(H.room!.view as { sv?: number } | null)?.sv ?? "無"}）`);
    ok(H.room!.closed === closedBefore && !H.room!.closed, `R1 ${label}後舊請求回 ${reply}：沒有變成關房（${JSON.stringify(H.room!.closed?.message ?? null)}）`);
    ok(earlyBatches === 0, `R1 ${label}後舊請求回 ${reply}：現在這房收集中的事件沒有被提早交出（${earlyBatches} 批）`);
    ok(res!.ok === false && res!.error === "stale", `R1 ${label}後舊請求回 ${reply}：回給畫面的是 stale（${JSON.stringify(res)}）`);
    await wait(700);
    ok(stateCalls - calls === (topic ? 1 : 0), `R1 ${label}後舊請求回 ${reply}：沒有因為舊回應多抓 state（只有事件那一次：${stateCalls - calls} 次）`);
    await act(async () => { root.unmount(); });
  }
}
// 正常出牌：同一次入座，回 200 帶 sv 11 的 view → 畫面只更新一次、套上 sv 11
{
  const root = mkRoot();
  const j = joinA();
  await act(async () => { root.render(h(Probe, { join: j })); });
  await wait(60);
  H.views = [];
  let res: { ok: boolean; sv?: number } | null = null;
  let p: Promise<void> = Promise.resolve();
  await act(async () => { p = H.room!.act("play", { cardId: 1 }).then((r) => { res = r; }); });
  await wait(20);
  await act(async () => { actReply!.resolve(json(200, { sv: 11, view: gameView("1111", 11) })); actReply = null; await p; });
  await wait(30);
  ok(res!.ok && res!.sv === 11, `R1 正常出牌：回 ok、sv 11（${JSON.stringify(res)}）`);
  ok(H.views.length === 1 && (H.views[0] as { sv: number }).sv === 11, `R1 正常出牌：畫面只更新一次（${H.views.map((v) => (v as { sv: number }).sv).join(",")}）`);
  await act(async () => { root.unmount(); });
}

// ── R2 ──
const vote = (requesterSeat: number) => ({ requesterSeat, requesterName: "玩家0", approvedIds: ["me"], deniedIds: [], needed: 3, approvedCount: 1, deniedCount: 0, idleSeats: [], idleAfterSec: 180, requesterIdle: false });
const advance = async (ms: number, rerender?: () => void) => {
  for (let t = 0; t < ms; t += 1000) {
    clock += 1000;
    await act(async () => { for (const it of [...intervals.values()]) if (it.next <= clock) { it.next += it.ms; it.fn(); } });
    if (rerender && clock % 5000 === 0) await act(async () => { rerender(); }); // 5 秒輪詢／動畫：呼叫端重畫，每次給新的 onCheck
  }
};
{
  intervals.clear(); clock = 0;
  let checks = 0;
  const root = mkRoot();
  const draw = () => root.render(h(PrLeaveVote, { vote: vote(0), myId: "me", mySeat: 0, onVote: async () => ({ ok: true }), onCheck: async () => { checks++; } }));
  await act(async () => { draw(); });
  await advance(60000, draw);
  ok(checks >= 5 && checks <= 6, `R2 每 5 秒重畫（新的 onCheck）：60 秒內照樣約每 10 秒重查一次（${checks} 次）`);
  ok(checkTimers() === 1, `R2 重畫不會重複建立計時器（${checkTimers()} 個）`);
  checks = 0;
  await advance(150000, draw);
  ok(checks >= 14, `R2 繼續等到超過 3 分鐘：一路都在重查，卡住的人可以不計票（再 150 秒 ${checks} 次）`);
  checks = 0;
  (doc as unknown as { hidden: boolean }).hidden = true;
  await advance(30000, draw);
  (doc as unknown as { hidden: boolean }).hidden = false;
  ok(checks === 0, `R2 分頁在背景不送（${checks} 次）`);
  await act(async () => { root.unmount(); });
  ok(checkTimers() === 0, `R2 投票結束（視窗卸載）／離頁／換房：計時器清掉（剩 ${checkTimers()} 個）`);
}
{
  intervals.clear(); clock = 0;
  let checks = 0;
  const root = mkRoot();
  await act(async () => { root.render(h(PrLeaveVote, { vote: vote(1), myId: "me", mySeat: 0, onVote: async () => ({ ok: true }), onCheck: async () => { checks++; } })); });
  await advance(30000);
  ok(checks === 0 && checkTimers() === 0, `R2 不是發起者：不建計時器、不重查（${checkTimers()} 個、${checks} 次）`);
  await act(async () => { root.unmount(); });
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
