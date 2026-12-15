// 撿紅點正式房間：審伯對 245b6ac 的兩項必修（老馬 2026-12-09）。真的把 usePickredRoom、解散投票視窗（gameLobby/LeaveVote）掛起來跑
// （React 19＋最小假 DOM、假的 lib/realtime/client、假 fetch、手動推進的 setInterval；同 tests/_mj-realtime-authz.ts 的寫法）
// R1 舊房間的牌局動作回應不影響現在：送出動作後「離房／換房／同房重新入座」，舊請求再回 200（帶新版 view）、410、網路錯誤，
//    現在的畫面、關房狀態都不變，也不會提早交出現在這房收集中的那批事件、不會多抓一次 state；正常出牌只更新畫面一次
// R2 解散投票的重新確認：呼叫端每 5 秒重畫（每次給新的 onCheck）時，發起者在前景照樣約每 10 秒送一次；
//    超過 3 分鐘一路都在送（卡住的人不計票要靠這個）；分頁在背景不送；同時只有一個計時器；投票結束（卸載）就清掉；不是發起者不建
// S（阿妍規劃 B6，2026-12-15）觀戰事件：pr_spectators 的人數直接套用、pr_spectate_request 讓觀戰清單重抓（tick +1）；
//    兩種都不進牌局那一批、不多抓 state；讀狀態帶的 spectatorCounts 也套用；換房就清掉上一房的人數
// R3 共用的確認框、投票視窗、局數標籤（決策 136）：文字、改票、送出失敗、不計票的人；元件檔不引用任何一款遊戲的程式
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { createElement as h, useEffect } from "react";
import type { LeaveVoteState } from "../components/gameLobby/LeaveVote";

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
let stateCounts: Record<string, number> | null = null; // 讀狀態要不要帶觀戰人數（S）
let actReply: { resolve: (r: Response) => void; reject: (e: unknown) => void } | null = null;
g.fetch = (async (u: unknown) => {
  const url = String(u), path = url.split("?")[0];
  if (path === "/api/pickred/state") { stateCalls++; const room = new URL(url, "http://t").searchParams.get("roomId"); return json(200, { ...gameView(room === ROOM_B ? "2222" : "1111", 10), ...(stateCounts && room === ROOM_A ? { spectatorCounts: stateCounts } : {}) }); }
  if (path === "/api/pickred/play") return new Promise<Response>((resolve, reject) => { actReply = { resolve, reject }; });
  return json(200, { ok: true });
}) as typeof fetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "我" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { usePickredRoom } = await import("../components/pickred/usePickredRoom");
const { default: LeaveVote, LeaveConfirm } = await import("../components/gameLobby/LeaveVote");
const { default: HandsTag } = await import("../components/gameLobby/HandsTag");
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

// ── S 觀戰事件 ──
{
  const root = mkRoot();
  H.batches = 0;
  stateCounts = { p0: 2, p1: 0, p2: 0, p3: 1 };
  await act(async () => { root.render(h(Probe, { join: joinA() })); });
  await wait(300); // 訂閱好之後的補抓（120ms）也等完
  ok(JSON.stringify(H.room!.spectatorCounts) === JSON.stringify(stateCounts), `S 讀狀態的觀戰人數套用（${JSON.stringify(H.room!.spectatorCounts)}）`);
  const tick0 = H.room!.spectateTick, calls = stateCalls;
  await act(async () => { liveCh("pr-1111")!.hs.pr_spectators?.({ event: "pr_spectators", payload: { counts: { p0: 3, p1: 1, p2: 0, p3: 1 }, serverNow: 1 } }); });
  ok(JSON.stringify(H.room!.spectatorCounts) === JSON.stringify({ p0: 3, p1: 1, p2: 0, p3: 1 }) && H.room!.spectateTick === tick0 + 1, `S 公開頻道 pr_spectators：人數直接換、tick +1（${JSON.stringify(H.room!.spectatorCounts)}，tick ${tick0}→${H.room!.spectateTick}）`);
  await act(async () => { liveCh("pr-1111-p-me")!.hs.pr_spectate_request?.({ event: "pr_spectate_request", payload: { playerId: "me", requestId: "r1", name: "觀戰者", expiresAt: 2, serverNow: 1 } }); });
  ok(H.room!.spectateTick === tick0 + 2 && H.room!.spectatorCounts.p0 === 3, `S 座位頻道 pr_spectate_request：tick +1、人數不動（tick ${H.room!.spectateTick}）`);
  await wait(700);
  ok(H.batches === 0 && stateCalls === calls, `S 觀戰事件不進牌局那一批、不多抓 state（${H.batches} 批、多抓 ${stateCalls - calls} 次）`);
  stateCounts = null;
  await act(async () => { root.render(h(Probe, { join: joinB() })); });
  await wait(60);
  ok(JSON.stringify(H.room!.spectatorCounts) === "{}", `S 換房：上一房的人數清掉（${JSON.stringify(H.room!.spectatorCounts)}）`);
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
  const draw = () => root.render(h(LeaveVote, { vote: vote(0), myId: "me", mySeat: 0, onVote: async () => ({ ok: true }), onCheck: async () => { checks++; } }));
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
  await act(async () => { root.render(h(LeaveVote, { vote: vote(1), myId: "me", mySeat: 0, onVote: async () => ({ ok: true }), onCheck: async () => { checks++; } })); });
  await advance(30000);
  ok(checks === 0 && checkTimers() === 0, `R2 不是發起者：不建計時器、不重查（${checkTimers()} 個、${checks} 次）`);
  await act(async () => { root.unmount(); });
}

