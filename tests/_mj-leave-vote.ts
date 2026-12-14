// 麻將的離開確認和投票視窗改用各款共用的 LeaveVote（決策 157，老馬 2026-12-14）：真的把 MjLeaveVote 掛起來跑（React 19＋最小假 DOM、假 fetch、手動推進的 setInterval）
// A 同意、B 不同意、C 取消、D 不計票；E 每 5 秒更新、發起者每 10 秒重新確認、背景不跑、關掉就停；F 頁面接線和文字
// 伺服器的投票規則（誰不計票、幾票通過）在 tests/flow/flow-idle-vote.ts，這裡不重複
import { readFileSync } from "node:fs";
import { createElement as h } from "react";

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
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: new URL("http://t/mahjong"), history: { state: null, replaceState() {} }, innerWidth: 1280, innerHeight: 800,
  localStorage: store(), sessionStorage: store(), addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }) });
const g = globalThis as unknown as Record<string, unknown>;
let onVisible: (() => void) | null = null;
Object.assign(doc, { addEventListener: (k: string, f: () => void) => { if (k === "visibilitychange") onVisible = f; }, removeEventListener: (k: string) => { if (k === "visibilitychange") onVisible = null; } });

const intervals = new Map<number, { fn: () => void; ms: number; next: number }>();
let clock = 0, nextTimer = 1;
g.setInterval = ((fn: () => void, ms: number) => { const id = nextTimer++; intervals.set(id, { fn, ms, next: clock + ms }); return id; }) as unknown as typeof setInterval;
g.clearInterval = ((id: number) => void intervals.delete(id)) as unknown as typeof clearInterval;

