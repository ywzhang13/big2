// 麻將觀戰頁：開局動畫播到一半才進來觀戰、等人時申請觀戰（真瀏覽器）
//   J 開局動畫中途進來（被看那家開局動畫還沒播完就先蓋了換三張的 3 張，伺服器收，手牌只剩 13 張）：
//     擲骰中、抓牌中、補花中各進來一次 → 從伺服器時間對應的那一段接著播、只播一次、播完手牌和伺服器一致、只拿 1 次票、看不到別家牌；
//     動畫已經播完才進來 → 不播
//   S 等人時申請：同意 3 秒內畫面變「已同意」、拒絕 3 秒內變回可申請、同意後被收回 3 秒內變回可申請；
//     開局自動進牌桌，畫面座位＝伺服器這一家開局後的座位
//   R 帶著等人時的觀戰紀錄進來（重新整理接回）：開局換座位後畫面座位跟著改，不重訂頻道、不多拿票
// 跑法（npm test 只收 .ts）：假 Supabase 驗收站（/go、/wait 開美國麻將桌，見 ~/.voai-preview-mjwr/.tmp/up.sh）
//   BASE=http://127.0.0.1:4790 [ENG=webkit] node tests/_mj-watch-join-dom.mjs
import { chromium, webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:4790", ENG = process.env.ENG ?? "chromium";
const SB = `http://127.0.0.1:${+new URL(BASE).port + 1}/__sql`;
const sql = async (q) => (await (await fetch(SB, { method: "POST", body: q })).json());
const results = [];
const ok = (c, m, d) => results.push(`${c ? "✅" : "❌"} ${m}${c || d === undefined ? "" : `\n   ${JSON.stringify(d)}`}`);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sess = (id, name) => { const exp = Math.floor(Date.now() / 1000) + 86400, um = { name }; return { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: id, exp, role: "authenticated", user_metadata: um })}.c2ln`, refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: exp, user: { id, aud: "authenticated", app_metadata: {}, user_metadata: um } }; };
const BOTS = { 電腦甲: "00000000-0000-4000-8000-000000000701", 電腦乙: "00000000-0000-4000-8000-000000000702", 電腦丙: "00000000-0000-4000-8000-000000000703" }; // 驗收站 pv.mjs 的電腦
const FAN = { id: "00000000-0000-4000-8000-000000000799", name: "觀戰戊" };
const call = async (who, path, body) => { const r = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", "x-mj-client": "swap1", authorization: "Bearer " + sess(who.id, who.name).access_token }, body: JSON.stringify(body) }); return { s: r.status, ...(await r.json().catch(() => ({}))) }; };
const sleep = (ms) => new Promise((z) => setTimeout(z, ms));
const b = await (ENG === "webkit" ? webkit : chromium).launch();
const mobileOpt = ENG === "webkit" ? {} : { isMobile: true };

async function openTable(path) {
  const html = await (await fetch(`${BASE}/${path}`)).text();
  const code = /#room=(\w+)/.exec(html)[1];
  const [{ id: roomId }] = await sql(`select id from mj_rooms where code='${code}'`);
  const ps = await sql(`select player_id, name, user_id from mj_players where room_id='${roomId}'`);
  const pidOf = (name) => ps.find((x) => x.name === name).player_id;
  const boss = ps.find((x) => x.name === "老闆");
  const state = async () => (await sql(`select game_state g from mj_rooms where id='${roomId}'`))[0].g;
  const seatOf = async (name) => (await state()).players?.findIndex((x) => x.id === pidOf(name)) ?? -1;
  const reqId = async (name) => (await sql(`select request_id from mj_spectate where room_id='${roomId}' and spectator_id='${FAN.id}' and target_player_id='${pidOf(name)}'`))[0]?.request_id;
  const respond = async (name, approve) => call({ id: BOTS[name], name }, "/api/mahjong/spectate/respond", { roomId, playerId: pidOf(name), requestId: await reqId(name), approve });
  const start = async () => { const r = await call({ id: boss.user_id, name: "老闆" }, "/api/mahjong/start", { roomId, playerId: boss.player_id }); if (r.s !== 200) throw Error(`開局 ${JSON.stringify(r)}`); for (let i = 0; i < 40 && (await seatOf("老闆")) < 0; i++) await sleep(250); };
  return { code, roomId, pidOf, state, seatOf, reqId, respond, start };
}
/** 觀戰頁：記每一格開局動畫在哪一段、開局動畫掛了幾次、拿票和申請次數 */
async function fanPage(target) {
  const ctx = await b.newContext({ viewport: { width: 932, height: 430 }, hasTouch: true, ...mobileOpt });
  await ctx.addInitScript((a) => {
    localStorage["sb-127-auth-token"] = JSON.stringify(a.s); localStorage.game_name = a.name; sessionStorage.game_name = a.name;
    if (a.t) sessionStorage.mj_watch_target = JSON.stringify(a.t);
    window.__ph = []; window.__phLog = []; window.__opn = 0; const seen = new WeakSet();
    const tick = () => {
      const e = document.querySelector("[data-mj-opening]");
      if (e && !seen.has(e)) { seen.add(e); window.__opn++; }
      const ph = e?.getAttribute("data-mj-opening") ?? "";
      if (ph && window.__ph.at(-1) !== ph) { window.__ph.push(ph); window.__phLog.push([Date.now(), ph]); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, { s: sess(FAN.id, FAN.name), name: FAN.name, t: target ?? null });
  const p = await ctx.newPage();
  const net = { ticket: 0 };
  p.on("request", (q) => { if (q.url().includes("/api/realtime/ticket")) net.ticket++; });
  return { ctx, p, net };
}
const PHASES = ["dice", "deal", "flower", "cover", "hold", "open"];

// ── J 開局動畫中途進來 ──
// 基準頁：開局前就在看的觀戰者（在場看開局）；等基準頁播到那一段才開第二個觀戰頁，比兩頁同一時刻在哪一段
const phaseAt = (log, t) => { let ph = ""; for (const [at, x] of log) if (at <= t) ph = x; return ph; };
let loadMs = 1200; // 觀戰頁打開到畫出第一格多久（每一輪量，補花那輪拿來算什麼時候開）
for (const [label, want] of [["擲骰中", "dice"], ["抓牌中", "deal"], ["補花中", "flower"], ["已播完", null]]) {
  const t = await openTable("wait");
  const pid = t.pidOf("電腦甲");
  await call(FAN, "/api/mahjong/spectate/request", { roomId: t.roomId, targetPlayerId: pid });
  await t.respond("電腦甲", true);
  const tgt = (seat) => ({ roomId: t.roomId, code: t.code, playerId: pid, seat, name: "電腦甲", at: Date.now() });
  const ref = await fanPage(tgt(0));
  await ref.p.goto(`${BASE}/mahjong/watch?code=${t.code}`);
  await ref.p.waitForTimeout(5000); // 即時連線接上，在場看開局
  await t.start();
  const seat = await t.seatOf("電腦甲");
  // 補花段只有約 0.9 秒、觀戰頁打開到畫出第一格要 0.8～1.6 秒：抓牌（1.8 秒）開始後，照上一輪量到的載入時間算好才開
  const trigger = want === "flower" ? "deal" : want;
  if (want) { await ref.p.waitForFunction((w) => window.__ph.includes(w), trigger, { timeout: 15000 }).catch(() => {}); if (want === "flower") await sleep(Math.max(0, 1800 + 300 - loadMs)); }
  else await ref.p.waitForSelector('[data-dz-live="pick"], [data-dz-live="take"]', { timeout: 20000 }).catch(() => {});
  const late = await fanPage(tgt(seat));
  const tGo = Date.now();
  await late.p.goto(`${BASE}/mahjong/watch?code=${t.code}`);
  await late.p.waitForSelector('[data-dz-live="pick"], [data-dz-live="take"]', { timeout: 20000 }).catch(() => {});
  await late.p.waitForTimeout(600);
  const grab = (pg) => pg.evaluate(() => ({
    ph: window.__ph, log: window.__phLog, n: window.__opn,
    shown: [...document.querySelectorAll(".dz-ht.hand")].map((e) => +e.getAttribute("data-dz-hand")).sort((x, y) => x - y),
    // 別家的牌：手機牌桌別家那幾格只能是牌背（沒有寫牌名的圖）
    oppFace: [...document.querySelectorAll(".mjm-sidehand img, .mjm-topbacks img")].filter((e) => (e.getAttribute("alt") ?? "") !== "").length,
  }));
  const r = await grab(late.p), rf = await grab(ref.p);
  if (r.log[0]) loadMs = r.log[0][0] - tGo;
  const g = await t.state();
  const srv = g.players[seat].hand.filter((x) => x.suit !== "f").map((x) => x.id).sort((x, y) => x - y);
  const picked = (g.swap?.piles?.[seat] ?? []).filter(Boolean).length;
  if (want) {
    const [t1, first] = r.log[0] ?? [0, ""];
    const refThen = phaseAt(rf.log, t1);
    // 中途進來只知道伺服器期限（同玩家重新整理接回 openingFromState）：起點用「期限－動畫長度」回推；
    // 在場的人補花段會拉長對準期限，所以前段最多晚一段（0.7 秒內），最後一段同一刻播
    const sameOrJustBehind = first === refThen || (PHASES.indexOf(refThen) - PHASES.indexOf(first) === 1 && phaseAt(rf.log, t1 - 700) === first);
    const openGap = Math.abs((r.log.find((x) => x[1] === "open")?.[0] ?? 0) - (rf.log.find((x) => x[1] === "open")?.[0] ?? 1e9));
    const mono = r.ph.every((x, i) => i === 0 || PHASES.indexOf(x) > PHASES.indexOf(r.ph[i - 1]));
    ok(r.n === 1 && first !== "" && sameOrJustBehind && openGap <= 150 && mono,
      `J ${label}進來（被看那家已先蓋 ${picked} 張）：第一格「${first}」、同一刻在場觀戰者在「${refThen}」，最後一段兩邊差 ${openGap}ms，只播 1 次（${r.ph.join("→")}）`, { r, rf });
    ok(r.shown.length > 0 && r.shown.join() === srv.join(), `J ${label}：播完換牌畫面的手牌和伺服器一致（${r.shown.length} 張）`, { shown: r.shown, srv });
  } else {
    ok(r.n === 0 && r.ph.length === 0 && rf.n === 1, `J ${label}才進來：不播開局動畫（在場那位播過 ${rf.n} 次）`, { r, rf });
  }
  ok(late.net.ticket === 1 && r.oppFace === 0, `J ${label}：中途進來的即時連線票只拿 ${late.net.ticket} 次、別家牌全是牌背（正面 ${r.oppFace} 張）`, { net: late.net, oppFace: r.oppFace });
  await ref.ctx.close(); await late.ctx.close();
}

// ── S 等人時申請 ──
{
  const t = await openTable("wait");
  const { ctx, p, net } = await fanPage(null);
  await p.goto(`${BASE}/mahjong/watch?code=${t.code}`);
  await p.waitForSelector("text=等待房主開始", { timeout: 20000 });
  // 名單裡那一列（含名字、有按鈕的最小元素）
  const row = (name, click) => p.evaluate(([n, c]) => {
    const el = [...document.querySelectorAll("*")].filter((e) => e.querySelector("button") && e.textContent.includes(n) && !["老闆", "電腦甲", "電腦乙", "電腦丙"].filter((x) => x !== n).some((x) => e.textContent.includes(x)))
      .sort((a2, b2) => a2.textContent.length - b2.textContent.length)[0];
    if (c) el?.querySelector("button")?.click();
    return el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  }, [name, click]);
  const waitRow = async (name, f, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms + 2000) { const s2 = await row(name); if (f(s2)) return { ms: Date.now() - t0, s: s2 }; await p.waitForTimeout(100); } return { ms: null, s: await row(name) }; };
  const ask = async (name) => { await row(name, true); return waitRow(name, (x) => /等待回應/.test(x)); };
  // 拒絕
  const a1 = await ask("電腦乙");
  await t.respond("電腦乙", false);
  const rj = await waitRow("電腦乙", (x) => !/等待回應/.test(x) && /拒絕|未同意/.test(x));
  ok(a1.ms !== null && rj.ms !== null && rj.ms <= 3000, `S 等人時被拒絕：${rj.ms}ms 內畫面更新（「${rj.s}」）`, { a1, rj });
  // 同意
  await ask("電腦甲");
  await t.respond("電腦甲", true);
  const ap = await waitRow("電腦甲", (x) => /已同意/.test(x));
  ok(ap.ms !== null && ap.ms <= 3000, `S 等人時被同意：${ap.ms}ms 內畫面變「已同意」（「${ap.s}」）`, ap);
  // 同意後被收回
  const rv = await call({ id: BOTS.電腦甲, name: "電腦甲" }, "/api/mahjong/spectate/revoke", { roomId: t.roomId, playerId: t.pidOf("電腦甲"), requestId: await t.reqId("電腦甲") });
  const rb = await waitRow("電腦甲", (x) => !/已同意/.test(x));
  ok(rv.s === 200 && rb.ms !== null && rb.ms <= 3000, `S 同意後被收回：${rb.ms}ms 內「已同意」拿掉（「${rb.s}」；收回 ${rv.s}）`, { rv, rb });
  // 改申請電腦丙、同意 → 開局自動進牌桌，座位是開局後的
  await ask("電腦丙");
  await t.respond("電腦丙", true);
  await waitRow("電腦丙", (x) => /已同意/.test(x));
  const tk0 = net.ticket;
  await t.start();
  const entered = await p.waitForSelector("[data-spectating]", { timeout: 15000 }).then(() => true, async () => { console.log("沒進牌桌：", (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 300)); return false; });
  await p.waitForTimeout(2500);
  const shown = await p.evaluate(() => document.querySelector("[data-spectating]")?.getAttribute("data-spectating"));
  const real = await t.seatOf("電腦丙");
  ok(entered && shown === String(real), `S 開局自動進牌桌：畫面座位 ${shown}＝伺服器電腦丙開局後的座位 ${real}（票 ${tk0} → ${net.ticket}）`, { shown, real, tk0, t: net.ticket });
  await ctx.close();
}

// ── R 帶著等人時的觀戰紀錄進來，開局換座位（座位開局才隨機排：沒換就重開一桌，最多 4 桌） ──
for (let k = 0; k < 4; k++) {
  const t = await openTable("wait");
  const pid = t.pidOf("電腦甲");
  await call(FAN, "/api/mahjong/spectate/request", { roomId: t.roomId, targetPlayerId: pid });
  await t.respond("電腦甲", true);
  const [{ seat: waitSeat }] = await sql(`select seat from mj_players where room_id='${t.roomId}' and player_id='${pid}'`);
  const { ctx, p, net } = await fanPage({ roomId: t.roomId, code: t.code, playerId: pid, seat: waitSeat, name: "電腦甲", at: Date.now() });
  await p.goto(`${BASE}/mahjong/watch?code=${t.code}`);
  await p.waitForTimeout(5000);
  const tk0 = net.ticket;
  await t.start();
  const real = await t.seatOf("電腦甲");
  await p.waitForTimeout(3000);
  const s2 = await p.evaluate(() => ({ seat: document.querySelector("[data-spectating]")?.getAttribute("data-spectating"), saved: JSON.parse(sessionStorage.mj_watch_target ?? "{}").seat }));
  await ctx.close();
  if (waitSeat === real && k < 3) continue;
  ok(waitSeat !== real && s2.seat === String(real) && s2.saved === real && net.ticket === tk0, `R 等人時座位 ${waitSeat}、開局後 ${real}：畫面座位 ${s2.seat}、存的座位 ${s2.saved}，票沒多拿（${tk0} → ${net.ticket}）`, { s2, real, tk0, t: net.ticket });
  break;
}

await b.close();
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`[${ENG} ${BASE}]`);
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
process.exit(fail ? 1 : 0);
