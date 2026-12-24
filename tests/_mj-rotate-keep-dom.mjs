// 手機轉直拿不卸手機牌桌（轉向實測 2026-12-24：轉直拿時整個手機牌桌卸下、轉回重建，選好的牌被清、擲骰中卡 216ms）：真瀏覽器
//   A 換牌選 2 張 → 轉直拿 2 秒 → 轉回：仍是 2/3、同樣那 2 張；再選 1 張按「換牌」送得出去
//   B 直拿期間：手機牌桌還掛著（同一個元素，沒重建）、蓋著轉向提示、點牌的位置點到的是提示不是牌桌；倒數照走；停在直拿過了期限，伺服器照常往下（時間到自動處理）
//   C 分流不變：電腦 1280×720（滑鼠）、平板橫拿 1180×820、大平板直拿 1024×1366（觸控）照舊固定比例＋手機牌桌；
//     手機一開始就直拿進來照舊是電腦牌桌墊在提示底下
// 跑法（npm test 只收 .ts）：假 Supabase 驗收站（/go 開美國麻將桌，見 ~/.voai-preview-mjrt/.tmp/up.sh）
//   BASE=http://127.0.0.1:4780 [ENG=webkit] node tests/_mj-rotate-keep-dom.mjs
import { chromium, webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:4780", ENG = process.env.ENG ?? "chromium";
const SB = `http://127.0.0.1:${+new URL(BASE).port + 1}/__sql`;
const sql = async (q) => (await (await fetch(SB, { method: "POST", body: q })).json());
const results = [];
const ok = (c, m, d) => results.push(`${c ? "✅" : "❌"} ${m}${c || d === undefined ? "" : `\n   ${JSON.stringify(d)}`}`);
const b = await (ENG === "webkit" ? webkit : chromium).launch();
const phone = (w, h) => b.newContext({ viewport: { width: w, height: h }, hasTouch: true, ...(ENG === "webkit" ? {} : { isMobile: true }) });
const barText = (p) => p.evaluate(() => (document.querySelector("[data-dz-bar]")?.textContent ?? "").replace(/\s+/g, " ").trim());
const selIds = (p) => p.evaluate(() => [...document.querySelectorAll(".dz-ht.hand.sel")].map((e) => e.getAttribute("data-dz-hand")).sort().join(","));

// ── A＋B 換牌選牌中轉直拿 ──
{
  const ctx = await phone(932, 430);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/go`); await p.waitForURL(/mahjong/, { timeout: 30000 });
  const code = new URL(p.url()).hash.replace("#room=", "");
  const picks = [];
  p.on("request", (q) => { if (q.url().includes("/api/mahjong/swap") && /"pick"/.test(q.postData() ?? "")) picks.push(JSON.parse(q.postData()).tileIds ?? []); });
  await p.waitForSelector("[data-dz-cover]", { timeout: 90000 });
  const tiles = p.locator(".dz-ht.hand");
  await tiles.nth(1).click(); await tiles.nth(6).click();
  const sel0 = await selIds(p), bar0 = await barText(p);
  await p.evaluate(() => { const t = document.querySelector("[data-mj-table]"); if (t) t.__keep = 1; });
  const tileAt = await tiles.nth(3).boundingBox();
  await p.setViewportSize({ width: 430, height: 932 });
  await p.waitForTimeout(700);
  const portrait = await p.evaluate(([x, y]) => ({
    kept: document.querySelector("[data-mj-table]")?.__keep === 1,
    hint: getComputedStyle(document.querySelector(".mjm-portrait")).display !== "none",
    hit: document.elementFromPoint(x, y)?.closest(".mjm-portrait") !== null,
    hitBoard: !!document.elementFromPoint(x, y)?.closest("[data-mj-table], .dz-ht, [data-dz-bar]"),
    cd: document.querySelector("[data-dz-bar] [data-cd]")?.textContent ?? null,
  }), [Math.min(420, tileAt.x + tileAt.width / 2), Math.min(920, tileAt.y + tileAt.height / 2)]);
  await p.waitForTimeout(1300);
  const cd2 = await p.evaluate(() => document.querySelector("[data-dz-bar] [data-cd]")?.textContent ?? null);
  ok(portrait.kept && portrait.hint, `B 轉直拿：手機牌桌還是同一個（沒卸下）、蓋著轉向提示（kept=${portrait.kept} hint=${portrait.hint}）`, portrait);
  ok(portrait.hit && !portrait.hitBoard, "B 轉直拿：點原本牌的位置點到的是提示，點不到底下的牌桌", portrait);
  ok(portrait.cd !== null && cd2 !== null && +cd2 < +portrait.cd, `B 直拿期間倒數照走（${portrait.cd}→${cd2}）`, { a: portrait.cd, b: cd2 });
  await p.setViewportSize({ width: 932, height: 430 });
  await p.waitForTimeout(500);
  const sel1 = await selIds(p), bar1 = await barText(p);
  const kept2 = await p.evaluate(() => document.querySelector("[data-mj-table]")?.__keep === 1);
  ok(/2\/3/.test(bar0) && /2\/3/.test(bar1) && sel1 === sel0 && sel0.split(",").length === 2, `A 選 2 張轉直拿再轉回：仍是 2/3、同樣那 2 張（${sel0} → ${sel1}，「${bar1}」）`, { bar0, bar1, sel0, sel1 });
  ok(kept2, "A 轉回橫拿：牌桌沒有重建（同一個元素）");
  await tiles.nth(10).click({ timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(200);
  const bar2 = await barText(p);
  await p.click("[data-dz-cover]", { timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(2000);
  const [row] = await sql(`select game_state g from mj_rooms where code='${code}'`);
  const sent = (picks.at(-1) ?? []).map(String);
  const gone = !/換三張/.test(await barText(p));
  ok(/3\/3/.test(bar2) && sent.length === 3 && sel0.split(",").every((id) => sent.includes(id)) && gone, `A 再選 1 張（${bar2}）按「換牌」：送出 3 張含轉向前選的 2 張（${sent.join(",")}），提示列離開換三張`, { bar2, sent, sel0, gone });
  // 直拿停到期限過：伺服器照常往下（換牌不卡住）
  await p.setViewportSize({ width: 430, height: 932 });
  const phase0 = row.g.swap ? `${row.g.swap.round}-${row.g.swap.phase}-${row.g.swap.takerIdx}` : "done";
  const left = row.g.swap ? Math.max(0, row.g.swap.deadline - Date.now()) : 0;
  await p.waitForTimeout(Math.min(14000, left + 3000));
  const [row2] = await sql(`select game_state g from mj_rooms where code='${code}'`);
  const phase1 = row2.g.swap ? `${row2.g.swap.round}-${row2.g.swap.phase}-${row2.g.swap.takerIdx}` : "done";
  ok(phase1 !== phase0, `B 直拿停過期限：換牌照常往下（${phase0} → ${phase1}）`, { phase0, phase1 });
  await p.setViewportSize({ width: 932, height: 430 });
  await p.waitForTimeout(800);
  const back = await p.evaluate(() => {
    const iv = (e) => { const x = e.getBoundingClientRect(); return x.width > 0 && x.top >= 0 && x.bottom <= innerHeight && x.left >= 0 && x.right <= innerWidth; };
    const live = document.querySelector("[data-dz-live]")?.getAttribute("data-dz-live");
    const hand = live && live !== "done" ? [...document.querySelectorAll(".dz-ht.hand")] : [...document.querySelectorAll("[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div")];
    return { live, n: hand.length, inView: hand.filter(iv).length };
  });
  ok(back.n > 0 && back.inView === back.n, `B 轉回橫拿：手牌全在畫面內（${back.inView}/${back.n}，${back.live}）`, back);
  await ctx.close();
}

// ── C 分流不變 ──
async function route(name, opts, expectFr, expectMobile) {
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/go`); await p.waitForURL(/mahjong/, { timeout: 30000 });
  await p.waitForSelector("[data-mj-table]", { timeout: 60000 });
  await p.waitForTimeout(800);
  const s = await p.evaluate(() => ({
    fr: !!document.documentElement.style.zoom && document.documentElement.style.zoom !== "1",
    mobile: !!document.querySelector(".mjm-action"),
    hint: getComputedStyle(document.querySelector(".mjm-portrait")).display !== "none",
  }));
  ok(s.fr === expectFr && s.mobile === expectMobile, `C ${name}：固定比例 ${s.fr}、手機牌桌 ${s.mobile}、轉向提示 ${s.hint}`, s);
  await ctx.close();
  return s;
}
const desk = ENG === "webkit" ? {} : { isMobile: false };
await route("電腦 1280×720（滑鼠）", { viewport: { width: 1280, height: 720 }, ...desk }, true, true);
await route("平板橫拿 1180×820（觸控）", { viewport: { width: 1180, height: 820 }, hasTouch: true, ...(ENG === "webkit" ? {} : { isMobile: true }) }, true, true);
await route("大平板直拿 1024×1366（觸控）", { viewport: { width: 1024, height: 1366 }, hasTouch: true, ...(ENG === "webkit" ? {} : { isMobile: true }) }, true, true);
await route("手機一開始就直拿 430×932", { viewport: { width: 430, height: 932 }, hasTouch: true, ...(ENG === "webkit" ? {} : { isMobile: true }) }, false, false);

await b.close();
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`[${ENG} ${BASE}]`);
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
