// 十三支整場最後一局比牌時也能丟互動（老闆 2026-12-04）：伺服器亮牌就關房，前端要照前面幾局一樣能丟、能收。
// 掛真的整個十三支頁面（app/thirteen/page.tsx）和觀戰 hook：真的元件、播放引擎、送收；假登入、假 API、假頻道、假 DOM、假時鐘。
//   A 等人時開好的選單，關房進比牌還在；按 1 次就送出、馬上播；view 停在理牌中也不會說「理牌中」；四家丟的都收得到；沒有聊天
//   B 冷卻跨過關房照算
//   C 全壘打、場內全壘打：先寫「已送出」，演完照順序補播，一個都不少；進結算選單收起、不能再送，排著的播完
//   D 比牌到一半重新整理：照樣能送能收；四家 playerId、自己的座位有一項對不上就只收不送、不出錯誤
//   E 404 room_not_found：收起選單、不跳錯誤；其他錯誤照舊
//   F 回大廳、進新房：舊房的不再出現（舊頻道晚到的也不收）
//   G 解散：不開放；前面幾局照舊（聊天在、理牌中不能丟）
//   H 觀戰：最後一局播完才退訂；解散、收回同意、換人看、離開馬上清掉
//   I 最後一局比牌不讀聊天紀錄（關房時已經刪了）
//   K 最後一局比牌聊天框留著（老闆 12-07 B 案）：伺服器還收就送得出去；被拒（410 room_closed）後只能看、已收到的留著
import * as nodeModule from "node:module";
import { act, createElement as h, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { FxKind } from "../lib/social/fx/engine";
import type { ThFinalRecord, ThGameView } from "../components/thirteen/useThirteenRoom";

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

// ── 假伺服器 ──
type Res = { status: number; body: object };
let state: (roomId: string) => Res = () => ({ status: 404, body: {} });
let effect: (b: { roomId: string; effect: string; to: string }) => Res = () => ({ status: 500, body: {} });
const joinRoom: Res = { status: 404, body: {} };
let reads = 0; // 讀聊天紀錄幾次
let chatRes: (b: { roomId: string; text?: string }) => Res = () => ({ status: 404, body: {} });
const chatPosts: { roomId: string; text?: string }[] = [];
const posts: { roomId: string; effect: string; to: string }[] = [];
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
    if (url.pathname === "/api/thirteen/chat/history") { reads++; return new Response(JSON.stringify({ messages: [] })); }
    if (url.pathname === "/api/thirteen/chat") { chatPosts.push(b); const r = chatRes(b); return new Response(JSON.stringify(r.body), { status: r.status }); }
    const r: Res = url.pathname === "/api/thirteen/state" ? state(url.searchParams.get("roomId")!) : url.pathname === "/api/thirteen/effect" ? (posts.push(b), effect(b))
      : url.pathname === "/api/thirteen/join" ? joinRoom : url.pathname === "/api/thirteen/spectate/view" ? state(url.searchParams.get("roomId")!) : { status: 404, body: {} };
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

const E = await import("../lib/social/fx/engine");
const { buildCase } = await import("../app/thirteen/preview/reveal/cases");
const { buildTimeline } = await import("../components/thirteen/revealTimeline");
const { useThirteenWatch } = await import("../components/thirteen/useThirteenWatch");
const { socialFxCooldownLeft } = await import("../lib/social/fx/transport");
const { sendSocialText } = await import("../lib/social/chatClient");
const { __peekChatLog } = await import("../components/social/chatLog");
const { LAST_CHAT_GRACE_MS, LAST_READONLY } = await import("../components/gameTable/ThSocial");
const Page = (await import("../app/thirteen/page")).default;

const NAMES = ["阿瑋", "小明", "小華", "小美"];
/** 第 8 局（最後一局）：自己、1、2 號送出了，3 號還在理牌 */
const viewOf = (over: Partial<ThGameView> = {}): ThGameView => ({ status: "playing", code: "1234", sv: 5, phase: "arranging", handNo: 8, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: now, arrangeDeadline: now + 50_000,
  players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, submitted: seat !== 3 })), me: { seat: 0, hand: [], arrangement: { front: [], middle: [], back: [] } as never }, reveal: null, ...over });
