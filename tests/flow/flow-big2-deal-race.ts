// 大老二同時送出「下一局」「同意開局」只發一次牌（決策 129，老柯 2026-12-13）。
// 記憶體 PostgreSQL（PGlite）跑真的 schema＋migration，大老二路由和 lib/big2/*Store.ts 都是真程式碼；每個資料庫請求隨機延遲，讓同時送出的請求交錯。
//   N 下一局，每種各跑 ROUNDS 次：N1 最後一家連點兩次；N2 最後兩家同時按；N3 四家同時按；N4 四家同時各連點兩次
//   F 第一局（開局確認）：F1 最後一家重送同意；F2 三家同時各送兩次
//   每次都檢查：每個請求都成功、只開一局、52 張不重複每家 13 張、開局之後手牌沒再被改、每家讀到自己的牌、先出的人有 ♣3、上一局分數只加一次
//   P 只有兩家同時按：兩家的同意都記到（2/4），不會蓋掉
//   D big2_deal：版本或狀態不對什麼都不改；手牌對不上座位整個還原；只有 service_role 能執行
//   R 回滾刪掉函式、可以再套一次
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") { // 大老二 store 要走真程式碼，自己重開一個行程
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}

const { PGlite } = await import("@electric-sql/pglite");
const { readFileSync } = await import("node:fs");
const { installPostgrest } = await import("../support/thirteen-postgrest");
const { SUPABASE_SETUP } = await import("../support/pg-mj");
const { sent } = await import("../support/stub-broadcast");

const ROUNDS = 25;
const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = new PGlite();
const run = (f: string) => db.exec(readFileSync(path.join(SUPA, f), "utf8"));
await db.exec(SUPABASE_SETUP);
for (const f of ["schema.sql", "mahjong-schema.sql", "migrations/20261016_match_records.sql", "migrations/20261017_mahjong_login.sql",
  "migrations/20261019_mahjong_rls_enforce.sql", "migrations/20261120_big2_start_confirm.sql", "migrations/20261127_big2_rls_enforce.sql",
  "migrations/20261202_big2_room_kick.sql", "migrations/20261213_big2_base_score.sql", "migrations/20261213_big2_deal.sql", "migrations/20261214_big2_rounds.sql"]) await run(f);
const BASE = "http://big2-deal-race.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
installPostgrest(db, BASE, { anonKey: "test-anon-key" });
const dbFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  await new Promise((r) => setTimeout(r, Math.random() * 4));
  return dbFetch(input, init);
}) as typeof fetch;

const { legacyCreate: create, legacyJoin: join } = await import("../support/big2-legacy"); // 上線 LINE 登入前開的舊房（沒局數、沒帳號）：新版後端照舊規則跑
const { GET: state } = await import("../../app/api/game/state/route");
const { POST: readyCheck } = await import("../../app/api/game/ready-check/route");
const { POST: ready } = await import("../../app/api/game/ready/route");
const { POST: cont } = await import("../../app/api/game/continue/route");

type Res = { status: number; body: Record<string, unknown> };
const post = (fn: (r: Request) => Promise<Response>, body: unknown): Promise<Res> =>
  fn(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
interface T { roomId: string; code: string; ps: string[]; keys: Record<string, string> }
let n = 0;
async function seated(): Promise<T> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}${n}`); n++;
  const { code, roomId } = (await post(create, { hostId: ps[0] })).body as { code: string; roomId: string };
  const keys: Record<string, string> = {};
  for (const p of ps) keys[p] = (await post(join, { code, playerId: p, name: "N" + p })).body.seatKey as string;
  return { roomId, code, ps, keys };
}
const getState = async (t: T, p: string): Promise<Record<string, unknown>> => {
  const url = `http://x/api/game/state?roomId=${t.roomId}&playerId=${p}`;
  const r = await state(Object.assign(new Request(url, { headers: { "x-big2-seat-key": t.keys[p] } }), { nextUrl: new URL(url) }) as unknown as Parameters<typeof state>[0]);
  return r.json();
};
const room = async (t: T) => (await db.query<{ status: string; current_turn: number; scores: Record<string, number>; ready_players: string[]; row_version: number }>(
  `select status, current_turn, scores, ready_players, row_version::int from big2_rooms where id = $1`, [t.roomId])).rows[0];
