// 胡牌演出播到一半重抓狀態，結算的按鈕不能一直按不動（老闆 2026-12-04：結算畫面下一局、離開、看牌庫全部沒反應，重新整理、換設備也一樣）
// 原因：一般胡牌的浮層用 winner 物件當 effect 依賴，每次重抓都是新物件，收浮層的計時器被清掉，winShowTapGuard 就擋到上限 15 秒。
// 真的把 useWinShow＋WinShowLayer 掛起來（React 19＋最小假 DOM、假時鐘），每次「重抓」都給全新的物件，量點擊什麼時候放開。
//   W1 一般胡／自摸：沒有重抓、重抓 1 次、每 0.25 秒一次、快播完才重抓，都在原本長度＋0.6 秒放開，浮層只出現一次、長度不變
//   W2 大牌、天胡、八仙過海、七搶一、隕石、自摸特效、大牌＋自摸特效、一炮多響：每 0.25 秒重抓也和沒重抓一樣長，結算一定會出來、按得動
//   W3 流局不擋；連續兩局同一人胡兩局都播；漏收開局（上一手的 winner 留著）打牌中不重播；播到一半換局馬上收；最後一局關房照播完；中途解散不卡
//   W5 同一次胡牌，局別晚到、播放中更正、播完後更正（審伯 R1，af20251 會重新計時）：每一種演出都只播一次、準時放開，「自摸」配音照原本時間唸一次；
//      更正後重新整理也不重播；胡的牌、winFx 晚到也一樣
//   W6 新的一局照常播一次：連莊同一人胡同一張、流局後、漏收開局（上一手 winner 留著）、整局都漏收（一般胡、大牌都驗）
//   W4 播放中點擊擋得住（演出不能跳過），聊天照用
//   W7 整場最後一局（老闆 2026-12-15）：每一種演出都播完才出結算，結算出來後再擋 0.6 秒；流局馬上出；重新整理、觀戰切視角、關房都不卡；不是最後一局照舊
import { readFileSync } from "node:fs";
import { act, createElement as h, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { useWinShow as UseWinShow, WinShowState } from "../hooks/useWinShow";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 最小假 DOM（同 _spectate-countdown.ts），多了假的 animate／querySelector 給特效元件用 ──
/** 什麼方法都收、什麼都不畫的畫布 */
const ctx2d: unknown = new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : ctx2d), apply: () => ctx2d, set: () => true });
class N {
  childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; nodeValue = ""; namespaceURI = "http://www.w3.org/1999/xhtml"; dataset = {};
  style = { setProperty() {}, removeProperty() {} }; classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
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
  has(attr: string): boolean { return attr in this.attrs || this.childNodes.some((c) => c.has(attr)); }
  addEventListener() {} removeEventListener() {} focus() {}
  // 特效元件量位置、逐格動畫用：尺寸都是 0、動畫不會動
  get isConnected() { return true; }
  querySelector() { return new N(1, "DIV"); } querySelectorAll() { return []; } closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  animate() { return { cancel() {}, pause() {}, play() {}, finished: Promise.resolve(), ready: Promise.resolve() }; } getAnimations() { return []; }
  getContext() { return ctx2d; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible", fonts: { add() {} }, querySelector: () => null, querySelectorAll: () => [] });
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
type L = (e: Event) => void;
const cap = new Map<string, Set<L>>();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL("http://t/mahjong"), innerWidth: 852, innerHeight: 393,
  localStorage: store(), sessionStorage: store(), getComputedStyle: () => ({ getPropertyValue: () => "" }),
  // 減少動態：特效元件走同一套「時間到 onDone」的排程，只是不跑逐格動畫（假 DOM 沒有版面）
  matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q), addEventListener() {}, removeEventListener() {} }),
  addEventListener: (t: string, f: L, c?: boolean) => { if (c) cap.set(t, (cap.get(t) ?? new Set()).add(f)); },
  removeEventListener: (t: string, f: L) => { cap.get(t)?.delete(f); },
  Image: class { complete = true; naturalWidth = 100; naturalHeight = 100; src = ""; onload: (() => void) | null = null; decode = async () => {}; addEventListener() {} },
  requestAnimationFrame: () => 0, cancelAnimationFrame() {}, // 畫布逐格不畫；時間到由 setTimeout 收
  FontFace: class { load = async () => this; },
  fetch: async () => new Response(new ArrayBuffer(8), { status: 200 }) });

