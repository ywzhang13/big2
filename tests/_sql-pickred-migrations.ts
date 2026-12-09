// 撿紅點兩份 migration 本身（老柯 2026-12-09）：記憶體 PostgreSQL 跑真的 SQL。
//   M1 rooms：套用後四個改寫的函式（關房、聊天兩支、my_matches）都認得 pickred；再套一次被拒；
//      有撿紅點房間時回滾被拒、什麼都沒改；清掉後回滾 → 四個函式和套用前一字不差、表和限制都回原樣；可以再套一次（跟第一次一樣）
//   M2 pr_lobby_* 只有 service_role 能執行（anon、authenticated 不行）；pr_rooms／pr_players 開 RLS
//   M3 room_cards：room_card_charge 套用後仍是 SECURITY DEFINER＋search_path（create or replace 不寫會被換回預設）；重套無害；
//      有撿紅點扣卡帳時回滾被拒；清掉後回滾 → 三個函式和套用前一字不差、仍是 SECURITY DEFINER；可以再套一次
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SUPABASE_SETUP } from "./support/pg-mj";
import { setupThirteenDb } from "./support/thirteen-pg";

const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../supabase/migrations");
const sql = (f: string) => readFileSync(path.join(MIG, f), "utf8");
const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
/** 套一份 SQL：被 raise 拒絕回「拒絕」（檔案自己開了 begin，失敗後要 rollback 收掉交易） */
const refused = async (db: PGlite, f: string) => {
  try { await db.exec(sql(f)); return "套用成功"; } catch (e) { await db.exec("rollback"); return (e as Error).message.startsWith("拒絕") ? "拒絕" : (e as Error).message; }
};
const fns = async (db: PGlite, names: string[]) => (await db.query<{ n: string; h: string; p: boolean; d: boolean; c: string[] | null }>(
  `select proname n, md5(prosrc) h, prosrc ~ 'pickred|pr_rooms' p, prosecdef d, proconfig c from pg_proc where proname = any($1) order by 1`, [names])).rows;