const finalOf = (name: string, at = now) => { const rv = buildCase(name)!, end = buildTimeline(rv).end; return { ...rv, handNo: 8, over: true, playerScores: [1, 2, -1, -2], revealedAt: at, settleAt: at + end, nextHandAt: null }; };
const closed = (rv: ReturnType<typeof finalOf> | null, endReason: ThFinalRecord["endReason"] = "completed"): Res => ({ status: 410, body: { error: "room_closed", record: { endReason, players: NAMES.map((playerName, seat) => ({ seat, playerName, totalScore: 0 })), finalHand: rv, stats: null, handsPlayed: 8 } } });
const API: Record<FxKind, string> = { love: "heart", cash: "money", egg: "egg", slipper: "water", punch: "punch", clap: "clap", dog: "dog", stamp: "stamp" };
let evNo = 0;
const ev = (k: string, from: number, to: number) => ({ id: `e${++evNo}`, effect: k, from: `p${from}`, fromName: NAMES[from], fromSeat: from, to: `p${to}`, toName: NAMES[to], toSeat: to, ts: now });
const okSend = (b: { effect: string; to: string }): Res => ({ status: 200, body: { ok: true, effect: ev(b.effect, 0, Number(b.to.slice(1))), cooldownMs: 5000 } });
const toss = (kind: FxKind, from: number, to = 0, name = "seat-A") => ch(name)!.emit("mj_effect", { playerId: "p0", effect: ev(API[kind], from, to) });

const J = { roomId: "A", code: "1234", playerId: "p0", seat: 0, channel: "seat-A" };
async function open() {
  (globalThis as unknown as { location: URL }).location = new URL("http://t/thirteen#room=1234");
  const box = new N(1, "DIV"); body0.appendChild(box);
  const root = createRoot(box as unknown as HTMLElement);
  await act(async () => { root.render(h(Page)); await flush(); });
  await step(400);
  return { box, done: async () => { await act(async () => { root.unmount(); await flush(); }); box.remove(); await step(2000); } };
}
const tapSeat = (k: string) => act(async () => { const n = doc.querySelector(`[data-fx-seat="${k}"]`)!, r = n.getBoundingClientRect(), e = { target: n, clientX: r.left + 40, clientY: r.top + 19 }; heard.get("pointerdown")?.forEach((f) => f(e)); heard.get("click")?.forEach((f) => f(e)); await flush(); });
const click = (n: N) => act(async () => { const k = Object.keys(n).find((x) => x.startsWith("__reactProps$"))!; (n as unknown as Record<string, { onClick: () => void }>)[k].onClick(); await flush(); });
const menu = () => doc.querySelector("[data-fx-menu]"), kind = (k: FxKind) => doc.querySelector(`[data-fx-kind="${k}"]`)!, note = () => doc.querySelectorAll("[data-fx-note]").map((n) => n.textContent).join(), has = (a: string) => !!doc.querySelector(`[${a}]`);
/** 切到別的 App 再切回來 */
const backToFront = () => act(async () => { heard.get("visibilitychange")?.forEach((f) => f({})); await flush(); });
let mark = 0;
const from = () => { mark = E.fxLog.length; posts.length = 0; };
const played = () => E.fxLog.slice(mark).filter((x) => !x.dropped && !x.aborted).sort((a, b) => a.at - b.at).map((x) => x.kind).join(), lost = () => E.fxLog.slice(mark).filter((x) => x.dropped || x.aborted).length;
/** 進到最後一局等人 → 關房、亮牌 */
async function toLast(rvName: string) {
  tab.setItem("th_last_join", JSON.stringify(J)); tab.removeItem("th_last_seats"); tab.removeItem("th_final_seen_A");
  state = () => ({ status: 200, body: viewOf() });
  const p = await open();
  await step(4000);
  const reveal = async () => { const rv = finalOf(rvName, now + 1200); state = () => closed(rv); await ch("th-1234")!.emit("th_room_closed", {}); await step(400); return rv; };
  return { ...p, reveal };
}