// ── R3 ──
{
  type El = N & Record<string, { onClick: () => void; disabled?: boolean }>;
  const all = (n: N): N[] => [n, ...n.childNodes.flatMap(all)];
  const mount = async (el: ReturnType<typeof h>) => { const box = new N(1, "DIV"); const root = createRoot(box as never); await act(async () => { root.render(el); }); return { root, box }; };
  const btn = (box: N, label: string) => all(box).find((n) => n.nodeName === "BUTTON" && n.textContent === label) as El | undefined;
  const props = (n: El | undefined) => n && n[Object.keys(n).find((k) => k.startsWith("__reactProps$"))!];

  const log: string[] = [];
  const c = await mount(h(LeaveConfirm, { onCancel: () => log.push("cancel"), onConfirm: () => log.push("go") }));
  ok(c.box.textContent === "解散房間？其他玩家都同意才會解散；已打完的局會留紀錄取消發起解散", `R3 確認框文字（${c.box.textContent}）`);
  props(btn(c.box, "取消"))!.onClick(); props(btn(c.box, "發起解散"))!.onClick();
  ok(log.join() === "cancel,go", `R3 確認框兩顆按鈕各接各的（${log.join()}）`);
  await act(async () => { c.root.unmount(); });

  const sent: boolean[] = [];
  let reply: { ok: boolean; message?: string } = { ok: true };
  const draw = (v: LeaveVoteState) => h(LeaveVote, { vote: v, myId: "me", mySeat: 0, onVote: async (a: boolean) => { sent.push(a); return reply; }, onCheck: async () => {} });
  const other = { ...vote(1), requesterName: "小明", approvedIds: ["p1"], idleSeats: [{ seat: 2, name: "阿華" }] };
  const v = await mount(draw(other));
  ok(v.box.textContent === "小明 想解散房間同意的話這場結束，已打完的局會留紀錄已同意：1 / 3阿華輪到他超過 3 分鐘未動作，不計票不同意同意", `R3 別人發起的文字（${v.box.textContent}）`);
  await act(async () => { props(btn(v.box, "同意"))!.onClick(); });
  await act(async () => { v.root.render(draw({ ...other, approvedIds: ["p1", "me"], approvedCount: 2 })); });
  ok(!!btn(v.box, "已同意") && !props(btn(v.box, "不同意"))!.disabled, "R3 投過同意：顯示「已同意」，「不同意」還能按");
  await act(async () => { props(btn(v.box, "不同意"))!.onClick(); });
  await act(async () => { v.root.render(draw({ ...other, deniedIds: ["me"], deniedCount: 1 })); });
  ok(!!btn(v.box, "已不同意") && !!btn(v.box, "同意") && sent.join() === "true,false", `R3 可以改票（送出 ${sent.join()}）`);
  reply = { ok: false, message: "連線失敗" };
  await act(async () => { props(btn(v.box, "同意"))!.onClick(); });
  ok(v.box.textContent.includes("連線失敗"), "R3 送出失敗：顯示原因");
  await act(async () => { v.root.unmount(); });

  const w = await mount(draw({ ...vote(0), deniedIds: ["p2"], deniedCount: 1 }));
  ok(w.box.textContent === "等待其他玩家同意…已同意：1 / 3已有玩家不同意" && !all(w.box).some((n) => n.nodeName === "BUTTON"), `R3 自己發起：只有等待，沒有按鈕（${w.box.textContent}）`);
  await act(async () => { w.root.unmount(); });

  const t = await mount(h(HandsTag, { handNo: 2, totalHands: 8, className: "x-pos" }));
  const tag = t.box.childNodes[0];
  ok(tag.textContent === "2/8" && tag.attrs.class === "gl-hands x-pos", `R3 局數標籤 2/8，帶共用樣式和各款的位置（${tag.textContent}）`);
  ok(tag.attrs["aria-label"] === "第 2 局，共 8 局", `R3 局數標籤唸法（${tag.attrs["aria-label"]}）`);
  await act(async () => { t.root.unmount(); });

  for (const f of ["LeaveVote", "HandsTag"]) {
    const from = [...readFileSync(`components/gameLobby/${f}.tsx`, "utf8").matchAll(/(?:from |import |import\()"([^"]+)"/g)].map((m) => m[1]);
    ok(from.every((x) => x === "react" || x.startsWith("./")), `R3 ${f}.tsx 沒有引用任何一款遊戲的程式（${from.join("、")}）`);
  }
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
