// 大老二局數／房卡的資料庫更新檔與退回檔（老柯 2026-12-14）：20261214_big2_rounds.sql、20261214_big2_room_cards.sql。
// 記憶體 PostgreSQL（PGlite）跑正式站現況的 schema，照正式的順序套用。
//   M1 順序不對會拒絕（房卡檔先套、局數檔缺前置）；兩份都可以重複套用；舊房的資料不變、局數是空的
//   M2 舊程式的函式（big2_lobby_join）和沒有局數的房發牌照舊；有局數的房發滿就不發
//   M3 權限：新函式只有 service_role 能執行；公開金鑰讀不到大老二的表
//   M4 房卡：帳本收得下 big2、同一局只扣一次；玩家名單看得到正在打的大老二房；收益多一欄 big2、其他三款數字不變
//   R1 退回：有大老二的帳、還有新版開的房、順序不對都拒絕，什麼都不改
//   R3 舊房裡有登入入座的座位（沒有入座憑證）也拒絕，房間、座位、欄位、函式都不變；新版房沒人坐也拒絕；清掉之後可以退，純舊座位不擋
//   R2 退回後函式、限制、欄位和套用前一模一樣（重複跑也沒事）；退回後可以再套一次
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupThirteenDb } from "./support/thirteen-pg";
import { uidOf } from "./support/stub-auth";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../supabase/migrations");
/** 套一份檔案；失敗回錯誤訊息（整份取消），成功回 "ok" */
const run = async (f: string): Promise<string> => {
  try { await db.exec(readFileSync(path.join(DIR, `${f}.sql`), "utf8")); return "ok"; } catch (e) { await db.exec("rollback").catch(() => {}); return (e as Error).message; }
};
const rows = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;
const [ROUNDS, CARDS] = ["20261214_big2_rounds", "20261214_big2_room_cards"];
for (const f of ["20261120_room_cards", "20261120_room_card_charge_definer", "20261120_room_cards_ledger_all", "20261208_room_card_revenue",
  "20261209_pickred_room_cards", "20261120_big2_start_confirm", "20261127_big2_rls_enforce"]) { const r = await run(f); if (r !== "ok") throw new Error(`${f}：${r}`); }
const early = await run(ROUNDS); // 還沒有踢人、發牌函式
for (const f of ["20261202_big2_room_kick", "20261213_big2_base_score", "20261213_big2_deal"]) { const r = await run(f); if (r !== "ok") throw new Error(`${f}：${r}`); }