// ---------- A、B ----------
{
  const a = await toLast("gun");
  effect = okSend;
  ok(E.isFxReady() && has("data-chat-btn"), "A0 等人：素材好了、有聊天鈕");
  from();
  await tapSeat("l");
  ok(!menu() && note() === "理牌中", "A0 等人：還在理牌的那家照舊「理牌中」");
  await tapSeat("r"); await click(kind("egg"));
  const cd = socialFxCooldownLeft("egg");
  ok(!!menu() && cd > 0, "B0 關房前丟了一個雞蛋、選單開著");
  const r0 = reads; await backToFront();
  ok(r0 > 0 && reads === r0 + 1, "I1 還有聊天時：進來、切回前景照舊各讀一次聊天紀錄");
  await a.reveal(); const r1 = reads; await backToFront();
  ok(reads === r1 && r1 === r0 + 1, `I2 最後一局比牌沒有聊天：關房、切回前景都不再讀聊天紀錄（多 ${reads - r0 - 1} 次）`);
  ok(!!menu(), "A1 等人時開好的選單，關房進比牌還在");
  ok(socialFxCooldownLeft("egg") === cd - 400 && kind("egg").all("data-fx-cd").length === 1, "B1 關房後冷卻照算、不重設");

  await step(5000); from(); // 等前面那個雞蛋播完
  await tapSeat("r"); if (!menu()) await tapSeat("r");
  await click(kind("love")); await step(100);
  ok(posts.length === 1 && posts[0].roomId === "A" && posts[0].to === "p1" && note() === "", `A3 比牌中按 1 次就送出，帶真的房間和對方的 playerId（${JSON.stringify(posts)}）`);
  await step(3000);
  ok(played() === "love", `A3 馬上播一次（${played()}）`);
  if (menu()) await tapSeat("b");
  await tapSeat("l");
  ok(!!menu() && note() === "", "A4 view 停在「3 號還在理牌」，關房後點他照樣開選單，不說「理牌中」");
  from();
  await toss("cash", 1); await step(100); await toss("love", 2, 3); await step(5000); // 別人丟我、別人互丟
  ok(played() === "cash,love" && lost() === 0, `A5 四家丟的都看得到（${played()}）`);
  // 進結算
  await tapSeat("b"); await tapSeat("r"); const was = !!menu();
  await step(40_000);
  ok(was && !menu(), "C3 比牌播完：開著的選單收起");
  await tapSeat("r");
  ok(!menu() && has("data-th-confirm") , "C3 結算面板出來後點名牌不再開選單");
  await a.done();
}

// ---------- C ----------
for (const name of ["homerun", "insidehr"]) {
  const a = await toLast(name);
  effect = okSend;
  const rv = await a.reveal(), full = buildTimeline(rv).steps.find((s) => s.kind === name)!;
  ok(!!full, `C0 ${name}：這一局真的有`);
  await step(rv.revealedAt! + full.t0 + 600 - now);
  from();
  await tapSeat("r"); await click(kind("love"));
  ok(note() === "已送出" && posts.length === 1, `C1 ${name} 播放中按：馬上寫「已送出」`);
  await toss("clap", 1); await toss("egg", 2); await toss("cash", 3); await toss("clap", 2); await toss("slipper", 1);
  await step(rv.revealedAt! + full.t0 + full.dur - 300 - now);
  ok(E.fxLog.length === mark && !E.isFxBusy(), `C1 ${name} 還在演：都先排著`);
  await step(25_000);
  ok(played() === "love,clap,egg,cash,clap,slipper" && lost() === 0 && has("data-th-confirm"), `C2 ${name} 演完（中間進了結算面板）照順序補播，6 個都在（${played()}、丟掉 ${lost()}）`);
  await a.done();
}

// ---------- K 最後一局聊天 ----------
{
  const a = await toLast("gun");
  await a.reveal();
  await click(doc.querySelector("[data-chat-btn]")!);
  ok(has("data-chat-btn") && has("data-chat-log") && !has("data-chat-log-readonly"), "K1 最後一局比牌聊天鈕留著、還能送（標題列沒有「只能看」）");
  {
    const msg = (id: string, seat: number, text: string) => ({ id, kind: "text", from: `p${seat}`, fromName: NAMES[seat], fromSeat: seat, text, ts: now });
    await ch("seat-A")!.emit("mj_chat", { playerId: "p0", message: msg("m1", 1, "最後一把") });
    chatRes = (b) => ({ status: 200, body: { message: msg("m2", 0, b.text ?? "") } });
    let r: unknown; await act(async () => { r = await sendSocialText("好牌"); await flush(); });
    const ids = () => __peekChatLog().entries.map((e) => e.id).join();
    ok(r === null && chatPosts.at(-1)?.roomId === "A" && ids() === "m1,m2" && !has("data-chat-log-readonly"), `K2 寬限內送出：伺服器收下、清單有別人和自己的（${String(r)}、${ids()}）`);
    await step(2500);
    chatRes = () => ({ status: 410, body: { error: "room_closed" } });
    await act(async () => { r = await sendSocialText("再一句"); await flush(); });
    const ro = doc.querySelector("[data-chat-log-readonly]");
    ok(r === "room_closed" && ro?.textContent === LAST_READONLY && has("data-chat-btn"), `K3 被拒後改成只能看（${String(r)}、${ro?.textContent ?? "沒有標示"}）`);
    ok(ids() === "m1,m2" && __peekChatLog().status !== "closed", `K4 被拒後已收到的訊息留著，不顯示「本場聊天已清除」（${ids()}、${__peekChatLog().status}）`);
    await ch("seat-A")!.emit("mj_chat", { playerId: "p0", message: msg("m3", 2, "辛苦了") });
    ok(ids() === "m1,m2,m3", `K5 被拒後別人晚到的訊息照樣收得到（${ids()}）`);
  }  await a.done();
}

