// 觀戰選玩家頁的倒數（審伯〈十三支觀戰-4e2e8a7-完整審查報告〉THW-R1）：時差每次重畫都重算會抵消經過的時間，查房失敗時「等待回應・剩 30 秒」停住、過期也不失效
// 真的把十三支、麻將兩個觀戰頁掛起來（React 19＋最小假 DOM），只把登入、查房回應、時鐘和計時器換成可以控制的：
//   R1 同一份查房資料、之後查房都失敗：0／10／31 秒＝剩 30／剩 20／失效；伺服器和本機時間一樣、快五分鐘、慢五分鐘都要對
//   R2 重新查到同意、拒絕、收回、冷卻、新的申請：照伺服器的結果，倒數用新資料重新算
//   R3 本機倒數歸零、之後查到同意，都不會自己進入觀戰（要按按鈕）
import { register } from "node:module";
import { createElement as h } from "react";

// 頁面裡的 "next/navigation" 等沒寫副檔名，node 直接跑要補 .js
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, n) => n(/^next\\/(navigation|link|image|dynamic)$/.test(s) ? s + ".js" : s, c);')}`);

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); results.push(`${ok ? "✅" : "❌"} ${m}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };

// ── 最小假 DOM（同 _kick-same-person.ts） ──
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
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null,
  documentElement: new N(1, "HTML"), head: new N(1, "HEAD"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible", querySelector: () => null, querySelectorAll: () => [] });
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
const href = "http://t/watch?code=1234";
// 假裝手機橫拿：MjFixedRatio 才不會當成平板去套放大（決策 366 起只有手機橫拿／直拿不套），其他查詢照舊回 false
const PHONE_LANDSCAPE = "(orientation: landscape) and (max-height: 500px)";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL(href), history: { state: null, replaceState() {} }, innerWidth: 852, innerHeight: 393,
  localStorage: store(), sessionStorage: store(), addEventListener() {}, removeEventListener() {}, matchMedia: (q: string) => ({ matches: q === PHONE_LANDSCAPE, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }) });

// ── 可以控制的時鐘、每秒重畫、每 2 秒查房 ──
const realNow = Date.now.bind(Date), T0 = realNow();
let passed = 0;
Date.now = () => T0 + passed;
const ticks = new Map<number, { f: () => void; ms: number }>(); let tickId = 0;
Object.assign(globalThis, { setInterval: (f: () => void, ms: number) => { ticks.set(++tickId, { f, ms }); return tickId; }, clearInterval: (id: number) => { ticks.delete(id); } });
/** 查房的回應；null＝網路失敗 */
let answer: Record<string, unknown> | null = null;
let lookups = 0;
const asked: string[] = [];
globalThis.fetch = (async (u: unknown) => {
  const url = String(u); asked.push(url);
  if (!/\/spectate\/room/.test(url)) return new Response("{}", { status: 200 });
  lookups++;
  if (!answer) throw new TypeError("network");
  return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { getSupabase } = await import("../lib/supabase");
const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000001", user_metadata: { name: "觀戰者" }, app_metadata: { provider: "custom:line" } } };
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });

const PAGES = { 十三支: (await import("../app/thirteen/watch/page")).default, 麻將: (await import("../app/mahjong/watch/page")).default };
const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
const all = (n: N): N[] => [n, ...n.childNodes.flatMap(all)];
type T = { status: string; expiresAt?: number; cooldownUntil?: number; canRequest?: boolean };
/** 查房回應：off＝伺服器比本機快幾毫秒；時間都是伺服器的 */
const snap = (off: number, t: T) => ({ roomId: "r1", code: "1234", serverNow: T0 + passed + off,
  players: [0, 1, 2, 3].map((seat) => ({ playerId: `p${seat}`, name: `玩家${seat}`, seat, viewerCount: 0, ...(seat === 0 ? { expiresAt: null, cooldownUntil: null, canRequest: false, ...t } : { status: "available", expiresAt: null, cooldownUntil: null, canRequest: true }) })) });

async function open(Page: () => React.ReactNode) {
  const box = new N(1, "DIV"), root = createRoot(box as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 頁面壞掉：${String(e)}`); } });
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 2)); });
  await act(async () => { root.render(h(AppRouterContext.Provider, { value: router as never }, h(Page))); });
  for (let i = 0; i < 100 && !all(box).some((n) => "data-spectate-list" in n.attrs); i++) await settle();
  const card = () => all(box).find((n) => n.attrs["data-spectate-target"] === "0");
  const fire = async (ms: number) => { await act(async () => { for (const t of [...ticks.values()]) if (t.ms === ms) t.f(); }); await settle(); };
  return {
    /** 過了幾秒：每秒重畫、查房都照跑（查房有沒有成功看 answer） */
    at: async (sec: number) => { passed = sec * 1000; await fire(2000); await fire(1000); },
    st: () => all(card() ?? box).find((n) => /^st( |$)/.test(n.attrs.class ?? ""))?.textContent ?? null,
    canApply: () => { const b = all(box).find((n) => n.attrs["data-spectate-apply"] === "0"); return !!b && !("disabled" in b.attrs); },
    canWatch: () => all(box).some((n) => n.attrs["data-spectate-watch"] === "0"),
    listed: () => all(box).some((n) => "data-spectate-list" in n.attrs),
    end: () => act(async () => root.unmount()),
  };
}

