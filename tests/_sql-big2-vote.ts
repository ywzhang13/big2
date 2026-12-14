// 大老二解散投票的資料庫更新檔與退回檔（老柯 2026-12-14）：20261214_big2_vote.sql。記憶體 PostgreSQL（PGlite）照正式的順序套用。
//   V1 可以重複套用，原本的房間資料不變；新函式公開金鑰不能執行
//   V2 最後動作時間：出牌、過、按下一局、換人、發牌、狀態改變會更新；發起投票、改其他欄位不會；row_version 照舊每次 +1
//   V3 退回（跑兩次）後欄位、函式、trigger 和套用前一模一樣，進行中的投票不擋；可以再套一次
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupThirteenDb } from "./support/thirteen-pg";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../supabase/migrations");
const run = (f: string) => db.exec(readFileSync(path.join(DIR, `${f}.sql`), "utf8"));
const rows = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;
for (const f of ["20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_base_score", "20261213_big2_deal", "20261214_big2_rounds"]) await run(f);
const VOTE = "20261214_big2_vote";
const snap = async () => JSON.stringify([
  await rows(`select p.proname, pg_get_functiondef(p.oid) d, p.proacl::text a from pg_proc p where pronamespace = 'public'::regnamespace and proname like 'big2%' order by 1, 2`),
  await rows(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'big2_rooms' order by 1`),
  await rows(`select tgname, pg_get_triggerdef(oid) d from pg_trigger where tgrelid = 'public.big2_rooms'::regclass order by 1`)]);

const id = (await rows<{ id: string }>(`insert into big2_rooms (code, status, host_id, total_hands) values ('1001', 'waiting', 'a', 4) returning id`))[0].id;
for (const p of ["a", "b", "c", "d"]) await db.query(`select big2_lobby_join($1, $2, $2, 'hash')`, [id, p]);
const data = async () => JSON.stringify(await rows(`select id, code, status, total_hands, hand_no, history, scores, row_version, updated_at from big2_rooms`));
const before = await snap(), d0 = await data();
await run(VOTE);
const after = await snap();
await run(VOTE);
eq([await snap() === after, after !== before, await data() === d0, await rows(`select leave_request, last_action_at from big2_rooms`)], [true, true, true, [{ leave_request: null, last_action_at: null }]], "V1 可以重複套用；房間原本的資料和版本都沒變，新欄位是空的");
eq(await rows(`select has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') b from pg_proc p where proname = 'big2_touch_action'`), [{ a: false, b: false }], "V1 新函式公開金鑰不能執行");

const ver = async () => (await rows<{ v: number }>(`select row_version::int v from big2_rooms where id = $1`, [id]))[0].v;
/** 先把最後動作時間設成很久以前，做一次更新，看有沒有變新 */
const touched = async (f: () => Promise<unknown>) => {
  await db.query(`update big2_rooms set last_action_at = '2020-01-01' where id = $1`, [id]);
  const v = await ver();
  await f();
  return [(await rows<{ t: boolean }>(`select last_action_at > now() - interval '1 minute' t from big2_rooms where id = $1`, [id]))[0].t, await ver() - v];
};
const set = (sql: string) => () => db.query(`update big2_rooms set ${sql} where id = $1`, [id]);
const hands = JSON.stringify(Object.fromEntries(["a", "b", "c", "d"].map((p) => [p, ["3C"]])));
eq([
  await touched(async () => db.query(`select big2_deal($1, $2, '["waiting"]', $3, 0, null)`, [id, await ver(), hands])),
  await touched(set(`current_turn = 1, last_play = '{"seat":0}', pass_count = 0`)),
  await touched(set(`current_turn = 2, pass_count = 1`)),
  await touched(set(`status = 'finished'`)),
  await touched(set(`ready_players = '["a"]'`)),
], Array(5).fill([true, 1]), "V2 發牌、出牌、過、打完、按下一局都會更新最後動作時間，row_version 每次 +1");
eq([await touched(set(`leave_request = '{"requesterId":"a"}'`)), await touched(set(`leave_request = null`)), await touched(set(`scores = '{"a":1}'`))], Array(3).fill([false, 1]), "V2 發起、取消投票、改別的欄位不會更新");

await db.query(`update big2_rooms set leave_request = '{"requesterId":"a"}' where id = $1`, [id]);
await run(`${VOTE}_rollback`); await run(`${VOTE}_rollback`);
const back = await snap();
await db.query(`update big2_rooms set current_turn = 3 where id = $1`, [id]);
await run(VOTE);
eq([back === before, await snap() === after], [true, true], "V3 退回兩次：欄位、函式、trigger 和套用前一模一樣，退回後照樣出牌；可以再套一次");
console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
