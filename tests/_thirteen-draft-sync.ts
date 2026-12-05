// 十三支觀戰理牌看牌前端（2026-12-06 老闆定案；阿妍〈十三支觀戰理牌看牌〉⑦-6、小宜〈觀戰理牌-十三支即時看同意者拖牌〉）。後端的權限和防外洩在 tests/flow/flow-thirteen-draft.ts D1–D9：
//   D10 玩家端送排列：人數 0 一筆都不送；人數 1、1 秒內改 10 次最多 4 筆、最後一筆是最新的；人數 0→1、th_draft_sync 馬上送（同一秒多個 sync 只回一次）；送出、409 之後不送；
//       ThArrange 只多一個排列改變時通知的 callback，理牌操作不變
//   D11 觀戰端收排列：別人的、別局的、比較舊的、格式不對的 th_draft 都丟掉；換人看、收回、換局、亮牌後排列清空；觀戰頻道訂閱好、重連、切回分頁帶 sync=1
//   D13 同意者按送出：觀戰者 1 秒內回到牌桌（送出後的牌桌不露任何人的牌）；換人看到已送出的直接是牌桌；時間到、開牌照舊
//   D12 畫面：墩上和手上的牌跟排列一致；送出後照三墩、加一色多的 3 張留在手上；另外三家只有牌背；沒有「自己」的金色名牌；沒有新的說明文字（選人畫面的舊句子拿掉）
import { readFileSync } from "node:fs";
import { createElement, useEffect } from "react";
import { renderToStaticMarkup } from "react-dom/server";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");

const { buildDeck } = await import("../lib/thirteen");
const { DraftSender, DRAFT_GAP_MS } = await import("../components/thirteen/useDraftSync");
type Rows = { front: string[]; middle: string[]; back: string[] };
const deck = buildDeck();
const hand13 = deck.slice(0, 13), hand16 = deck.slice(13, 29);
const R = (front: string[] = [], middle: string[] = [], back: string[] = []): Rows => ({ front, middle, back });

// ---------- D10 玩家端 ----------
{
  // 假時鐘：setT 排進清單，advance 依時間執行
  let t = 0;
  const timers: { at: number; f: () => void; id: number }[] = [];
  let nid = 0;
  const setT = (f: () => void, ms: number) => { const id = ++nid; timers.push({ at: t + ms, f, id }); return id as unknown as ReturnType<typeof setTimeout>; };
  const clearT = (id: ReturnType<typeof setTimeout>) => { const i = timers.findIndex((x) => x.id === (id as unknown as number)); if (i >= 0) timers.splice(i, 1); };
  // 一筆回來才送下一筆（R2）：每跑一個計時器都讓送出的回應先處理完
  const advance = async (ms: number) => { const end = t + ms; for (;;) { await new Promise((r) => setTimeout(r, 0)); timers.sort((a, b) => a.at - b.at); const x = timers[0]; if (!x || x.at > end) break; timers.shift(); t = x.at; x.f(); } t = end; await new Promise((r) => setTimeout(r, 0)); };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const sentAt: number[] = [];
  const make = (status = 200) => { const sent: Rows[] = []; sentAt.length = 0; const s = new DraftSender(async (r) => { sent.push(r); sentAt.push(t); return status; }, () => t, setT, clearT); return { s, sent }; };

  { const { s, sent } = make(); s.count(0); for (let i = 0; i < 5; i++) { s.rows(R([hand13[i].id])); await advance(400); }
    ok(sent.length === 0, `D10-1 沒人在看：改 5 次排列，一筆都不送（${sent.length}）`); }
  { const { s, sent } = make(); s.count(1); const t0 = t;
    let last = R();
    for (let i = 0; i < 10; i++) { last = R(hand13.slice(0, Math.min(3, i + 1)).map((c) => c.id), hand13.slice(3, 3 + Math.max(0, i - 2)).map((c) => c.id)); s.rows(last); await advance(99); }
    const n = sentAt.filter((x) => x < t0 + 1000).length;
    await advance(DRAFT_GAP_MS);
    ok(n >= 1 && n <= 4 && JSON.stringify(sent[sent.length - 1]) === JSON.stringify(last), `D10-2 有 1 人在看：1 秒內改 10 次 → 這 1 秒送 ${n} 筆（≤4），最後補一筆最新的排列（共 ${sent.length} 筆）`); }
  { const { s, sent } = make(); s.rows(R([hand13[0].id])); s.count(0); ok(sent.length === 0, "D10-3 人數 0 時記著目前排列、不送");
    s.count(2); ok(sent.length === 1 && sent[0].front[0] === hand13[0].id, "D10-3 人數 0→2：馬上送一次目前的排列"); }
  { const { s, sent } = make(); s.count(1); s.rows(R([hand13[0].id])); await advance(1000); const n0 = sent.length;
    s.syncRequest(); ok(sent.length === n0 + 1, "D10-4 收到 th_draft_sync：馬上送一次（不等節流）");
    await advance(200); s.syncRequest(); s.syncRequest(); ok(sent.length === n0 + 1, "D10-4 同一秒內又來 2 個 sync：不重送");
    await advance(1000); s.syncRequest(); ok(sent.length === n0 + 2, "D10-4 過了 1 秒的 sync：照送"); }
  { const { s, sent } = make(); s.rows(R([hand13[0].id])); s.syncRequest(); ok(sent.length === 1, "D10-5 人數還沒更新（0）就收到 sync：照送一次（有人剛被同意）");
    s.rows(R([hand13[1].id])); await advance(1000); ok(sent.length === 1, "D10-5 之後的排列變化：人數 0 照樣不送"); }
  { const { s, sent } = make(); s.count(1); s.rows(R([hand13[0].id])); await advance(1000); const n0 = sent.length;
    s.stop(); s.rows(R([hand13[1].id])); s.syncRequest(); s.count(0); s.count(1); await advance(2000);
    ok(sent.length === n0, "D10-6 送出（stop）之後：排列、sync、人數變化都不再送"); }
  { const { s, sent } = make(409); s.count(1); s.rows(R([hand13[0].id])); await flush(); await advance(1000); const n0 = sent.length;
    s.rows(R([hand13[1].id])); await advance(1000); s.syncRequest(); ok(sent.length === n0, "D10-7 伺服器回 409（已送出、換局）：之後不再送"); }

  const arr = code("components/thirteen/ThArrange.tsx"), page = code("app/thirteen/page.tsx");
  const diffOnly = (arr.match(/onRowsChange/g) ?? []).length;
  ok(/useEffect\(\(\) => \{ onRowsChange\?\.\(rows\); \}, \[rows, onRowsChange\]\);/.test(arr) && diffOnly === 4,
    `D10-8 ThArrange 只多一個 onRowsChange（props 型別、參數、effect 和依賴 共 ${diffOnly} 處），不碰 reducer 和拖放`);
  ok(arr.indexOf("onSubmit(state.submitted)") < arr.indexOf("onRowsChange?.(rows)"), "D10-8 通知排在送出之後：送出那一次先停掉送排列");
  ok(/useDraftSync\(join, arrangingNow \? `\$\{view\.handNo\}-\$\{arrangeKey\}` : null, arrangingNow \? view\.handNo : null, spectateMenu\?\.count \?\? 0\)/.test(page)
    && /<ThArrange key=\{`\$\{view\.handNo\}-\$\{arrangeKey\}`\}/.test(page) && /onRowsChange=\{draft\.onRowsChange\}/.test(page) && /stopDraft\(\); void onSubmit\(a\)/.test(page),
    "D10-9 玩家頁：人數用 ☰ 觀戰管理同一個數字（spectateMenu.count），送出時先停；同步器和理牌畫面用同一個 key（局數＋重建次數）");
}

