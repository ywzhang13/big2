// 十三支中途解散投票（決策 157、158，老馬 2026-12-14）：掛真的整個十三支頁面（app/thirteen/page.tsx）和觀戰牌桌；
// 假伺服器用真的牌局規則（lib/thirteen/flow.ts：發牌、送出、亮牌、換局、計票、不計票、給畫面的狀態），只有讀寫路由是照 leave-request、leave-vote 的回應寫的小替身。
//   A 發起：選單「解散房間」→ 確認框；取消不送；按發起後自己看到等待和票數，可以收起、從選單再打開
//   B 同意、C 不同意（四家短提示）、D 不計票（含只剩不計票的人、自己閒置時的票）
//   E 重新整理後投票視窗還在；F 投票中進到下一局，票數照舊、已投的不再跳
//   G 理牌倒數中投票：倒數和自動送出照常，投完回到原本排好的牌
//   H 解散成立：有打完的局進總結算（含底分），一局都沒打完是共用關房畫面「房間已解散」；漏收事件也會收掉
//   I 觀戰者沒有「解散房間」、沒有投票視窗；J 網路錯誤、被拒、別人先發起
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { act, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
// next/navigation 在 Node 裡沒有路由：換成什麼都不做的（@types/node 還沒有 registerHooks，自己寫型別）
type Resolve = (s: string, c: object, next: (s: string, c: object) => object) => object;
(nodeModule as unknown as { registerHooks(h: { resolve: Resolve }): void }).registerHooks({ resolve: (s, c, next) => (s === "next/navigation" ? { url: "data:text/javascript,const r={push(){}};export const useRouter=()=>r;", shortCircuit: true } : next(s, c)) });
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 假時鐘 ──
let now = 1_800_000_000_000, id = 0;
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
  querySelector(s: string): N | null { return this.querySelectorAll(s)[0] ?? null; }
  /** 只認 [屬性]、[屬性="值"]（名牌、選單、提示、聊天鈕），其他選擇器當沒有 */
  querySelectorAll(s: string): N[] { const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(s); return m ? this.all(m[1]).filter((n) => m[2] === undefined || n.attrs[m[1]] === m[2]) : []; }
  closest(s: string): N | null { return /data-fx-seat/.test(s) && "data-fx-seat" in this.attrs ? this : null; }
  getBoundingClientRect() { const p = ({ b: [300, 330], r: [700, 150], t: [400, 10], l: [10, 150] } as Record<string, number[]>)[this.attrs["data-fx-seat"]]; return p ? { left: p[0], top: p[1], right: p[0] + 88, bottom: p[1] + 38, width: 88, height: 38 } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  animate(_f: unknown, o: { duration?: number }): Anim {
    let done!: () => void, bad!: (e: Error) => void;
    const a: Anim = { finished: new Promise<void>((r, j) => { done = r; bad = j; }), ready: Promise.resolve(), startTime: 0, cancel: () => { clearTimeout(t); this.live.delete(a); bad(new Error("AbortError")); } };
    a.finished.catch(() => {});
    const t = setTimeout(() => { this.live.delete(a); done(); }, (o.duration ?? 0));
    this.live.add(a);
    return a;
  }
  getAnimations(o?: { subtree?: boolean }): Anim[] { return [...this.live, ...(o?.subtree ? this.childNodes.flatMap((c) => c.getAnimations(o)) : [])]; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
type L = (e: unknown) => void;
const heard = new Map<string, Set<L>>();
const listen = { addEventListener: (t: string, f: L) => { heard.set(t, (heard.get(t) ?? new Set()).add(f)); }, removeEventListener: (t: string, f: L) => { heard.get(t)?.delete(f); } };
const body0 = new N(1, "BODY");
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: body0, hidden: false, visibilityState: "visible", images: [], readyState: "complete", timeline: { currentTime: 0 }, ...listen,
  querySelector: (s: string) => body0.querySelector(s), querySelectorAll: (s: string) => body0.querySelectorAll(s) });
const storage = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } }; };
const tab = storage(), disk = storage();
disk.setItem("th_pid", "p0"); disk.setItem("game_name", "阿瑋");