// K6 沒送過也一樣：過了伺服器的寬限（settleAt＋3 秒，之後伺服器回 404、前端分不出來）就收起輸入，訊息留著
{
  const a = await toLast("gun");
  const rv = await a.reveal();
  await click(doc.querySelector("[data-chat-btn]")!);
  await ch("seat-A")!.emit("mj_chat", { playerId: "p0", message: { id: "k6", kind: "text", from: "p1", fromName: NAMES[1], fromSeat: 1, text: "掰", ts: now } });
  await step(rv.settleAt! + LAST_CHAT_GRACE_MS - 1000 - now);
  const before = doc.querySelector("[data-chat-log-readonly]")?.textContent ?? "";
  await step(1500);
  const after = doc.querySelector("[data-chat-log-readonly]")?.textContent ?? "";
  ok(before === "" && after === LAST_READONLY && __peekChatLog().entries.some((e) => e.id === "k6"), `K6 寬限內還能送、過了就只能看，訊息留著（${before || "可送"} → ${after || "可送"}）`);
  await a.done();
}

// ---------- D 重新整理 ----------
{
  const live = await toLast("gun");
  effect = okSend;
  await live.reveal(); await step(3000); await live.done();
  const r0 = reads;
  let a = await open(); await step(1500); from(); await backToFront();
  ok(reads === r0, `I3 比牌中重新整理、切回前景都不讀聊天紀錄（${reads - r0} 次）`);
  ok(has("data-fx-seat"), "D0 重新整理後回到比牌畫面（只有 410 的紀錄）");
  await tapSeat("t"); ok(!!menu(), "D1 重新整理後照樣點得開名牌");
  await click(kind("love")); await toss("cash", 1); await step(4000);
  ok(posts.length === 1 && posts[0].to === "p2" && posts[0].roomId === "A" && played() === "love,cash", `D1 照樣能送（帶真的 playerId）也能收（${JSON.stringify(posts)}、${played()}）`);
  await a.done();
  const good = ["p0", "p1", "p2", "p3"], seats = (ids: (string | null)[], roomId = "A") => JSON.stringify({ roomId, ids });
  for (const [what, v, seat] of [["沒有存到", null, 0], ["存的是別間房", seats(good, "Z"), 0], ["存的不齊", seats(["p0", null, "p2", "p3"]), 0],
    ["自己的 ID 在別座（審伯 R1）", seats(["p1", "p0", "p2", "p3"]), 0], ["別家兩座同一個 ID（審伯 R1）", seats(["p0", "p1", "p1", "p3"]), 0], ["別座也是自己的 ID", seats(["p0", "p0", "p2", "p3"]), 0],
    ["自己不在裡面", seats(["x0", "p1", "p2", "p3"]), 0], ["自己的座位記成別座", seats(good), 1], ["自己的座位無效（9）", seats(good), 9], ["自己的座位無效（-1）", seats(good), -1], ["自己的座位無效（0.5）", seats(good), 0.5]] as const) {
    tab.setItem("th_last_join", JSON.stringify({ ...J, seat }));
    if (v) tab.setItem("th_last_seats", v); else tab.removeItem("th_last_seats");
    const rv = finalOf("gun", now - 2000); state = () => closed(rv); // 每一種都從比牌第 2 秒重新整理
    a = await open(); await step(500); from();
    let opened = false;
    for (const k of ["r", "t", "l", "b"]) if (doc.querySelector(`[data-fx-seat="${k}"]`)) { await tapSeat(k); opened ||= !!menu(); }
    await toss("cash", 1); await step(4000); // 砸錢新動畫約 3.1 秒（2026-12-07），等它播完
    ok(!opened && note() === "" && posts.length === 0 && played() === "cash", `D2 ${what}：只收不送、沒有錯誤（${played()}、選單 ${opened}、送 ${posts.length}）`);
    await a.done();
  }
}

