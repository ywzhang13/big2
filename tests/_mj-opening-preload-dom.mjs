// 麻將開局素材先載（決策 334 收尾）：真瀏覽器（內建 chromium）＋本機假 Supabase 驗收站
//   L1 進麻將大廳：先載清單裡每個圖、音效都被請求一次且只一次
//   L2 不擋大廳：先載的請求都在頁面 load 之後才開始；「建立房間」可以按的時間點不晚於 load（先載不在它前面）
//   W1 大廳 →「建立房間」→ 等人畫面（同一頁）：沒有再請求第二次
//   W2 從邀請連結直接進等人畫面（新分頁）：一樣每個請求一次且只一次
//   F1 先載的檔全部 404：大廳照常可以操作，牌局照常開、下一局開局動畫照常播完（擲骰、抓牌、補花、理牌），手牌＝伺服器、頁面沒有錯誤；只是那些聲音、圖出不來
// 跑法（npm test 只收 .ts，這支要開瀏覽器）：用 next build 後的本機站（假 Supabase 4731、Next 4732、入口＋電腦 4730；見 ~/.voai-preview-mjor/.tmp/up.sh）
//   BASE=http://127.0.0.1:4730 SB=http://127.0.0.1:4731 node tests/_mj-opening-preload-dom.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:4730", SB = process.env.SB ?? "http://127.0.0.1:4731";
const LIST = [
  "/mahjong-fx/s/mjo-dice-roll.v1.mp3", "/mahjong-fx/s/mjo-die-land.v1.mp3", "/mahjong-fx/s/mjo-dice-clash.v1.mp3",
  "/tiles/thirteen/sfx/th-sfx-score-a.v1.mp3", "/tiles/pickred/sfx/pr-sfx-coin20-b.v1.mp3", "/mahjong-fx/s/tile.mp3", "/mahjong-fx/s/turn-remind.mp3",
  "/mahjong-fx/opening/mjo-burst.v1.webp", "/mahjong-fx/opening/mjo-dust.v1.webp", "/mahjong-fx/opening/mjo-x2-gold.v2.webp",
];
const results = [];
const ok = (c, m) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sql = async (q) => (await (await fetch(`${SB}/__sql`, { method: "POST", body: q })).json());
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const BOSS = { id: "c5707922-f6f0-4c10-9c87-3532fdbf6b72", name: "老闆" };
const exp = Math.floor(Date.now() / 1000) + 86400, um = { name: BOSS.name };
const sess = { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: BOSS.id, exp, role: "authenticated", user_metadata: um })}.c2ln`, refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: exp,
  user: { id: BOSS.id, aud: "authenticated", app_metadata: {}, user_metadata: um } };
const KEY = `sb-${new URL(BASE).hostname.split(".")[0]}-auth-token`;

const b = await chromium.launch();
async function ctxOf({ fail = false } = {}) {
  const ctx = await b.newContext({ viewport: { width: +(process.env.VW ?? 844), height: +(process.env.VH ?? 390) }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, s]) => { localStorage.setItem(k, s); localStorage.game_name = "老闆"; sessionStorage.game_name = "老闆"; }, [KEY, JSON.stringify(sess)]);
  const hits = Object.fromEntries(LIST.map((u) => [u, 0]));
  ctx.on("request", (r) => { const p = new URL(r.url()).pathname; if (p in hits) hits[p]++; });
  if (fail) await ctx.route((u) => LIST.includes(u.pathname), (r) => r.fulfill({ status: 404, body: "" }));
  return { ctx, hits };
}
const counts = (hits) => JSON.stringify(Object.fromEntries(Object.entries(hits).map(([u, n]) => [u.split("/").pop(), n])));
const once = (hits) => Object.values(hits).every((n) => n === 1);

// ── L 大廳 ──
const { ctx, hits } = await ctxOf();
const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
await p.goto(BASE + "/mahjong");
const btn = p.locator('[data-mj-lobby="home"]').getByRole("button", { name: "建立房間" });
await btn.waitFor({ timeout: 30000 });
await p.waitForTimeout(3000);
ok(once(hits), `L1 進麻將大廳：先載清單 ${LIST.length} 個檔各請求一次 ${counts(hits)}`);
const t = await p.evaluate((list) => {
  const nav = performance.getEntriesByType("navigation")[0];
  const res = performance.getEntriesByType("resource").filter((e) => list.includes(new URL(e.name).pathname));
  return { load: nav.loadEventEnd, first: Math.min(...res.map((e) => e.startTime)), n: res.length };
}, LIST);
ok(t.n === LIST.length && t.first >= t.load - 1, `L2 先載在頁面 load 之後才開始：load ${t.load.toFixed(0)}ms，先載最早 ${t.first.toFixed(0)}ms`);
// 先載的檔故意晚 4 秒才回：大廳照樣馬上能用（一直按「建立房間」到進開房畫面，時間和先載正常的對照組差不多，而且先載都還沒回來）
async function firstUse(slow) {
  const { ctx: cs } = await ctxOf();
  if (slow) await cs.route((u) => LIST.includes(u.pathname), async (r) => { await new Promise((z) => setTimeout(z, 4000)); await r.fallback(); });
  const ps = await cs.newPage();
  const t0 = Date.now();
  await ps.goto(BASE + "/mahjong");
  const bs = ps.locator('[data-mj-lobby="home"]').getByRole("button", { name: "建立房間" });
  await bs.waitFor({ timeout: 30000 });
  const go = ps.locator('[data-gl-go="create"]');
  for (let i = 0; i < 100 && !(await go.isVisible()); i++) { await bs.click({ timeout: 300 }).catch(() => {}); await ps.waitForTimeout(100); }
  const ms = Date.now() - t0, opened = await go.isVisible();
  const done = await ps.evaluate((list) => performance.getEntriesByType("resource").filter((e) => list.includes(new URL(e.name).pathname)).length, LIST);
  await cs.close();
  return { ms, opened, done };
}
{
  const base = await firstUse(false), slow = await firstUse(true);
  ok(base.opened && slow.opened && slow.ms < 4000 && slow.done === 0 && slow.ms - base.ms < 800,
    `L2 先載很慢（每個檔晚 4 秒回）：從開頁到按「建立房間」進開房畫面 ${slow.ms}ms（先載正常 ${base.ms}ms），這時先載完成 ${slow.done} 個（大廳沒在等它）`);
}

// ── W1 同一頁進等人畫面 ──
await btn.click();
await p.locator('[data-gl-go="create"]').click();
await p.locator('[data-gl="wait"]').waitFor({ timeout: 30000 });
await p.waitForTimeout(2500);
const code = new URL(p.url()).hash.replace("#room=", "");
ok(once(hits) && /^\d{4}$/.test(code), `W1 大廳 → 建立房間 → 等人畫面（房號 ${code}）：沒有再請求 ${counts(hits)}`);

// ── W2 邀請連結直接進等人畫面 ──
{
  const { ctx: c2, hits: h2 } = await ctxOf();
  const p2 = await c2.newPage();
  await p2.goto(`${BASE}/mahjong#room=${code}`);
  await p2.locator('[data-gl="wait"]').waitFor({ timeout: 30000 });
  await p2.waitForTimeout(3000);
  ok(once(h2), `W2 從邀請連結直接進等人畫面：各請求一次 ${counts(h2)}`);
  await c2.close();
}
await ctx.close();