// ── 假時鐘 ──
let now = 0, id = 0;
const timers = new Map<number, { at: number; f: () => void }>();
const realSet = globalThis.setTimeout;
Object.assign(globalThis, {
  setTimeout: (f: () => void, ms = 0) => { timers.set(++id, { at: now + Math.max(0, ms), f }); return id; },
  clearTimeout: (i: number) => { timers.delete(i); },
});
const flush = () => new Promise<void>((r) => realSet(r, 0));
async function step(ms: number): Promise<void> {
  if (ms > 50) { await step(50); return step(ms - 50); } // 一次最多 50 毫秒：計時器觸發的重畫要先跑完，後面排的計時器才會從那一刻算
  const to = now + ms;
  await act(async () => {
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].f();
    }
    now = to; await flush();
  });
}
/** 點一下結算的按鈕（chat：聊天鈕）：有沒有穿過 window 捕捉階段 */
function tap(chat = false) {
  let stopped = false;
  const e = { type: "click", target: { closest: () => (chat ? {} : null) }, stopImmediatePropagation: () => { stopped = true; }, preventDefault() {} } as unknown as Event;
  for (const f of cap.get("click") ?? []) { f(e); if (stopped) break; }
  return !stopped;
}

const mod = await import("../hooks/useWinShow");
const useWinShow: typeof UseWinShow = mod.useWinShow;
const { zimoVoiceGate } = await import("../lib/mahjong/zimoVoiceGate");
const { CELE_MS } = await import("../lib/mahjong/winShow");
const { WIN_SHOW_TAP_TAIL_MS } = await import("../lib/mahjong/winShowTapGuard");
type Props = Parameters<typeof UseWinShow>[0];
type Winner = NonNullable<Props["winner"]>;

let tileId = 0;
type Hand = { fans: string[]; winFx?: Winner["winFx"]; seat?: number; tile?: number; multi?: boolean };
/** 每次都做全新的物件（和重抓狀態一樣） */
const win = (o: Hand): Winner => ({ seat: o.seat ?? 1, name: "阿明", score: { fans: o.fans.map((name) => ({ name, value: 8 })), totalFan: 8 * o.fans.length }, winTile: { id: o.tile ?? 5, suit: "w", rank: 5 },
  ...(o.multi ? { from: 0 } : {}), ...(o.winFx ? { winFx: o.winFx } : {}), allHands: [] } as unknown as Winner);
const ri = (game: number, consecutive = 0) => ({ currentRound: 1, currentGame: game, dealerConsecutive: consecutive, initialDealerSeat: 0 }) as unknown as NonNullable<Props["roundInfo"]>;