// ---------- R2 送的先後（審伯 R2）：同一時間只有一筆在送，其餘合併成最新一筆 ----------
{
  let t = 0; const timers: { at: number; f: () => void; id: number }[] = []; let nid = 0;
  const setT = (f: () => void, ms: number) => { const id = ++nid; timers.push({ at: t + ms, f, id }); return id as unknown as ReturnType<typeof setTimeout>; };
  const clearT = (id: ReturnType<typeof setTimeout>) => { const i = timers.findIndex((x) => x.id === (id as unknown as number)); if (i >= 0) timers.splice(i, 1); };
  const advance = async (ms: number) => { const end = t + ms; for (;;) { timers.sort((a, b) => a.at - b.at); const x = timers[0]; if (!x || x.at > end) break; timers.shift(); t = x.at; x.f(); await Promise.resolve(); } t = end; await new Promise((r) => setTimeout(r, 0)); };
  // 每一筆的回應由測試決定什麼時候回、回什麼；server＝伺服器照收到的先後記下最後一筆（同 th_draft 的 at）
  const make = () => {
    const calls: { rows: Rows; at: number; resolve: (s: number) => void; reject: () => void }[] = []; let open = 0, maxOpen = 0; const server: Rows[] = [];
    const s = new DraftSender((r) => new Promise<number>((res, rej) => { open++; maxOpen = Math.max(maxOpen, open); server.push(r);
      calls.push({ rows: r, at: t, resolve: (x) => { open--; res(x); }, reject: () => { open--; rej(new Error("network")); } }); }), () => t, setT, clearT);
    return { s, calls, server, max: () => maxOpen };
  };
  const key = (r: Rows) => JSON.stringify(r);
  { const { s, calls, server, max } = make(); s.count(1); s.rows(R([hand13[0].id])); // 人數 1：送第 1 筆（很慢）
    const A = R([hand13[0].id]), B = R([hand13[0].id], [hand13[1].id]), C = R([hand13[0].id], [hand13[1].id], [hand13[2].id]);
    s.rows(B); await advance(400); s.syncRequest(); s.count(2); s.rows(C); await advance(400);
    ok(calls.length === 1, `R2-1 第 1 筆還沒回來：之後的拖牌、sync、人數變化都不另外送（目前 ${calls.length} 筆在路上）`);
    calls[0].resolve(200); await advance(0);
    ok(calls.length === 2 && key(calls[1].rows) === key(C), "R2-2 第 1 筆回來：馬上送合併後的最新排列（C），中間的 B 不送");
    calls[1].resolve(200); await advance(1000);
    ok(calls.length === 2 && max() === 1 && key(server.at(-1)!) === key(C) && key(calls[0].rows) === key(A), `R2-3 同一時間最多 ${max()} 筆在送；伺服器最後收到的是最後的排列`); }
  { const { s, calls } = make(); s.count(1); s.rows(R([hand13[0].id])); calls[0].resolve(200); await advance(0);
    s.rows(R([hand13[1].id])); s.rows(R([hand13[2].id])); s.rows(R([hand13[3].id])); await advance(DRAFT_GAP_MS - 1);
    ok(calls.length === 1, "R2-4 300ms 節流照舊：第 1 筆回來後 299ms 內不送");
    await advance(1);
    ok(calls.length === 2 && calls[1].at - calls[0].at >= DRAFT_GAP_MS && calls[1].rows.front[0] === hand13[3].id, `R2-4 隔滿 300ms 才送，節流期間的 3 次變化合併成最新一筆（第 2 筆在第 1 筆之後 ${calls[1].at - calls[0].at}ms）`); }
  { const { s, calls } = make(); s.count(1); s.rows(R([hand13[0].id])); s.rows(R([hand13[1].id])); s.stop(); calls[0].resolve(200); await advance(2000);
    ok(calls.length === 1, "R2-5 送的途中按了送出（停）：回來後不補送"); }
  { const { s, calls } = make(); s.count(1); s.rows(R([hand13[0].id])); s.rows(R([hand13[1].id])); calls[0].reject(); await advance(DRAFT_GAP_MS);
    ok(calls.length === 2 && calls[1].rows.front[0] === hand13[1].id, "R2-6 第 1 筆網路失敗、途中有新排列：照樣補送最新的");
    calls[1].resolve(500); await advance(DRAFT_GAP_MS);
    ok(calls.length === 3 && calls[2].rows.front[0] === hand13[1].id, "R2-6 伺服器錯誤（500）：排列沒變也隔一下補送（不當成已送到）");
    calls[2].reject(); await advance(DRAFT_GAP_MS); calls[3]?.resolve(503); await advance(3000);
    ok(calls.length === 4, `R2-6 連續失敗：第 1 筆失敗後最多自動補送 3 次就停（共 ${calls.length} 筆），等下一次變化或 sync`);
    s.rows(R([hand13[2].id])); await advance(DRAFT_GAP_MS);
    ok(calls.length === 5 && calls[4].rows.front[0] === hand13[2].id, "R2-6 之後再拖牌：照常送"); }
  { const { s, calls } = make(); s.count(1); s.rows(R([hand13[0].id])); calls[0].resolve(429); await advance(DRAFT_GAP_MS);
    ok(calls.length === 2 && calls[1].rows.front[0] === hand13[0].id, "R2-7 太快被擋（429）：隔一下補送最新排列"); }
}

