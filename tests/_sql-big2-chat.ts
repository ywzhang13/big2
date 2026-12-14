// 大老二聊天的資料庫更新檔與退回檔（老柯 2026-12-15）：20261215_big2_chat.sql。記憶體 PostgreSQL（PGlite）照正式的順序套用。
//   C1 可以重複套用；只改兩個聊天函式，權限照舊（只有 service_role 能執行），聊天資料不變
//   C2 套用前大老二聊天會被當成房間已關、也會被別款的聊天清掉；套用後四款都能寫、互相不會清掉，房間不在的照樣清掉
//   C3 退回（跑兩次）後兩個函式和套用前一模一樣；可以再套一次
//   C4 聊天函式被別份更新檔改過就拒絕，套用和退回都什麼都不改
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
const CHAT = "20261215_big2_chat";
type Fn = { n: string; d: string; a: string; c: string };
const snap = () => rows<Fn>(`select proname n, pg_get_functiondef(oid) d, proacl::text a, obj_description(oid, 'pg_proc') c from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' order by 1, oid`);
const str = async () => JSON.stringify(await snap());
const refused = async (f: string) => { try { await run(f); return "成功"; } catch (e) { await db.exec("rollback"); return (e as Error).message.slice(0, 4); } };

const ids: Record<string, string> = {};
for (const [g, sql] of [["mj", `insert into mj_rooms (code, status) values ('1001', 'waiting') returning id`], ["th", `insert into th_rooms (code, host_id) values ('1002', 'h') returning id`],
  ["pr", `insert into pr_rooms (code, host_id) values ('1003', 'h') returning id`], ["big2", `insert into big2_rooms (code, status, host_id) values ('1004', 'waiting', 'h') returning id`]] as const) ids[g] = (await rows<{ id: string }>(sql))[0].id;
let k = 0;
const post = async (room: string) => Number((await rows<{ w: number }>(`select mj_chat_post($1, $2, 'text', 2000, 5, 15000, 15000, '{"text":"hi"}', 200) w`, [room, `u${++k}`]))[0].w);
const orphan = (room: string) => db.query(`insert into mj_chat_messages (room_id, msg) values ($1, '{}')`, [room]);
const counts = async () => Object.fromEntries(await Promise.all([...Object.entries(ids), ["gone", "gone"]].map(async ([g, id]) => [g, (await rows<{ n: number }>(`select count(*)::int n from mj_chat_messages where room_id = $1`, [id]))[0].n])));

const before = await snap();
await orphan(ids.big2);
const old = [await post(ids.big2), await post(ids.mj), (await counts()).big2];
await run(CHAT);
const after = await snap();
const c1 = await counts();
await run(CHAT);
eq([await str() === JSON.stringify(after), after.filter((f, i) => f.d !== before[i].d).map((f) => f.n), after.every((f, i) => f.n === before[i].n && f.a === before[i].a), JSON.stringify(await counts()) === JSON.stringify(c1)],
  [true, ["mj_chat_append", "mj_chat_lock_room"], true, true], "C1 可以重複套用；所有函式裡只有兩個聊天函式的內容變了，權限和聊天資料都沒變");
eq(await rows(`select p.proname n, has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') b, has_function_privilege('service_role', p.oid, 'execute') s from pg_proc p where proname in ('mj_chat_append', 'mj_chat_lock_room') order by 1`),
  ["mj_chat_append", "mj_chat_lock_room"].map((n) => ({ n, a: false, b: false, s: true })), "C1 兩個函式還是只有 service_role 能執行");

eq(old, [-1, 0, 0], "C2 套用前：大老二送聊天回房間已關，麻將一有人講話就把大老二的聊天清掉（所以一定要先套這份再推程式）");
await db.exec(`delete from mj_chat_messages`);
const w: number[] = [];
for (const g of ["big2", "mj", "th", "pr", "big2"]) { await orphan("gone"); w.push(await post(ids[g])); }
eq([w, await counts(), await post("gone")], [[0, 0, 0, 0, 0], { mj: 1, th: 1, pr: 1, big2: 2, gone: 0 }, -1], "C2 套用後：四款都寫得進去、互相不會清掉；房間不在的聊天照樣清掉、也寫不進去");
await db.query(`delete from big2_rooms where id = $1`, [ids.big2]);
await post(ids.th);
eq([await post(ids.big2), (await counts()).big2], [-1, 0], "C2 大老二房間關了：寫不進去，漏刪的聊天由下一則任何房的聊天清掉");

await run(`${CHAT}_rollback`); await run(`${CHAT}_rollback`);
const back = await str();
await run(CHAT);
eq([back === JSON.stringify(before), await str() === JSON.stringify(after)], [true, true], "C3 退回兩次：所有函式（內容、權限、註記）和套用前一模一樣；可以再套一次");

await db.exec(`comment on function public.mj_chat_lock_room(text) is 'mj_chat_history:20261113 thirteen:20261117 pickred:20261209 big2:20261215 next:20270101'`);
const newer = await str();
eq([await refused(CHAT), await refused(`${CHAT}_rollback`), await str() === newer], ["拒絕套用", "拒絕回滾", true], "C4 聊天函式被更後面的更新檔改過：套用、退回都拒絕，什麼都沒改");
console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
