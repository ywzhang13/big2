// 大老二底分（決策 126，老闆 2026-12-13：建房時可以選剩一張牌扣幾分）＋伺服器擋 J-Q-K-A-2。
// 記憶體 PostgreSQL（PGlite）跑正式站現況的 schema＋真的 migration，大老二路由、lib/big2/*Store.ts、對局紀錄的 store 都是真程式碼。
//   A 欄位還沒加（migration 沒跑）：底分 5 照常建房、打完、讀狀態；其他底分 503，不會默默當成 5
//   M migration：舊房變 5、只收 1～100；重跑一次沒事
//   V 建房驗證：不是 1～100 的整數都 400，沒有建出房間
//   S 底分 1、5、10、100：等人、出牌、結算三個階段都回 baseScore；每局結算、累計、對局紀錄都用這個底分
//   J 出牌：J-Q-K-A-2 不同花、同花都 400；上線前已經出在桌上的 J-Q-K-A-2 照當時的牌型比
//   R 回滾：欄位刪掉、房間還在，新程式照底分 5 跑
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") { // 大老二和對局紀錄的 store 要走真程式碼，自己重開一個行程
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1", TEST_SPECTATE_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}

const { PGlite } = await import("@electric-sql/pglite");
const { readFileSync } = await import("node:fs");
const { installPostgrest } = await import("../support/thirteen-postgrest");
const { SUPABASE_SETUP } = await import("../support/pg-mj");
const { asUser } = await import("../support/stub-auth");

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = new PGlite();
const run = (f: string) => db.exec(readFileSync(path.join(SUPA, f), "utf8"));
const MIG = "migrations/20261213_big2_base_score.sql", RB = "migrations/20261213_big2_base_score_rollback.sql";
await db.exec(SUPABASE_SETUP);
for (const f of ["schema.sql", "mahjong-schema.sql", "migrations/20261016_match_records.sql", "migrations/20261017_mahjong_login.sql",
  "migrations/20261019_mahjong_rls_enforce.sql", "migrations/20261120_big2_start_confirm.sql", "migrations/20261127_big2_rls_enforce.sql",
  "migrations/20261202_big2_room_kick.sql", "migrations/20261213_big2_deal.sql", "migrations/20261214_big2_rounds.sql"]) await run(f);
const BASE = "http://big2-base.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
installPostgrest(db, BASE, { anonKey: "test-anon-key" });

const { POST: create } = await import("../../app/api/game/create/route");
const { POST: join } = await import("../../app/api/game/join/route");
const { GET: state } = await import("../../app/api/game/state/route");
const { POST: readyCheck } = await import("../../app/api/game/ready-check/route");
const { POST: ready } = await import("../../app/api/game/ready/route");
const { POST: play } = await import("../../app/api/game/play/route");
const { POST: cont } = await import("../../app/api/game/continue/route");
const { closeBig2Room } = await import("../../lib/records/close");

type Res = { status: number; body: Record<string, unknown> };
const post = (fn: (r: Request) => Promise<Response>, body: object): Promise<Res> =>
  fn(new Request("http://x/api", { method: "POST", headers: asUser(body), body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const one = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0];
const rooms = async () => (await one<{ n: number }>(`select count(*)::int n from big2_rooms`)).n;

interface Table { roomId: string; code: string; ps: string[] }
async function seated(tag: string, extra: Record<string, unknown> = {}): Promise<Table> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}-${tag}`);
  const { code, roomId } = (await post(create, { hostId: ps[0], ...extra })).body as { code: string; roomId: string };
  for (const p of ps) await post(join, { code, playerId: p, name: "N" + p });
  return { roomId, code, ps };
}
const getState = async (t: Table): Promise<Record<string, unknown>> => {
  const url = `http://x/api/game/state?roomId=${t.roomId}&playerId=${t.ps[0]}`;
  const r = await state(Object.assign(new Request(url, { headers: asUser(t.ps[0]) }), { nextUrl: new URL(url) }) as unknown as Parameters<typeof state>[0]);
  return await r.json();
};
async function start(t: Table) {
  await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], proto: 2 });
  const { c } = await one<{ c: string }>(`select start_confirm->>'id' c from big2_rooms where id = $1`, [t.roomId]);
  for (const p of t.ps.slice(1)) await post(ready, { roomId: t.roomId, playerId: p, confirmId: c, proto: 2 });
}
const setHand = (t: Table, seat: number, cards: string[]) =>
  db.query(`update big2_players set hand = $3, card_count = $4 where room_id = $1 and player_id = $2`, [t.roomId, t.ps[seat], JSON.stringify(cards), cards.length]);