// ---------- E 錯誤 ----------
{
  const a = await toLast("gun");
  await a.reveal(); await step(2000);
  for (const [res, want, stay] of [
    [{ status: 500, body: { error: "server_error" } }, "送出失敗", true], [{ status: 400, body: { error: "bad_target" } }, "送出失敗", true],
    [{ status: 429, body: { reason: "target_protected", retryAfterMs: 2000 } }, "對方剛被打過，還要 2 秒", true], [{ status: 404, body: {} }, "送出失敗", true], [{ status: 404, body: { error: "room_not_found" } }, "", false]] as const) {
    effect = () => res;
    if (!menu()) await tapSeat("r");
    await click(kind("punch"));
    ok(note() === want && !!menu() === stay, `E ${res.status} ${JSON.stringify(res.body)}：${want || "收起選單、不跳錯誤"}（「${note()}」）`);
    await step(100);
  }
  await a.done();
}

// ---------- F 回大廳、進新房 ----------
{
  const a = await toLast("homerun");
  effect = okSend;
  const rv = await a.reveal(), full = buildTimeline(rv).steps.find((s) => s.kind === "homerun")!;
  await step(rv.revealedAt! + full.t0 + 600 - now);
  const old = ch("seat-A")!;
  await toss("love", 1); await toss("egg", 2);
  from();
  await a.done(); // 離開這一桌
  ok(!old.live, "F1 離開後退訂舊的座位頻道");
  tab.setItem("th_last_join", JSON.stringify({ ...J, roomId: "B", channel: "seat-B" }));
  state = () => ({ status: 200, body: viewOf({ handNo: 1 }) });
  const b = await open(); await step(1500);
  await old.emit("mj_effect", { playerId: "p0", effect: ev("money", 1, 0) }); // 舊頻道晚到的
  await step(6000);
  ok(E.fxLog.length === mark, `F2 馬上進新房：排著的、舊頻道晚到的都不出現（${played()}）`);
  await toss("cash", 1, 0, "seat-B"); await step(4000); // 砸錢新動畫約 3.1 秒（2026-12-07）
  ok(played() === "cash", "F2 新房的照播");
  await b.done();
}

// ---------- G 解散、前面幾局 ----------
{
  const a = await toLast("gun");
  state = () => closed(finalOf("gun"), "dissolved"); await ch("th-1234")!.emit("th_room_closed", {}); await step(500);
  ok(!has("data-fx-layer") && !has("data-fx-seat") && !has("data-chat-btn"), "G1 解散：直接總結算，沒有互動");
  await a.done();
  tab.setItem("th_last_join", JSON.stringify(J));
  const rv = { ...finalOf("gun", now + 1500), handNo: 3, over: false, nextHandAt: now + 90_000 };
  state = () => ({ status: 200, body: viewOf({ handNo: 3, phase: "revealed", reveal: rv, nextHandAt: rv.nextHandAt }) });
  const b = await open(); await step(4000); effect = okSend; from();
  await tapSeat("r"); await click(kind("love")); await step(3000);
  ok(has("data-chat-btn") && played() === "love", "G2 前面幾局：聊天鈕照舊在、互動照舊");
  await b.done();
}

// ---------- H 觀戰 ----------
for (const [why, rvName] of [["completed", "gun"], ["dissolved", null]] as const) {
  const target = { roomId: "A", code: "1234", playerId: "p1", seat: 1, name: "小明" };
  const wv = () => ({ ...viewOf(), me: null, roomId: "A", target, spectatorCounts: {}, channels: { public: "th-1234", spectator: "spec-1" } });
  state = () => ({ status: 200, body: wv() });
  let seen: ReturnType<typeof useThirteenWatch> | null = null;
  const none = () => {}, Probe = () => { const w = useThirteenWatch(target, none); useEffect(() => { seen = w; }); return null; };
  const box = new N(1, "DIV"), root = createRoot(box as unknown as HTMLElement);
  await act(async () => { root.render(h(Probe)); await flush(); });
  await step(500);
  const c = ch("spec-1")!, rv = rvName ? finalOf(rvName, now + 1200) : null;
  state = () => closed(rv, why);
  await ch("th-1234")!.emit("th_room_closed", {}); await step(500);
  const got = (seen as ReturnType<typeof useThirteenWatch> | null)?.closed?.endReason;
  if (!rv) ok(got === "dissolved" && !c.live, "H2 解散：觀戰頻道馬上退訂");
  else {
    ok(got === "completed" && c.live && ch("spec-1") === c, "H1 最後一局比牌中：觀戰頻道留著、同一個（沒有重新訂閱）");
    await step(rv.settleAt + 3000 - now);
    const still = c.live;
    await step(3000);
    ok(still && !c.live, "H1 播完（伺服器還收的 3 秒過了）才退訂");
  }
  await act(async () => { root.unmount(); await flush(); });
}