// ---------- D11 觀戰端 ----------
{
  const { acceptDraft } = await import("../components/thirteen/useThirteenWatch");
  const ctx = { playerId: "p1", handNo: 3 };
  const m = (o: Record<string, unknown> = {}) => ({ playerId: "p1", handNo: 3, at: 1000, rows: R(["a"]), ...o });
  const a = acceptDraft(null, m(), ctx);
  ok(!!a && a.rows.front[0] === "a" && a.snap, "D11-1 第一筆排列：收下，直接顯示（不播動畫）");
  ok(acceptDraft(a, m({ playerId: "p0", at: 2000 }), ctx) === a, "D11-2 不是現在看的人的排列：丟掉（同時被兩位同意也不混在一起）");
  ok(acceptDraft(a, m({ handNo: 2, at: 2000 }), ctx) === a, "D11-3 別局的排列：丟掉");
  ok(acceptDraft(a, m({ at: 900, rows: R(["old"]) }), ctx) === a && acceptDraft(a, m({ at: 1000, rows: R(["same"]) }), ctx) === a, "D11-4 比手上舊（或同時間）的排列：丟掉");
  ok([m({ rows: { front: [1], middle: [], back: [] } }), m({ at: "x" }), m({ rows: null }), null, "x"].every((p) => acceptDraft(a, p, ctx) === a), "D11-5 格式不對：丟掉");
  const b = acceptDraft(a, m({ at: 1100, rows: R(["a"], ["b"]) }), ctx);
  ok(!!b && b.rows.middle[0] === "b" && !b.snap && acceptDraft(b, m({ at: 1200 }), ctx, true)?.snap === true, "D11-6 新的排列：收下、播動畫；sync 之後補到的：直接顯示");
  const w = code("components/thirteen/useThirteenWatch.ts");
  ok(/setView\(null\); setClosed\(null\); setDraft\(null\);/.test(w), "D11-7 離開、換人看、收回（target 變了）：排列跟牌桌一起清掉");
  ok(/draft\.playerId === target\?\.playerId && draft\.handNo === th\.handNo/.test(w), "D11-8 只用現在看的人、這一局（targetHand 的局數）的排列：換局、亮牌（沒有 targetHand）就不用");
  ok(/ch\.on\("broadcast", \{ event: "th_draft" \}/.test(w) && /status === "SUBSCRIBED"\) pullSync\.current\?\.\(\)/.test(w), "D11-9 th_draft 在自己的觀戰頻道收；訂閱好才帶 sync=1 請同意者補送");
  ok(/const back = \(\) => \{ if \(!document\.hidden\) void pull\(true\); \};/.test(w) && /if \(subscribedOnce\) void pull\(true\)/.test(w), "D11-10 切回分頁、網路恢復、重連：帶 sync=1");
  ok(!/channel\(join|th-seat|playerId=/.test(w), "D11-11 觀戰端仍不訂閱玩家座位頻道、不帶 playerId 讀狀態");
}

// ---------- D12 畫面 ----------
{
  const ThWatchHand = (await import("../components/thirteen/ThWatchHand")).default;
  const names = ["老闆", "小明", "阿明", "小華"];
  const others = [1, 2, 3].map((seat) => ({ seat, name: names[seat], score: seat * 100, avatarUrl: null, submitted: seat === 1 }));
  const props = { hand: hand13, submitted: null, rows: null, snap: true, lucky: null, target: { seat: 0, name: "老闆", score: 400, avatarUrl: null }, others, left: 38 };
  const at = (h: string, id: string) => new RegExp(`data-th-wh-card="${id}" data-th-wh-at="(\\w+)"`).exec(h)?.[1];
  const count = (h: string, where: string) => (h.match(new RegExp(`data-th-wh-at="${where}"`, "g")) ?? []).length;
  const rows = R(hand13.slice(0, 2).map((c) => c.id), hand13.slice(2, 5).map((c) => c.id), []);
  const h = html(createElement(ThWatchHand, { ...props, rows, snap: false }));
  ok(count(h, "front") === 2 && count(h, "middle") === 3 && count(h, "back") === 0 && count(h, "hand") === 8 && at(h, hand13[3].id) === "middle",
    "D12-1 墩上和手上的牌跟排列一致（頭 2、中 3、尾 0、手上 8）");
  const faces = [...h.matchAll(/data-th-wh-card="([^"]+)"/g)].map((x) => x[1]);
  ok(faces.length === 13 && faces.every((id) => hand13.some((c) => c.id === id)), "D12-2 牌面只有被看的玩家這手牌（13 張）");
  ok((h.match(/data-th-wh-other=/g) ?? []).length === 3 && (h.match(/class="th-wh-backs"/g) ?? []).length === 3, "D12-3 另外三家：各 3 張牌背＋名牌，沒有牌面");
  ok(!/gp is-me|class="gp[^"]*is-me/.test(h), "D12-4 沒有「自己」的金色名牌");
  ok((h.match(/data-gp-thinking/g) ?? []).length === 3 && (h.match(/aria-label="已送出"/g) ?? []).length === 1, "D12-5 理牌中：被看的玩家和沒送出的兩家有思考中，已送出的那家 ✓");
  const btns = h.match(/<button[^>]*>/g) ?? [];
  ok(btns.length === 1 && btns[0].includes("mjm-menu") && !/送出|推薦排法|重新選牌|對調|✕/.test(h.replace(/<[^>]+>/g, " ")), "D12-6 只有 ☰ 選單，沒有理牌按鈕（送出、推薦、快捷鈕、✕）");
  const text = h.replace(/<[^>]+>/g, " ").replace(/頭墩|中墩|尾墩|彩金|思考中|老闆|小明|阿明|小華|[老小阿]|[−+\-\d.\s]/g, "");
  ok(text === "", `D12-7 沒有新的說明文字（除了墩名、名字和頭像字、分數、思考中、倒數，剩下：「${text}」）`);
  const unknown = html(createElement(ThWatchHand, { ...props, rows: R(["XX9", hand13[0].id, hand13[0].id], [deck[40].id]) }));
  ok(count(unknown, "front") === 1 && count(unknown, "middle") === 0 && !unknown.includes("XX9"), "D12-8 排列裡不是這手牌的 id、重複的：忽略");
  const sub = { front: hand16.slice(0, 3), middle: hand16.slice(3, 8), back: hand16.slice(8, 13) };
  const h16 = html(createElement(ThWatchHand, { ...props, hand: hand16, submitted: sub, rows: R(), snap: false }));
  ok(count(h16, "front") === 3 && count(h16, "middle") === 5 && count(h16, "back") === 5 && count(h16, "hand") === 3 && hand16.slice(13).every((c) => at(h16, c.id) === "hand"),
    "D12-9 加一色送出後：照最後的三墩（優先於即時排列），多的 3 張留在手牌區");
  ok(!h16.includes('data-gp-thinking="0"') && h.includes('data-gp-thinking="0"') && h16.includes("th-wh-me-ok") && !h.includes("th-wh-me-ok"), "D12-10 被看的玩家送出後：思考中換成 ✓");
  const wp = read("app/thirteen/watch/page.tsx");
  ok(!wp.includes("理牌時看不到任何人的牌") && /hint="觀戰只能看，不能操作、聊天或發語音"/.test(wp), "D12-11 選人畫面的舊句子拿掉，不換新句子");
  ok(/const th = arrangingHand\(view\);/.test(wp) && /\{th && \(\s*<ThWatchHand /.test(wp), "D12-12 只在理牌中、看的人還沒送出時蓋上這層（送出、亮牌用牌桌；條件見 D13）");
}

// ---------- R1、R3：真的把 useDraftSync、useThirteenWatch 掛起來（React 19＋最小假 DOM、假時鐘、假頻道、假 fetch） ----------
{
  class N {
    childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; style = { setProperty() {} }; nodeValue = ""; namespaceURI = "http://www.w3.org/1999/xhtml"; dataset = {};
    constructor(public nodeType: number, public nodeName: string) {}
    classList = { add() {}, remove() {}, toggle() {} };
    get tagName() { return this.nodeName; }
    get ownerDocument() { return doc; }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
    get nextSibling(): N | null { const c = this.parentNode?.childNodes; return c?.[c.indexOf(this) + 1] ?? null; }
    setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
    removeAttribute(k: string) { delete this.attrs[k]; }
    insertBefore(c: N, b: N | null) { c.parentNode?.removeChild(c); this.childNodes.splice(b ? this.childNodes.indexOf(b) : this.childNodes.length, 0, c); c.parentNode = this; return c; }
    appendChild(c: N) { return this.insertBefore(c, null); }
    removeChild(c: N) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
    addEventListener() {} removeEventListener() {} focus() {}
  }
  type L = () => void;
  const docL = new Map<string, Set<L>>(), winL = new Map<string, Set<L>>();
  const on = (m: Map<string, Set<L>>) => (t: string, f: L) => { m.set(t, (m.get(t) ?? new Set()).add(f)); };
  const off = (m: Map<string, Set<L>>) => (t: string, f: L) => { m.get(t)?.delete(f); };
  const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: (t: string) => Object.assign(new N(3, "#text"), { nodeValue: t }), activeElement: null, head: new N(1, "HEAD"), querySelector: () => null, querySelectorAll: () => [], documentElement: new N(1, "HTML"), body: new N(1, "BODY"), hidden: false, visibilityState: "visible",
    addEventListener: on(docL), removeEventListener: off(docL) });
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
  // 假時鐘：Date.now、setTimeout 都由 step 推進；setInterval（保險輪詢）不跑，只看事件觸發的讀取
  const T0 = Date.now(); let passed = 0; let tid = 0; const timers = new Map<number, { at: number; f: () => void }>();
  const realSet = globalThis.setTimeout;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, history: { state: null, replaceState() {} }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }), localStorage: store(), sessionStorage: store(), location: new URL("http://t/thirteen"),
    addEventListener: on(winL), removeEventListener: off(winL), setInterval: () => 0, clearInterval() {},
    setTimeout: (f: () => void, ms = 0) => { timers.set(++tid, { at: passed + Math.max(0, ms), f }); return tid; }, clearTimeout: (i: number) => { timers.delete(i); } });
  Date.now = () => T0 + passed;
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const idle = () => new Promise<void>((r) => realSet(r, 0));
  async function step(ms: number) {
    const to = passed + ms;
    await act(async () => {
      for (;;) {
        await idle();
        const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        timers.delete(next[0]); passed = next[1].at; next[1].f();
      }
      passed = to; await idle(); await idle();
    });
  }
  // 假頻道（取代 Supabase 即時連線）：記監聽、可以手動觸發訂閱狀態和事件
  type FakeCh = { topic: string; removed: boolean; hs: { ev: string; f: (m: { payload: unknown }) => void }[]; sub: ((s: string) => void) | null; on: (...a: unknown[]) => FakeCh; subscribe: (f?: (s: string) => void) => FakeCh; emit: (ev: string, payload: unknown) => void };
  const chans: FakeCh[] = [];
  const fakeChannel = (name: string): FakeCh => {
    const c: FakeCh = { topic: `realtime:${name}`, removed: false, hs: [], sub: null,
      on(_t, filter, f) { c.hs.push({ ev: (filter as { event: string }).event, f: f as (m: { payload: unknown }) => void }); return c; },
      subscribe(f) { c.sub = f ?? null; return c; },
      emit(ev, payload) { for (const x of c.hs) if (x.ev === ev || x.ev === "*") x.f({ payload }); } };
    chans.push(c); return c;
  };
  const chan = (name: string) => chans.filter((c) => c.topic === `realtime:${name}` && !c.removed).at(-1);
  const { getSupabase } = await import("../lib/supabase");
  const session = { access_token: "t", refresh_token: "r", user: { id: "00000000-0000-4000-8000-000000000009", user_metadata: { name: "x" }, app_metadata: { provider: "custom:line" } } };
  Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
  Object.assign(getSupabase(), { channel: fakeChannel, getChannels: () => chans.filter((c) => !c.removed), removeChannel: async (c: FakeCh) => { c.removed = true; return "ok"; } });
  // 假 fetch：排列 API 記下內容；觀戰 view 記下網址，回應照 viewAnswer（可以是延後回的）
  const drafts: { handNo: number; rows: Rows; at: number }[] = [];
  let draftStatus: number | "throw" = 200;
  const views: string[] = [];
  let sv = 1;
  const okView = (target: string) => ({ roomId: "r1", code: "1234", status: "playing", sv: ++sv, phase: "arranging", handNo: 3, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: Date.now(), arrangeDeadline: Date.now() + 50_000,
    players: [], me: null, reveal: null, target: { playerId: target, name: target, seat: 1 }, spectatorCounts: {}, channels: { public: "th-1234", spectator: "spx-1" },
    targetHand: { seat: 1, handNo: 3, hand: hand13, arrangement: null } });
  let viewAnswer: (url: string) => Promise<Response> | Response = (url) => new Response(JSON.stringify(okView(new URL(url, "http://t").searchParams.get("target")!)), { status: 200 });
  globalThis.fetch = (async (u: unknown, init?: RequestInit) => {
    const url = String(u);
    if (url.includes("/api/thirteen/draft")) {
      if (draftStatus === "throw") throw new TypeError("network");
      const b = JSON.parse(String(init?.body)); drafts.push({ handNo: b.handNo, rows: b.rows, at: passed });
      return new Response(JSON.stringify({ sent: 1 }), { status: draftStatus });
    }
    if (url.includes("/spectate/view")) { views.push(url); return viewAnswer(url); }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const box = new N(1, "DIV");
  const root = createRoot(box as unknown as Element);

  // ---- R1 送出失敗、理牌畫面重建 ----
  const { useDraftSync } = await import("../components/thirteen/useDraftSync");
  type Api = ReturnType<typeof useDraftSync>;
  const got: { api: Api | null } = { api: null };
  const join = { roomId: "r1", code: "1234", playerId: "p0", seat: 0, channel: "seat-p0" };
  fakeChannel("seat-p0"); // 座位頻道由 useThirteenRoom 建立
  function DraftHarness(p: { session: string | null; handNo: number | null; watchers: number }) { const a = useDraftSync(join, p.session, p.handNo, p.watchers); useEffect(() => { got.api = a; }); return null; }
  const draw = async (p: { session: string | null; handNo: number | null; watchers: number } | null) => { await act(async () => { root.render(p ? createElement(DraftHarness, p) : null); }); await step(0); };
  const rows = async (r: Rows) => { await act(async () => { got.api!.onRowsChange(r); }); await step(DRAFT_GAP_MS); };
  const syncEv = async (handNo: number) => { await act(async () => { chan("seat-p0")!.emit("th_draft_sync", { handNo }); }); await step(0); };
  const A = R([hand13[0].id]), B = R(hand13.slice(0, 3).map((c) => c.id), hand13.slice(3, 8).map((c) => c.id), hand13.slice(8, 13).map((c) => c.id));
  const C = R([], [hand13[4].id]), D = R([], [hand13[4].id, hand13[5].id]);
  for (const fail of ["網路失敗", "伺服器錯誤"]) {
    drafts.length = 0;
    await draw({ session: "3-0", handNo: 3, watchers: 1 }); await rows(A);
    const n0 = drafts.length;
    await act(async () => { got.api!.stop(); }); await rows(B); // 按送出：先停，ThArrange 把排法放進墩裡
    const stopped = drafts.length === n0;
    // 送出沒成功（page.tsx：網路或伺服器錯誤、時間還夠 → arrangeKey＋1，理牌畫面重建，排列從頭開始）
    await draw({ session: "3-1", handNo: 3, watchers: 1 }); await rows(R()); await rows(C);
    const afterRebuild = drafts.slice(n0);
    await rows(D);
    ok(stopped && afterRebuild.length >= 1 && JSON.stringify(afterRebuild.at(-1)!.rows) === JSON.stringify(C) && JSON.stringify(drafts.at(-1)!.rows) === JSON.stringify(D),
      `R1-1 送出${fail}、理牌畫面重建：目前的排列（C）和之後的（D）都照常送（送出時停掉的那段 0 筆）`);
    await syncEv(3);
    ok(JSON.stringify(drafts.at(-1)!.rows) === JSON.stringify(D) && drafts.length >= afterRebuild.length + n0 + 2, `R1-2 送出${fail}重建後：th_draft_sync 也照樣回`);
    await draw(null);
  }
  { drafts.length = 0; await draw({ session: "3-0", handNo: 3, watchers: 1 }); await rows(A);
    await act(async () => { got.api!.stop(); }); await draw({ session: null, handNo: null, watchers: 1 }); await rows(B); await syncEv(3); await step(2000);
    ok(drafts.length === 1, `R1-3 成功送出（不在理牌）：之後的排列、sync 都不送（共 ${drafts.length} 筆）`); await draw(null); }
  { drafts.length = 0; await draw({ session: "3-0", handNo: 3, watchers: 1 }); await rows(A);
    await act(async () => { got.api!.stop(); }); await rows(B); await syncEv(3); await step(2000);
    ok(drafts.length === 1, `R1-4 時間到（自動送出、伺服器不收也不重建）：舊的同步器停著（共 ${drafts.length} 筆）`);
    await draw({ session: "4-0", handNo: 4, watchers: 1 }); await rows(C); await syncEv(3); const n = drafts.length; await syncEv(4);
    ok(drafts.slice(1).every((d) => d.handNo === 4) && drafts.length === n + 1 && JSON.stringify(drafts.at(-1)!.rows) === JSON.stringify(C), "R1-5 換局：新局照常送，舊局的 sync 不理、舊同步器不再送");
    await draw(null); const m = drafts.length; await syncEv(4); await step(2000);
    ok(drafts.length === m, "R1-6 離開（理牌畫面拿掉）：sync 也不送"); }
  { // 送排列本身失敗：網路、伺服器錯誤都會隔一下補送目前的排列
    for (const st of ["throw", 500] as const) {
      drafts.length = 0; draftStatus = st; await draw({ session: "5-0", handNo: 5, watchers: 1 }); await rows(A); draftStatus = 200; await step(DRAFT_GAP_MS * 2);
      ok(drafts.length >= 1 && JSON.stringify(drafts.at(-1)!.rows) === JSON.stringify(A), `R1-7 送排列${st === "throw" ? "網路失敗" : "伺服器錯誤"}：恢復後補送目前的排列`);
      await draw(null);
    }
  }

  // ---- R3 觀戰端：沒完成的 sync 需求要留著 ----
  const { useThirteenWatch, arrangingHand } = await import("../components/thirteen/useThirteenWatch");
  type ThWatchView = import("../components/thirteen/useThirteenWatch").ThWatchView;
  type T = { roomId: string; code: string; playerId: string; seat: number; name: string };
  const gotW: { view: ThWatchView | null } = { view: null };
  function WatchHarness(p: { target: T | null }) { const w = useThirteenWatch(p.target, () => {}); useEffect(() => { gotW.view = w.view; }); return null; }
  const T1: T = { roomId: "r1", code: "1234", playerId: "p1", seat: 1, name: "甲" }, T2: T = { ...T1, playerId: "p2", seat: 2, name: "乙" };
  const watchDraw = async (target: T | null) => { await act(async () => { root.render(createElement(WatchHarness, { target })); }); await step(0); };
  const fire = async (m: Map<string, Set<L>>, t: string) => { await act(async () => { for (const f of [...(m.get(t) ?? [])]) f(); }); await step(0); };
  const hasSync = (u?: string) => !!u && u.includes("sync=1");
  const answer429 = (n: number) => { let left = n; const prev = viewAnswer; viewAnswer = (u) => { if (left-- > 0) return new Response(JSON.stringify({ error: "rate_limited", retryAfterMs: 1000 }), { status: 429 }); return prev(u); }; return () => { viewAnswer = prev; }; };
  {
    views.length = 0; await watchDraw(T1);
    ok(views.length === 1 && !hasSync(views[0]), "R3-0 第一次讀（觀戰頻道還沒訂閱）不帶 sync");
    // 觀戰頻道訂閱好 → 帶 sync=1，這一次回 429
    const undo = answer429(1);
    await act(async () => { chan("spx-1")!.sub!("SUBSCRIBED"); }); await step(0);
    ok(hasSync(views.at(-1)), "R3-1 觀戰頻道訂閱好：帶 sync=1");
    const n = views.length; await step(999);
    ok(views.length === n, "R3-1 被 429 擋：等待時間內不再讀");
    await step(1); undo();
    ok(views.length === n + 1 && hasSync(views.at(-1)), "R3-2 sync 請求本身被 429 擋：等待時間到再讀，仍然帶 sync=1");
    await act(async () => { chan("th-1234")!.emit("th_submitted", { seat: 0 }); }); await step(200);
    ok(!hasSync(views.at(-1)), "R3-3 sync 成功之後：一般的重抓不再帶 sync");
    // 一般重抓被 429 擋，等待中回到分頁 → 等待結束那次要帶 sync=1
    const undo2 = answer429(1);
    await act(async () => { chan("th-1234")!.emit("th_submitted", { seat: 2 }); }); await step(200);
    const m = views.length; await fire(docL, "visibilitychange");
    ok(views.length === m, "R3-4 等待中回到分頁：先不讀（還在等）");
    await step(1000); undo2();
    ok(views.length === m + 1 && hasSync(views.at(-1)), "R3-4 等待結束：補讀時帶 sync=1（回到分頁的需求沒丟）");
    // 等待中重連（房間頻道重新訂閱）、網路恢復
    const undo3 = answer429(1);
    await act(async () => { chan("th-1234")!.emit("th_submitted", { seat: 3 }); }); await step(200);
    await act(async () => { chan("th-1234")!.sub!("SUBSCRIBED"); }); await step(0); await fire(winL, "online");
    await step(1000); undo3();
    ok(hasSync(views.at(-1)), "R3-5 等待中重連、網路恢復：等待結束補讀時帶 sync=1");
    // sync 請求在路上時又重連：回來後再帶一次 sync=1
    let release: (() => void) | null = null; const prev = viewAnswer;
    viewAnswer = (u) => new Promise<Response>((r) => { release = () => r(prev(u) as Response); });
    await fire(docL, "visibilitychange"); const k = views.length;
    viewAnswer = prev; await act(async () => { chan("th-1234")!.sub!("SUBSCRIBED"); }); await step(0);
    await act(async () => { release!(); }); await step(0);
    ok(hasSync(views[k - 1]) && views.length === k + 1 && hasSync(views.at(-1)), "R3-6 sync 請求還在路上又重連：回來後馬上再帶一次 sync=1");
    // 離開、換人：舊目標的 sync 需求不能重試
    const undo4 = answer429(1);
    await fire(docL, "visibilitychange");
    const before = views.length; await watchDraw(null); await step(5000);
    ok(views.length === before, "R3-7 等待中離開觀戰：時間到也不再讀舊目標");
    undo4(); await watchDraw(T2); await step(3000);
    ok(views.slice(before).length >= 1 && views.slice(before).every((u) => u.includes("target=p2")), "R3-8 換人看：只讀新目標，沒有替舊目標補讀");
    await watchDraw(null);
  }

  // ---- D13 同意者按送出：觀戰者跟著回到牌桌（老闆 2026-12-06「跟著送出按鍵一起回到牌桌吧」） ----
  {
    const ThReveal = (await import("../components/thirteen/ThReveal")).default;
    const sent = { front: hand13.slice(0, 3), middle: hand13.slice(3, 8), back: hand13.slice(8, 13) };
    const players = (sub: number[]) => [0, 1, 2, 3].map((seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, submitted: sub.includes(seat) }));
    /** target 在座位 1；sub＝已送出的座位；送出的話伺服器的 targetHand 也帶三墩 */
    const vw = (target: string, sub: number[], phase = "arranging") => { const v = okView(target); return { ...v, phase, players: players(sub), targetHand: phase === "arranging" ? { ...v.targetHand, arrangement: sub.includes(1) ? sent : null } : null } as unknown as ThWatchView; };
    ok(arrangingHand(vw("p1", [])) !== null && arrangingHand(vw("p1", [0, 2, 3])) !== null, "D13-1 看的人還沒送出（別家送了也一樣）：留在理牌畫面");
    ok(arrangingHand(vw("p1", [1])) === null, "D13-2 看的人送出（伺服器帶回三墩）：回到牌桌");
    const half = vw("p1", [1]); half.targetHand = { ...half.targetHand!, arrangement: null };
    ok(arrangingHand(half) === null, "D13-3 只知道他送出了（submitted）、三墩還沒到：也回到牌桌");
    ok(arrangingHand(vw("p1", [0, 1, 2, 3], "revealing")) === null && arrangingHand(null) === null, "D13-4 時間到系統代排、開牌：牌桌（跟以前一樣）");
    // 防外洩：已送出、回到牌桌時，牌桌上沒有任何一家的牌面（包括已送出的同意者）
    const desk = renderToStaticMarkup(createElement(ThReveal, { view: vw("p1", [1]), rv: null, now: Date.now(), clockSkew: 0, watch: { seat: 1, onLeave: () => {} }, viewers: {} }));
    const faces = [...desk.matchAll(/src="([^"]+)"/g)].map((m) => m[1]).filter((x) => !/card-back|felt/.test(x));
    ok(desk.includes("card-back") && faces.length === 0 && !hand13.some((c) => desk.includes(`"${c.id}"`)), `D13-5 送出後的牌桌：只有牌背、牌面 0 張，同意者的牌 id 也沒出現（${faces.slice(0, 2).join("、") || "無"}）`);
    ok((desk.match(/data-gp-thinking/g) ?? []).length === 3 && !desk.includes('data-gp-thinking="1"'), "D13-5 牌桌上同意者顯示已送出（沒有思考中），另外三家照舊思考中");
    // 真的掛 useThirteenWatch：理牌中 → 他按送出（公開頻道 th_submitted）→ 多久回到牌桌
    views.length = 0; viewAnswer = (u) => new Response(JSON.stringify(vw(new URL(u, "http://t").searchParams.get("target")!, [])), { status: 200 });
    await watchDraw(T1);
    ok(arrangingHand(gotW.view) !== null, "D13-6 理牌中：觀戰者看到理牌畫面");
    viewAnswer = (u) => new Response(JSON.stringify(vw(new URL(u, "http://t").searchParams.get("target")!, [1])), { status: 200 });
    await act(async () => { chan("th-1234")!.emit("th_submitted", { seat: 1 }); }); const t0 = passed;
    while (arrangingHand(gotW.view) !== null && passed - t0 < 3000) await step(50);
    ok(arrangingHand(gotW.view) === null && passed - t0 <= 1000, `D13-7 同意者按送出：觀戰者 ${passed - t0} ms 回到牌桌（要 1 秒內）`);
    // 換人看：新的人已經送出 → 直接是牌桌，不先閃一下理牌畫面
    const seen: boolean[] = [];
    await watchDraw(null); gotW.view = null;
    await act(async () => { root.render(createElement(WatchHarness, { target: T2 })); }); for (let i = 0; i < 5; i++) { await step(20); seen.push(arrangingHand(gotW.view) !== null); }
    ok(gotW.view !== null && seen.every((x) => !x), "D13-8 換人看到已送出的玩家：直接顯示牌桌");
    await watchDraw(null);
  }
  await act(async () => { root.unmount(); });
}

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