/** 這一局打到最後一張：a 剩一張、輪到 a 自由出牌，出掉就結束；b、c、d 剩 hands */
async function finishHand(t: Table, hands: string[][]): Promise<Res> {
  await setHand(t, 0, ["3S"]);
  for (let i = 0; i < 3; i++) await setHand(t, i + 1, hands[i]);
  await db.query(`update big2_rooms set current_turn = 0, last_play = null, pass_count = 0 where id = $1`, [t.roomId]);
  return post(play, { roomId: t.roomId, playerId: t.ps[0], cards: ["3S"] });
}
const again = async (t: Table) => { for (const p of t.ps) await post(cont, { roomId: t.roomId, playerId: p }); };
const scoresOf = (t: Table, s: Record<string, unknown>) => t.ps.map((p) => (s.scores as Record<string, number>)[p]);

// b 剩 2 張、沒有 2 → 2 份；c 剩 7 張、一張 2 → 7×2×2＝28 份；d 剩 10 張、兩張 2 → 10×4×2×2＝160 份；a 贏 190 份（份數 × 底分）
const H1 = [["4C", "5D"], ["4D", "6C", "7C", "8C", "9C", "10C", "2C"], ["4H", "5H", "6H", "7H", "8H", "9H", "10H", "JH", "2H", "2D"]];
const U1 = [190, -2, -28, -160];
// 第二局：b 1 張 → 1；c 1 張 2 → 2；d 3 張 → 3；a 贏 6
const H2 = [["4C"], ["2C"], ["4H", "5H", "6H"]];
const U2 = [6, -1, -2, -3];

// ═══ A 欄位還沒加 ═══
let old: Table;
{
  const before = await rooms();
  const ten = await post(create, { hostId: "x", baseScore: 10 });
  eq([ten.status, ten.body.error, typeof ten.body.message, await rooms()], [503, "base_score_unavailable", "string", before], "A1 欄位還沒加：底分 10 → 503 base_score_unavailable，沒有建出房間");
  const five = await post(create, { hostId: "x", baseScore: 5 }), none = await post(create, { hostId: "x" });
  const flags = (await db.query<{ records_enabled: boolean }>(`select records_enabled from big2_rooms where host_id = 'x'`)).rows.map((r) => r.records_enabled);
  eq([five.status, none.status, flags], [200, 200, [true, true]], "A2 欄位還沒加：底分 5、沒帶底分照常建房（照舊記對局紀錄）");
  old = await seated("old");
  const w = await getState(old);
  await start(old);
  const p = await getState(old);
  await finishHand(old, H1);
  const f = await getState(old);
  eq([w, p, f].map((s) => [s.status, s.baseScore]), [["waiting", 5], ["playing", 5], ["finished", 5]], "A3 欄位還沒加：等人、出牌、結算都讀得到狀態，baseScore 5");
  await again(old);
  eq(scoresOf(old, await getState(old)), U1.map((u) => u * 5), "A4 欄位還沒加：結算和原本固定 5 分一樣（950、-10、-140、-800）");
}

// ═══ M migration ═══
{
  await run(MIG); await run(MIG);
  const cols = await one(`select data_type, is_nullable, column_default from information_schema.columns where table_name = 'big2_rooms' and column_name = 'base_score'`);
  const all = (await db.query<{ base_score: number }>(`select distinct base_score from big2_rooms`)).rows.map((r) => r.base_score);
  eq([cols, all], [{ data_type: "integer", is_nullable: "NO", column_default: "5" }, [5]], "M1 migration（跑兩次也沒事）：base_score 整數、不能空、預設 5；舊房全部是 5");
  const bad: string[] = [];
  for (const v of ["0", "101", "-5", "null"]) { try { await db.exec(`update big2_rooms set base_score = ${v}`); bad.push(v); } catch { /* 擋下 */ } }
  eq(bad, [], "M2 資料庫擋下 0、101、負數、空值");
  await finishHand(old, H2); await again(old);
  eq([(await getState(old)).baseScore, scoresOf(old, await getState(old))], [5, U1.map((u, i) => (u + U2[i]) * 5)], "M3 套 migration 前就在打的房：套完繼續打，照 5 分累計");
}

// ═══ V 建房驗證 ═══
{
  const before = await rooms();
  const out: unknown[] = [];
  for (const v of [0, 101, 1.5, "10", "", -1, null, true, [10]]) { const r = await post(create, { hostId: "v", baseScore: v }); out.push([r.status, r.body.error]); }
  eq([out, await rooms()], [Array(9).fill([400, "bad_base_score"]), before], "V1 底分 0、101、1.5、字串、空字串、負數、null、true、陣列都 400 bad_base_score，沒有建出房間");
  const ok = [];
  for (const v of [1, 100]) { const r = await post(create, { hostId: "v", baseScore: v }); ok.push([r.status, (await one<{ b: number }>(`select base_score b from big2_rooms where id = $1`, [r.body.roomId])).b]); }
  eq(ok, [[200, 1], [200, 100]], "V2 底分上下限 1、100 都能建房，存的就是這個數字");
}