const MIN5 = 300_000;
for (const [name, Page] of Object.entries(PAGES)) {
  for (const [what, off] of [["時間一樣", 0], ["伺服器快五分鐘", MIN5], ["伺服器慢五分鐘", -MIN5]] as const) {
    passed = 0; answer = snap(off, { status: "pending", expiresAt: T0 + off + 30_000 });
    const p = await open(Page); const seen: unknown[] = [p.st()];
    answer = null; const n = lookups;
    await p.at(10); seen.push(p.st()); await p.at(31); seen.push(p.st(), p.canApply());
    eq([seen, lookups > n], [["等待回應・剩 30 秒", "等待回應・剩 20 秒", "申請已失效・可以再次申請", true], true], `R1 ${name}・${what}：查房一直失敗，0／10／31 秒＝剩 30／剩 20／失效`);
    await p.end();
  }
  for (const off of [MIN5, -MIN5]) {
    const S = (sec: number) => T0 + off + sec * 1000; // 伺服器時間
    passed = 0; answer = snap(off, { status: "pending", expiresAt: S(30) });
    const p = await open(Page); const seen: unknown[] = [];
    const next = async (sec: number, t: T) => { passed = sec * 1000; answer = snap(off, t); await p.at(sec); seen.push(p.st()); };
    await next(5, { status: "rejected", cooldownUntil: S(30) });                        // 拒絕：冷卻 25 秒
    answer = null; await p.at(15); seen.push(p.st());                                    // 查房失敗，冷卻照走
    await p.at(32); seen.push(p.st(), p.canApply());                                     // 本機先數完、查房還是失敗：等伺服器說可以才給按
    await next(40, { status: "pending", expiresAt: S(70) });                             // 再申請一次：倒數用新資料重算
    await next(45, { status: "revoked", cooldownUntil: S(70) }); seen.push(p.canApply()); // 收回
    await next(71, { status: "revoked", canRequest: true }); seen.push(p.canApply());
    await next(80, { status: "available", canRequest: true });
    // 最後一格：再申請後又回到「還沒申請」，房間畫面（決策 283 F2，小宜 16-4）名字下面不寫字
    eq(seen, ["已拒絕・25 秒後可再申請", "已拒絕・15 秒後可再申請", "已拒絕・1 秒後可再申請", false, "等待回應・剩 30 秒", "已收回・25 秒後可再申請", false, "已收回", true, null], `R2 ${name}・時差 ${off / 60_000} 分：拒絕、冷卻、再申請、收回都照伺服器的新結果`);
    passed = 100_000; answer = snap(off, { status: "pending", expiresAt: S(130) }); await p.at(100);
    answer = null; await p.at(140); const dead = [p.st(), p.listed(), p.canWatch()];
    answer = snap(off, { status: "approved" }); await p.at(141); await p.at(150);
    eq([dead, p.st(), p.canWatch(), p.listed(), asked.some((u) => /spectate\/view/.test(u))], [["申請已失效・可以再次申請", true, false], "已同意", true, true, false], `R3 ${name}・時差 ${off / 60_000} 分：本機倒數歸零、之後查到同意，都停在名單上等人按，不會自己進入觀戰`);
    await p.end();
  }
}

console.log(results.join("\n"));
process.exit(results.length !== 14 || results.some((r) => r.startsWith("❌")) ? 1 : 0);