// ── 假伺服器：一間真規則的房 ──
const F = await import("../lib/thirteen/flow");
const DB = await import("../lib/thirteen/db");
const NAMES = ["阿瑋", "小明", "小華", "小美"];
type Reply = { status: number; body: object };
let s = DB.newRoomState({ arrangeSec: 60, totalHands: 8, baseScore: 50, scoreRule: "v5" } as Parameters<typeof DB.newRoomState>[0]);
/** 關掉以後讀狀態的回應（有紀錄 410、沒有 404） */
let gone: Reply | null = null;
/** 下一次解散相關的請求改回這個 */
let next: Reply | "offline" | null = null;
const leavePosts: { path: string; playerId: string; approve?: boolean }[] = [], submits: string[][] = [];
function newRoom(hands = 0) {
  s = DB.newRoomState({ arrangeSec: 60, totalHands: 8, baseScore: 50, scoreRule: "v5" } as Parameters<typeof DB.newRoomState>[0]);
  gone = null; next = null; leavePosts.length = 0; submits.length = 0;
  F.seatPlayers(s, NAMES.map((name, seat) => ({ id: `r${seat}`, room_id: "A", player_id: `p${seat}`, name, seat, user_id: `u${seat}` })));
  F.startHand(s, now);
  for (let i = 0; i < hands; i++) { finishHand(); s.nextHandAt = now; F.advance(s, now); }
  s.stateVersion = 5;
}
function finishHand() { s.arrangeDeadline = now; F.advance(s, now); }
const save = () => { s.stateVersion++; };
/** 解散紀錄最上層另外帶的欄位（handsPlayed、baseScore）；舊紀錄沒有＝空的 */
let recExtra: { handsPlayed?: number; baseScore?: number } = {};
function close() {
  const rec = DB.buildThirteenRecord("A", "1234", s, "dissolved");
  gone = rec ? { status: 410, body: { error: "ended", record: { endReason: "dissolved", players: rec.players, finalHand: null, stats: F.matchStats(s), ...recExtra } } } : { status: 404, body: { error: "room_not_found" } };
}
/** 發起、投票（照 app/api/thirteen/leave-request、leave-vote 的規則和回應） */
function leaveApi(path: string, b: { playerId: string; approve?: boolean }): Reply {
  if (path === "leave-request") {
    if (s.leaveRequest) return { status: 409, body: { error: "already_requested", message: "已經有人發起解散投票" } };
    s.leaveRequest = { requesterId: b.playerId, approvedBy: [b.playerId], deniedBy: [] };
  } else {
    const lr = s.leaveRequest;
    if (!lr) return { status: 409, body: { error: "no_request", message: "目前沒有解散投票" } };
    lr.approvedBy = lr.approvedBy.filter((x) => x !== b.playerId); lr.deniedBy = (lr.deniedBy ?? []).filter((x) => x !== b.playerId);
    (b.approve ? lr.approvedBy : lr.deniedBy).push(b.playerId);
  }
  const ev = F.evaluateLeave(s, now)!;
  save();
  if (ev.result === "granted") close();
  if (ev.result === "denied") s.leaveRequest = null;
  return { status: 200, body: { ok: true, sv: s.stateVersion, ...ev } };
}
function api(url: URL, b: Record<string, unknown>): Reply | "offline" {
  const m = /^\/api\/thirteen\/([\w-]+)$/.exec(url.pathname)?.[1];
  if (m === "leave-request" || m === "leave-vote") {
    leavePosts.push({ path: m, playerId: String(b.playerId), ...(typeof b.approve === "boolean" ? { approve: b.approve } : {}) });
    if (next) { const r = next; next = null; return r; }
    return leaveApi(m, b as { playerId: string });
  }
  if (m === "state" || m === "tick" || m === "submit") {
    if (gone) return gone;
    if (m === "submit") { const ids = { front: b.front, middle: b.middle, back: b.back }; submits.push(Object.values(ids).flat() as string[]); const r = F.submit(s, 0, ids, now); if (r.ok) { F.touch(s, "p0", now); save(); } else return { status: 400, body: r }; }
    const did = F.advance(s, now); if (did.autoSeats.length || did.revealed || did.nextStarted) save();
    if (F.evaluateLeave(s, now)?.result === "granted") { close(); return gone!; } // 有人剛變成不計票：讀狀態時就成立
    return { status: 200, body: { ok: true, status: "playing", code: "1234", sv: s.stateVersion, ...F.viewFor(s, "p0", now) } };
  }
  return { status: 404, body: {} };
}
/** 音訊節點、參數：讀什麼都有、呼叫什麼都沒事 */
const audioNode = (): object => new Proxy({}, { get: (_, k) => (k === "connect" ? (x: unknown) => x : k === "value" ? 1 : /^(gain|playbackRate|threshold|knee|ratio|attack|release|detune)$/.test(String(k)) ? audioNode() : typeof k === "symbol" || k === "then" ? undefined : () => {}), set: () => true });
const asset = { ok: true, status: 200, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(8) };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, Node: N, Element: N, location: new URL("http://t/thirteen"), history: { state: null, replaceState(_: unknown, __: string, u: string) { (globalThis as unknown as { location: URL }).location = new URL(u, "http://t"); } },
  innerWidth: 852, innerHeight: 393, ...listen, localStorage: disk, sessionStorage: tab, getComputedStyle: () => ({ getPropertyValue: () => "" }), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  Image: class extends N { onload: (() => void) | null = null; constructor() { super(1, "IMG"); let u = ""; Object.defineProperty(this, "src", { get: () => u, set: (v: string) => { u = v; queueMicrotask(() => this.onload?.()); } }); } }, Audio: class extends N { constructor() { super(1, "AUDIO"); } play = async () => {}; pause() {} }, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
  AudioContext: class { state = "running"; currentTime = 0; destination = {}; addEventListener() {} resume = async () => {}; createDynamicsCompressor = audioNode; createGain = audioNode; createBufferSource = audioNode; createWaveShaper = audioNode; createBiquadFilter = audioNode; createOscillator = audioNode; createStereoPanner = audioNode; decodeAudioData = async () => ({ duration: 60 }); },
  lottie: { loadAnimation: () => ({ addEventListener: (e: string, f: () => void) => { if (e === "DOMLoaded") f(); }, setSpeed() {}, playSegments() {}, goToAndStop() {}, destroy() {} }) },
  fetch: async (u: string, o?: { body?: string }) => {
    const url = new URL(String(u), "http://t"), b = o?.body ? JSON.parse(o.body) : {};
    if (!url.pathname.startsWith("/api/")) return asset;
    const r = api(url, b);
    if (r === "offline") throw new TypeError("offline");
    return new Response(JSON.stringify(r.body), { status: r.status });
  } });