const hands = async (t: T): Promise<Record<string, string[]>> => Object.fromEntries((await db.query<{ player_id: string; hand: string[] }>(
  `select player_id, hand from big2_players where room_id = $1 order by seat`, [t.roomId])).rows.map((r) => [r.player_id, r.hand]));
/** 這局剛打完：a 出完，b、c、d 剩 1、2、3 張（沒有 2）→ 底分 5：+30、-5、-10、-15；加上之前的總分 100、0、0、-100 */
async function finished(): Promise<T> {
  const t = await seated();
  const left = [[], ["4C"], ["5C", "6C"], ["7C", "8C", "9C"]];
  for (let i = 0; i < 4; i++) await db.query(`update big2_players set hand = $3, card_count = $4, is_finished = $5 where room_id = $1 and player_id = $2`, [t.roomId, t.ps[i], JSON.stringify(left[i]), left[i].length, i === 0]);
  await db.query(`update big2_rooms set status = 'finished', scores = $2 where id = $1`, [t.roomId, JSON.stringify({ [t.ps[0]]: 100, [t.ps[1]]: 0, [t.ps[2]]: 0, [t.ps[3]]: -100 })]);
  return t;
}
/** 開局之後才讀到房間的重複請求照舊回 400（前端 hooks/useGame.ts continueGame 不顯示錯誤、重讀狀態），算成功 */
const next = (t: T, i: number) => post(cont, { roomId: t.roomId, playerId: t.ps[i], seatKey: t.keys[t.ps[i]] })
  .then((r) => (r.status === 400 && r.body.error === "遊戲尚未結束" ? { status: 200, body: {} } : r));

/** 同時送出 fire() 的請求，跑完檢查牌局；回傳不對的項目 */
async function check(t: T, fire: () => Promise<Res>[], scores: number[] | null): Promise<string[]> {
  sent.length = 0;
  const bad: string[] = [];
  // 開局廣播一出現就記下當時的手牌，之後不能再變
  let first: Record<string, string[]> | null = null, stop = false;
  const watch = (async () => { while (!stop) { if (!first && sent.some((e) => e.event === "game_start")) first = await hands(t); await new Promise((r) => setTimeout(r, 1)); } })();
  const rs = await Promise.all(fire());
  stop = true; await watch;
  const r = await room(t), h = await hands(t), all = Object.values(h).flat();
  if (rs.some((x) => x.status !== 200)) bad.push("回應 " + rs.map((x) => x.status + String(x.body.error ?? "")).join());
  if (r.status !== "playing") bad.push(`沒開局 ${r.status} ${r.ready_players.length}/4`);
  else {
    if (Object.values(h).some((x) => x.length !== 13) || new Set(all).size !== 52) bad.push(`手牌重複或缺牌（不同的牌 ${new Set(all).size}）`);
    if (first && JSON.stringify(first) !== JSON.stringify(h)) bad.push("開局後手牌被改");
    if (!h[t.ps[r.current_turn]].includes("3C")) bad.push("先出的人沒有 ♣3");
    for (const p of t.ps) if (JSON.stringify((await getState(t, p)).myHand) !== JSON.stringify(h[p])) bad.push(`${p} 讀到的牌不對`);
    if (scores && JSON.stringify(t.ps.map((p) => r.scores[p])) !== JSON.stringify(scores)) bad.push("分數 " + t.ps.map((p) => r.scores[p]).join());
  }
  const starts = sent.filter((e) => e.event === "game_start").length;
  if (starts !== 1) bad.push(`開局廣播 ${starts} 次`);
  return bad;
}
async function repeat(msg: string, one: () => Promise<string[]>) {
  const bad: string[] = [];
  for (let i = 0; i < ROUNDS; i++) { const b = await one(); if (b.length) bad.push(b.join("；")); }
  eq([`${bad.length}/${ROUNDS} 次不對`, bad.slice(0, 3)], [`0/${ROUNDS} 次不對`, []], msg);
}