// ── 假伺服器：GET 回目前的計票，POST 記下來 ──
type Status = { active: boolean; needed: number; approvedCount: number; deniedCount: number; idleSeats: { seat: number; name: string; idleSec: number }[]; idleAfterSec: number };
const base: Status = { active: true, needed: 3, approvedCount: 0, deniedCount: 0, idleSeats: [], idleAfterSec: 180 };
let status: Status | "down" = base, gets = 0;
const posts: unknown[] = [];
g.fetch = (async (u: unknown, init?: RequestInit) => {
  if (!String(u).startsWith("/api/mahjong/leave-vote")) return new Response("{}", { status: 200 });
  if (init?.method === "POST") posts.push(JSON.parse(String(init.body))); else gets++;
  return status === "down" ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(status), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { getSupabase } = await import("../lib/supabase");
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
const { default: MjLeaveVote } = await import("../components/mahjong/MjLeaveVote");
const { LeaveConfirm } = await import("../components/gameLobby/LeaveVote");

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const advance = async (ms: number) => {
  for (const end = clock + ms; clock < end;) { clock += 1000; await act(async () => { for (const t of [...intervals.values()]) if (t.next <= clock) { t.next += t.ms; t.fn(); } }); }
  await settle();
};
const all = (n: N): N[] => n.childNodes.flatMap((c) => [c, ...all(c)]);
const button = (box: N, label: string) => all(box).find((n) => n.nodeName === "BUTTON" && n.textContent === label) as (N & Record<string, { onClick: () => void }>) | undefined;
const click = async (box: N, label: string) => { const b = button(box, label)!; await act(async () => { b[Object.keys(b).find((k) => k.startsWith("__reactProps$"))!].onClick(); }); await settle(); };
const mount = async (node: Parameters<ReturnType<typeof createRoot>["render"]>[0]) => {
  const box = new N(1, "DIV"), root = createRoot(box as unknown as Element, { onUncaughtError: (e) => { results.push(`❌ 畫面壞掉：${String(e)}`); } });
  await act(async () => { root.render(node); }); await settle();
  return { box, root, off: () => act(async () => { root.unmount(); }) };
};
const votes: boolean[] = [];
type Req = Parameters<typeof MjLeaveVote>[0]["request"];
const view = (mySeat: number, request: Partial<Req> = {}) => h(MjLeaveVote, { roomId: "r1", playerId: "p" + mySeat, mySeat, request: { requesterSeat: 1, requesterName: "小明", approvedCount: 0, deniedCount: 0, ...request }, onVote: async (a: boolean) => { votes.push(a); } });

// ---------- A 同意 ----------
{
  const v = await mount(view(0));
  ok(v.box.textContent === "小明 想離開同意的話遊戲會結束回大廳已同意：0 / 3不同意同意", `A 別人發起：標題、說明、票數、兩顆按鈕（${v.box.textContent}）`);
  await click(v.box, "同意");
  ok(votes.join() === "true", `A 按「同意」送出同意（${votes.join()}）`);
  status = { ...base, approvedCount: 1 };
  await act(async () => { v.root.render(view(0, { approvedCount: 1 })); }); await settle();
  ok(v.box.textContent.includes("已同意：1 / 3"), "A 有人投票（收到廣播）就馬上更新票數，不用等 5 秒");
  await v.off();
}
// ---------- B 不同意 ----------
{
  status = base; votes.length = 0;
  const v = await mount(view(0));
  await click(v.box, "不同意");
  ok(votes.join() === "false", `B 按「不同意」送出不同意（${votes.join()}）`);
  await v.off();
  const w = await mount(view(1, { deniedCount: 1 }));
  ok(w.box.textContent === "等待其他玩家同意…已同意：0 / 3已有玩家不同意" && !all(w.box).some((n) => n.nodeName === "BUTTON"), `B 自己發起：等待畫面寫「已有玩家不同意」，沒有按鈕（${w.box.textContent}）`);
  await w.off();
}
// ---------- C 取消 ----------
{
  const log: string[] = [];
  const c = await mount(h(LeaveConfirm, { title: "離開房間？", note: "要其他玩家同意才能離開", go: "請求離開", onCancel: () => log.push("取消"), onConfirm: () => log.push("發起") }));
  ok(c.box.textContent === "離開房間？要其他玩家同意才能離開取消請求離開", `C 離開確認的文字（${c.box.textContent}）`);
  await click(c.box, "取消");
  ok(log.join() === "取消", "C 按「取消」只關掉視窗，不發起");
  await click(c.box, "請求離開");
  ok(log.join() === "取消,發起", "C 按「請求離開」才發起");
  await c.off();
}
// ---------- D 不計票 ----------
{
  status = { ...base, needed: 2, approvedCount: 1, idleSeats: [{ seat: 3, name: "阿華", idleSec: 200 }] };
  const v = await mount(view(0));
  ok(v.box.textContent.includes("已同意：1 / 2") && v.box.textContent.includes("阿華輪到他超過 3 分鐘未動作，不計票"), `D 卡住的人列出來、需要的票數跟著少一票（${v.box.textContent}）`);
  status = base; await advance(5000);
  ok(v.box.textContent.includes("已同意：0 / 3") && !v.box.textContent.includes("不計票"), "D 他一動作，5 秒內名單拿掉、恢復要 3 票");
  await v.off();
  status = "down";
  const d = await mount(view(0, { approvedCount: 2 }));
  ok(d.box.textContent.includes("已同意：2 / 3"), "D 讀不到計票：退回廣播帶來的票數，照樣能投票");
  await d.off();
}
// ---------- E 更新 ----------
{
  status = base; gets = 0; posts.length = 0;
  const v = await mount(view(0));
  const first = gets; await advance(20000);
  ok(first === 1 && gets === 5 && posts.length === 0, `E 投票的人：打開讀一次、之後每 5 秒讀一次，不送重新確認（讀 ${gets} 次、送 ${posts.length} 次）`);
  await v.off();
  gets = 0;
  const w = await mount(view(1));
  await advance(20000);
  ok(gets === 5 && JSON.stringify(posts) === JSON.stringify(Array(2).fill({ roomId: "r1", playerId: "p1", check: true })), `E 發起的人：每 5 秒讀、每 10 秒送重新確認（讀 ${gets} 次、送 ${posts.length} 次）`);
  Object.assign(doc, { hidden: true }); onVisible!(); await advance(20000);
  ok(gets === 5 && posts.length === 2, "E 分頁在背景：不讀也不送");
  Object.assign(doc, { hidden: false }); await act(async () => { onVisible!(); }); await settle();
  ok(gets === 6, "E 回到前景：馬上補讀一次");
  await w.off(); await advance(20000);
  ok(gets === 6 && posts.length === 2 && [...intervals.values()].every((t) => t.ms !== 5000 && t.ms !== 10000), "E 投票結束：計時器都停掉");
}
// ---------- F 頁面 ----------
{
  const page = readFileSync("app/mahjong/page.tsx", "utf8"), mj = readFileSync("components/mahjong/MjLeaveVote.tsx", "utf8");
  ok(/<LeaveConfirm title="離開房間？" note="要其他玩家同意才能離開" go="請求離開" onCancel=\{\(\) => setShowLeaveConfirm\(false\)\}/.test(page) && /\{state\.leaveRequest && <MjLeaveVote /.test(page) && !/bg-\[#1a1408\]/.test(page), "F 麻將頁的三個視窗都用共用元件，頁面裡沒有自己寫的視窗");
  ok(/import LeaveVote from "@\/components\/gameLobby\/LeaveVote"/.test(mj) && !/<button|className/.test(mj), "F MjLeaveVote 只補資料，畫面全部是共用的");
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