// ── F 先載全部 404 ──
{
  const { ctx: c3, hits: h3 } = await ctxOf({ fail: process.env.F404 !== "0" }); // F404=0：對照組（不攔）
  const p3 = await c3.newPage(); const e3 = []; p3.on("pageerror", (e) => e3.push(String(e).slice(0, 160)));
  await p3.goto(BASE + "/mahjong");
  await p3.locator('[data-mj-lobby="home"]').getByRole("button", { name: "建立房間" }).waitFor({ timeout: 30000 });
  ok(Object.values(h3).every((n) => n >= 1), `F1 先載全部 404：大廳照常出現、可以按「建立房間」（先載照樣發出 ${Object.values(h3).reduce((a, n) => a + n, 0)} 個請求，都回 404）`);
  await p3.goto(BASE + "/go"); await p3.waitForURL(/mahjong#room=/, { timeout: 30000 });
  const gc = new URL(p3.url()).hash.replace("#room=", "");
  await p3.waitForTimeout(3000);
  await p3.evaluate(() => { window.__ph = []; const f = () => { const ph = document.querySelector("[data-mj-opening]")?.getAttribute("data-mj-opening") ?? "-"; if (window.__ph.at(-1) !== ph) window.__ph.push(ph); requestAnimationFrame(f); }; requestAnimationFrame(f);
    window.__dbg = []; const f2 = () => { const e = document.querySelector("[data-mj-opening]"); const k = e ? `${e.getAttribute("data-mj-opening")}|${e.className}|${e.getAttribute("data-dk")}|${!!document.querySelector(".dz-dice, [data-dz-dice], canvas")}` : "-"; if (window.__dbg.at(-1)?.[1] !== k) window.__dbg.push([Math.round(performance.now()), k]); requestAnimationFrame(f2); }; requestAnimationFrame(f2); });
  // 第一局等換三張結束（電腦會選、會拿；老闆時間到隨機），再截短牌牆流局，進下一局看開局動畫
  for (let i = 0; i < 120; i++) { const g0 = (await sql(`select game_state g from mj_rooms where code='${gc}'`))[0].g; if (!g0.swap && g0.status === "playing") break; await p3.waitForTimeout(1000); }
  const { execSync } = await import("node:child_process");
  execSync(`node ${process.env.SHORT ?? `${process.env.HOME}/.voai-preview-mjor/.tmp/short.mjs`} ${gc}`, { stdio: "ignore" });
  await p3.evaluate(() => { window.__ph = []; window.__dbg = []; }); // 只看下一局（第一局的開局動畫在頁面一打開時就播了）
  let ph = [], g = null;
  for (let i = 0; i < 400; i++) {
    await p3.waitForTimeout(150);
    const nx = p3.getByRole("button", { name: /下一局|準備|繼續/ }); if (await nx.count()) await nx.first().click().catch(() => {});
    const out = p3.getByRole("button", { name: /^(過|不搶)$/ }); if (await out.count()) await out.first().click().catch(() => {});
    const drawn = p3.locator("[data-mj-myhand] .drawn > div"); if (await drawn.count()) await drawn.first().click({ timeout: 500 }).catch(() => {});
    const dis = p3.getByRole("button", { name: /打出/ }); if (await dis.count()) await dis.first().click({ timeout: 500 }).catch(() => {});
    ph = await p3.evaluate(() => window.__ph);
    if (ph.includes("dice") && ph.includes("open") && (await p3.evaluate(() => !document.querySelector("[data-mj-opening]")))) break;
  }
  await p3.waitForTimeout(800);
  if (process.env.DBG) console.log("DBG", JSON.stringify(await p3.evaluate(() => window.__dbg.slice(0, 6))), "paceUntil", (await sql(`select game_state g from mj_rooms where code='${gc}'`))[0].g.paceUntil, "now", Date.now(), "perfNow", await p3.evaluate(() => Math.round(performance.now())));
  g = (await sql(`select game_state g from mj_rooms where code='${gc}'`))[0].g;
  const me = g.players.findIndex((x) => x.name === "老闆");
  const shown = await p3.evaluate(() => document.querySelectorAll("[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div").length);
  const srvN = g.players[me].hand.filter((x) => x.suit !== "f").length;
  const four = ["dice", "deal", "flower", "open"].every((k) => ph.includes(k));
  ok(four && shown === srvN && e3.length === 0, `F1 牌局照常開：下一局開局動畫 ${ph.filter((x) => x !== "-").join("→")}；播完手牌 ${shown}＝伺服器 ${srvN}；頁面錯誤 ${e3.length}${e3.length ? " " + e3.join(" | ") : ""}`);
  await c3.close();
}
ok(errs.length === 0, `頁面沒有錯誤${errs.length ? "：" + errs.join(" | ") : ""}`);
await b.close();

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
