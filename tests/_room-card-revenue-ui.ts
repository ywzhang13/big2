// 房卡後台「收益」頁籤畫面（老闆 2026-12-08；components/roomCard/RevenueTab、revenuePrice；API 老柯 49b97aa）：
//   P 單價：照原樣留住打的字，0～100000、最多 2 位小數才換算；存在瀏覽器，空的就清掉；收到的錢＝加出去的張數 × 單價
//   V 畫面：四個期間鈕照順序；預設今天、三格數字和 API 回傳一樣；沒填單價顯示「請先填單價」；趨勢圖近 30 天；兩句說明
//   G 權限：收益頁籤只掛在確認是老闆之後的畫面；API 路由還是 requireOwner；預覽頁正式站 404
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

const { parsePrice, revenueMoney, fmtMoney, loadPrice, savePrice, priceSaved, PRICE_KEY } = await import("../components/roomCard/revenuePrice");
const { RevenueView } = await import("../components/roomCard/RevenueTab");
const { summarize } = await import("../lib/roomCard/revenue");
const { demoRows } = await import("../app/admin/cards/preview/demoRows");
const { previewAllowed } = await import("../app/thirteen/preview/gate");

// ── P 單價 ──
const good = ["10", " 12.5 ", "0.01", "100000", "1,000"].map((s) => parsePrice(s));
ok(good.every((p) => p.ok) && good.map((p) => (p.ok ? p.price : 0)).join() === "10,12.5,0.01,100000,1000", "P 合法單價：10、12.5、0.01、100000、1,000");
const bad = ["0", "-5", "abc", "1.234", "100001", "1e3", "１０"].map((s) => parsePrice(s));
ok(bad.every((p) => !p.ok && p.reason === "bad"), "P 不合法單價：0、負數、文字、3 位小數、超過 100000、科學記號、全形數字");
ok((() => { const p = parsePrice("  "); return !p.ok && p.reason === "empty"; })(), "P 空白＝沒填");
ok(revenueMoney(37, parsePrice("12.5")) === 462.5 && revenueMoney(3, parsePrice("0.1")) === 0.3 && revenueMoney(5, parsePrice("")) === null, "P 收到的錢＝張數 × 單價（小數不會變 0.30000000000000004）；沒填是 null");
ok(fmtMoney(12345.5) === "$12,345.5" && fmtMoney(0) === "$0", "P 金額格式 $12,345.5");
const mem = new Map<string, string>();
const fake = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
savePrice("15", fake); const a = loadPrice(fake);
savePrice("abc", fake); const b = loadPrice(fake);
savePrice(" ", fake); const c = loadPrice(fake);
ok(a === "15" && b === "abc" && c === "" && !mem.has(PRICE_KEY), "P 單價存在瀏覽器：照打的字存、壞的也存（看得到原因）、空的就清掉");
// 審伯 R1：存不進瀏覽器的三種情況，當頁照樣能輸入、修改、清空，金額跟著變；提示記不住
const failing = (kind: "set" | "remove"): typeof fake => {
  const m = new Map<string, string>([[PRICE_KEY, "10"]]);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { if (kind === "set") throw new Error("QuotaExceededError"); m.set(k, v); },
    removeItem: (k: string) => { if (kind === "remove") throw new Error("SecurityError"); m.delete(k); } };
};
for (const [label, st] of [["儲存不能用", null], ["setItem 拋錯", failing("set")], ["removeItem 拋錯", failing("remove")]] as const) {
  const steps = ["25", "12.5", ""].map((v) => { savePrice(v, st); const r = loadPrice(st); return { v, r, money: revenueMoney(8, parsePrice(r)), saved: priceSaved(st) }; });
  const okSteps = steps.every((x) => x.r === x.v) && steps[0].money === 200 && steps[1].money === 100 && steps[2].money === null;
  // 哪一步存不進去就那一步提示：setItem 拋錯時「清空」走 removeItem 會成功（儲存也真的清掉了）、removeItem 拋錯時只有「清空」失敗
  const want = label === "儲存不能用" ? [false, false, false] : label === "setItem 拋錯" ? [false, false, true] : [true, true, false];
  const hint = steps.every((x, i) => x.saved === want[i]);
  ok(okSteps && hint, `P ${label}：當頁輸入 25→12.5→清空都看得到（金額 ${steps.map((x) => x.money ?? "—").join("→")}），提示記不住（${steps.map((x) => (x.saved ? "記得" : "記不住")).join("→")}）`);
}
{ // 正常的儲存：存成功就直接讀瀏覽器（別的分頁改了也看得到），也不會被之前失敗留下的值蓋住
  const m = new Map<string, string>();
  const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  savePrice("30", st); const first = loadPrice(st) === "30" && m.get(PRICE_KEY) === "30" && priceSaved(st);
  m.set(PRICE_KEY, "40"); // 別的分頁寫進去
  ok(first && loadPrice(st) === "40", "P 正常儲存：存進瀏覽器（重新整理還在）；別的分頁改了這裡讀得到");
}

