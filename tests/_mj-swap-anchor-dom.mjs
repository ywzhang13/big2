// 換三張疊層跟著版面（正式站 2026-12-24 老闆 iPhone：換牌時手牌整排不見、沒有倒數和提示）：真瀏覽器
//   原因：疊層照 useSwapAnchors 量到的位置重畫手牌、動作列，牌桌本身的手牌和動作列被 swap.css 藏起來；位置只在手牌、張數變或 resize 才量，
//   量的那一刻版面不對（之後又沒 resize）→ 手牌、倒數、提示畫到錯的地方或畫面外，玩家什麼都看不到
//   A 跟上：選牌中把牌桌的手牌列、動作列往上移 120px（不觸發 resize）→ 1 秒內疊層手牌、提示列跟到新位置
//   B 量不到（看板 display: none）→ 1 秒內疊層改照畫面大小排：完整手牌、提示、倒數都在畫面內；點手牌選 3 張、按「換牌」送得出去
//   C 落在畫面外（手牌往下推 400px）→ 同 B：完整手牌在畫面內、選 3 張送得出去（驗實際位置和點選結果，不只 visibility）
//   D 輪到我拿牌時節點不見（第一輪拿掉看板、第二輪拿掉動作列）→ 1 秒內畫面內有可點的三家蓋牌、各拿一張；節點恢復後不重複送出
// 跑法（npm test 只收 .ts，這支要開瀏覽器另外跑）：假 Supabase 驗收站（/go 開美國麻將桌直接進換牌，見 ~/.voai-preview-mjsh/.tmp/up.sh）
//   BASE=http://127.0.0.1:4750 [ENG=webkit] [W=932 H=430] node tests/_mj-swap-anchor-dom.mjs
import { chromium, webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:4750", ENG = process.env.ENG ?? "chromium";
const W = +(process.env.W ?? 932), H = +(process.env.H ?? 430);
const results = [];
const ok = (c, m, d) => results.push(`${c ? "✅" : "❌"} ${m}${c || d === undefined ? "" : `\n   ${JSON.stringify(d)}`}`);
const sql = async (q) => (await (await fetch(`${new URL(BASE).protocol}//${new URL(BASE).hostname}:${+new URL(BASE).port + 1}/__sql`, { method: "POST", body: q })).json());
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
  const takes = [...document.querySelectorAll("[data-take]")];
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
    ovInView: ov.filter((e) => inView(r(e))).length, boardHidden: board.every((e) => getComputedStyle(e).visibility === "hidden"),
    takeN: takes.length, takeInView: takes.filter((e) => inView(r(e))).length, takeSeats: [...new Set(takes.map((e) => e.getAttribute("data-take").split("-")[0]))].join(","),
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

// 量不到／畫面外：疊層照畫面大小排，完整手牌在畫面內、點得到，選 3 張按「換牌」送得出去
async function fallbackPick(p, tag, css) {
  await p.addStyleTag({ content: css });
  await p.waitForTimeout(1000);
  const s = await look(p);
  ok(s.raw && s.ovN === s.boardN && s.boardN >= 16 && s.ovInView === s.ovN, `${tag}：1 秒內疊層手牌改排在畫面內（${s.ovInView}/${s.ovN} 張在畫面內，牌桌 ${s.boardN} 張）`, s);
  ok(s.boardHidden, `${tag}：牌桌本身的手牌照樣藏著（不會疊兩排）`, s);
  ok(s.barInView && s.cd && /換三張/.test(s.barText), `${tag}：提示、倒數在畫面內「${s.barText}」`, s);
  const tiles = p.locator(".dz-ht.hand");
  for (const i of [0, 5, 10]) await tiles.nth(i).click({ timeout: 2000 }).catch(() => {}); // 真的點（不 force）：點不到或被擋會逾時，記 ❌ 不當掉
  await p.waitForTimeout(300);
  const s2 = await look(p);
  ok(/3\/3/.test(s2.barText), `${tag}：點畫面上的手牌選 3 張「${s2.barText}」`, s2);
  await p.click("[data-dz-cover]", { timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(2500);
  const s3 = await look(p);
  ok(!/換三張/.test(s3.barText), `${tag}：按「換牌」送出「${s3.barText}」`, s3);
}

// ── B 量不到看板 ──
{
  const { p, ctx } = await table();
  await fallbackPick(p, "B 量不到看板", ".mj-cb { display: none !important; }");
  await ctx.close();
}

// ── C 手牌落在畫面外 ──
{
  const { p, ctx } = await table();
  await fallbackPick(p, "C 手牌下移 400px", "[data-mj-myhand] .main { translate: 0 400px; }");
  await ctx.close();
}

// ── D 輪到我拿牌時節點不見：第一輪拿掉看板、第二輪拿掉動作列 ──
{
  // 最後一家由伺服器自動拿（沒有拿牌畫面）：開到我不是最後一家的桌
  let p, ctx, code;
  for (let i = 0; i < 6; i++) {
    ({ p, ctx } = await table());
    code = new URL(p.url()).hash.replace("#room=", "");
    const [row] = await sql(`select game_state g from mj_rooms where code='${code}'`);
    const me = row.g.players.find((x) => x.name === "老闆");
    if ((me.seat - row.g.dealerSeat + 4) % 4 !== 3) break;
    await ctx.close();
  }
  const takeReq = [];
  p.on("request", (q) => { if (q.url().includes("/api/mahjong/swap") && /"take"/.test(q.postData() ?? "")) takeReq.push(q.postData()); });
  for (const [round, css] of [[1, ".mj-cb { display: none !important; }"], [2, ".mjm-action { display: none !important; }"]]) {
    const tag = `D 第${round}輪拿掉${round === 1 ? "看板" : "動作列"}`;
    // 選 3 張換牌（照常量得到）
    await p.waitForFunction((r) => document.querySelector("[data-dz-round]")?.getAttribute("data-dz-round") === String(r) && !!document.querySelector("[data-dz-cover]"), round, { timeout: 60000 }).catch(() => {});
    const tiles = p.locator(".dz-ht.hand");
    for (const i of [0, 5, 10]) await tiles.nth(i).click({ timeout: 2000 }).catch(() => {});
    await p.click("[data-dz-cover]", { timeout: 2000 }).catch(() => {});
    const el = await p.addStyleTag({ content: css });
    // 等輪到我拿（提示列「拿牌　0/3」）
    const turnAt = await p.waitForFunction(() => /^拿牌/.test((document.querySelector("[data-dz-bar]")?.textContent ?? "").trim()), null, { timeout: 60000 }).then(() => Date.now(), () => 0);
    await p.waitForTimeout(300);
    const s = await look(p);
    ok(turnAt > 0 && s.raw && s.takeN >= 3 && s.takeInView === s.takeN && s.takeSeats.split(",").length === 3, `${tag}：輪到我拿 1 秒內畫面內有三家可點的蓋牌（${s.takeInView}/${s.takeN} 格，座位 ${s.takeSeats}）`, s);
    ok(s.barInView && /拿牌/.test(s.barText), `${tag}：提示列在畫面內「${s.barText}」`, s);
    const before = takeReq.length;
    for (let k = 0; k < 3; k++) {
      await p.locator("[data-take]").first().click({ timeout: 2000 }).catch(() => {});
      await p.waitForTimeout(500);
    }
    await p.waitForTimeout(800);
    const [row] = await sql(`select game_state g from mj_rooms where code='${code}'`);
    const g = row.g, me = g.players.find((x) => x.name === "老闆");
    const took = g.swap ? g.swap.takenFrom[me.seat] : null;
    ok(takeReq.length - before === 3 && (took === null || took.length === 3), `${tag}：從其餘三家各拿一張（送出 ${takeReq.length - before} 次，伺服器記 ${took ? took.join(",") : "已換完"}）`, { took, sent: takeReq.slice(before) });
    // 節點恢復：不重複送出
    await el.evaluate((n) => n.remove());
    await p.waitForTimeout(1500);
    ok(takeReq.length - before === 3, `${tag}：節點恢復後不重複送出（共 ${takeReq.length - before} 次）`);
    // 莊家是我：選「再換一次」進第二輪
    if (round === 1) {
      await p.waitForFunction(() => !!document.querySelector("[data-dz-decide]") || document.querySelector("[data-dz-round]")?.getAttribute("data-dz-round") === "2", null, { timeout: 60000 }).catch(() => {});
      await p.getByRole("button", { name: /再換一次/ }).first().click({ timeout: 1500 }).catch(() => {});
    }
  }
  await ctx.close();
}

await b.close();
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`[${ENG} ${W}×${H} ${BASE}]`);
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
