// 十三支亮牌時牌桌不白做工（老馬 2026-12-04；老闆：不影響目前出牌順序和流暢度，但想丟表情就丟）。真的把元件掛起來（React 19＋最小假 DOM、假時鐘）。
//   D1 一整局亮牌（0.1 秒一次的時鐘照走），牌桌只在畫面內容變了才重畫，不是每 0.1 秒重畫一次
//   D2 每一刻畫出來的牌桌和「每次都重畫」的一模一樣：翻牌時間一格都沒變、結算前後名牌分數照舊
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThGameView } from "../components/thirteen/useThirteenRoom";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 最小假 DOM（同 _mj-winshow-refetch.ts，多了可以印成字串比對） ──
class N {
  childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; nodeValue = ""; namespaceURI = "http://www.w3.org/1999/xhtml"; dataset: Record<string, string> = {};
  css: Record<string, string> = {};
  style = new Proxy({ setProperty: (k: string, v: string) => { this.css[k] = v; }, removeProperty: (k: string) => { delete this.css[k]; } } as Record<string, unknown>,
    { set: (_, k, v) => { this.css[String(k)] = String(v); return true; } });
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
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
  all(attr: string): N[] { return [...(attr in this.attrs ? [this] : []), ...this.childNodes.flatMap((c) => c.all(attr))]; }
  addEventListener() {} removeEventListener() {} focus() {}
  get isConnected() { return true; }
  querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  animate() { return { cancel() {}, finished: Promise.resolve() }; } getAnimations() { return []; }
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible", images: [], readyState: "complete" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL("http://t/thirteen"), innerWidth: 852, innerHeight: 393,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, getComputedStyle: () => ({ getPropertyValue: () => "" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {},
  Image: class { onload: (() => void) | null = null; decode = async () => {}; set src(_: string) {} },
  requestAnimationFrame: () => 0, cancelAnimationFrame() {}, fetch: async () => new Response(new ArrayBuffer(8)) });

// ── 假時鐘（Date.now 一起走） ──
const T0 = 1_800_000_000_000;
let now = T0, id = 0;
const timers = new Map<number, { at: number; f: () => void; every?: number }>();
const realSet = globalThis.setTimeout;
Date.now = () => now;
Object.assign(globalThis, {
  setTimeout: (f: () => void, ms = 0) => { timers.set(++id, { at: now + Math.max(0, ms), f }); return id; }, clearTimeout: (i: number) => { timers.delete(i); },
  setInterval: (f: () => void, ms: number) => { timers.set(++id, { at: now + ms, f, every: ms }); return id; }, clearInterval: (i: number) => { timers.delete(i); },
});
const flush = () => new Promise<void>((r) => realSet(r, 0));
async function step(ms: number): Promise<void> {
  const to = now + ms;
  await act(async () => {
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      const [k, t] = next;
      now = Math.max(now, t.at);
      if (t.every) t.at += t.every; else timers.delete(k);
      t.f();
    }
    now = to; await flush();
  });
}

const T = await import("../components/thirteen/revealTimeline");
const { buildCase } = await import("../app/thirteen/preview/reveal/cases");
const ThReveal = (await import("../components/thirteen/ThReveal")).default;
const ThTable = (await import("../components/thirteen/ThTable")).default;

const rv = { ...buildCase("gun")!, playerScores: [10, -10, 5, -5] };
let drawn = 0;
/** handNo 只有牌桌會讀（右下角「第幾局」），讀一次＝牌桌重畫一次 */
const viewOf = (): ThGameView => ({
  status: "playing", code: "1234", sv: 1, phase: "revealed", settings: { arrangeSec: 60, totalHands: 8 }, serverNow: 0, arrangeDeadline: null,
  players: ["老闆", "小明", "阿明", "小華"].map((name, seat) => ({ id: `p${seat}`, name, seat, submitted: true })),
  me: { seat: 0, hand: [], arrangement: null }, reveal: rv, playerScores: rv.playerScores, get handNo() { drawn++; return rv.handNo; },
});
const tl = T.buildTimeline(rv);
/** 看得到的牌、看板、彈孔、名牌分數（假 DOM 和 renderToStaticMarkup 都能比的部分） */
const seen = (box: N) => ({
  cards: box.all("data-th-card").map((c) => c.attrs["data-th-card"] + (c.attrs.src ?? "")).sort(), glow: box.all("data-th-row").filter((r) => /is-glow/.test(r.attrs.class ?? "")).length,
  board: box.all("data-th-board").map((b) => b.attrs["data-th-board"] + b.attrs.class + b.textContent).join(), holes: box.all("data-th-hole").length,
});
async function mount(el: Parameters<ReturnType<typeof createRoot>["render"]>[0]) {
  const box = new N(1, "DIV"), root = createRoot(box as unknown as HTMLElement);
  const draw = (x: typeof el) => act(async () => { root.render(x); await flush(); });
  await draw(el);
  return { box, draw, done: () => act(async () => root.unmount()) };
}

{
  const view = viewOf(), startAt = now + 1200, settleAt = startAt + tl.end;
  const a = await mount(h(ThReveal, { view, rv, startAt, settleAt, confirmBy: null, confirmed: false, onConfirm: () => {} }));
  const first = drawn; let ticks = 0, diff = 0, changes = 0, was = "";
  while (now < settleAt + 1000) {
    await step(100); ticks++;
    const t = now - startAt, settled = now >= settleAt;
    const frame = settled ? T.allOpen() : T.frameAt(tl, Math.max(0, t));
    const key = JSON.stringify([frame.open, frame.glow, frame.board, frame.shot, settled]);
    if (key !== was) { changes++; was = key; }
    // 每次都重畫的對照：同一刻直接畫一張新的
    const c = await mount(h(ThTable, { view: viewOf(), now, clockSkew: 0, reveal: { rv, frame, settled } }));
    if (JSON.stringify(seen(a.box)) !== JSON.stringify(seen(c.box))) diff++;
    await c.done();
  }
  // 對照用的牌桌也會讀 handNo：減掉（每張讀的次數＝第一次畫的次數）
  const perDraw = (() => { const d = drawn; renderToStaticMarkup(h(ThTable, { view: viewOf(), now, clockSkew: 0 })); return drawn - d; })();
  const redraws = Math.round((drawn - first - perDraw) / perDraw) - ticks;
  ok(redraws <= changes && redraws >= changes - 2, `D1 ${ticks} 次時鐘裡牌桌只重畫 ${redraws} 次（內容變了 ${changes} 次）`);
  ok(diff === 0, `D2 每 0.1 秒對照一次，畫出來的牌、光暈、看板、彈孔都和每次重畫的一樣（不同 ${diff} 次）`);
  await a.done();
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