// 觀戰者中途不看了：最後一局比牌中離開、換人看；關房前一刻被收回同意（關房後後端就不能收回了）
for (const how of ["離開", "換人看", "收回同意"] as const) {
  const t1 = { roomId: "A", code: "1234", playerId: "p1", seat: 1, name: "小明" }, t2 = { roomId: "B", code: "5678", playerId: "p1", seat: 1, name: "小明" };
  const wv = (r: string) => ({ ...viewOf(), me: null, roomId: r, target: t1, spectatorCounts: {}, channels: { public: r === "A" ? "th-1234" : "th-5678", spectator: `spec-${r}` } });
  let a: () => Res = () => ({ status: 200, body: wv("A") });
  state = (r) => (r === "A" ? a() : { status: 200, body: wv("B") });
  const exits: string[] = [], onExit = (w: string) => { exits.push(w); };
  let seen: ReturnType<typeof useThirteenWatch> | null = null;
  const Probe = ({ t }: { t: typeof t1 | null }) => { const w = useThirteenWatch(t, onExit); useEffect(() => { seen = w; }); return null; };
  const root = createRoot(new N(1, "DIV") as unknown as HTMLElement), show = (t: typeof t1 | null) => act(async () => { root.render(h(Probe, { t })); await flush(); });
  await show(null); const idle = new Set(timers.keys()), on = () => ["visibilitychange", "pageshow", "online"].map((e) => heard.get(e)?.size ?? 0).join(), idleOn = on();
  await show(t1); await step(500);
  const pub = ch("th-1234")!, c = ch("spec-A")!, rv = finalOf("gun", now + 1200), left = () => [...timers.keys()].filter((k) => !idle.has(k)).length;
  a = how === "收回同意" ? () => ({ status: 403, body: { error: "not_approved" } }) : () => closed(rv);
  const before = c.live && pub.live;
  await pub.emit(how === "收回同意" ? "th_spectators" : "th_room_closed", {}); await step(500);
  if (how === "收回同意") {
    ok(before && !c.live && !pub.live && left() === 0 && on() === idleOn && exits.join() === "revoked", `H3 收回同意：兩個頻道、計時器、監聽馬上清掉（剩 ${left()}），只通知一次`);
    a = () => closed(rv); await step(8000); // 之後真的關房也不會再回來
    ok(!ch("spec-A") && !(seen as ReturnType<typeof useThirteenWatch> | null)?.closed && exits.length === 1, "H3 收回後才關房：不會再訂閱、不會拿到這一局");
  } else {
    await step(3000); const live = c.live && left() === 1;
    await show(how === "離開" ? null : t2);
    const w = seen as ReturnType<typeof useThirteenWatch> | null;
    ok(live && !c.live && !ch("spec-A") && !w?.closed, `H4 最後一局比牌中${how}：觀戰頻道馬上退訂、這一局的紀錄清掉`);
    if (how === "離開") ok(left() === 0 && on() === idleOn && chans.length === 0, `H4 離開：計時器、監聽、頻道都不剩（計時器 ${left()}）`);
    else {
      await step(500); const b = ch("spec-B");
      await step(rv.settleAt + 8000 - now);
      ok(!!b?.live && ch("spec-B") === b && !(seen as ReturnType<typeof useThirteenWatch> | null)?.closed, "H4 換人看：新的一桌訂閱得到，舊的那一局時間到了也不會把它退掉");
    }
  }
  await act(async () => { root.unmount(); await flush(); });
  ok(left() === 0 && on() === idleOn, `H5 ${how}之後離開頁面：沒有留下計時器和監聽`);
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
