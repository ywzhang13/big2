// 換三張疊層跟著版面（正式站 2026-12-24 老闆 iPhone：換牌時手牌整排不見、沒有倒數和提示）：真瀏覽器
//   原因：疊層照 useSwapAnchors 量到的位置重畫手牌、動作列，牌桌本身的手牌和動作列被 swap.css 藏起來；位置只在手牌、張數變或 resize 才量，
//   量的那一刻版面不對（之後又沒 resize）→ 手牌、倒數、提示畫到錯的地方或畫面外，玩家什麼都看不到
//   A 跟上：選牌中把牌桌的手牌列、動作列往上移 120px（不觸發 resize）→ 1 秒內疊層手牌、提示列跟到新位置
//   B 量不到（看板 display: none）→ 牌桌本身的手牌、動作列不藏（看得到）；提示、倒數在畫面內；點牌桌手牌選 3 張、按「換牌」送得出去
//   C 落在畫面外（手牌往下推出畫面）→ 牌桌本身的手牌不藏
// 跑法（npm test 只收 .ts，這支要開瀏覽器另外跑）：假 Supabase 驗收站（/go 開美國麻將桌直接進換牌，見 ~/.voai-preview-mjsh/.tmp/up.sh）
//   BASE=http://127.0.0.1:4750 [ENG=webkit] [W=932 H=430] node tests/_mj-swap-anchor-dom.mjs
import { chromium, webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:4750", ENG = process.env.ENG ?? "chromium";
const W = +(process.env.W ?? 932), H = +(process.env.H ?? 430);
const results = [];
const ok = (c, m, d) => results.push(`${c ? "✅" : "❌"} ${m}${c || d === undefined ? "" : `\n   ${JSON.stringify(d)}`}`);
const b = await (ENG === "webkit" ? webkit : chromium).launch();

async function table() {
  const ctx = await b.newContext({ viewport: { width: W, height: H }, hasTouch: true, ...(ENG === "webkit" ? {} : { isMobile: true }) });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/go`); await p.waitForURL(/mahjong/, { timeout: 30000 });
  await p.waitForSelector("[data-dz-live=pick] [data-dz-cover], [data-dz-cover]", { timeout: 90000 });
  return { p, ctx };
}
const look = (p) => p.evaluate(() => {
  const r = (e) => { if (!e) return null; const x = e.getBoundingClientRect(); return { l: Math.round(x.left), t: Math.round(x.top), w: Math.round(x.width), h: Math.round(x.height) }; };
  const board = [...document.querySelectorAll("[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div")];
  const ov = [...document.querySelectorAll(".dz-ht.hand")];
  const inView = (x) => !!x && x.w > 0 && x.t >= 0 && x.t + x.h <= innerHeight && x.l >= 0 && x.l + x.w <= innerWidth;
  const bar = r(document.querySelector("[data-dz-bar]"));
  return {
    raw: document.querySelector("[data-dz-raw]") !== null,
    board0: r(board[0]), ov0: r(ov[0]), ovN: ov.length, boardN: board.length,
    boardVis: board.length > 0 && board.every((e) => getComputedStyle(e).visibility === "visible"),
    boardInView: board.filter((e) => inView(r(e))).length,
    action: r(document.querySelector(".mjm-action")), actionVis: [...document.querySelectorAll(".mjm-action > *")].every((e) => getComputedStyle(e).visibility === "visible"),
    bar, barInView: inView(bar), barText: (document.querySelector("[data-dz-bar]")?.textContent ?? "").replace(/\s+/g, " ").trim(),
    cd: document.querySelector("[data-dz-bar] [data-cd]") !== null,
  };
});

// ── A 量完版面才移動：疊層要跟上 ──
{
  const { p, ctx } = await table();
  const before = await look(p);
  await p.addStyleTag({ content: "[data-mj-myhand], .mjm-action { translate: 0 -120px; }" });
  await p.waitForTimeout(1000);
  const after = await look(p);
  ok(before.ov0 && before.board0 && Math.abs(before.ov0.t - before.board0.t) <= 2, `A 移動前：疊層手牌和牌桌手牌同一列（${before.ov0?.t}／${before.board0?.t}）`, before);
  ok(!!after.ov0 && Math.abs(after.ov0.t - after.board0.t) <= 2 && after.board0.t < before.board0.t - 100, `A 手牌列上移 120px：1 秒內疊層手牌跟到新位置（牌桌 ${before.board0?.t}→${after.board0?.t}，疊層 ${before.ov0?.t}→${after.ov0?.t}）`, after);
  ok(!!after.bar && Math.abs(after.bar.t - after.action.t) <= 2, `A 提示列跟著動作列（動作列 ${before.action?.t}→${after.action?.t}，提示列 ${before.bar?.t}→${after.bar?.t}）`, after);
  ok(!after.raw && after.ovN === after.boardN, `A 量得到、在畫面內：照常由疊層畫手牌（${after.ovN} 張）`, after);
  await ctx.close();
}

// ── B 量不到：不藏牌桌本身的手牌和動作列，點牌桌手牌也能選牌、換牌 ──
{
  const { p, ctx } = await table();
  await p.addStyleTag({ content: ".mj-cb { display: none !important; }" });
  await p.waitForTimeout(1000);
  const s = await look(p);
  ok(s.raw && s.boardVis && s.boardInView === s.boardN && s.boardN >= 16, `B 量不到看板：牌桌本身的手牌沒被藏（${s.boardInView}/${s.boardN} 張看得到）`, s);
  ok(s.actionVis, "B 牌桌本身的動作列沒被藏", s);
  ok(s.barInView && s.cd && /換三張/.test(s.barText), `B 提示、倒數在畫面內：「${s.barText}」`, s);
  ok(s.ovN === 0, "B 疊層不重畫手牌（不會疊兩排）", s);
  const tiles = await p.$$("[data-mj-myhand] .main > div");
  for (const i of [0, 1, 2]) await tiles[i]?.click({ timeout: 2000 }).catch(() => {}); // 改前：牌桌手牌被藏、點不到（記 ❌ 不當掉）
  await p.waitForTimeout(300);
  const s2 = await look(p);
  ok(/3\/3/.test(s2.barText), `B 點牌桌手牌選 3 張：提示列「${s2.barText}」`, s2);
  await p.click("[data-dz-cover]", { timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(2500);
  const s3 = await look(p);
  ok(!/換三張/.test(s3.barText), `B 按「換牌」送出：提示列變成「${s3.barText}」`, s3);
  await ctx.close();
}

// ── C 落在畫面外：不藏牌桌本身的手牌 ──
{
  const { p, ctx } = await table();
  await p.addStyleTag({ content: "[data-mj-myhand] .main { translate: 0 400px; }" });
  await p.waitForTimeout(1000);
  const s = await look(p);
  ok(s.raw && s.boardVis, `C 手牌量到畫面外：改成不藏牌桌本身的手牌（raw=${s.raw}）`, s);
  ok(s.barInView, `C 提示、倒數仍在畫面內：「${s.barText}」`, s);
  await ctx.close();
}

await b.close();
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`[${ENG} ${W}×${H} ${BASE}]`);
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