async function table() {
  const box = new N(1, "DIV");
  const root = createRoot(box as unknown as HTMLElement);
  let ws!: WinShowState, n = 0;
  const voice: number[] = [];
  const C = (p: Props) => {
    ws = useWinShow(p); n++; const hand = ws.handKey, zimo = ws.showWinner && ws.isZimoWin;
    // 和 hooks/useTableSounds.ts 的 useTableVoice 一樣：局別變了就丟掉扣著的，這一手有人自摸就先問閘門要不要扣
    useEffect(() => () => zimoVoiceGate.drop(), [hand]);
    useEffect(() => { if (zimo && !zimoVoiceGate.hold(hand, () => voice.push(now))) voice.push(now); }, [zimo]); // eslint-disable-line react-hooks/exhaustive-deps
    return h(mod.WinShowLayer, { ws, winner: p.winner, mySeat: 0, mobile: true }); };
  const draw = (p: Partial<Props>) => act(async () => { root.render(h(C, { winner: undefined, status: "playing", roundInfo: ri(1), roomId: "r", roomOk: true, lastHand: false, ...p })); await flush(); });
  return { draw, voice, cele: () => box.has("data-win-cele"), get ws() { return ws; }, get renders() { return n; }, done: async () => { await act(async () => root.unmount()); await step(20_000); } };
}
/** 播一手，照 refetch（毫秒）重抓；量點擊放開、結算出來、浮層出現次數和長度 */
async function play(hand: Hand, refetch: number[] | "often", opt: { room?: string; game?: number; at?: (ms: number) => Partial<Props> } = {}) {
  const t = await table(); const base = { status: "finished", roundInfo: ri(opt.game ?? 1), roomId: opt.room ?? `r${++tileId}` };
  const draw = () => t.draw({ ...base, roundInfo: ri(opt.game ?? 1), winner: win(hand), ...opt.at?.(ms) });
  let ms = 0, fx = 0, fxWas = false;
  await draw(); const t0 = now; let free = -1, result = -1, shows = 0, celeMs = 0, was = false, leaked = 0, chat = true;
  for (; ms <= 18_000; ms += 50) {
    if (refetch === "often" ? ms > 0 && ms % 250 === 0 : refetch.includes(ms)) await draw();
    const on = t.cele(); if (on && !was) shows++; if (on) celeMs += 50; was = on;
    const busy = on || !!t.ws.winShowLive;
    if (busy && !fxWas) fx++; fxWas = busy;
    if (busy && ms > 0 && tap()) leaked++;
    if (!tap(true)) chat = false;
    if (!t.ws.winShowHoldResult && result < 0) result = now - t0;
    if (busy || !tap() || result < 0) free = -1; else if (free < 0) free = now - t0;
    await step(50);
  }
  await t.done();
  return { free, result, shows, celeMs, leaked, chat, fx, voice: t.voice.map((v) => v - t0) };
}
const near = (a: number, b: number) => Math.abs(a - b) <= 200;

// ---------- W1 ----------
for (const [name, hand, len] of [["胡", { fans: ["門清"] }, CELE_MS.ron], ["自摸", { fans: ["自摸"] }, CELE_MS.zimo]] as const)
  for (const [how, at] of [["沒有重抓", []], ["0.8 秒重抓 1 次", [800]], ["每 0.25 秒重抓", "often"], ["快播完才重抓", [len - 50]], ["播完、還在緩衝時重抓", [len + 200]]] as const) {
    const r = await play({ ...hand, fans: [...hand.fans] }, at === "often" ? at : [...at]);
    ok(near(r.free, len + WIN_SHOW_TAP_TAIL_MS) && r.shows === 1 && near(r.celeMs, len) && r.leaked === 0 && r.chat,
      `W1 一般${name}・${how}：${(r.free / 1000).toFixed(2)} 秒放開（應為 ${(len + WIN_SHOW_TAP_TAIL_MS) / 1000}），浮層 ${r.shows} 次、${r.celeMs / 1000} 秒，播放中漏 ${r.leaked} 下`);
  }

// ---------- W2 ----------
// 卡 D 起專屬音效只等牌面優先關卡（最少 0.3 秒、一頁只等一次）；真的牌局胡牌前早就過了，先過掉，第一手才不會多算這 0.3 秒
{ const { preloadFx } = await import("../lib/mahjong/fx/engine"); void preloadFx(); await step(400); }
const CASES: [string, Hand][] = [
  ["大三元（放槍）", { fans: ["大三元"] }], ["大四喜（自摸）", { fans: ["大四喜", "自摸"] }], ["天胡", { fans: ["天胡"] }], ["八仙過海", { fans: ["八仙過海"] }], ["七搶一", { fans: ["七搶一"] }],
  ["隕石自摸", { fans: ["自摸"], winFx: "meteor" }], ["大三元＋隕石", { fans: ["大三元", "自摸"], winFx: "meteor" }],
  ...(["thunder", "storm", "frost", "blackhole", "sakura", "rulai"] as const).map((f): [string, Hand] => [`自摸特效 ${f}`, { fans: ["自摸"], winFx: f }]),
  ["大三元＋雷霆", { fans: ["大三元", "自摸"], winFx: "thunder" }], ["一炮多響（順位第一是大三元）", { fans: ["大三元"], multi: true }], ["一炮多響（一般胡）", { fans: ["門清"], multi: true }],
];
for (const [name, hand] of CASES) {
  const a = await play(hand, []), b = await play(hand, "often");
  ok(a.result >= 0 && b.result >= 0 && a.free > 600 && a.free < 12_000 && near(a.free, b.free) && a.shows === b.shows && b.leaked === 0 && b.chat,
    `W2 ${name}：沒重抓 ${(a.free / 1000).toFixed(2)} 秒、一直重抓 ${(b.free / 1000).toFixed(2)} 秒放開；結算 ${(b.result / 1000).toFixed(2)} 秒出來；播放中漏 ${b.leaked} 下`);
}

