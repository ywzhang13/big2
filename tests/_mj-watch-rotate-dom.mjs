// 麻將觀戰頁轉直拿不卸手機牌桌（同打牌頁 68018e9）：真瀏覽器
//   A 開局動畫中轉直拿 2 秒再轉回：開局動畫還是同一個（沒重掛、沒重播）
//   B 換牌中轉直拿 2 秒再轉回：觀戰牌桌同一個元素、看的還是同一家、換牌進度和倒數接得上
//   C 直拿期間：蓋著轉向提示、點牌的位置點到的是提示不是牌桌；轉回橫拿點牌不會送出任何操作（觀戰不能操作）
//   D 轉向不多拿即時連線的票、不重新申請觀戰
//   E 分流不變：電腦 1280×720、平板橫拿 1180×820、大平板直拿 1024×1366 照舊固定比例＋手機牌桌；手機一開始就直拿照舊電腦牌桌、不蓋提示
// 跑法（npm test 只收 .ts）：假 Supabase 驗收站（/go 開美國麻將桌，老闆＋三家電腦，見 ~/.voai-preview-mjwr/.tmp/up.sh）
//   BASE=http://127.0.0.1:4790 [ENG=webkit] node tests/_mj-watch-rotate-dom.mjs
import { chromium, webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:4790", ENG = process.env.ENG ?? "chromium";
const SB = `http://127.0.0.1:${+new URL(BASE).port + 1}/__sql`;
const sql = async (q) => (await (await fetch(SB, { method: "POST", body: q })).json());
const results = [];
const ok = (c, m, d) => results.push(`${c ? "✅" : "❌"} ${m}${c || d === undefined ? "" : `\n   ${JSON.stringify(d)}`}`);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sess = (id, name) => { const exp = Math.floor(Date.now() / 1000) + 86400, um = { name }; return { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: id, exp, role: "authenticated", user_metadata: um })}.c2ln`, refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: exp, user: { id, aud: "authenticated", app_metadata: {}, user_metadata: um } }; };
const BOT = { id: "00000000-0000-4000-8000-000000000701", name: "電腦甲" }; // 驗收站 pv.mjs 的電腦（會自己打）
const FAN = { id: "00000000-0000-4000-8000-000000000799", name: "觀戰戊" };
const call = async (who, path, body) => { const r = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", "x-mj-client": "swap1", authorization: "Bearer " + sess(who.id, who.name).access_token }, body: JSON.stringify(body) }); return { s: r.status, ...(await r.json().catch(() => ({}))) }; };
const b = await (ENG === "webkit" ? webkit : chromium).launch();
const mobileOpt = ENG === "webkit" ? {} : { isMobile: true };

/** 開一桌（老闆不在瀏覽器：換牌靠到期自動處理），觀戰戊申請看電腦甲、電腦甲同意，回傳觀戰頁要的東西；
 *  wait＝先不開局（觀戰者在場看開局才有開局動畫；開局動畫播到一半才進來的觀戰者原本就不播，改前改後都一樣） */
async function table(wait = false) {
  const html = await (await fetch(`${BASE}/${wait ? "wait" : "go"}`)).text();
  const code = /#room=(\w+)/.exec(html)[1];
  const [{ id: roomId }] = await sql(`select id from mj_rooms where code='${code}'`);
  const ps = await sql(`select player_id, name, user_id from mj_players where room_id='${roomId}'`);
  const pid = ps.find((x) => x.name === BOT.name).player_id, boss = ps.find((x) => x.name === "老闆");
  const seatNow = async () => { const [{ g }] = await sql(`select game_state g from mj_rooms where id='${roomId}'`); return g.players?.findIndex((x) => x.id === pid) ?? -1; };
  const rq = await call(FAN, "/api/mahjong/spectate/request", { roomId, targetPlayerId: pid });
  const [{ request_id }] = await sql(`select request_id from mj_spectate where room_id='${roomId}' and spectator_id='${FAN.id}'`);
  const rs = await call(BOT, "/api/mahjong/spectate/respond", { roomId, playerId: pid, requestId: request_id, approve: true });
  if (rq.s !== 200 || rs.s !== 200) throw Error(`觀戰申請 ${JSON.stringify({ rq, rs })}`);
  const seat0 = wait ? 0 : await seatNow();
  const t = { code, roomId, target: { roomId, code, playerId: pid, seat: seat0, name: BOT.name, at: Date.now() } };
  // 開局（電腦由驗收站自動同意），等到開好
  t.start = async () => { const r = await call({ id: boss.user_id, name: "老闆" }, "/api/mahjong/start", { roomId, playerId: boss.player_id }); if (r.s !== 200) throw Error(`開局 ${JSON.stringify(r)}`); for (let i = 0; i < 40 && (await seatNow()) < 0; i++) await new Promise((z) => setTimeout(z, 250)); };
  return t;
}
async function watchPage(ctx, t) {
  await ctx.addInitScript((a) => { localStorage["sb-127-auth-token"] = JSON.stringify(a.s); localStorage.game_name = a.name; sessionStorage.game_name = a.name; sessionStorage.mj_watch_target = JSON.stringify(a.t); }, { s: sess(FAN.id, FAN.name), name: FAN.name, t: t.target });
  const p = await ctx.newPage();
  const net = { ticket: 0, request: 0, swap: 0, act: 0 };
  p.on("request", (q) => {
    const u = q.url();
    if (u.includes("/api/realtime/ticket")) net.ticket++;
    if (u.includes("/api/mahjong/spectate/request")) net.request++;
    if (u.includes("/api/mahjong/swap")) net.swap++;
    if (/\/api\/mahjong\/(discard|draw|action)\b/.test(u)) net.act++;
  });
  // 開局動畫掛了幾次（重掛＝重播）
  await p.addInitScript(() => {
    window.__opn = 0; const seen = new WeakSet();
    new MutationObserver(() => { for (const e of document.querySelectorAll("[data-mj-opening]")) if (!seen.has(e)) { seen.add(e); window.__opn++; } })
      .observe(document, { childList: true, subtree: true });
  });
  await p.goto(`${BASE}/mahjong/watch?code=${t.code}`);
  return { p, net };
}
const portraitState = (p, x, y) => p.evaluate(([x, y]) => {
  const el = document.elementFromPoint(x, y), hint = document.querySelector(".mjm-portrait");
  return {
    kept: document.querySelector("[data-mj-table]")?.__keep === 1,
    hint: !!hint && getComputedStyle(hint).display !== "none",
    hit: !!el?.closest(".mjm-portrait"),
    hitBoard: !!el?.closest("[data-mj-table], .dz-ht, [data-dz-bar], [data-mt-stage] .mjm-hand"),
  };
}, [x, y]);
const status = (p) => p.evaluate(() => ({
  seat: document.querySelector("[data-spectating]")?.getAttribute("data-spectating") ?? null,
  live: document.querySelector("[data-dz-live]")?.getAttribute("data-dz-live") ?? null,
  bar: (document.querySelector("[data-dz-bar]")?.textContent ?? "").replace(/\s+/g, " ").trim(),
  cd: document.querySelector("[data-dz-bar] [data-cd]")?.textContent ?? null,
}));

{
  const t = await table(true);
  const ctx = await b.newContext({ viewport: { width: 932, height: 430 }, hasTouch: true, ...mobileOpt });
  const { p, net } = await watchPage(ctx, t);
  await p.waitForTimeout(5000); // 觀戰頁先在等人畫面站好（即時連線接上），再開局
  await t.start();

  // ── A 開局動畫中轉直拿 ──
  const gotOpening = await p.waitForSelector("[data-mj-opening]", { timeout: 30000 }).then(() => true, () => false);
  if (gotOpening) {
    await p.evaluate(() => { document.querySelector("[data-mj-opening]").__keep = 1; });
    await p.setViewportSize({ width: 430, height: 932 }); await p.waitForTimeout(2000);
    await p.setViewportSize({ width: 932, height: 430 }); await p.waitForTimeout(300);
    const o = await p.evaluate(() => ({ n: window.__opn, kept: document.querySelector("[data-mj-opening]")?.__keep === 1, gone: !document.querySelector("[data-mj-opening]") }));
    ok(o.n === 1 && (o.kept || o.gone), `A 開局動畫中轉直拿 2 秒再轉回：開局動畫只掛過 1 次（${o.n} 次）、沒有重播（還是同一個 ${o.kept}／已播完 ${o.gone}）`, o);
  } else ok(false, "A 等不到開局動畫");

  // ── B＋C 換牌中轉直拿 ──
  await p.waitForSelector('[data-dz-live="pick"] [data-dz-bar] [data-cd], [data-dz-live="take"] [data-dz-bar] [data-cd]', { timeout: 60000 });
  await p.evaluate(() => { const e = document.querySelector("[data-mj-table]"); if (e) e.__keep = 1; });
  const s0 = await status(p), net0 = { ...net };
  const tile = await p.locator(".dz-ht.hand").nth(3).boundingBox();
  await p.setViewportSize({ width: 430, height: 932 }); await p.waitForTimeout(700);
  const pt = await portraitState(p, Math.min(420, tile.x + tile.width / 2), Math.min(920, tile.y + tile.height / 2));
  ok(pt.kept && pt.hint, `B 換牌中轉直拿：觀戰牌桌還是同一個（沒卸下）、蓋著轉向提示（kept=${pt.kept} hint=${pt.hint}）`, pt);
  ok(pt.hit && !pt.hitBoard, "C 轉直拿：點原本牌的位置點到的是提示，點不到底下的牌桌", pt);
  await p.waitForTimeout(1300);
  await p.setViewportSize({ width: 932, height: 430 }); await p.waitForTimeout(400);
  const s1 = await status(p);
  const [{ g }] = await sql(`select game_state g from mj_rooms where id='${t.roomId}'`);
  const srvLeft = g.swap ? Math.ceil((g.swap.deadline - Date.now()) / 1000) : null;
  const kept = await p.evaluate(() => document.querySelector("[data-mj-table]")?.__keep === 1);
  ok(kept, "B 轉回橫拿：觀戰牌桌沒有重建（同一個元素）");
  const tgt = await p.evaluate(() => JSON.parse(sessionStorage.mj_watch_target ?? "{}").playerId);
  ok(s0.seat !== null && s1.seat === s0.seat && tgt === t.target.playerId, `B 轉回後看的還是同一家（${BOT.name}，畫面座位 ${s0.seat} → ${s1.seat}）`, { s0, s1, tgt });
  const sameRound = s1.live === g.swap?.phase;
  ok(s1.live !== null && sameRound && s1.cd !== null && srvLeft !== null && Math.abs(+s1.cd - srvLeft) <= 1 && (s1.live !== s0.live || +s1.cd < +s0.cd),
    `B 換牌進度和倒數接得上：${s0.live} ${s0.cd} 秒 → 轉回 ${s1.live} ${s1.cd} 秒（伺服器 ${g.swap?.phase} 剩 ${srvLeft} 秒）`, { s0, s1, srv: g.swap?.phase, srvLeft });
  // 觀戰不能操作：點牌、點換牌列都不送任何操作
  await p.locator(".dz-ht.hand").nth(2).click({ timeout: 1500, force: true }).catch(() => {});
  await p.locator("[data-dz-bar]").click({ timeout: 1500, force: true }).catch(() => {});
  await p.waitForTimeout(500);
  ok(net.swap === 0 && net.act === 0 && !(await p.$("[data-dz-cover]")), `C 轉回橫拿點牌：沒送出任何換牌或打牌操作（swap ${net.swap}、打牌 ${net.act}），沒有「換牌」鈕`, net);
  ok(net.ticket === net0.ticket && net.request === 0, `D 轉向沒有多拿即時連線的票（轉向前 ${net0.ticket} → 後 ${net.ticket}）、沒有重新申請觀戰（${net.request} 次）`, { net0, net });
  await ctx.close();
}

// ── E 分流不變 ──
async function route(name, opts, expectFr, expectMobile, expectHint) {
  const t = await table();
  const ctx = await b.newContext(opts);
  const { p } = await watchPage(ctx, t);
  await p.waitForSelector("[data-mj-table]", { timeout: 60000 });
  await p.waitForTimeout(800);
  const s = await p.evaluate(() => {
    const hint = document.querySelector(".mjm-portrait");
    return {
      fr: !!document.documentElement.style.zoom && document.documentElement.style.zoom !== "1",
      mobile: !!document.querySelector(".mjm-table"),
      hint: !!hint && getComputedStyle(hint).display !== "none",
    };
  });
  ok(s.fr === expectFr && s.mobile === expectMobile && s.hint === expectHint, `E ${name}：固定比例 ${s.fr}、手機牌桌 ${s.mobile}、轉向提示 ${s.hint}`, s);
  await ctx.close();
}
const desk = ENG === "webkit" ? {} : { isMobile: false };
await route("電腦 1280×720（滑鼠）", { viewport: { width: 1280, height: 720 }, ...desk }, true, true, false);
await route("平板橫拿 1180×820（觸控）", { viewport: { width: 1180, height: 820 }, hasTouch: true, ...mobileOpt }, true, true, false);
await route("大平板直拿 1024×1366（觸控）", { viewport: { width: 1024, height: 1366 }, hasTouch: true, ...mobileOpt }, true, true, false);
await route("手機一開始就直拿 430×932", { viewport: { width: 430, height: 932 }, hasTouch: true, ...mobileOpt }, false, false, false);

await b.close();
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`[${ENG} ${BASE}]`);
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