// ── V 畫面（假資料走真的 summarize，跟 API 一樣） ──
const now = Date.parse("2026-12-08T12:00:00+08:00");
const data = summarize(demoRows(now), now);
const sumAll = data.daily.reduce((t, d) => ({ topup: t.topup + d.topup, used: t.used + d.used.total }), { topup: 0, used: 0 });
ok(sumAll.topup === data.periods.all.topup && sumAll.used === data.periods.all.used.total && data.periods.today.from === "2026-12-08" && data.periods.week.from === "2026-12-07" && data.periods.month.from === "2026-12-01",
  "V 假資料：每天加起來＝全部；今天 12-08、本週從 12-07（週一）、本月從 12-01");
const html = renderToStaticMarkup(createElement(RevenueView, { data }));
const periods = [...html.matchAll(/data-rv-period="(\w+)"[^>]*>([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`).join();
ok(periods === "today:今天,week:本週,month:本月,all:全部" && /class="on" aria-pressed="true"[^>]*data-rv-period="today"/.test(html), `V 期間鈕今天／本週／本月／全部，預設今天（${periods}）`);
const t = data.periods.today;
ok(html.includes(`data-rv-topup="${t.topup}"`) && html.includes(`data-rv-used="${t.used.total}"`) && html.includes(`data-rv-used-mj="${t.used.mahjong}"`) && html.includes(`data-rv-used-th="${t.used.thirteen}"`),
  `V 今天三格：加出去 ${t.topup}、用掉 ${t.used.total}（麻將 ${t.used.mahjong}・十三支 ${t.used.thirteen}）和 API 一樣`);
ok(/data-rv-money="">請先填單價</.test(html), "V 沒填單價：收到的錢顯示「請先填單價」");
ok(html.includes(`data-rv-chart="${Math.min(30, data.daily.length)}"`) && html.includes('data-rv-use="total"') && html.includes('data-rv-use="mahjong"') && html.includes('data-rv-use="thirteen"'), "V 趨勢圖畫近 30 天，用卡可以切合計／麻將／十三支");
ok(html.includes("11-20 11:05～13:40 的扣卡當時沒記到，數字偏少") && html.includes("送出去的房卡也照單價算進金額"), "V 下方兩句說明");
const empty = renderToStaticMarkup(createElement(RevenueView, { data: summarize([], now) }));
ok(empty.includes("還沒有資料") && empty.includes('data-rv-topup="0"'), "V 一筆都沒有：三格是 0、圖顯示「還沒有資料」");

// ── G 權限 ──
const page = readFileSync(new URL("../app/admin/cards/page.tsx", import.meta.url), "utf8");
const deny = page.indexOf('if (access !== "ok") {'), mount = page.indexOf('{tab === "revenue" && authId && <RevenueTab key={authId} />}');
ok(deny > 0 && mount > deny && page.includes('data-rc-tab="revenue">收益</button>'), "G 收益頁籤掛在權限確認之後（沒權限的畫面先 return），key＝帳號 id");
const route = readFileSync(new URL("../app/api/admin/cards/revenue/route.ts", import.meta.url), "utf8");
ok(/const owner = await requireOwner\(request\);\s*if \(owner instanceof Response\) return owner;\s*return ok\(await revenue\(\)\);/.test(route), "G API 還是先過 requireOwner（沒登入 401 在 flow-roomcard-revenue R1 實打）");
const preview = readFileSync(new URL("../app/admin/cards/preview/page.tsx", import.meta.url), "utf8");
ok(/if \(!previewAllowed\(\)\) notFound\(\);/.test(preview) && !previewAllowed({ NODE_ENV: "production" }) && previewAllowed({ NODE_ENV: "production", THIRTEEN_PREVIEW: "1" }), "G 預覽頁和十三支預覽同一個開關：正式站沒設 THIRTEEN_PREVIEW 就 404");
ok(!/getSupabase|mjFetch|getRevenue/.test(preview), "G 預覽頁不連資料庫、不打 API（假資料）");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