/** 和這兩份有關的全部定義：函式原文、說明、權限、欄位、限制 */
const snap = async () => JSON.stringify([
  await rows(`select p.proname, pg_get_functiondef(p.oid) d, p.proacl::text a, obj_description(p.oid) c from pg_proc p where pronamespace = 'public'::regnamespace and (proname like 'big2%' or proname like 'room_card%') order by 1, 2`),
  await rows(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_name in ('big2_rooms', 'big2_players') order by 1, 2`),
  await rows(`select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid in ('public.room_card_ledger'::regclass, 'public.big2_rooms'::regclass) order by 1`),
  await rows(`select indexname from pg_indexes where tablename in ('big2_rooms', 'big2_players') order by 1`)]);

const U = ["a", "b", "c", "d"].map(uidOf);
for (const u of U) await db.query(`insert into auth.users (id) values ($1)`, [u]);
const room = async (code: string) => (await rows<{ id: string }>(`insert into big2_rooms (code, status, host_id) values ($1, 'waiting', 'a') returning id`, [code]))[0].id;
const old = await room("1001");
for (const p of ["a", "b", "c", "d"]) await db.query(`select big2_lobby_join($1, $2, $2, 'hash')`, [old, p]);
const HANDS = JSON.stringify(Object.fromEntries(["a", "b", "c", "d"].map((p) => [p, ["3C"]])));
const deal = async (id: string) => {
  const v = (await rows<{ v: number }>(`select row_version::int v from big2_rooms where id = $1`, [id]))[0].v;
  return (await rows<{ r: unknown }>(`select big2_deal($1, $2, '["waiting","finished"]', $3, 0, null) r`, [id, v, HANDS]))[0].r !== null;
};
const oldRow = async () => (await rows(`select id, code, status, host_id, scores, base_score, row_version from big2_rooms where id = $1`, [old]))[0];
const revenue = async () => (await rows<{ r: Record<string, unknown>[] }>(`select room_card_revenue_daily(null, '') r`))[0].r.map((d) => [d.mahjong, d.thirteen, d.pickred, d.big2]);
const charge = async (game: string, roomId: string, no: number) => (await rows<{ n: number }>(`select room_card_charge($1, $2, '9', $3, $4::uuid[], null) n`, [game, roomId, no, U]))[0].n;

await charge("mahjong", "m", 1); await charge("thirteen", "t", 1); await charge("pickred", "p", 1);
const before = await snap(), oldBefore = JSON.stringify(await oldRow()), revBefore = await revenue();

// M1
const cardsFirst = await run(CARDS);
eq([early.includes("拒絕套用"), cardsFirst.includes("拒絕套用"), await snap() === before], [true, true, true], "M1 順序不對：少了前置、房卡檔先套都拒絕，什麼都沒改");
const applied = [await run(ROUNDS), await run(CARDS)], after = await snap();
const again = [await run(ROUNDS), await run(CARDS)];
eq([applied, again, await snap() === after, JSON.stringify(await oldRow()) === oldBefore], [["ok", "ok"], ["ok", "ok"], true, true], "M1 照順序套用，重複套用結果一樣，舊房資料沒變");
eq(await rows(`select total_hands, hand_no, history, host_user_id, kicked_user_ids from big2_rooms where id = $1`, [old]), [{ total_hands: null, hand_no: 0, history: [], host_user_id: null, kicked_user_ids: [] }], "M1 舊房：局數是空的（照舊規則）");

// M2
{
  const out: unknown[] = [];
  for (let i = 0; i < 6; i++) { out.push(await deal(old)); await db.query(`update big2_rooms set status = 'finished' where id = $1`, [old]); }
  const fresh = await room("1002");
  const j = (await rows<{ r: object }>(`select big2_lobby_join($1, 'z', 'z', 'hash') r`, [fresh]))[0].r;
  eq([out, (await rows<{ h: number }>(`select hand_no h from big2_rooms where id = $1`, [old]))[0].h, j], [Array(6).fill(true), 0, { ok: true, seat: 0, rejoined: false, player_count: 1 }], "M2 沒有局數的房連發 6 局都照發、不記局號；舊程式的入座函式照常");
  const bad: string[] = [];
  for (const v of [5, 0, 32]) try { await db.query(`update big2_rooms set total_hands = $2 where id = $1`, [fresh, v]); bad.push(String(v)); } catch { /* 擋下 */ }
  await db.query(`delete from big2_rooms where id = $1`, [fresh]);
  eq(bad, [], "M2 資料庫擋下 4／8／16 以外的局數");
}
const neu = await room("2002");
await db.query(`update big2_rooms set total_hands = 4, host_user_id = $2 where id = $1`, [neu, U[0]]);
{
  for (const [i, p] of ["a", "b", "c", "d"].entries()) await db.query(`select big2_seat_join($1, $2, $2, $3, null)`, [neu, p, U[i]]);
  const out: unknown[] = [];
  for (let i = 0; i < 6; i++) { out.push(await deal(neu)); await db.query(`update big2_rooms set status = 'finished' where id = $1`, [neu]); }
  eq([out, (await rows<{ h: number }>(`select hand_no h from big2_rooms where id = $1`, [neu]))[0].h], [[true, true, true, true, false, false], 4], "M2 4 局的房：發滿 4 局就不發，局號停在 4");
}

// M3
eq(await rows(`select has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') b, has_function_privilege('service_role', p.oid, 'execute') c from pg_proc p where proname in ('big2_seat_join', 'big2_lobby_remove', 'big2_deal', 'room_card_charge', 'room_card_players', 'room_card_revenue_daily')`),
  Array(6).fill({ a: false, b: false, c: true }), "M3 六個函式都只有 service_role 能執行");
eq(await rows(`select has_table_privilege('anon', 'public.big2_rooms', 'select') r, has_table_privilege('anon', 'public.big2_players', 'select') p`), [{ r: false, p: false }], "M3 公開金鑰照舊讀不到大老二的表");

// M4
{
  eq([await revenue(), revBefore], [revBefore.map((d) => [...d.slice(0, 3), 0]), revBefore], "M4 還沒扣大老二：其他三款的收益數字不變，多一欄 big2＝0");
  const n = [await charge("big2", neu, 1), await charge("big2", neu, 1), await charge("big2", neu, 2)];
  const bal = (await rows<{ balance: number }>(`select balance from room_card_accounts where user_id = any($1::uuid[])`, [U])).map((r) => r.balance);
  eq([n, bal, await revenue()], [[4, 0, 4], [-5, -5, -5, -5], revBefore.map((d) => [...d.slice(0, 3), 8])], "M4 大老二扣卡：同一局重送不再扣，收益 big2 欄有數字");
  await db.query(`update big2_rooms set status = 'playing' where id = $1`, [neu]);
  const playing = async () => [...new Set((await rows<{ user_id: string; playing_game: string; playing_code: string }>(`select * from room_card_players()`)).filter((r) => U.includes(r.user_id)).map((r) => `${r.playing_game}/${r.playing_code}`))];
  const on = await playing();
  await db.query(`update big2_rooms set status = 'waiting' where id = $1`, [neu]);
  eq([on, await playing()], [["big2/2002"], ["null/null"]], "M4 後台玩家名單：看得到正在打的大老二房");
}

// R1
{
  const s = await snap();
  const a = await run(`${CARDS}_rollback`), b = await run(`${ROUNDS}_rollback`);
  eq([a.includes("拒絕回滾"), b.includes("拒絕回滾"), await snap() === s], [true, true, true], "R1 有大老二的帳、還有新版開的房：兩份退回都拒絕，什麼都沒改");
  // 帳本只能新增；記憶體測試庫暫時關掉觸發器清掉大老二的帳，才測得到退回（正式站不能這樣做）
  await db.exec(`set session_replication_role = replica; delete from room_card_ledger where game = 'big2'; set session_replication_role = origin;`);
  await db.query(`delete from big2_rooms where id = $1`, [neu]);
  const c = await run(`${ROUNDS}_rollback`);
  eq([c.includes("20261214_big2_room_cards_rollback"), await snap() === s], [true, true], "R1 順序不對（先退局數檔）：拒絕");
}
// R3（審伯 2026-12-14）
{
  eq(await run(`${CARDS}_rollback`), "ok", "R3 前提：房卡檔先退");
  const s = await snap();
  const data = async () => JSON.stringify([await rows(`select * from big2_rooms order by id`), await rows(`select * from big2_players order by id`), await rows(`select * from big2_seat_keys order by room_id, player_id`)]);
  const mixed = await room("3003"); // 沒有局數的舊房：一個舊座位、一個登入入座的座位
  await db.query(`select big2_lobby_join($1, 'm1', 'm1', 'hash')`, [mixed]);
  await db.query(`select big2_seat_join($1, 'm2', 'm2', $2, null)`, [mixed, U[0]]);
  const keys = (await rows(`select player_id from big2_seat_keys where room_id = $1`, [mixed]));
  const d1 = await data(), a = await run(`${ROUNDS}_rollback`);
  eq([keys, a.includes("登入入座的座位"), await snap() === s, await data() === d1], [[{ player_id: "m1" }], true, true, true], "R3 舊房混了登入入座的座位：拒絕退回，資料、欄位、函式都沒變");
  await db.query(`delete from big2_rooms where id = $1`, [mixed]);
  const empty = await room("3004"); // 新版開的房，還沒有人坐
  await db.query(`update big2_rooms set total_hands = 8 where id = $1`, [empty]);
  const d2 = await data(), b = await run(`${ROUNDS}_rollback`);
  eq([b.includes("total_hands 不是 null"), await snap() === s, await data() === d2], [true, true, true], "R3 新版開的房（還沒人坐）：照樣拒絕，什麼都沒變");
  await db.query(`delete from big2_rooms where id = $1`, [empty]);
  eq(await rows(`select count(*)::int n, count(user_id)::int u from big2_players`), [{ n: 4, u: 0 }], "R3 清掉之後只剩純舊座位（下面 R2 退得掉）");
}
// R2
{
  await db.query(`update big2_rooms set status = 'waiting' where id = $1`, [old]);
  const back = [await run(`${CARDS}_rollback`), await run(`${CARDS}_rollback`), await run(`${ROUNDS}_rollback`), await run(`${ROUNDS}_rollback`)];
  const s = await snap();
  eq([back, s === before], [Array(4).fill("ok"), true], "R2 退回（各跑兩次）：函式原文、權限、限制、欄位、索引和套用前一模一樣");
  eq([await deal(old), [await run(ROUNDS), await run(CARDS)], await snap() === after], [true, ["ok", "ok"], true], "R2 退回後舊房照常發牌；可以再套一次，結果和第一次一樣");
}
console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