// ═══ S 各種底分 ═══
for (const [label, extra, base] of [["1", { baseScore: 1 }, 1], ["5", { baseScore: 5 }, 5], ["沒帶", {}, 5], ["10", { baseScore: 10 }, 10], ["100", { baseScore: 100 }, 100]] as const) {
  const t = await seated(`s${label}`, extra);
  const w = await getState(t);
  await start(t);
  const p = await getState(t);
  const last = await finishHand(t, H1);
  const f = await getState(t);
  eq([[w, p, f].map((s) => [s.status, s.baseScore]), last.body.gameOver], [[["waiting", base], ["playing", base], ["finished", base]], true], `S1 底分${label}：等人、出牌、結算都回 baseScore ${base}`);
  await again(t);
  const s1 = await getState(t);
  eq([s1.status, s1.baseScore, scoresOf(t, s1)], ["playing", base, U1.map((u) => u * base)], `S2 底分${label}：第一局 ${U1.map((u) => u * base).join("、")}（2 ×2、7 張 ×2、10 張再 ×2）；下一局底分不變`);
  // 第二局打完、還沒按繼續就清房：紀錄要把這一局也用同一個底分算進去
  await finishHand(t, H2);
  const row = (await db.query<never>(`select * from big2_rooms where id = $1`, [t.roomId])).rows[0] as Parameters<typeof closeBig2Room>[0] & { row_version: number };
  const players = (await db.query<never>(`select * from big2_players where room_id = $1`, [t.roomId])).rows;
  const closed = await closeBig2Room(row, players, "dissolved", { rowVersion: Number(row.row_version) });
  const rec = await one<{ id: string; settings: unknown }>(`select id, settings from match_records where room_id = $1`, [t.roomId]);
  const totals = (await db.query<{ s: number }>(`select total_score::int s from match_record_players where match_id = $1 order by seat`, [rec.id])).rows.map((r) => r.s);
  const set = rec.settings as { baseScore: number; totalHands: number };
  eq([closed, set.baseScore, set.totalHands, totals], [true, base, 8, U1.map((u, i) => (u + U2[i]) * base)], `S3 底分${label}：兩局累計寫進對局紀錄，紀錄也存底分`);
}

// ═══ J J-Q-K-A-2 ═══
{
  const t = await seated("jqk");
  await start(t);
  const turn = (last: unknown) => db.query(`update big2_rooms set current_turn = 0, last_play = $2, pass_count = 0 where id = $1`, [t.roomId, last === null ? null : JSON.stringify(last)]);
  const go = (cards: string[]) => post(play, { roomId: t.roomId, playerId: t.ps[0], cards });
  const MIX = ["JC", "QD", "KH", "AS", "2C"], SF = ["JH", "QH", "KH", "AH", "2H"];
  await setHand(t, 0, [...new Set([...MIX, ...SF])]); await turn(null);
  const a = await go(MIX), b = await go(SF);
  eq([a.status, a.body.error, b.status, b.body.error], [400, "無效的牌型", 400, "無效的牌型"], "J1 J-Q-K-A-2 不同花、同花都出不了（400 無效的牌型）");
  const legacy = { seat: 3, playerName: "舊", cards: MIX, combo: { type: "straight", rank: 15, suit: 0, cards: MIX } };
  await setHand(t, 0, ["4C", "10C", "JD", "QC", "KC", "AC", "2D", "3D", "4D", "5C", "6D"]);
  await turn(legacy); const single = await go(["4C"]);
  const low = await go(["10C", "JD", "QC", "KC", "AC"]);
  const top = await go(["2D", "3D", "4D", "5C", "6D"]);
  eq([single.status, low.status, top.status], [400, 400, 200], "J2 上線前已經出在桌上的 J-Q-K-A-2：照當時的順子比，單張和 10-J-Q-K-A 壓不過、2-3-4-5-6 壓得過");
}

// ═══ R 回滾 ═══
{
  const t = await seated("rb"); await start(t);
  const before = await rooms();
  await run(RB); await run(RB);
  const gone = await one<{ n: number }>(`select count(*)::int n from information_schema.columns where table_name = 'big2_rooms' and column_name = 'base_score'`);
  const s = await getState(t);
  const ten = await post(create, { hostId: "r", baseScore: 10 });
  eq([gone.n, await rooms(), s.status, s.baseScore, ten.status], [0, before, "playing", 5, 503], "R1 回滾（跑兩次也沒事）：欄位刪掉、房間都在；新程式照底分 5 跑，其他底分 503");
  await run(MIG);
  eq((await getState(t)).baseScore, 5, "R2 回滾後可以再套一次");
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
