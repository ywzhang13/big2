// 房卡後台「收益」頁籤畫面（老闆 2026-12-08；components/roomCard/RevenueTab；API 老柯 49b97aa）：
//   V 畫面：四個期間鈕照順序；預設今天；兩格數字（加卡＋金額，單價固定 1 元；扣卡分麻將、十三支、撿紅點、大老二，加起來＝合計）和 API 回傳一樣；趨勢圖近 30 天；沒有單價欄位、沒有說明小字
//   G 權限：收益頁籤只掛在確認是老闆之後的畫面；API 路由還是 requireOwner；預覽頁正式站 404
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

const { RevenueView, PRICE } = await import("../components/roomCard/RevenueTab");
const { summarize } = await import("../lib/roomCard/revenue");
const { demoRows } = await import("../app/admin/cards/preview/demoRows");
const { previewAllowed } = await import("../app/thirteen/preview/gate");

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
ok(html.includes(`data-rv-topup="${t.topup}"`) && html.includes(`data-rv-money="${t.topup}">$${t.topup.toLocaleString("en-US")}<`) && html.includes(`data-rv-used="${t.used.total}"`) && html.includes(`data-rv-used-mj="${t.used.mahjong}"`) && html.includes(`data-rv-used-th="${t.used.thirteen}"`),
  `V 今天兩格：加卡 ${t.topup}（$${t.topup}）、扣卡 ${t.used.total}（麻將 ${t.used.mahjong}・十三支 ${t.used.thirteen}）和 API 一樣`);
ok(html.includes(`data-rv-used-pr="${t.used.pickred}"`) && t.used.pickred === 0 && /麻將 <em[^>]*>\d+<\/em>・<\/span><span>十三支 <em[^>]*>\d+<\/em>・<\/span><span>撿紅點 <em[^>]*>0<\/em>・<\/span><span>大老二 <em[^>]*>\d+<\/em><\/span><\/small>/.test(html) && html.includes(`data-rv-used-b2="${t.used.big2}"`) && t.used.big2 > 0,
  "V 扣卡分項照順序麻將・十三支・撿紅點・大老二；假資料沒有撿紅點（限時免費）顯示 0");
const al = data.periods.all;
ok(PRICE === 1 && al.topup === 539 && al.used.total === 785 && al.used.mahjong === 420 && al.used.thirteen === 202 && al.used.big2 === 163, `V 假資料「全部」：加卡 ${al.topup}（＝$${al.topup * PRICE}）、扣卡 ${al.used.total}（麻將 ${al.used.mahjong}・十三支 ${al.used.thirteen}・大老二 ${al.used.big2}）`);
// 四款加起來＝合計：畫面上的數字直接加（假資料、四款都有扣卡的兩天），每天那一列也是
const shown = (h: string) => { const n = (k: string) => Number(new RegExp(`data-rv-used${k}="(\\d+)"`).exec(h)?.[1]); return { parts: [n("-mj"), n("-th"), n("-pr"), n("-b2")], total: n("") }; };
const adds = (s: { parts: number[]; total: number }) => s.parts.reduce((a, b) => a + b, 0) === s.total;
const four = summarize([{ day: "2026-12-07", topup: 0, reclaim: 0, mahjong: 1, thirteen: 2, pickred: 3, big2: 4, charge: 10 }, { day: "2026-12-08", topup: 0, reclaim: 0, mahjong: 11, thirteen: 12, pickred: 13, big2: 14, charge: 50 }], now);
const s4 = shown(renderToStaticMarkup(createElement(RevenueView, { data: four }))), sDemo = shown(html);
ok(adds(sDemo) && JSON.stringify(s4) === JSON.stringify({ parts: [11, 12, 13, 14], total: 50 }), `V 麻將＋十三支＋撿紅點＋大老二＝合計（假資料 ${sDemo.parts.join("＋")}＝${sDemo.total}；四款都有 ${s4.parts.join("＋")}＝${s4.total}）`);
ok([...data.daily, ...four.daily, ...Object.values(data.periods)].every(({ used: u }) => u.mahjong + u.thirteen + u.pickred + u.big2 === u.total), "V 每一天、每個期間四款加起來都＝合計");
const tabSrc = readFileSync(new URL("../components/roomCard/RevenueTab.tsx", import.meta.url), "utf8");
ok(tabSrc.includes("<em>（麻將 {hd.used.mahjong}・十三支 {hd.used.thirteen}・撿紅點 {hd.used.pickred}・大老二 {hd.used.big2}）"), "V 趨勢圖滑過去的當天數字也有四款");
// 後台流水帳：大老二寫中文名、單位是局
const { Row } = await import("../components/roomCard/LedgerAll");
const led = renderToStaticMarkup(createElement(Row, { e: { cursor: "1", kind: "charge", at: now, userId: "u", shortId: "a", name: "老王", avatarUrl: null, cards: -1, balanceAfter: 3, game: "big2", roomCode: "1234", handNo: 2, actor: "system", actorKind: "system" } }));
ok(led.includes("大老二 房 1234 第 2 局"), "V 流水帳的大老二扣卡寫「大老二 房 1234 第 2 局」");
const cells = [...html.matchAll(/<div class="cell \w+"><span>([^<]+)</g)].map((m) => m[1]).join();
ok(cells === "加卡,扣卡", `V 只有兩格：${cells}`);
ok(!/<input|data-rv-price|單價|data-rv-notes|data-rv-use=|<details|<h3/.test(html) && !html.includes("沒記到") && !html.includes("送出去"), "V 沒有單價欄位、說明小字、用卡切換、表格、副標題");
ok(html.includes(`data-rv-chart="${Math.min(30, data.daily.length)}"`) && /<i style="background:#BE9530"><\/i>加卡<\/span><span><i style="background:#3F8DD8"><\/i>扣卡</.test(html), "V 趨勢圖畫近 30 天，圖例只有加卡、扣卡");
const empty = renderToStaticMarkup(createElement(RevenueView, { data: summarize([], now) }));
ok(empty.includes("還沒有資料") && empty.includes('data-rv-topup="0"') && empty.includes('data-rv-money="0">$0<'), "V 一筆都沒有：兩格是 0（$0）、圖顯示「還沒有資料」");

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