// ---------- W3 ----------
{
  const t = await table();
  await t.draw({ status: "finished", winner: { ...win({ fans: [] }), seat: -1 } }); await step(50);
  ok(!t.cele() && !t.ws.winShowHoldResult && tap(), "W3 流局：不播、不擋，結算馬上按得動");
  await t.done();
}
{
  const t = await table(); const f = { status: "finished", roomId: "same" };
  await t.draw({ ...f, roundInfo: ri(1), winner: win({ fans: ["門清"] }) }); await step(3000);
  await t.draw({ status: "playing", roomId: "same", roundInfo: ri(1, 1), winner: win({ fans: ["門清"] }) }); await step(50);
  ok(!t.cele() && tap(), "W3 漏收開局、上一手的 winner 還留著：下一局打牌中不重播、不擋");
  await t.draw({ ...f, roundInfo: ri(1, 1), winner: win({ fans: ["門清"], tile: 9 }) }); await step(50);
  const second = t.cele(); await t.draw({ ...f, roundInfo: ri(1, 1), winner: win({ fans: ["門清"], tile: 9 }) }); await step(CELE_MS.ron + WIN_SHOW_TAP_TAIL_MS);
  ok(second && !t.cele() && tap(), "W3 連續兩局同一人胡：第二局照樣播一次，中途重抓也準時放開");
  await t.draw({ ...f, roundInfo: ri(2), winner: win({ fans: ["自摸"] }) }); await step(500); const on = t.cele();
  await t.draw({ status: "playing", roomId: "same", roundInfo: ri(3) }); await step(50); const off = !t.cele(); await step(WIN_SHOW_TAP_TAIL_MS);
  ok(on && off && tap(), "W3 播到一半就換局：浮層馬上收，0.6 秒後點得動");
  await t.done();
}
for (const [name, fans] of [["一般自摸", ["自摸"]], ["大三元自摸", ["大三元", "自摸"]]] as const) {
  // 頁面的 roomOk：整場打完關房＝true，中途解散＝false
  for (const closes of ["整場打完", "中途解散"] as const) {
    const t = await table(); const roomId = `last-${name}-${closes}`; const p = { status: "finished", roomId, winner: win({ fans: [...fans] }) };
    await t.draw(p); await step(100);
    for (let i = 0; i < 40 && !t.cele(); i++) await step(100); // 大牌段之後的浮層
    const on = t.cele(); await step(500);
    for (let i = 0; i < 4; i++) { await t.draw({ ...p, winner: win({ fans: [...fans] }), roomOk: closes === "整場打完" }); await step(200); }
    await step(CELE_MS.zimo - 1300 + WIN_SHOW_TAP_TAIL_MS + 200);
    ok(on && !t.cele() && !t.ws.winShowHoldResult && tap(), `W3 最後一局 ${name}・${closes}：關房後又重抓，浮層準時收、總結算按得動`);
    await t.done();
  }
}

