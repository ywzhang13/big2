// 遊戲大廳 K1 的資料庫更新檔與退回檔（老柯 2026-12-18，決策 266／269）：20261218_lobby_k1.sql
// 記憶體 PostgreSQL（PGlite）跑正式站現況的 schema（十三支、撿紅點、麻將、大老二＋觀戰），照正式的順序套用。
//   M1 少了觀戰檔會拒絕、什麼都不改；可以重複套用；舊房 is_public 都是 false、舊座位頭像是 null；big2_players 的頭像欄不受影響
//   M2 已經有不是這份加的同名欄位：套用、退回都整份拒絕（審伯 R2）
//   C1 第 1～10 位不同的觀戰者同意成功，第 11 位回 full，那筆維持 pending
//   C2 同一人被兩家同意只算 1 位：滿 10 位時，已經被這桌同意過的人再被別家同意照樣成功，人數還是 10
//   C3 等待中、被拒、被收回的不算；收回一位就空出一位
//   C4 滿了照樣可以拒絕；過期、request_id 不對、已經處理過的回 gone；不同桌分開算
//   P  新函式只有 service_role 能執行
//   R  退回（跑兩次）後函式、欄位和套用前一模一樣，觀戰資料不動、舊函式照常；退回後可以再套一次
// 兩個同意同時進來不超過 10、讀完後申請被換掉／關房刪除不會假成功（審伯 R1）：PGlite 只有一條連線做不出真的併發，在本機真 PostgreSQL 17 測（.tmp/lobby-2026-12-18/k1/）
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
const run = async (f: string): Promise<string> => {
  try { await db.exec(readFileSync(path.join(DIR, `${f}.sql`), "utf8")); return "ok"; } catch (e) { await db.exec("rollback").catch(() => {}); return (e as Error).message; }
};
const rows = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;
const K1 = "20261218_lobby_k1";
const TABLES = ["mj_rooms", "th_rooms", "big2_rooms", "pr_rooms", "mj_players", "th_players", "pr_players", "big2_players"];
const snap = async () => JSON.stringify([
  await rows(`select p.proname, pg_get_functiondef(p.oid) d, p.proacl::text a, obj_description(p.oid) c from pg_proc p where pronamespace = 'public'::regnamespace and proname like 'mj_spectate%' order by 1`),
  await rows(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = any($1) order by 1, 2`, [TABLES])]);

// M1：觀戰檔還沒套 → 拒絕
const noSpectate = await snap();
const early = await run(K1);
eq([early.includes("拒絕套用"), await snap() === noSpectate], [true, true], "M1 少了 20261030_mahjong_spectate：拒絕，什麼都沒改");
if ((await run("20261030_mahjong_spectate")) !== "ok") throw new Error("觀戰檔套不上");
// 正式站的 big2_players 已經有 avatar_url（20261214_big2_rounds；這份 schema 沒套那一份，照正式補上）：K1 不加、退回也不能刪
await db.exec(`alter table big2_players add column avatar_url text`);
// M2（審伯 R2）：已經有同名欄位、但不是這份加的（沒有標註）→ 整份拒絕、什麼都不改
{
  await db.exec(`alter table th_players add column avatar_url text`);
  const s = await snap();
  const r = await run(K1);
  eq([r.includes("不是這份 migration 加的"), await snap() === s], [true, true], "M2 th_players 已經有別人加的 avatar_url：拒絕套用，什麼都沒改");
  await db.exec(`alter table th_players drop column avatar_url`);
}

// 舊房、舊座位（套用前就開著的）
const [mj] = await rows<{ id: string }>(`insert into mj_rooms (code, status, host_id) values ('1001', 'waiting', 'a') returning id`);
await db.query(`insert into mj_players (room_id, player_id, name, seat) values ($1, 'a', 'A', 0)`, [mj.id]);
await db.query(`insert into big2_rooms (code, status, host_id) values ('2001', 'waiting', 'a')`);
const before = await snap();
const twice = [await run(K1), await run(K1)];
const after = await snap();
const cols = await rows<{ t: string; c: string; n: string; d: string | null }>(
  `select table_name t, column_name c, is_nullable n, column_default d from information_schema.columns where table_schema = 'public' and column_name in ('is_public', 'avatar_url') and table_name = any($1) order by 1, 2`, [TABLES]);
eq(twice, ["ok", "ok"], "M1 可以重複套用");
eq(cols.map((x) => `${x.t}.${x.c}:${x.n}:${x.d}`), [
  "big2_players.avatar_url:YES:null", "big2_rooms.is_public:NO:false", "mj_players.avatar_url:YES:null", "mj_rooms.is_public:NO:false",
  "pr_players.avatar_url:YES:null", "pr_rooms.is_public:NO:false", "th_players.avatar_url:YES:null", "th_rooms.is_public:NO:false"], "M1 四張房間表 is_public 非空、預設 false；三張座位表加了 avatar_url，big2_players 原本就有");
eq([await rows(`select is_public from mj_rooms union all select is_public from big2_rooms`), await rows(`select avatar_url from mj_players`)],
  [[{ is_public: false }, { is_public: false }], [{ avatar_url: null }]], "M1 套用前就開著的房都是私人、舊座位頭像是 null");

// 觀戰：時間用 p_now 控制
const WIN = 30000, CAP = 10;
let t = Date.parse("2026-12-18T00:00:00Z");
const now = () => new Date(t).toISOString();
const ask = async (room: string, spec: string, target: string) => {
  const [r] = await rows<{ r: { ok: boolean; request_id: string } }>(`select mj_spectate_request($1, $2, $3, $2, null, $4, $5) r`, [room, spec, target, WIN, now()]);
  if (!r.r.ok) throw new Error(`申請失敗 ${spec}→${target}`);
  return r.r.request_id;
};
const answer = async (room: string, target: string, req: string, approve = true) =>
  (await rows<{ r: { ok: boolean; reason?: string } }>(`select mj_spectate_respond_capped($1, $2, $3, $4, $5, $6, $7) r`, [room, target, req, approve, WIN, CAP, now()]))[0].r;
const viewers = async (room: string) => (await rows<{ n: number }>(`select count(distinct spectator_id)::int n from mj_spectate where room_id = $1 and status = 'approved'`, [room]))[0].n;
const statusOf = async (req: string) => (await rows<{ s: string }>(`select status s from mj_spectate where request_id = $1`, [req]))[0]?.s;
const T = ["p0", "p1", "p2", "p3"];

// C1
{
  const R = "room-c1";
  const got = [];
  for (let i = 1; i <= 10; i++) got.push((await answer(R, T[i % 4], await ask(R, `s${i}`, T[i % 4]))).ok);
  const req11 = await ask(R, "s11", "p0");
  const r11 = await answer(R, "p0", req11);
  eq([got.every(Boolean), await viewers(R)], [true, 10], "C1 第 1～10 位同意都成功，這桌 10 位");
  eq([r11, await statusOf(req11), await viewers(R)], [{ ok: false, reason: "full" }, "pending", 10], "C1 第 11 位回 full，那筆維持 pending，人數不變");

  // C2：s1 已經被 p1 同意，再被 p2 同意
  const again = await answer(R, "p2", await ask(R, "s1", "p2"));
  eq([again, await viewers(R)], [{ ok: true }, 10], "C2 滿 10 位時，已經被這桌同意過的人再被另一家同意：成功，還是算 10 位");

  // C4：滿了照樣可以拒絕
  const rej = await answer(R, "p0", req11, false);
  eq([rej, await statusOf(req11)], [{ ok: true }, "rejected"], "C4 滿了照樣可以拒絕");

  // C3：收回就空出位子。p2 同意過 s2、s6、s10（只有 p2）和 s1（p1 也同意過）
  await rows(`select mj_spectate_revoke($1, 'p2', null, $2)`, [R, now()]);
  const nAfterRevoke = await viewers(R);
  const r12 = await answer(R, "p3", await ask(R, "s12", "p3"));
  eq([nAfterRevoke, r12, await viewers(R)], [7, { ok: true }, 8], "C3 p2 收回全部：s2、s6、s10 不算了，s1 還有 p1 同意照算＝7 位；空出的位子可以再同意");
}
{
  const R = "room-c3";
  for (let i = 1; i <= 9; i++) await answer(R, T[i % 4], await ask(R, `s${i}`, T[i % 4]));
  const pending = [await ask(R, "w1", "p0"), await ask(R, "w2", "p1")];
  await answer(R, "p2", await ask(R, "x1", "p2"), false); // 被拒
  const rv = await ask(R, "y1", "p3"); await answer(R, "p3", rv); await rows(`select mj_spectate_revoke($1, 'p3', $2, $3)`, [R, rv, now()]); // 同意後被收回
  eq(await viewers(R), 9, "C3 等待中 2 位、被拒 1 位、被收回 1 位都不算：還是 9 位");
  const tenth = await answer(R, "p0", pending[0]);
  const eleventh = await answer(R, "p1", pending[1]);
  eq([tenth, eleventh], [{ ok: true }, { ok: false, reason: "full" }], "C3 等待中的第一位同意＝第 10 位成功，下一位 full");

  // C4：gone
  const done = pending[0];
  const wrong = "00000000-0000-0000-0000-000000000000";
  const old = await ask(R, "z1", "p2"); t += WIN + 1;
  eq([await answer(R, "p0", done), await answer(R, "p0", wrong), await answer(R, "p2", old)].map((x) => x.reason),
    ["gone", "gone", "gone"], "C4 已經處理過、request_id 不對、過期：都回 gone");
  eq(await answer("room-other", "p0", await ask("room-other", "s1", "p0")), { ok: true }, "C4 不同桌分開算：這桌滿了，別桌照樣能同意");
}

// P
{
  const sig = "public.mj_spectate_respond_capped(text, text, uuid, boolean, int, int, timestamptz)";
  const can = await rows<{ r: string; ok: boolean }>(`select r, has_function_privilege(r, $1, 'execute') ok from unnest(array['anon', 'authenticated', 'service_role']) r`, [sig]);
  eq(can.map((x) => `${x.r}:${x.ok}`), ["anon:false", "authenticated:false", "service_role:true"], "P 新函式只有 service_role 能執行");
}

// R
{
  const data = async () => JSON.stringify(await rows(`select room_id, spectator_id, target_player_id, status from mj_spectate order by 1, 2, 3`));
  const d = await data();
  // R（審伯 R2）：七個欄位有一個不是這份加的（標註不對）→ 退回整份拒絕、一個欄位都不刪
  {
    const s = await snap();
    await db.exec(`comment on column th_rooms.is_public is null`);
    const r = await run(`${K1}_rollback`);
    eq([r.includes("不是 20261218_lobby_k1.sql 加的"), await snap() === s], [true, true], "R th_rooms.is_public 沒有這份的標註：拒絕退回，函式和七個欄位都還在");
    await db.exec(`comment on column th_rooms.is_public is 'lobby:20261218'`);
  }
  const back = [await run(`${K1}_rollback`), await run(`${K1}_rollback`)];
  eq([back, await snap() === before, await data() === d], [["ok", "ok"], true, true], "R 退回（跑兩次）：函式、欄位和套用前一模一樣，觀戰資料不動");
  const req = await ask("room-r", "s1", "p0");
  const [old] = await rows<{ r: boolean }>(`select mj_spectate_respond('room-r', 'p0', $1, true, $2, $3) r`, [req, WIN, now()]);
  eq([old.r, await run(K1), await snap() === after], [true, "ok", true], "R 退回後舊函式照常同意；可以再套一次，結果和第一次一樣");
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
