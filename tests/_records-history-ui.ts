// 總大廳歷史紀錄畫面接上大老二（決策 144；components/roomCard/HistoryPage）：真的把 HistoryView 掛起來跑，登入和資料是假的
//   B 大老二頁籤：會去查資料、列出房號、時間、局數、中途解散、自己的輸贏、四家分數；場數、總輸贏是伺服器給的；點開有明細
//   E 真的沒有紀錄才寫「沒有紀錄」；讀取中、讀取失敗都不寫
//   A 全部頁籤混排：大老二也有標籤和局數；各頁籤場數加起來＝全部
//   P 載入更多：帶上一頁的游標，接在後面、不重複不漏；換頁籤時舊回應晚到不會混進來
//   L 局數文字：麻將、十三支、撿紅點照舊
//   W 大老二大廳進來直接在大老二頁籤、頁內換頁；預覽頁正式環境 404、不打 API
import { readFileSync } from "node:fs";
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }
export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }`));

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}

// ── 最小的假 DOM：只夠 React 把元素掛上去，事件直接叫元素上的 onClick ──
const g = globalThis as unknown as Record<string, unknown>;
class FNode {
  nodeType = 1; parentNode: FNode | null = null; childNodes: FNode[] = []; attrs: Record<string, string> = {}; text = ""; ownerDocument: unknown = null;
  namespaceURI = "http://www.w3.org/1999/xhtml"; style: Record<string, unknown> = { setProperty() {} };
  constructor(public nodeName: string) { this.ownerDocument = g.document; }
  get tagName() { return this.nodeName; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.text : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { if (this.nodeType === 3) this.text = v; else { this.childNodes = []; if (v) this.appendChild(textNode(v)); } }
  get nodeValue() { return this.text; }
  set nodeValue(v: string) { this.text = v; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = String(v); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  appendChild(c: FNode) { return this.insertBefore(c, null); }
  insertBefore(c: FNode, ref: FNode | null) { c.parentNode?.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : this.childNodes.length; this.childNodes.splice(i, 0, c); c.parentNode = this; return c; }
  removeChild(c: FNode) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
  addEventListener() {} removeEventListener() {} focus() {}
  all(): FNode[] { return this.childNodes.flatMap((c) => [c, ...c.all()]); }
}
const textNode = (t: string) => { const n = new FNode("#text"); n.nodeType = 3; n.text = t; return n; };
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window = globalThis;
g.HTMLIFrameElement = class {};
g.document = { nodeType: 9, hidden: false, visibilityState: "visible", activeElement: null, addEventListener() {}, removeEventListener() {}, querySelector: () => null,
  createElement: (t: string) => new FNode(t.toUpperCase()), createElementNS: (_: string, t: string) => new FNode(t), createTextNode: textNode };
g.addEventListener = () => {}; g.removeEventListener = () => {};
g.location = { search: "", pathname: "/records" };
g.history = { replaceState() {} };
g.localStorage = { getItem: () => null, setItem() {} };

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { HistoryView, roundsLabel } = await import("../components/roomCard/HistoryPage");
const { DEMO, demoPage } = await import("../app/records/preview/demo");
type Fetch = NonNullable<Parameters<typeof HistoryView>[0]["fetchPage"]>;
type Tab = Parameters<Fetch>[0];
const AUTH = { status: "in" as const, user: { id: "u1", displayName: "老闆", pictureUrl: null, isGuest: true }, signIn: async () => {} };

async function open(initialTab: Tab, fetchPage: Fetch) {
  const box = new FNode("DIV"), root = createRoot(box as unknown as Element);
  const calls: [Tab, string | null][] = [];
  await React.act(async () => { root.render(React.createElement(HistoryView, { auth: AUTH, initialTab, fetchPage: (t, c) => { calls.push([t, c]); return fetchPage(t, c); } })); });
  const find = (attr: string, v?: string) => box.all().filter((n) => attr in n.attrs && (v === undefined || n.attrs[attr] === v));
  const click = async (n: FNode | undefined) => { if (!n) return; const k = Object.keys(n).find((x) => x.startsWith("__reactProps"))!; await React.act(async () => { (n as unknown as Record<string, { onClick: (e: unknown) => void }>)[k].onClick({ stopPropagation() {} }); }); };
  const rows = () => find("data-rc-hist-row").map((n) => n.attrs["data-rc-hist-row"]);
  return { box, calls, find, click, rows, close: () => React.act(async () => { root.unmount(); }) };
}
const demo = (all = DEMO): Fetch => async (t, c) => ({ ok: true, data: demoPage(all, t, c) });
const key = (r: (typeof DEMO)[number]) => `${r.game}-${r.roomCode}`;
const big2 = DEMO.filter((r) => r.game === "big2");

// ---------- B ----------
{
  const one = { ...big2[0], roomCode: "7788", endedAt: "2026-12-14T13:40:00Z", endReason: "completed" as const, totalHands: 4, handsPlayed: 4, myScore: 385 };
  const two = { ...big2[1], id: "x2", roomCode: "9900", endedAt: "2026-12-14T12:05:00Z", endReason: "dissolved" as const, totalHands: 8, handsPlayed: 3, myScore: -60 };
  const v = await open("big2", demo([one, two]));
  eq([v.calls, v.rows()], [[["big2", null]], ["big2-7788", "big2-9900"]], "B1 大老二頁籤會查資料，兩場照時間列出來");
  const t = v.find("data-rc-hist-row").map((n) => n.childNodes.map((c) => c.textContent));
  eq(t[0], ["12/14 21:40大老二房 7788・4 局+385›", "老闆+385小美−120阿明−45金牌小華大哥哥−220"], "B2 打完的一場：時間、遊戲、房號、局數、自己的輸贏、四家分數");
  eq(t[1]?.[0], "12/14 20:05大老二房 9900・8 局・打了 3 局中途解散−60›", "B3 中途解散的一場：標出來、寫打了幾局");
  eq(v.find("data-rc-hist-sum")[0]?.textContent, "場數2總輸贏+325", "B4 場數 2、總輸贏 385−60＝+325");
  eq([v.find("data-rc-hist-empty").length, v.box.textContent.includes("沒有更多了")], [0, true], "B5 有紀錄就不寫「沒有紀錄」");
  await v.click(v.find("data-rc-hist-row")[1]);
  eq(v.find("data-rc-hist-detail", "9900")[0]?.textContent, "房 9900大老二12/14 20:05・8 局・打了 3 局・中途解散×老闆−60小美+240阿明−135金牌小華大哥哥−45", "B6 點開明細：四家名字和分數");
  await v.close();
}
// ---------- E ----------
{
  const v = await open("big2", demo([]));
  eq([v.find("data-rc-hist-empty", "big2")[0]?.textContent, v.find("data-rc-hist-sum")[0]?.textContent], ["沒有紀錄", "場數0總輸贏0"], "E1 真的沒有紀錄：寫「沒有紀錄」");
  await v.close();
  const w = await open("big2", () => new Promise(() => {}));
  eq([w.box.textContent.includes("讀取中…"), w.box.textContent.includes("沒有紀錄")], [true, false], "E2 還在讀：寫讀取中，不寫沒有紀錄");
  await w.close();
  let down = true;
  const x = await open("big2", async (t, c) => (down ? { ok: false, status: 500, error: "server_error" } as Awaited<ReturnType<Fetch>> : demo()(t, c)));
  const before = [x.box.textContent.includes("載入失敗"), x.box.textContent.includes("沒有紀錄")];
  down = false;
  await x.click(x.box.all().find((n) => n.nodeName === "BUTTON" && n.textContent === "再試一次"));
  eq([before, x.rows().length], [[true, false], 20], "E3 讀取失敗：寫載入失敗、可以再試一次，不會說沒有紀錄");
  await x.close();
}
// ---------- A ----------
{
  const v = await open("all", demo());
  const row = v.find("data-rc-hist-row").find((n) => n.attrs["data-rc-hist-row"] === key(big2[0]));
  eq([v.rows(), /大老二房 \d+・4 局/.test(row?.textContent ?? "")], [DEMO.slice(0, 20).map(key), true], "A1 全部頁籤四款混排照時間，大老二有標籤和局數");
  const sum = () => Number(v.find("data-rc-hist-sum")[0]?.textContent.match(/場數(\d+)/)?.[1]), n: number[] = [sum()];
  for (const t of ["mahjong", "thirteen", "pickred", "big2"]) { await v.click(v.find("data-rc-hist-tab", t)[0]); n.push(sum()); }
  eq([n[0], n[4]], [n[1] + n[2] + n[3] + n[4], big2.length], "A2 四個頁籤的場數加起來＝全部");
  await v.close();
}
// ---------- P ----------
{
  const v = await open("big2", demo());
  await v.click(v.find("data-rc-hist-more")[0]);
  eq([v.calls, v.rows(), v.find("data-rc-hist-more").length], [[["big2", null], ["big2", big2[19].id]], big2.map(key), 0], `P1 ${big2.length} 場分兩頁：帶上一頁的游標、不重複不漏，到底就沒有「載入更多」`);
  await v.close();
  let late: () => void = () => {};
  const w = await open("big2", (t, c) => (t === "big2" ? new Promise((r) => { late = () => void demo()(t, c).then(r); }) : demo()(t, c)));
  await w.click(w.find("data-rc-hist-tab", "thirteen")[0]);
  await React.act(async () => { late(); });
  eq(w.rows().every((r) => r.startsWith("thirteen-")) && w.rows().length > 0, true, "P2 換到十三支後，大老二的回應晚到不會混進來");
  await w.close();
}
// ---------- L ----------
{
  const base = { ...big2[0], totalRounds: null, totalHands: 8, handsPlayed: 5 };
  eq([roundsLabel({ ...base, game: "mahjong", totalRounds: 1, totalHands: null, handsPlayed: 6, endReason: "completed" }), ...(["thirteen", "pickred", "big2"] as const).flatMap((game) => [roundsLabel({ ...base, game, endReason: "completed" }), roundsLabel({ ...base, game, endReason: "dissolved" })])],
    ["1 圈・共 6 把", ...Array(3).fill(["8 局", "8 局・打了 5 局"]).flat()], "L 局數文字：麻將照舊，十三支、撿紅點、大老二同一種寫法");
}
// ---------- W ----------
{
  eq([/onRecords=\{\(\) => router\.push\("\/records\?game=big2"\)\}/.test(readFileSync("app/big2/page.tsx", "utf8")), readFileSync("components/roomCard/HistoryPage.tsx", "utf8").includes('=== "big2"')], [true, false], "W1 大老二大廳頁內換頁進大老二頁籤；畫面沒有大老二的特例");
  const { default: Records } = await import("../app/records/page"), { default: Preview } = await import("../app/records/preview/page");
  const tab = async (P: typeof Records, q: Record<string, string>) => (await P({ searchParams: Promise.resolve(q) }) as { props: { initialTab: Tab } }).props.initialTab;
  eq([await tab(Records, { game: "big2" }), await tab(Records, {})], ["big2", "all"], "W2 /records?game=big2 停在大老二；沒帶就是全部");
  const env = process.env as Record<string, string | undefined>;
  env.NODE_ENV = "production"; delete env.THIRTEEN_PREVIEW;
  const off = await tab(Preview, {}).catch((e: { digest?: string }) => String(e.digest));
  env.THIRTEEN_PREVIEW = "1";
  eq([/404/.test(off), await tab(Preview, {})], [true, "big2"], "W3 預覽頁：正式環境 404，開關打開才看得到");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
