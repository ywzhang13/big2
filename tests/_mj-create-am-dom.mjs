// 麻將開房「美國麻將」開關（決策 334 第二批，小宜〈麻將-美國麻將-介面文字稿-2026-12-24〉§3 不加說明的備案）：真瀏覽器
//   C1 預設：直接按「建立房間」，送出的建房請求 americanMahjong＝false（骰規 false、嚦咕嚦咕 true 照舊）
//   C2 按「美國麻將」→ 亮起（aria-pressed）→ 建房請求 americanMahjong＝true；再按一次關掉 → false
//   C3 844×390、667×375：骰規｜美國麻將｜嚦咕嚦咕三顆同一列、順序對、每顆字不換行不截（scrollWidth ≤ clientWidth、字只有一行）
//   C4 面板高度和改前一樣（BEFORE＝改前版本的站；沒給就只量現在）；「返回」在畫面內
//   C5 畫面上沒有「開局四家互換」這類說明字
// 跑法（npm test 只收 .ts，這支要開瀏覽器所以另外跑）：
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=stub npx next dev -p 4721
//   BASE=http://localhost:4721 [BEFORE=http://localhost:4722] [SHOT=檔名] node tests/_mj-create-am-dom.mjs
//   登入用假 session（localStorage）＋攔 Supabase 的 /auth/v1/user；建房請求攔下來看 body，回 500 不真的建房
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:4721", BEFORE = process.env.BEFORE ?? "";
const SIZES = [[844, 390], [667, 375]];
const results = [];
const ok = (c, m) => results.push(`${c ? "✅" : "❌"} ${m}`);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const id = "c5707922-f6f0-4c10-9c87-3532fdbf6b72", exp = Math.floor(Date.now() / 1000) + 86400;
const um = { name: "老闆", full_name: "老闆" };
const user = { id, aud: "authenticated", role: "authenticated", app_metadata: { provider: "line", providers: ["line"] }, user_metadata: um, identities: [{ provider: "line" }] };
const sess = { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: id, exp, role: "authenticated", user_metadata: um, app_metadata: user.app_metadata })}.c2ln`, refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: exp, user };

const b = await chromium.launch();
async function open(base, w, h) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
  await ctx.route("http://127.0.0.1:9/**", (r) => r.request().url().includes("/auth/v1/user")
    ? r.fulfill({ contentType: "application/json", body: JSON.stringify(user) }) : r.fulfill({ contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/lobby/rooms**", (r) => r.fulfill({ contentType: "application/json", body: '{"rooms":[]}' }));
  const bodies = [];
  await ctx.route("**/api/mahjong/create", (r) => { bodies.push(JSON.parse(r.request().postData() ?? "{}")); return r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"test"}' }); });
  await ctx.addInitScript(([s]) => { localStorage.setItem("sb-127-auth-token", s); localStorage.game_name = "老闆"; }, [JSON.stringify(sess)]);
  const p = await ctx.newPage();
  await p.goto(base + "/mahjong");
  await p.getByRole("button", { name: "建立房間" }).first().click({ timeout: 60000 });
  await p.waitForSelector("[data-gl-pn]", { timeout: 30000 }); await p.waitForTimeout(500);
  return { ctx, p, bodies };
}
const measure = (p) => p.evaluate(() => {
  const R = (e) => e.getBoundingClientRect();
  const btns = [...document.querySelectorAll(".dz-toggles > .gl-opt")].map((e) => {
    const rg = document.createRange(); rg.selectNodeContents(e);
    const lines = new Set([...rg.getClientRects()].map((r) => Math.round(r.top))).size;
    return { t: e.textContent, top: +R(e).top.toFixed(1), w: +R(e).width.toFixed(1), sw: e.scrollWidth, cw: e.clientWidth, lines };
  });
  const pn = R(document.querySelector("[data-gl-pn]")), back = R([...document.querySelectorAll("button")].find((e) => e.textContent === "返回"));
  return { btns, pn: { top: +pn.top.toFixed(1), h: +pn.height.toFixed(1) }, backBottom: +back.bottom.toFixed(1), vh: innerHeight, text: document.body.innerText };
});

for (const [w, h] of SIZES) {
  const tag = `${w}×${h}`;
  const { ctx, p, bodies } = await open(BASE, w, h);
  const m = await measure(p);
  const names = m.btns.map((x) => x.t);
  ok(names.join("｜") === "骰規｜美國麻將｜嚦咕嚦咕" && new Set(m.btns.map((x) => x.top)).size === 1 && m.btns.every((x) => x.sw <= x.cw && x.lines === 1),
    `C3 ${tag}：三顆同一列、順序 骰規｜美國麻將｜嚦咕嚦咕、字不換行不截 ${JSON.stringify(m.btns.map((x) => [x.t, x.w, `${x.sw}/${x.cw}`, x.lines]))}`);
  ok(!/開局四家|互換|換三張|換 3 張/.test(m.text), `C5 ${tag}：畫面上沒有「開局四家互換」這類說明字`);
  let before = null;
  if (BEFORE) { const o = await open(BEFORE, w, h); before = await measure(o.p); await o.ctx.close(); }
  ok(m.backBottom <= m.vh && (!before || (Math.abs(before.pn.h - m.pn.h) < 0.5 && Math.abs(before.pn.top - m.pn.top) < 0.5)),
    `C4 ${tag}：面板 上緣 ${m.pn.top}、高 ${m.pn.h}${before ? `（改前 上緣 ${before.pn.top}、高 ${before.pn.h}，改前 ${before.btns.length} 顆）` : ""}；「返回」底 ${m.backBottom}／畫面高 ${m.vh}`);
  // 建房請求
  const go = p.locator('[data-gl-go="create"]'), am = p.locator('[data-gl-tgl="americanMahjong"]');
  const has = (await am.count()) === 1; // 沒有這顆（反證：拿改前版本跑）就只送預設那一次，下面照樣判紅
  const press = async () => (has ? (await am.click(), await am.getAttribute("aria-pressed")) : null);
  await go.click(); await p.waitForTimeout(600);
  const pressed0 = has ? await am.getAttribute("aria-pressed") : null;
  const pressed1 = await press();
  if (has) { await go.click(); await p.waitForTimeout(600); }
  const pressed2 = await press();
  if (has) { await go.click(); await p.waitForTimeout(600); }
  const pick = (x) => x && { diceRule: x.diceRule, americanMahjong: x.americanMahjong, liguLigu: x.liguLigu };
  ok(bodies.length === 3 && bodies[0].americanMahjong === false && bodies[0].diceRule === false && bodies[0].liguLigu === true && pressed0 === "false",
    `C1 ${tag}：預設美國麻將關，建房請求 ${JSON.stringify(pick(bodies[0]))}`);
  ok(pressed1 === "true" && bodies[1]?.americanMahjong === true && pressed2 === "false" && bodies[2]?.americanMahjong === false,
    `C2 ${tag}：按下美國麻將（aria-pressed ${pressed1}）→ ${JSON.stringify(pick(bodies[1]))}；再按一次關（${pressed2}）→ ${JSON.stringify(pick(bodies[2]))}`);
  if (process.env.SHOT && w === 844 && has) { await am.click(); await p.waitForTimeout(200); await p.screenshot({ path: process.env.SHOT }); }
  await ctx.close();
}
await b.close();

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
if (failed) process.exit(1);