const AFTER = [130, -5, -10, -115];
await repeat("N1 下一局：最後一家連點兩次", async () => { const t = await finished(); for (const i of [0, 1, 2]) await next(t, i); return check(t, () => [next(t, 3), next(t, 3)], AFTER); });
await repeat("N2 下一局：最後兩家同時按", async () => { const t = await finished(); for (const i of [0, 1]) await next(t, i); return check(t, () => [next(t, 2), next(t, 3)], AFTER); });
await repeat("N3 下一局：四家同時按", async () => { const t = await finished(); return check(t, () => [0, 1, 2, 3].map((i) => next(t, i)), AFTER); });
await repeat("N4 下一局：四家同時各連點兩次", async () => { const t = await finished(); return check(t, () => [0, 1, 2, 3, 3, 2, 1, 0].map((i) => next(t, i)), AFTER); });

async function confirming(): Promise<{ t: T; agree: (i: number) => Promise<Res> }> {
  const t = await seated();
  const c = (await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], seatKey: t.keys[t.ps[0]], proto: 2 })).body.confirm as { id: string };
  return { t, agree: (i) => post(ready, { roomId: t.roomId, playerId: t.ps[i], confirmId: c.id, proto: 2 }) };
}
// 開局後才到的重複同意照舊回 409 started（前端當成已經開局，不顯示錯誤）
const started = (rs: Promise<Res>[]) => rs.map(async (p) => { const r = await p; return r.status === 409 && r.body.error === "started" ? { status: 200, body: {} } : r; });
await repeat("F1 第一局：最後一家重送同意", async () => { const { t, agree } = await confirming(); await agree(1); await agree(2); return check(t, () => started([agree(3), agree(3)]), null); });
await repeat("F2 第一局：三家同時各送兩次同意", async () => { const { t, agree } = await confirming(); return check(t, () => started([1, 2, 3, 3, 2, 1].map(agree)), null); });

await repeat("P 只有兩家同時按下一局：兩家的同意都記到（2/4），還沒開局", async () => {
  const t = await finished();
  const before = await hands(t);
  await Promise.all([next(t, 1), next(t, 2)]);
  const r = await room(t);
  return r.status === "finished" && [...r.ready_players].sort().join() === [t.ps[1], t.ps[2]].join() && JSON.stringify(before) === JSON.stringify(await hands(t)) ? [] : [`${r.status} ${r.ready_players.length}/4`];
});

// ═══ D 資料庫函式 ═══
{
  const t = await finished();
  const before = [await room(t), await hands(t)], v = (before[0] as { row_version: number }).row_version;
  const deal = async (version: number, statuses: string[], ids: string[]) => {
    try {
      return (await db.query<{ r: unknown }>(`select big2_deal($1, $2, $3, $4, 0, null) r`, [t.roomId, version, JSON.stringify(statuses), JSON.stringify(Object.fromEntries(ids.map((p) => [p, ["3C"]])))])).rows[0].r;
    } catch { return "錯誤"; }
  };
  const out = [await deal(v - 1, ["finished"], t.ps), await deal(v, ["ready_check"], t.ps), await deal(v, ["finished"], t.ps.slice(0, 3))];
  eq([out, [await room(t), await hands(t)]], [[null, null, "錯誤"], before], "D1 版本不對、狀態不對回 null，少一家的手牌丟錯誤：房間和手牌都沒變");
  const can = (await db.query<{ a: boolean; b: boolean; c: boolean }>(`select has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') b, has_function_privilege('service_role', p.oid, 'execute') c from pg_proc p where proname = 'big2_deal'`)).rows;
  eq(can, [{ a: false, b: false, c: true }], "D2 只有 service_role 能執行，公開金鑰和登入的人不行");
  const count = async () => (await db.query<{ n: number }>(`select count(*)::int n from pg_proc where proname = 'big2_deal'`)).rows[0].n;
  await run("migrations/20261213_big2_deal_rollback.sql"); await run("migrations/20261213_big2_deal_rollback.sql");
  const gone = await count();
  await run("migrations/20261213_big2_deal.sql"); await run("migrations/20261213_big2_deal.sql");
  eq([gone, await count(), await room(t)], [0, 1, before[0]], "R 回滾和套用各跑兩次都沒事，房間資料不變");
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
