// 十三支觀戰三項改進（老闆 12-07：聊天 B 案、點到沒同意的只提示；阿妍〈十三支觀戰三個問題〉①③、②B 前端）。
// 掛真的觀戰頁（app/thirteen/watch/page.tsx）：真的元件；假登入、假 API、假頻道、假 DOM、假時鐘（骨架同 tests/_th-last-hand.ts）。
//   P 點名牌換人看：理牌層、牌桌的名牌都能點；點已同意→換過去；點還沒同意（沒申請、等待中）→只提示、不送申請；查房途中連點只查一次；正在看的那位不能點
//   L 整場結束：最後一局聊天框留著（觀戰只能看）、名牌不能點；按離開直接回十三支大廳，不再查房
//   R 重新整理、重新進頁：同一場接回（最後一局已關房也接回比牌、總結算）；房號被別場重用、太久以前的、被收回的都不接、存的清掉
//   F 選玩家、申請、被拒、被同意進入、被收回（B5 抽共用流程前後行為要一樣）
//   U watchResume 判斷表
import * as nodeModule from "node:module";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
// next/navigation 在 Node 裡沒有路由：換成什麼都不做的（@types/node 還沒有 registerHooks，自己寫型別）
type Resolve = (s: string, c: object, next: (s: string, c: object) => object) => object;
(nodeModule as unknown as { registerHooks(h: { resolve: Resolve }): void }).registerHooks({ resolve: (s, c, next) => (s === "next/navigation" ? { url: "data:text/javascript,globalThis.__pushed=[];const r={push(u){globalThis.__pushed.push(u)}};export const useRouter=()=>r;", shortCircuit: true } : next(s, c)) });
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