// ---------- W5 ----------
const NONE = undefined as unknown as NonNullable<Props["roundInfo"]>;
for (const [name, hand] of [["一般胡", { fans: ["門清"] }], ["一般自摸", { fans: ["自摸"] }], ...CASES] as [string, Hand][]) {
  const a = await play(hand, []);
  for (const [how, from, to, at] of [["局別 1.5 秒才到", NONE, ri(2), 1500], ["播到 1.5 秒更正", ri(1), ri(2), 1500], ["快播完才更正", ri(1), ri(1, 1), a.free - 700], ["播完後更正", ri(1), ri(2), a.free + 1000]] as const) {
    const b = await play(hand, "often", { at: (ms) => ({ roundInfo: ms >= at ? to : from }) });
    const want = name === "一般胡" ? CELE_MS.ron + WIN_SHOW_TAP_TAIL_MS : name === "一般自摸" ? CELE_MS.zimo + WIN_SHOW_TAP_TAIL_MS : a.free;
    const voiceOk = b.voice.length === (hand.fans.includes("自摸") || hand.fans.includes("天胡") ? 1 : 0) && b.voice.every((v, i) => near(v, a.voice[i]));
    ok(near(b.free, want) && near(b.result, a.result) && b.fx === 1 && b.shows === a.shows && near(b.celeMs, a.celeMs) && b.leaked === 0 && voiceOk,
      `W5 ${name}・${how}：${(b.free / 1000).toFixed(2)} 秒放開（應為 ${(want / 1000).toFixed(2)}），演出 ${b.fx} 次，配音 ${b.voice.map((v) => v / 1000).join("、") || "無"}`);
  }
}
for (const [name, hand, late] of [["胡的牌晚到", { fans: ["大三元"] }, "winTile"], ["特效代號晚到", { fans: ["自摸"], winFx: "storm" }, "winFx"]] as [string, Hand, "winTile" | "winFx"][]) {
  const b = await play(hand, "often", { at: (ms) => (ms >= 1500 ? {} : { winner: { ...win(hand), [late]: undefined } }) });
  ok(b.fx === 1 && b.free > 0 && b.free < 7000, `W5 ${name}：演出 ${b.fx} 次，${(b.free / 1000).toFixed(2)} 秒放開`);
}
{
  const big = { fans: ["大三元"] }, room = "reload";
  await play(big, "often", { room, at: (ms) => ({ roundInfo: ms >= 1500 ? ri(2) : NONE }) });
  const b = await play(big, [], { room, game: 2 });
  ok(b.fx === 0 && b.free === 0, "W5 大牌播放中局別才到，播完重新整理：不再播一次，結算馬上按得動");
}
for (const f of ["app/mahjong/page.tsx", "app/mahjong/watch/page.tsx"])
  ok(/useTableVoice\(\{[^\n]*hand: ws\.handKey/.test(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")), `W5 ${f}：配音用演出固定下來的局別（更正局別不會丟掉扣著的「自摸」）`);

// ---------- W6 ----------
for (const [name, fans] of [["一般胡", ["門清"]], ["大三元", ["大三元"]]] as const) {
  const t = await table(), roomId = `next-${name}`;
  let plays = 0, was = false;
  const run = async (ms: number) => { for (let i = 0; i < ms; i += 50) { const on = t.cele() || !!t.ws.winShowLive; if (on && !was) plays++; was = on; await step(50); } };
  const fin = (r: Props["roundInfo"], tile = 5) => t.draw({ status: "finished", roomId, roundInfo: r, winner: win({ fans: [...fans], tile }) });
  const expect = async (n: number, m: string) => { await run(8000); ok(plays === n && !t.ws.winShowHoldResult && tap(), `W6 ${name}・${m}：共播 ${plays} 次（應為 ${n}），播完按得動`); };
  await fin(ri(1)); await expect(1, "第一局");
  await t.draw({ status: "playing", roomId, roundInfo: ri(1, 1) }); await run(1000); await fin(ri(1, 1)); await expect(2, "連莊、同一人胡同一張");
  await t.draw({ status: "playing", roomId, roundInfo: ri(1, 2) }); await run(500);
  await t.draw({ status: "finished", roomId, roundInfo: ri(1, 2), winner: { ...win({ fans: [] }), seat: -1 } }); await expect(2, "流局不播");
  await fin(ri(1, 3)); await expect(3, "流局後胡（中間的開局也漏收）");
  await t.draw({ status: "playing", roomId, roundInfo: ri(2), winner: win({ fans: [...fans] }) }); await expect(3, "漏收開局、上一手 winner 留著：打牌中不播");
  await fin(ri(2)); await expect(4, "漏收開局後胡");
  await fin(ri(3), 77); await expect(5, "整局都漏收，同一人胡另一張");
  await t.done();
}

// ---------- W7 ----------
const LAST = { at: () => ({ lastHand: true }) };
for (const [name, hand, len] of [["胡", { fans: ["門清"] }, CELE_MS.ron], ["自摸", { fans: ["自摸"] }, CELE_MS.zimo], ["一炮多響（一般胡）", { fans: ["門清"], multi: true }, CELE_MS.ron]] as [string, Hand, number][])
  for (const how of [[], "often"] as const) {
    const a = await play(hand, how === "often" ? how : []), b = await play(hand, how === "often" ? how : [], LAST);
    ok(a.result === 0 && near(b.result, len) && b.result >= len && b.free - b.result >= WIN_SHOW_TAP_TAIL_MS - 50 && b.free === a.free && b.shows === 1 && b.celeMs === a.celeMs && b.leaked === 0 && b.chat,
      `W7 最後一局一般${name}${how === "often" ? "・一直重抓" : ""}：結算 ${(b.result / 1000).toFixed(2)} 秒才出來（浮層 ${len / 1000} 秒），再過 ${(b.free - b.result) / 1000} 秒才點得到；平常那一局結算 ${a.result} 秒就在`);
  }
for (const [name, hand] of CASES.filter(([n]) => n !== "一炮多響（一般胡）")) {
  const a = await play(hand, "often"), b = await play(hand, "often", LAST);
  ok(near(a.result, b.result) && near(a.free, b.free) && b.free - b.result >= WIN_SHOW_TAP_TAIL_MS - 50 && b.leaked === 0 && b.chat && b.fx === a.fx, `W7 最後一局 ${name}：結算 ${(b.result / 1000).toFixed(2)} 秒出來，和平常一樣，播放中漏 ${b.leaked} 下`);
}
{
  const t = await table(), p = { status: "finished", lastHand: true, winner: { ...win({ fans: [] }), seat: -1 } };
  await t.draw(p); ok(!t.ws.winShowHoldResult && tap(), "W7 最後一局流局：結算馬上出來、按得動"); await t.done();
}
for (const [name, fans] of [["一般自摸", ["自摸"]], ["大三元自摸", ["大三元", "自摸"]]] as const) {
  const roomId = `last-reload-${name}`, p = () => ({ status: "finished", roomId, lastHand: true, winner: win({ fans: [...fans] }) });
  const t = await table(); await t.draw(p()); await step(1000); await t.done();
  const u = await table(); await u.draw(p()); await step(CELE_MS.zimo + 50);
  const shown = !u.ws.winShowHoldResult; await step(WIN_SHOW_TAP_TAIL_MS);
  ok(shown && tap(), `W7 最後一局 ${name}：播到一半重新整理，結算照樣出來、按得動`);
  // 觀戰切視角：view 先變成 null，再給同一手
  await u.draw({ status: "", winner: undefined, roomId, roomOk: false }); await step(300); await u.draw(p());
  const early = u.cele() && !u.ws.winShowHoldResult; await step(CELE_MS.zimo + 50);
  ok(!early && !u.ws.winShowHoldResult, `W7 最後一局 ${name}：觀戰切換視角，重播時結算不會先露出來，播完出結算`);
  await u.done();
}
{
  const t = await table(), p = (o: Partial<Props>) => t.draw({ status: "finished", roomId: "last-close", winner: win({ fans: ["自摸"] }), lastHand: true, ...o });
  await p({}); await step(1000); const held = t.ws.winShowHoldResult; await p({ roomOk: true }); await step(CELE_MS.zimo);
  ok(held && !t.ws.winShowHoldResult, "W7 最後一局一般自摸：播到一半伺服器關房，結算照樣出來"); await t.done();
}
ok(/lastHand: !!state\.gameOver \}/.test(readFileSync(new URL("../app/mahjong/page.tsx", import.meta.url), "utf8")) && /lastHand: !!view\?\.gameOver \}/.test(readFileSync(new URL("../app/mahjong/watch/page.tsx", import.meta.url), "utf8")),
  "W7 打牌頁、觀戰頁都把「整場打完」接進演出排程");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
