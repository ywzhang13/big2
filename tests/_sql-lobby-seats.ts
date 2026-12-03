// 大老二、麻將等人階段的入座／離座函式（20261202_big2_room_kick.sql、20261203_mj_lobby_seats.sql）：PGlite 跑真的 SQL（老柯 2026-12-03）
//   M1 套用 → 回滾 → 再套用 → 重複套用都成功；回滾後函式和欄位不見、其他結構和套用前一字不差；房間、座位資料都保留
//   M2 只有伺服器（service_role）能執行，公開金鑰（anon）、一般登入（authenticated）不行
//   M3 缺少前置 migration 時拒絕套用、什麼都不改
//   M4 已經坐著的人用別的憑證再加入：回原座位，憑證雜湊不會被換掉（只知道玩家 id 的人搶不走座位）
// 行為和交錯在 tests/flow/flow-big2-lobby-race.ts、flow-mj-lobby-race.ts；十三支的回滾在 flow-thirteen-kick K8
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MIGRATIONS, SUPABASE_SETUP } from "./support/pg-mj";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const sql = (f: string) => readFileSync(path.join(MIGRATIONS, f), "utf8");
const errOf = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const BASE = ["../schema.sql", "../mahjong-schema.sql", "20261016_match_records.sql", "20261017_mahjong_login.sql", "20261019_mahjong_rls_enforce.sql", "20261120_mj_lobby_rename.sql", "20261120_big2_start_confirm.sql", "20261127_big2_rls_enforce.sql"];
const FILES = ["20261202_big2_room_kick", "20261203_mj_lobby_seats"];
const db = new PGlite();
await db.exec(SUPABASE_SETUP);
for (const f of BASE) await db.exec(sql(f));
/** 結構：欄位、函式（含原文和權限） */
const shape = async () => JSON.stringify([
  (await db.query(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`)).rows,
  (await db.query(`select proname, pg_get_functiondef(oid) d, proacl::text a from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' order by 1, 2`)).rows,
]);
const fns = async () => (await db.query<{ n: string }>(`select proname n from pg_proc where pronamespace = 'public'::regnamespace and proname in ('big2_lobby_join', 'big2_lobby_remove', 'mj_lobby_join', 'mj_lobby_remove') order by 1`)).rows.map((r) => r.n);
const ALL = ["big2_lobby_join", "big2_lobby_remove", "mj_lobby_join", "mj_lobby_remove"];
const U = "00000000-0000-4000-8000-000000000501";
await db.query(`insert into auth.users (id) values ($1)`, [U]);
const b2 = (await db.query<{ id: string }>(`insert into big2_rooms (code, host_id) values ('7001', 'h') returning id`)).rows[0].id;
const mj = (await db.query<{ id: string }>(`insert into mj_rooms (code, status, host_id) values ('7002', 'waiting', 'h') returning id`)).rows[0].id;
await db.query(`insert into big2_players (room_id, player_id, name, seat) values ($1, 'h', '房主', 0)`, [b2]);
await db.query(`insert into mj_players (room_id, player_id, name, seat, user_id) values ($1, 'h', '房主', 0, $2)`, [mj, U]);
const data = async () => JSON.stringify([(await db.query(`select id, code, host_id, status from big2_rooms union all select id, code, host_id, status from mj_rooms order by 2`)).rows, (await db.query(`select player_id, name, seat from big2_players union all select player_id, name, seat from mj_players`)).rows]);

// M1
{
  const s0 = await shape(), d0 = await data();
  for (const f of FILES) await db.exec(sql(`${f}.sql`));
  const s1 = await shape(), f1 = await fns();
  for (const f of [...FILES].reverse()) await db.exec(sql(`${f}_rollback.sql`));
  const s2 = await shape(), f2 = await fns();
  for (const f of FILES) await db.exec(sql(`${f}.sql`));
  const s3 = await shape();
  for (const f of FILES) await db.exec(sql(`${f}.sql`));
  eq([f1, f2, s2 === s0, s3 === s1, (await shape()) === s1, (await data()) === d0], [ALL, [], true, true, true, true],
    "M1 套用有 4 個函式；回滾後結構和套用前一字不差；再套用、重複套用都和第一次一樣；房間和座位資料全程不變");
}
// M2
{
  const out: Record<string, string> = {};
  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.exec(`set role ${role}`);
    const errs = [
      await errOf(db.query(`select big2_lobby_join($1, 'p-${role}', 'x', 'k')`, [b2])), await errOf(db.query(`select big2_lobby_remove($1, 'p-${role}', 'p-${role}', false)`, [b2])),
      await errOf(db.query(`select mj_lobby_join($1, 'h', 'x', $2)`, [mj, U])), await errOf(db.query(`select mj_lobby_remove($1, $2, 'nobody')`, [mj, U])),
    ];
    await db.exec("reset role");
    out[role] = errs.map((e) => (/permission denied for function/.test(e) ? "擋" : e || "可")).join("");
  }
  eq(out, { anon: "擋擋擋擋", authenticated: "擋擋擋擋", service_role: "可可可可" }, "M2 四個函式只有 service_role 能執行，anon、authenticated 都被擋");
}
// M3
{
  const empty = new PGlite();
  await empty.exec(SUPABASE_SETUP);
  await empty.exec(sql("../schema.sql"));
  const e1 = await errOf(empty.exec(sql("20261202_big2_room_kick.sql"))); await empty.exec("rollback");
  const e2 = await errOf(empty.exec(sql("20261203_mj_lobby_seats.sql"))); await empty.exec("rollback");
  const col = (await empty.query(`select 1 from information_schema.columns where table_name = 'big2_rooms' and column_name = 'kicked_ids'`)).rows.length;
  eq([/拒絕套用/.test(e1), /拒絕套用/.test(e2), col], [true, true, 0], "M3 缺少前置 migration 時兩份都拒絕套用，什麼都沒改");
}
// M4
{
  const join = async (p: string, k: string) => (await db.query<{ r: Record<string, unknown> }>(`select big2_lobby_join($1, $2, 'n', $3) r`, [b2, p, k])).rows[0].r;
  const hash = async () => (await db.query<{ k: string }>(`select key_hash k from big2_seat_keys where room_id = $1 and player_id = 'v'`, [b2])).rows[0].k;
  const a = await join("v", "本人"), b = await join("v", "冒用");
  eq([a, b, await hash()], [{ ok: true, seat: 1, rejoined: false, player_count: 2 }, { ok: true, seat: 1, rejoined: true }, "本人"], "M4 已經坐著的人再加入：回原座位，入座憑證的雜湊不會被換掉");
}
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