// ── 假登入、假頻道（換掉同一個 supabase 物件上的方法） ──
type Msg = { payload: unknown };
class Ch { subs: [string, (m: Msg) => void][] = []; live = false; constructor(public topic: string) {} on(_: string, f: { event: string }, g: (m: Msg) => void) { this.subs.push([f.event, g]); return this; } subscribe(f?: (s: string) => void) { this.live = true; f?.("SUBSCRIBED"); return this; }
  emit(event: string, payload: object) { return act(async () => { this.subs.forEach(([e, g]) => { if (e === event || e === "*") g({ payload }); }); await flush(); }); } }
let chans: Ch[] = [];
const { getSupabase } = await import("../lib/supabase");
const sb = getSupabase();
const session = { access_token: "t", refresh_token: "r", user: { id: "acc", user_metadata: { name: "阿瑋" } } };
Object.assign(sb.auth, { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
// 頻道在頻道專用連線上（方案 B 卡 M2）：假頻道換到 getRealtimeClient()，拿票直接成功
const { getRealtimeClient } = await import("../lib/realtime/client");
Object.assign(getRealtimeClient(), { joinRoom: async () => [], leaveRoom: () => {}, channel: (n: string) => { const t = `realtime:${n}`, old = chans.find((c) => c.topic === t); if (old) return old; const c = new Ch(t); chans.push(c); return c; }, getChannels: () => chans, removeChannel: (c: Ch) => { chans = chans.filter((x) => x !== c); c.live = false; } });
const ch = (n: string) => chans.find((c) => c.topic === `realtime:${n}`);


const Page = (await import("../app/thirteen/page")).default;
const J = { roomId: "A", code: "1234", playerId: "p0", seat: 0, channel: "seat-A" };
/** 進房（重新整理也是這樣：分頁記著入座的房間） */
async function open() {
  (globalThis as unknown as { location: URL }).location = new URL("http://t/thirteen#room=1234");
  tab.setItem("th_last_join", JSON.stringify(J)); tab.removeItem("th_final_seen_A");
  const box = new N(1, "DIV"); body0.appendChild(box);
  const root = createRoot(box as unknown as HTMLElement);
  await act(async () => { root.render(h(Page)); await flush(); });
  await step(400);
  return async () => { await act(async () => { root.unmount(); await flush(); }); box.remove(); await step(2000); };
}
const all = (a: string, v?: string) => body0.all(a).filter((n) => v === undefined || n.attrs[a] === v);
const click = (n: N | undefined) => act(async () => { const k = n && Object.keys(n).find((x) => x.startsWith("__reactProps$")); if (!n || !k) throw new Error("找不到要按的東西"); await (n as unknown as Record<string, { onClick: (e: object) => unknown }>)[k].onClick({ stopPropagation() {} }); await flush(); });
const btn = (t: string) => all("class").find((n) => n.nodeName === "BUTTON" && n.textContent.includes(t));
/** 現在開著哪一種視窗：ask 確認、vote 投票、wait 發起人等待、""＝沒有 */
const win = () => all("data-lv").map((n) => n.attrs["data-lv"]).join();
const count = () => all("data-lv-count")[0]?.textContent ?? null;
const toast = () => all("data-th-leave-toast")[0]?.textContent ?? null;
const items = async () => { await click(all("data-gpm-open")[0]); const t = all("data-menu-item").map((n) => n.textContent).join(); await click(all("data-gpm-open")[0]); return t; };
const openLeave = async () => { await click(all("data-gpm-open")[0]); await click(all("data-menu-item", "leave")[0]); };
const vote = (v: "yes" | "no") => click(all("data-lv-vote", v)[0]);
/** 另外三家按的：伺服器改好、送事件 */
const other = async (path: "leave-request" | "leave-vote", seat: number, approve?: boolean) => { const r = leaveApi(path, { playerId: `p${seat}`, approve }); await ch("th-1234")!.emit(path === "leave-request" ? "th_leave_request" : "th_leave_vote", r.body); await step(300); };
/** 三墩裡現在的牌 */
const rowsNow = () => ["front", "middle", "back"].map((r) => all("data-zone", r)[0]?.all("data-card").map((n) => n.attrs["data-card"]).join() ?? "無").join("/");
const active = (...seats: number[]) => seats.forEach((x) => F.touch(s, `p${x}`, now));
const eq = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? "" : `（預期 ${JSON.stringify(b)}，實際 ${JSON.stringify(a)}）`}`);

// ---------- A 發起 ----------
{
  newRoom(1); const done = await open();
  eq([await items(), win()], ["解散房間", ""], "A1 理牌畫面的選單有「解散房間」，還沒有視窗");
  await openLeave();
  eq([win(), leavePosts.length], ["ask", 0], "A2 按下先跳確認，還沒送出");
  await click(btn("取消"));
  eq([win(), leavePosts.length], ["", 0], "A3 取消：關掉、沒有送");
  await openLeave(); await click(all("data-lv-go")[0]); await step(300);
  eq([win(), count(), leavePosts], ["wait", "已同意：0 / 3", [{ path: "leave-request", playerId: "p0" }]], "A4 發起：自己看到等待和已同意人數");
  ok(all("data-lv-vote").length === 0, "A5 發起人沒有同意／不同意按鈕");
  await other("leave-vote", 1, true);
  eq(count(), "已同意：1 / 3", "A6 別人同意：票數跟著變");
  await click(all("data-lv-close")[0]); await step(6000);
  eq([win(), !!s.leaveRequest], ["", true], "A7 發起人按「關閉」：收起繼續玩、不會自己再跳，投票還在");
  await openLeave();
  eq([win(), count(), leavePosts.length], ["wait", "已同意：1 / 3", 1], "A8 從選單再打開：看到票數，沒有重複發起");
  await done();
}

// ---------- B 同意、C 不同意 ----------
{
  newRoom(1); const done = await open();
  await other("leave-request", 1);
  eq([win(), count(), all("data-lv")[0].textContent.includes("小明 想解散房間")], ["vote", "已同意：0 / 3", true], "B1 別人發起：看到誰想解散和票數");
  ok(all("data-lv-close").length === 0, "B2 還沒投票的人沒有「關閉」");
  await vote("yes"); await step(300);
  eq([leavePosts, win(), s.leaveRequest?.approvedBy], [[{ path: "leave-vote", playerId: "p0", approve: true }], "", ["p1", "p0"]], "B3 按同意：送出、視窗收起");
  await step(6000);
  eq(win(), "", "B4 投完不會再跳出來擋牌");
  await openLeave();
  eq([win(), count(), all("data-lv-vote", "yes")[0].textContent], ["vote", "已同意：1 / 3", "已同意"], "B5 從選單再打開：看得到自己投了什麼");
  await vote("no"); await step(300);
  eq([win(), toast(), s.leaveRequest], ["", "有玩家不同意，繼續打牌", null], "C1 改按不同意：投票取消、短提示");
  await step(3200);
  eq(toast(), null, "C2 短提示 3 秒後收掉");
  await openLeave(); await click(all("data-lv-go")[0]); await step(300);
  await other("leave-vote", 2, false);
  eq([win(), toast(), await items()], ["", "有玩家不同意，繼續打牌", "解散房間"], "C3 我發起、別人不同意：等待視窗關掉、短提示、可以再發起");
  await other("leave-request", 3);
  eq([win(), toast()], ["vote", null], "C4 換人發起：新的投票視窗照樣跳、舊提示收掉");
  // 漏收「不同意」的事件：下一次保險輪詢（連線正常時 25 秒）也會收掉
  s.leaveRequest = null; save(); await step(28000);
  eq([win(), !!s.leaveRequest], ["", false], "C5 漏收事件：保險輪詢後視窗照樣關掉");
  await done();
}

// ---------- D 不計票 ----------
{
  newRoom(1); s.settings.arrangeSec = 120; s.arrangeDeadline = now + 600_000; s.startedAt = new Date(now - 200_000).toISOString(); active(0, 1, 2);
  const done = await open();
  await other("leave-request", 1);
  eq([count(), all("data-lv-idle").map((n) => [n.attrs["data-lv-idle"], n.textContent])], ["已同意：0 / 2", [["3", "小美超過 3 分鐘未動作，不計票"]]], "D1 超過 3 分鐘沒動作的人列為不計票，需要的票數少一張");
  await other("leave-vote", 2, true); eq(count(), "已同意：1 / 2", "D2 有票的人同意");
  await vote("yes"); await step(600);
  ok(!!gone && win() === "", "D3 不計票的人沒按，其他人都同意就解散");
  await done();
  newRoom(1); s.arrangeDeadline = now + 600_000; s.startedAt = new Date(now - 200_000).toISOString(); active(1, 2);
  const done2 = await open();
  await other("leave-request", 1); await vote("no"); await step(300);
  eq([win(), !!s.leaveRequest, toast()], ["", true, null], "D4 自己就是不計票的人：按不同意照樣收起，投票繼續、不跳「有玩家不同意」");
  await done2();
}
{
  const { IDLE_AFTER_SEC } = await import("../components/thirteen/ThLeave");
  eq(IDLE_AFTER_SEC * 1000, F.IDLE_VOTE_MS, "D5 畫面寫的 3 分鐘和伺服器規則一樣");
}

// ---------- E 重新整理 ----------
{
  newRoom(1); let done = await open();
  await other("leave-request", 1); await other("leave-vote", 2, true);
  await done(); done = await open();
  eq([win(), count()], ["vote", "已同意：1 / 3"], "E1 還沒投票的人重新整理：投票視窗和票數都還在");
  await done();
  newRoom(1); done = await open();
  await openLeave(); await click(all("data-lv-go")[0]); await step(300); await done(); done = await open();
  eq([win(), count()], ["wait", "已同意：0 / 3"], "E2 發起人重新整理：等待視窗還在");
  await done();
  newRoom(1); done = await open();
  await other("leave-request", 1); await vote("yes"); await step(300); await done(); done = await open();
  eq([win(), F.viewFor(s, "p0", now).leaveRequest?.approvedBy], ["", ["p1", "p0"]], "E3 已經同意的人重新整理：不再跳出來擋牌");
  await openLeave(); eq([win(), count()], ["vote", "已同意：1 / 3"], "E4 從選單照樣打得開");
  await done();
}

// ---------- F 投票中進到下一局 ----------
{
  newRoom(1); const done = await open();
  await other("leave-request", 1);
  finishHand(); save(); await ch("th-1234")!.emit("th_reveal", { sv: s.stateVersion }); await step(400);
  eq([s.phase, win(), count()], ["revealed", "vote", "已同意：0 / 3"], "F1 亮牌時投票視窗還在");
  const node = all("data-lv")[0];
  s.nextHandAt = now; F.advance(s, now); save(); await ch("th-1234")!.emit("th_hand_start", { sv: s.stateVersion }); await step(400);
  eq([s.phase, s.handNo, win(), count(), all("data-zone").length > 0, all("data-lv")[0] === node], ["arranging", 3, "vote", "已同意：0 / 3", true, true], "F2 進到下一局理牌：同一個投票視窗、票數照舊");
  await vote("yes"); await step(300);
  finishHand(); save(); await ch("th-1234")!.emit("th_reveal", { sv: s.stateVersion }); await step(400);
  eq([win(), await items()], ["", "解散房間"], "F3 已經投過的人換畫面不會再跳，亮牌時選單也有「解散房間」");
  await done();
}

// ---------- G 理牌倒數中 ----------
{
  newRoom(1); const done = await open();
  await click(btn("推薦排法")); await click(all("aria-label", "頭墩整墩退回")[0]);
  const mine = rowsNow(), front = all("data-zone", "front")[0];
  const left = () => Number(all("class", "th-timer")[0]?.textContent ?? all("class", "th-timer is-low")[0]?.textContent);
  const t0 = left();
  await other("leave-request", 1);
  ok(win() === "vote" && mine.split("/").map((x) => x && x.split(",").length).join() === ",5,5", "G1 前提：中墩、尾墩排好，投票視窗跳出來");
  await step(5000);
  eq([t0 - left() >= 5, rowsNow()], [true, mine], "G2 視窗開著時倒數照走、排好的牌不動");
  await vote("yes"); await step(300);
  eq([win(), rowsNow(), all("data-zone", "front")[0] === front], ["", mine, true], "G3 投完回到原本排好的牌（理牌畫面沒有重來）");
  await click(btn("推薦排法")); const full = rowsNow();
  s.leaveRequest = null; save(); await step(6000);
  await other("leave-request", 2);
  eq([win(), submits.length], ["vote", 0], "G4 前提：排滿了、又跳出投票、還沒送出");
  await step(Math.max(0, s.arrangeDeadline! - now) + 400);
  eq([submits.length, submits[0]?.join()], [1, full.split("/").join()], "G5 視窗開著倒數到了：照排好的牌自動送出，只送一次");
  eq([win(), s.players[0].autoArranged], ["vote", false], "G6 送出後投票視窗還在，不是伺服器代排");
  await done();
}

// ---------- H 解散成立 ----------
{
  newRoom(2); const done = await open();
  await openLeave(); await click(all("data-lv-go")[0]); await step(300);
  await other("leave-vote", 1, true); await other("leave-vote", 2, true); await other("leave-vote", 3, true); await step(300);
  const t = body0.textContent;
  ok(win() === "" && toast() === null && NAMES.every((n) => t.includes(n)) && !!btn("回大廳") && !all("data-room-gone").length, "H1 有打完的局：進總結算，四家都在");
  ok(/底分\s*50/.test(t) && /2\s*局/.test(t), "H2 總結算有底分 50、共 2 局（伺服器的紀錄沒帶，用關房前的畫面）");
  await done(); const again = await open();
  ok(all("data-th-fin-seat").length === 4 && !/0\s*局/.test(body0.textContent.replace(/10\s*局/g, "")) && !all("data-th-fin-sub").length, "H6 解散後重新整理：照樣是總結算，不知道局數就不寫");
  await again();
}
{
  recExtra = { handsPlayed: 2, baseScore: 50 };
  newRoom(2); const done = await open();
  await other("leave-request", 1); await other("leave-vote", 2, true); await other("leave-vote", 3, true); await vote("yes"); await step(300);
  const live = all("data-th-fin-sub")[0]?.textContent;
  await done(); const again = await open();
  eq([live, all("data-th-fin-sub")[0]?.textContent, all("data-th-fin-seat").length], ["2 局・底分 50", "2 局・底分 50", 4], "H7 紀錄有帶局數、底分：解散當下和重新整理後都寫「2 局・底分 50」");
  await again(); recExtra = {};
}
for (const ev of ["th_leave_vote", "th_room_closed"] as const) {
  newRoom(0); const done = await open();
  await other("leave-request", 1);
  for (const x of [2, 3, 0]) leaveApi("leave-vote", { playerId: `p${x}`, approve: true });
  await ch("th-1234")!.emit(ev, ev === "th_leave_vote" ? { result: "granted" } : { endReason: "dissolved" }); await step(400);
  eq([win(), toast(), all("data-room-gone").length, body0.textContent.includes("房間已解散")], ["", null, 1, true], `H3 一局都沒打完（收到 ${ev}）：共用關房畫面「房間已解散」`);
  await click(btn("回十三支大廳")); await step(400);
  ok(!all("data-room-gone").length, "H4 按得回十三支大廳");
  await done();
}
{
  newRoom(0); const done = await open();
  await other("leave-request", 1); leaveApi("leave-vote", { playerId: "p2", approve: true }); leaveApi("leave-vote", { playerId: "p3", approve: true });
  await vote("yes"); await step(400);
  eq([all("data-room-gone").length, body0.textContent.includes("房間已解散")], [1, true], "H5 我投最後一票：同樣是「房間已解散」");
  await done();
}

// ---------- I 觀戰者 ----------
{
  newRoom(1); s.leaveRequest = { requesterId: "p1", approvedBy: ["p1"], deniedBy: [] };
  const ThReveal = (await import("../components/thirteen/ThReveal")).default;
  const view = { status: "playing" as const, code: "1234", sv: 6, ...F.viewFor(s, null, now) } as unknown as Parameters<typeof ThReveal>[0]["view"];
  const html = renderToStaticMarkup(h(ThReveal, { view, rv: null, now, clockSkew: 0, watch: { seat: 0, onLeave: () => {} } }));
  const src = readFileSync(new URL("../app/thirteen/watch/page.tsx", import.meta.url), "utf8");
  ok(html.includes("data-gpm-open") && !html.includes("data-lv") && !/menuItems|ThLeave|LeaveVote/.test(src), "I1 觀戰頁：投票中也沒有投票視窗，沒有接「解散房間」");
}

// ---------- J 失敗 ----------
{
  newRoom(1); const done = await open();
  next = "offline"; await openLeave(); await click(all("data-lv-go")[0]); await step(300);
  eq([win(), toast()], ["", "網路不穩，請再按一次"], "J1 發起時斷線：短提示，可以再按");
  next = { status: 400, body: { error: "not_playing" } }; await openLeave(); await click(all("data-lv-go")[0]); await step(300);
  eq(toast(), "現在不能解散", "J2 伺服器不收、沒寫原因：「現在不能解散」");
  await openLeave(); leaveApi("leave-request", { playerId: "p2" }); await click(all("data-lv-go")[0]); await step(300);
  eq([win(), toast()], ["vote", null], "J3 別人剛好先發起：直接換成他的投票視窗、不跳錯誤");
  next = "offline"; await vote("yes"); await step(300);
  eq([win(), all("role", "alert").map((n) => n.textContent)], ["vote", ["網路不穩，請再按一次"]], "J4 投票時斷線：視窗留著、寫原因");
  await openLeave().catch(() => {}); s.leaveRequest = null; await vote("yes"); await step(6000);
  eq([win(), !!s.leaveRequest], ["", false], "J5 投下去時投票剛好結束：收掉、不跳錯誤");
  await done();
}

for (const r of results) console.log(r);
const bad = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n通過 ${results.length - bad}、失敗 ${bad}`);
process.exit(bad ? 1 : 0);