// ---------- M1、M2 rooms ----------
{
  const ROOM_FNS = ["close_room_with_record", "mj_chat_append", "mj_chat_lock_room", "my_matches"];
  const db = await setupThirteenDb({ pickred: false });
  const tableState = async () => [
    (await db.query<{ n: number }>(`select count(*)::int n from pg_class where relname in ('pr_rooms', 'pr_players')`)).rows[0].n,
    (await db.query<{ d: string }>(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'match_records_game_check'`)).rows[0].d,
    (await db.query<{ n: number }>(`select count(*)::int n from pg_proc where proname like 'pr_lobby_%'`)).rows[0].n,
  ];
  const before = await fns(db, ROOM_FNS);
  const tBefore = await tableState();
  await db.exec(sql("20261209_pickred_rooms.sql"));
  const applied = await fns(db, ROOM_FNS);
  const tApplied = await tableState();
  eq([applied.map((f) => f.p), applied.map((f, i) => f.h !== before[i].h), tApplied[0], String(tApplied[1]).includes("pickred"), tApplied[2], await refused(db, "20261209_pickred_rooms.sql")],
    [[true, true, true, true], [true, true, true, true], 2, true, 3, "拒絕"], "M1 套用：四個函式都改成認得 pickred、建 pr_rooms／pr_players、對局限制加 pickred、三支 pr_lobby_*；再套一次被拒");

  const priv = (await db.query<{ f: string; anon: boolean; auth: boolean; svc: boolean }>(
    `select p.proname f, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth,
            has_function_privilege('service_role', p.oid, 'execute') svc from pg_proc p where p.proname like 'pr_lobby_%' order by 1`)).rows;
  const rls = (await db.query<{ r: string; rls: boolean }>(`select relname r, relrowsecurity rls from pg_class where relname in ('pr_players', 'pr_rooms') order by 1`)).rows;
  eq([priv.map((p) => [p.f, p.anon, p.auth, p.svc]), rls.map((r) => [r.r, r.rls])],
    [[["pr_lobby_join", false, false, true], ["pr_lobby_kick", false, false, true], ["pr_lobby_leave", false, false, true]], [["pr_players", true], ["pr_rooms", true]]],
    "M2 pr_lobby_* 只有 service_role 能執行；pr_rooms／pr_players 開 RLS");

  await db.query(`insert into pr_rooms (code, host_id, game_state) values ('7777', 'h', '{}'::jsonb)`);
  const r1 = await refused(db, "20261209_pickred_rooms_rollback.sql");
  const stillApplied = JSON.stringify(await fns(db, ROOM_FNS)) === JSON.stringify(applied);
  await db.query(`delete from pr_rooms`);
  await db.exec(sql("20261209_pickred_rooms_rollback.sql"));
  const back = await fns(db, ROOM_FNS);
  const tBack = await tableState();
  await db.exec(sql("20261209_pickred_rooms.sql"));
  const again = await fns(db, ROOM_FNS);
  eq([r1, stillApplied, JSON.stringify(back) === JSON.stringify(before), JSON.stringify(tBack) === JSON.stringify(tBefore), JSON.stringify(again) === JSON.stringify(applied)],
    ["拒絕", true, true, true, true],
    "M1 回滾：有撿紅點房間時被拒、什麼都沒改；清掉後回滾 → 四個函式、表、限制、pr_lobby_* 都和套用前一模一樣；再套一次跟第一次一樣");
}

// ---------- M3 room_cards ----------
{
  const CARD_FNS = ["room_card_charge", "room_card_players", "room_card_revenue_daily"];
  const db = new PGlite();
  await db.exec(SUPABASE_SETUP);
  await db.exec(`alter table auth.users add column raw_user_meta_data jsonb not null default '{}';
    create table public.mj_rooms (id uuid primary key, code text, status text); create table public.mj_players (room_id uuid, user_id uuid);
    create table public.th_rooms (id uuid primary key, code text, status text); create table public.th_players (room_id uuid, user_id uuid);
    create table public.pr_rooms (id uuid primary key, code text, status text); create table public.pr_players (room_id uuid, user_id uuid);`);
  for (const f of ["20261120_room_cards.sql", "20261120_room_card_charge_definer.sql", "20261120_room_cards_ledger_all.sql", "20261208_room_card_revenue.sql"]) await db.exec(sql(f));
  const before = await fns(db, CARD_FNS);
  await db.exec(sql("20261209_pickred_room_cards.sql"));
  const applied = await fns(db, CARD_FNS);
  const charge = applied.find((f) => f.n === "room_card_charge")!;
  eq([applied.map((f) => f.p), charge.d, charge.c, await refused(db, "20261209_pickred_room_cards.sql"), JSON.stringify(await fns(db, CARD_FNS)) === JSON.stringify(applied)],
    [[true, true, true], true, ["search_path=public, pg_temp"], "套用成功", true],
    "M3 套用：三個函式都認得 pickred；room_card_charge 仍是 SECURITY DEFINER、search_path=public, pg_temp；再套一次無害（全是 create or replace，結果不變）");

  const U = "00000000-0000-4000-8000-0000000000a1";
  await db.query(`insert into auth.users (id, raw_app_meta_data) values ($1, '{"provider":"custom:line"}')`, [U]);
  const n = (await db.transaction(async (tx) => { await tx.exec("set local role service_role");
    return tx.query<{ n: number }>(`select public.room_card_charge('pickred', 'r1', '1234', 1, array[$1::uuid], null) n`, [U]); })).rows[0].n;
  const r1 = await refused(db, "20261209_pickred_room_cards_rollback.sql");
  const stillApplied = JSON.stringify(await fns(db, CARD_FNS)) === JSON.stringify(applied);
  // 帳本只能新增（觸發器擋刪除）；這裡只為了模擬「沒有撿紅點帳的環境」，暫時略過觸發器
  await db.exec(`set session_replication_role = replica; delete from room_card_ledger where game = 'pickred'; set session_replication_role = default;`);
  await db.exec(sql("20261209_pickred_room_cards_rollback.sql"));
  const back = await fns(db, CARD_FNS);
  const prAfter = await db.query(`select public.room_card_charge('pickred', 'r2', '1234', 1, array[$1::uuid], null)`, [U]).then(() => "收了", () => "擋下");
  await db.exec(sql("20261209_pickred_room_cards.sql"));
  const again = await fns(db, CARD_FNS);
  eq([n, r1, stillApplied, JSON.stringify(back) === JSON.stringify(before), back.find((f) => f.n === "room_card_charge")!.d, prAfter, JSON.stringify(again) === JSON.stringify(applied)],
    [1, "拒絕", true, true, true, "擋下", true],
    "M3 service_role 扣得到撿紅點 1 張；有撿紅點扣卡帳時回滾被拒、什麼都沒改；清掉後回滾 → 三個函式和套用前一字不差（仍是 SECURITY DEFINER）、撿紅點扣卡被擋；再套一次跟第一次一樣");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