// ── 假伺服器 ──
type Res = { status: number; body: object };
const calls: string[] = [];
let roomRes: () => Res = () => ({ status: 404, body: { error: "room_not_found" } });
let roomDelay = 0;
let viewRes: (roomId: string, target: string) => Res = () => ({ status: 404, body: {} });
let reqRes: () => Res = () => ({ status: 200, body: { status: "pending", expiresAt: now + 30_000, serverNow: now } });
/** 音訊節點、參數：讀什麼都有、呼叫什麼都沒事 */
const audioNode = (): object => new Proxy({}, { get: (_, k) => (k === "connect" ? (x: unknown) => x : k === "value" ? 1 : /^(gain|playbackRate|threshold|knee|ratio|attack|release|detune)$/.test(String(k)) ? audioNode() : typeof k === "symbol" || k === "then" ? undefined : () => {}), set: () => true });
const asset = { ok: true, status: 200, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(8) };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, Node: N, Element: N, location: new URL("http://t/thirteen/watch?code=1234"), history: { state: null, replaceState(_: unknown, __: string, u: string) { (globalThis as unknown as { location: URL }).location = new URL(u, "http://t"); } },
  innerWidth: 852, innerHeight: 393, ...listen, localStorage: disk, sessionStorage: tab, getComputedStyle: () => ({ getPropertyValue: () => "" }), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  Image: class extends N { onload: (() => void) | null = null; constructor() { super(1, "IMG"); let u = ""; Object.defineProperty(this, "src", { get: () => u, set: (v: string) => { u = v; queueMicrotask(() => this.onload?.()); } }); } }, Audio: class extends N { constructor() { super(1, "AUDIO"); } play = async () => {}; pause() {} }, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
  AudioContext: class { state = "running"; currentTime = 0; destination = {}; addEventListener() {} resume = async () => {}; createDynamicsCompressor = audioNode; createGain = audioNode; createBufferSource = audioNode; createWaveShaper = audioNode; createBiquadFilter = audioNode; createOscillator = audioNode; createStereoPanner = audioNode; decodeAudioData = async () => ({ duration: 60 }); },
  lottie: { loadAnimation: () => ({ addEventListener: (e: string, f: () => void) => { if (e === "DOMLoaded") f(); }, setSpeed() {}, playSegments() {}, goToAndStop() {}, destroy() {} }) },
  fetch: async (u: string) => {
    const url = new URL(String(u), "http://t");
    if (!url.pathname.startsWith("/api/")) return asset;
    calls.push(url.pathname.replace("/api/thirteen/", "") + url.search);
    if (url.pathname === "/api/thirteen/spectate/room" && roomDelay) await new Promise<void>((r) => setTimeout(r, roomDelay));
    const r: Res = url.pathname === "/api/thirteen/spectate/room" ? roomRes() : url.pathname === "/api/thirteen/spectate/view" ? viewRes(url.searchParams.get("roomId")!, url.searchParams.get("target")!)
      : url.pathname === "/api/thirteen/spectate/request" ? reqRes()
      : url.pathname === "/api/thirteen/chat/history" ? { status: 200, body: { messages: [] } } : { status: 404, body: {} };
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

const { buildCase } = await import("../app/thirteen/preview/reveal/cases");
const { buildTimeline } = await import("../components/thirteen/revealTimeline");
const { buildDeck } = await import("../lib/thirteen");
const W = await import("../components/spectate/watchResume");
const KEY = "th_watch_target"; // 十三支存的 key（app/thirteen/watch/page.tsx），改了舊分頁就接不回
const Page = (await import("../app/thirteen/watch/page")).default;
const pushed = () => (globalThis as unknown as { __pushed: string[] }).__pushed;

const NAMES = ["阿瑋", "小明", "小華", "小美"];
type St = "available" | "pending" | "approved" | "rejected" | "revoked";
const roomOf = (roomId: string, sts: St[]): Res => ({ status: 200, body: { roomId, code: "1234", serverNow: now,
  players: NAMES.map((name, seat) => ({ playerId: `p${seat}`, name, seat, status: sts[seat], expiresAt: null, cooldownUntil: null, canRequest: sts[seat] === "available", viewerCount: 0 })) } });
const HAND = buildDeck().slice(0, 13);
/** 第 8 局（最後一局）理牌中；看的人還沒送出時有他的牌（理牌層） */
const viewFor = (target: string, submitted: number[] = [2]) => {
  const seat = Number(target.slice(1));
  return { status: "playing", code: "1234", sv: 5, phase: "arranging", handNo: 8, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: now, arrangeDeadline: now + 50_000,
    players: NAMES.map((name, s) => ({ id: `p${s}`, name, seat: s, submitted: submitted.includes(s) })), me: null, reveal: null,
    roomId: "A", target: { playerId: target, name: NAMES[seat], seat }, spectatorCounts: {}, channels: { public: "th-1234", spectator: `spec-${target}` },
    targetHand: { seat, handNo: 8, hand: HAND, arrangement: null } };
};
const finalOf = (name: string, at = now) => { const rv = buildCase(name)!, end = buildTimeline(rv).end; return { ...rv, handNo: 8, over: true, playerScores: [1, 2, -1, -2], revealedAt: at, settleAt: at + end, nextHandAt: null }; };
const closedRes = (rv: ReturnType<typeof finalOf>): Res => ({ status: 410, body: { error: "room_closed", record: { endReason: "completed", players: NAMES.map((playerName, seat) => ({ seat, playerName, totalScore: 0 })), finalHand: rv, stats: null, handsPlayed: 8 } } });

const has = (a: string) => !!doc.querySelector(`[${a}]`);
const attr = (a: string) => doc.querySelector(`[${a}]`)?.attrs[a] ?? null;
const picks = () => doc.querySelectorAll("[data-th-pick]").map((n) => n.attrs["data-th-pick"]);
const toast = () => doc.querySelector("[data-spectate-toast]")?.textContent ?? "";
const click = (n: N) => act(async () => { const k = Object.keys(n).find((x) => x.startsWith("__reactProps$"))!; (n as unknown as Record<string, { onClick: () => void }>)[k].onClick(); await flush(); });
const views = () => calls.filter((c) => c.startsWith("spectate/view"));
const rooms = () => calls.filter((c) => c.startsWith("spectate/room")).length;
const saved = () => W.loadWatch(tab, KEY);
const save = (t: { roomId: string; playerId: string; seat: number }, at = now) => W.saveWatch(tab, KEY, { code: "1234", name: NAMES[t.seat], ...t }, at);

async function open() {
  calls.length = 0; pushed().length = 0;
  const box = new N(1, "DIV"); body0.appendChild(box);
  const root = createRoot(box as unknown as HTMLElement);
  await act(async () => { root.render(h(Page)); await flush(); });
  await step(1500);
  return async () => { await act(async () => { root.unmount(); await flush(); }); box.remove(); await step(2000); chans = []; };
}

// ---------- P 點名牌換人看 ----------
{
  save({ roomId: "A", playerId: "p0", seat: 0 });
  roomRes = () => roomOf("A", ["approved", "approved", "available", "pending"]);
  viewRes = (_, t) => ({ status: 200, body: viewFor(t) });
  const done = await open();
  ok(attr("data-th-watching") === "0" && has("data-th-watch-hand"), `P0 （接回進行中的一場）看阿瑋、理牌層在（${attr("data-th-watching")}）`);
  const p0 = picks();
  ok(p0.length === 6 && !p0.includes("0") && ["1", "2", "3"].every((s) => p0.filter((x) => x === s).length === 2), `P1 理牌層和底下牌桌，另外三家的名牌都能點、正在看的那位不能（${p0.join()}）`);
  await click(doc.querySelector('[data-th-pick="1"]')!); await step(500);
  ok(attr("data-th-watching") === "1" && views().at(-1)?.includes("target=p1") === true && saved()?.playerId === "p1", `P2 點已同意的小明：換過去看、存的目標跟著換（${attr("data-th-watching")}、${views().at(-1)}）`);
  for (const [seat, st] of [[2, "沒申請"], [3, "等待中"]] as const) {
    const n0 = views().length;
    await click(doc.querySelector(`[data-th-pick="${seat}"]`)!); await step(300);
    ok(toast() === "這位玩家還沒同意觀戰" && attr("data-th-watching") === "1" && views().length - n0 <= 1 && !calls.some((c) => c.startsWith("spectate/request")),
      `P3 點${st}的${NAMES[seat]}：只提示、不換人、不送申請（${toast()}）`);
    await step(3000);
  }
  // 查房途中連點：只查一次、只換一次
  roomDelay = 800;
  const r0 = rooms();
  const btn = doc.querySelector('[data-th-pick="0"]')!;
  await click(btn); await click(btn); await step(200); await click(btn);
  await step(1500); roomDelay = 0;
  ok(rooms() - r0 === 1 && attr("data-th-watching") === "0", `P4 查房途中連點三下：只查一次（${rooms() - r0}）`);
  // 看的人送出了：理牌層拿掉，只有牌桌名牌
  viewRes = (_, t) => ({ status: 200, body: viewFor(t, [0, 2]) });
  await ch("th-1234")!.emit("th_submit", {}); await step(500);
  ok(!has("data-th-watch-hand") && picks().sort().join() === "1,2,3", `P5 牌桌（看的人送出後）：另外三家的名牌能點（${picks().join()}）`);

  // ---------- L 整場結束 ----------
  const rv = finalOf("gun", now + 1200);
  viewRes = () => closedRes(rv);
  roomRes = () => ({ status: 404, body: { error: "room_not_found" } });
  await ch("th-1234")!.emit("th_room_closed", {}); await step(1500);
  ok(attr("data-th-watching") === "0" && has("data-chat-btn") && picks().length === 0, `L1 最後一局比牌：聊天鈕留著；名牌不能點（${picks().length}）`);
  await click(doc.querySelector("[data-chat-btn]")!);
  ok(doc.querySelector("[data-chat-log-readonly]")?.textContent === "觀戰中，僅能觀看", "L2 觀戰者的聊天室只能看");
  const rooms0 = rooms();
  await click(doc.querySelector('[data-th-watch-leave=""]')!);
  await step(500);
  ok(pushed().at(-1) === "/thirteen" && rooms() === rooms0 && !has("data-spectate-error") && saved() === null,
    `L3 整場結束後按離開：直接回十三支大廳、不查房、不出錯誤，存的目標清掉（${pushed().join()}）`);
  await done();
}

// ---------- R 重新整理、重新進頁 ----------
{
  // R1 最後一局已關房：用存的 roomId 讀紀錄，接回比牌和總結算
  const rv = finalOf("gun", now - 2000);
  save({ roomId: "A", playerId: "p1", seat: 1 });
  roomRes = () => ({ status: 404, body: { error: "room_not_found" } });
  viewRes = (r) => (r === "A" ? closedRes(rv) : { status: 404, body: {} });
  let done = await open();
  ok(attr("data-th-watching") === "1" && views()[0]?.includes("roomId=A&target=p1") === true && !has("data-spectate-page"), `R1 最後一局關房後重新整理：接回小明那一桌的比牌（${views()[0]}）`);
  await step(rv.settleAt + 31_000 - now);
  ok(has("data-th-watch-leave") && !has('data-testid="th-table"') && !has("data-spectate-page"), "R1 接著自動看到總結算（牌桌換成總結算）");
  await click(doc.querySelector('[data-th-watch-leave=""]')!);
  ok(pushed().at(-1) === "/thirteen" && saved() === null, "R1 總結算按離開：回大廳、存的清掉");
  await done();

  // R1b 中途解散的場次：紀錄有局數、底分就寫，舊紀錄沒有就不寫
  for (const [extra, want] of [[{ handsPlayed: 3, baseScore: 200 }, "3 局・底分 200"], [{}, null]] as const) {
    save({ roomId: "A", playerId: "p1", seat: 1 });
    viewRes = () => ({ status: 410, body: { error: "room_closed", record: { endReason: "dissolved", players: NAMES.map((playerName, seat) => ({ seat, playerName, totalScore: 0 })), finalHand: null, stats: null, ...extra } } });
    done = await open();
    const sub = doc.querySelector("[data-th-fin-sub]")?.textContent ?? null;
    ok(doc.querySelectorAll("[data-th-fin-seat]").length === 4 && sub === want, `R1b 看的那場解散了：總結算四家都在，${want ? `寫「${want}」` : "舊紀錄沒有局數、底分就不寫"}（${sub}）`);
    await done();
  }

  // R2 房號被別場重用：查得到房、roomId 不一樣 → 不接回舊的那一場
  save({ roomId: "A", playerId: "p1", seat: 1 });
  roomRes = () => roomOf("B", ["approved", "available", "available", "available"]);
  viewRes = (r, t) => (r === "A" ? closedRes(rv) : { status: 200, body: viewFor(t) });
  done = await open();
  ok(!has("data-th-watching") && has("data-spectate-list") && views().length === 0 && saved() === null, `R2 房號 1234 已經是別場：回到選人清單、不讀舊的那一場、存的清掉（${views().join()}）`);
  await done();

  // R3 太久以前看的（房間也查不到）：不接回
  save({ roomId: "A", playerId: "p1", seat: 1 }, now - W.RESUME_MS - 1000);
  roomRes = () => ({ status: 404, body: { error: "room_not_found" } });
  viewRes = (r) => (r === "A" ? closedRes(rv) : { status: 404, body: {} });
  done = await open();
  ok(!has("data-th-watching") && views().length === 0 && saved() === null && has("data-spectate-error"), "R3 太久以前看的：不接回、照原本顯示找不到房間、存的清掉");
  await done();

  // R4 牌局還在打、重新整理：同一場接回；被收回同意（403）就照原本回清單，存的清掉
  save({ roomId: "A", playerId: "p1", seat: 1 });
  roomRes = () => roomOf("A", ["approved", "approved", "available", "available"]);
  viewRes = (_, t) => ({ status: 200, body: viewFor(t) });
  done = await open();
  ok(attr("data-th-watching") === "1" && saved()?.roomId === "A", "R4 牌局中重新整理：接回同一桌");
  viewRes = () => ({ status: 403, body: { error: "not_approved" } });
  await ch("th-1234")!.emit("th_submit", {}); await step(1000);
  ok(!has("data-th-watching") && saved() === null, "R4 之後被收回同意：離開觀戰、存的清掉");
  await done();

  // R5 牌局中按離開觀戰：回玩家清單（同原本），存的清掉
  save({ roomId: "A", playerId: "p1", seat: 1 });
  viewRes = (_, t) => ({ status: 200, body: viewFor(t) });
  done = await open();
  await click(doc.querySelector('[data-th-watch-leave=""]')!); await step(500);
  ok(!has("data-th-watching") && has("data-spectate-list") && pushed().length === 0 && saved() === null, "R5 牌局中按離開：回玩家清單（不回大廳），存的清掉");
  await done();
}

// ---------- F 選玩家、申請、被拒、被同意進入、被收回 ----------
{
  W.clearWatch(tab, KEY);
  let sts: St[] = ["available", "available", "available", "available"];
  roomRes = () => roomOf("A", sts);
  viewRes = (_, t) => ({ status: 200, body: viewFor(t) });
  const done = await open();
  ok(has("data-spectate-list") && doc.querySelectorAll("[data-spectate-apply]").length === 4 && rooms() === 1 && !has("data-th-watching"), `F1 帶 ?code= 進來：查房一次、四位都能申請（${rooms()}）`);
  sts = ["available", "pending", "available", "available"];
  await click(doc.querySelector('[data-spectate-apply="1"]')!); await step(100);
  ok(calls.some((c) => c.startsWith("spectate/request")) && toast() === "已送出觀戰申請" && doc.querySelector('[data-spectate-target="1"]')?.attrs["data-status"] === "pending",
    `F2 申請小明：送出申請、提示「${toast()}」、馬上重查變成等待中`);
  reqRes = () => ({ status: 429, body: { error: "cooldown" } });
  await click(doc.querySelector('[data-spectate-apply="2"]')!); await step(100);
  ok(toast() === "同一位玩家 30 秒內只能申請一次", `F2b 冷卻中：提示（${toast()}）`);
  reqRes = () => ({ status: 200, body: { status: "pending", expiresAt: now + 30_000, serverNow: now } });
  sts = ["available", "rejected", "available", "available"];
  const r0 = rooms(); await step(2000);
  ok(rooms() - r0 === 1 && doc.querySelector('[data-spectate-target="1"]')?.attrs["data-status"] === "rejected" && !has("data-spectate-watch"), "F3 被拒：每 2 秒重查，小明變已拒絕、沒有進入鈕");
  sts = ["available", "approved", "available", "available"];
  await step(2000);
  ok(has('data-spectate-watch="1"'), "F4 被同意：出現進入觀戰鈕");
  await click(doc.querySelector('[data-spectate-watch="1"]')!); await step(500);
  ok(attr("data-th-watching") === "1" && views().at(-1)?.includes("roomId=A&target=p1") === true && saved()?.playerId === "p1" && !has("data-spectate-page"), `F4 按進入觀戰：看小明那一桌、存起來（${views().at(-1)}）`);
  const r1 = rooms(); await step(4000);
  ok(rooms() === r1, "F4 觀戰中不再每 2 秒查房");
  sts = ["available", "revoked", "available", "available"];
  viewRes = () => ({ status: 403, body: { error: "not_approved" } });
  await ch("th-1234")!.emit("th_submit", {}); await step(1000);
  ok(!has("data-th-watching") && attr("data-spectate-revoked") === "1" && saved() === null && rooms() > r1, `F5 被收回：回清單、跳出「已經離開這一桌」、存的清掉（${attr("data-spectate-revoked")}）`);
  const cta = doc.querySelector("[data-spectate-revoked]")?.childNodes.find((n) => n.nodeName === "BUTTON");
  if (cta) await click(cta);
  ok(!!cta && !has("data-spectate-revoked") && has("data-spectate-list"), "F5 按「回到玩家清單」：提示收起、留在清單");
  await done();
}

// ---------- U 判斷表 ----------
{
  const s = { roomId: "A", code: "1234", playerId: "p1", seat: 1, name: "小明", at: now };
  const room = (roomId: string) => ({ ok: true as const, data: { roomId, code: "1234", serverNow: now, players: [] } });
  const k = (x: ReturnType<typeof W.resumeDecision>) => (x.kind === "resume" ? "resume" : x.drop ? "drop" : "picker");
  const rows: [string, string][] = [
    [k(W.resumeDecision(null, "1234", room("A"), now)), "picker"],
    [k(W.resumeDecision(s, "5678", room("A"), now)), "picker"],
    [k(W.resumeDecision(s, "1234", room("A"), now)), "resume"],
    [k(W.resumeDecision(s, "1234", room("B"), now)), "drop"],
    [k(W.resumeDecision(s, "1234", { ok: false, error: "not_found" }, now + W.RESUME_MS - 1)), "resume"],
    [k(W.resumeDecision(s, "1234", { ok: false, error: "ended" }, now)), "resume"],
    [k(W.resumeDecision(s, "1234", { ok: false, error: "not_found" }, now + W.RESUME_MS)), "drop"],
    [k(W.resumeDecision(s, "1234", { ok: false, error: "network" }, now)), "picker"],
    [k(W.resumeDecision(s, "1234", { ok: false, error: "is_player" }, now)), "drop"],
  ];
  ok(rows.every(([a, b]) => a === b), `U1 沒存／別的房號照常；同一場接回；房號重用、太舊、自己是玩家就作廢；網路錯誤留著（${rows.map(([a]) => a).join()}）`);
  tab.setItem(KEY, "{壞掉");
  ok(W.loadWatch(tab, KEY) === null, "U2 存的內容壞掉當沒有");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
