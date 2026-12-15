// 關房時清舊觀戰資料（審伯 2026-12-04 必修 R1；老柯）：只清「房間已經不在」而且超過 7 天的。四款共用 mj_spectate，任一款關房都會清到別款的列。
// 觀戰 store、對局紀錄 store、十三支路由都走真程式碼，接記憶體 PostgreSQL（真 migration）。
//   C1 四款各有一間還在的房（2026-12-15 加撿紅點、大老二），帶 8 天前的觀戰同意：十三支別房關閉、麻將別房關閉後都還在；房間不在的 8 天前刪掉、6 天前留著
//   C2 查房間、查紀錄、刪除失敗：什麼都不刪、房間照樣關
//   C4 撿紅點、大老二的房不在了就照樣清掉
//   C5 麻將紀錄走真的 store：整場統計 handStats 存進 settings、讀摘要帶出來（格式不對、舊房沒有就不帶）；摘要沒有帳號 id、玩家 id（阿妍規劃 K2）
//   C3 開了超過 7 天的房剛打完最後一局（同意是 8 天前的）：兩款的別房關閉後，比牌中的觀戰者照樣收到互動；紀錄超過 7 天後才清掉
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.env.TEST_SPECTATE_REAL_DB !== "1") { // store 要走真程式碼，自己重開一個行程
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_SPECTATE_REAL_DB: "1", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" } });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr);
  process.exit(r.status ?? 1);
}

const { setTotalHands, setupThirteenDb } = await import("../support/thirteen-pg");
const { tokens } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const { POST: createRoute } = await import("../../app/api/thirteen/create/route");
const { POST: joinRoute } = await import("../../app/api/thirteen/join/route");
const { POST: startRoute } = await import("../support/thirteen-start-all");
const { GET: stateRoute } = await import("../../app/api/thirteen/state/route");
const { POST: submitRoute } = await import("../../app/api/thirteen/submit/route");
const { POST: leaveRoute } = await import("../../app/api/thirteen/leave/route");
const { POST: effectRoute } = await import("../../app/api/thirteen/effect/route");
const { closeMahjongRow, endedResponse } = await import("../../lib/records/close");
const { spectatorChannelName } = await import("../../lib/mahjong/access");
const { autoArrange } = await import("../../lib/thirteen/arrange");
const { ruleOf } = await import("../support/thirteen-rule");
type Card = import("../../lib/thirteen/cards").Card;

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
await db.exec(readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations/20261030_mahjong_spectate.sql"), "utf8"));

const PIDS = ["e0", "e1", "e2", "e3"];
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = { id: `00000000-0000-4000-8000-0000000003a${i}`, displayName: null, pictureUrl: null, isGuest: false }; });
const WATCH = "00000000-0000-4000-8000-0000000003c9";
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string) {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
/** 一筆幾天前申請、已同意的觀戰 */
const seed = (room: string, days: number) => db.query(
  `insert into mj_spectate values ($1, $2, 'e1', gen_random_uuid(), 'approved', '觀戰員', null, now() - make_interval(days => $3), now() - make_interval(days => $3))`, [room, WATCH, days]);
const has = async (room: string) => (await db.query(`select 1 from mj_spectate where room_id = $1`, [room])).rows.length > 0;
const left = (...rooms: string[]) => Promise.all(rooms.map(has));
const exists = async (table: string, id: string) => (await db.query(`select 1 from ${table} where id = $1`, [id])).rows.length > 0;

type Room = { roomId: string; code: string };
async function thRoom(players: string[]): Promise<Room> {
  const c = (await post(createRoute, { hostId: players[0], arrangeSec: 60, totalHands: 8 }, players[0])).body as Room;
  for (const p of players) await post(joinRoute, { code: c.code, playerId: p, name: p }, p);
  return c;
}
/** 開一間十三支再關掉（最後一個人離開），回傳有沒有真的關 */
async function closeThirteenRoom(): Promise<boolean> {
  const r = await thRoom(["e3"]);
  await post(leaveRoute, { roomId: r.roomId, playerId: "e3" }, "e3");
  return !(await exists("th_rooms", r.roomId));
}
let mjCode = 9000;
const mjRoom = async () => (await db.query<{ id: string; code: string; row_version: number }>(`insert into mj_rooms (code) values ($1) returning id, code, row_version`, [String(mjCode++)])).rows[0];
async function closeMahjong(): Promise<boolean> {
  const r = await mjRoom();
  return (await closeMahjongRow({ ...r, game_state: null })) && !(await exists("mj_rooms", r.id));
}
const GONE8 = "00000000-0000-4000-8000-00000000d008", GONE6 = "00000000-0000-4000-8000-00000000d006"; // 房間不在的

const CLOSERS = [["十三支", closeThirteenRoom], ["麻將", closeMahjong]] as const;
const openTh = await thRoom(["e0"]), openMj = await mjRoom();
// 進行中的撿紅點、大老二：只看房間在不在，直接建一列
const openOf = async (t: string) => (await db.query<{ id: string }>(`insert into ${t} (code, status, host_id) values ('8001', 'playing', 'h') returning id`)).rows[0].id;
const openPr = await openOf("pr_rooms"), openB2 = await openOf("big2_rooms");
const OPEN = [openTh.roomId, openMj.id, openPr, openB2];
for (const id of OPEN) await seed(id, 8);
await seed(GONE6, 6);

// C1
for (const [game, close] of CLOSERS) {
  await seed(GONE8, 8);
  eq([await close(), await left(...OPEN, GONE6, GONE8)], [true, [true, true, true, true, true, false]],
    `C1 ${game}別房關閉：還在的十三支、麻將、撿紅點、大老二房 8 天前的同意都還在；房間不在的 6 天前留著、8 天前刪掉`);
}

// C2
{
  await seed(GONE8, 8);
  const real = globalThis.fetch, log = console.error;
  for (const [game, close] of CLOSERS) {
    for (const [what, hit] of [
      ["查麻將房", (u: string, m: string) => m === "GET" && /\/mj_rooms\?select=id&id=in/.test(u)],
      ["查十三支房", (u: string, m: string) => m === "GET" && /\/th_rooms\?select=id&id=in/.test(u)],
      ["查撿紅點房", (u: string, m: string) => m === "GET" && /\/pr_rooms\?select=id&id=in/.test(u)],
      ["查大老二房", (u: string, m: string) => m === "GET" && /\/big2_rooms\?select=id&id=in/.test(u)],
      ["查對局紀錄", (u: string, m: string) => m === "GET" && /\/match_records\?select=room_id&/.test(u)],
      ["刪除", (u: string, m: string) => m === "DELETE" && /\/mj_spectate\?requested_at/.test(u)],
    ] as const) {
      let failed = 0;
      const logs: string[] = [];
      console.error = (...a: unknown[]) => { logs.push(a.join(" ")); };
      globalThis.fetch = (async (i: RequestInfo | URL, init?: RequestInit) => {
        if (hit(String(i instanceof Request ? i.url : i), init?.method ?? "GET")) { failed++; return new Response(JSON.stringify({ message: "模擬資料庫錯誤" }), { status: 400 }); }
        return real(i, init);
      }) as typeof fetch;
      const closed = await close();
      globalThis.fetch = real; console.error = log;
      eq([failed, closed, logs.filter((l) => l.includes("模擬資料庫錯誤")).length, await left(...OPEN, GONE6, GONE8)], [1, true, 1, Array(6).fill(true)],
        `C2 ${game}關房時${what}失敗：什麼都不刪、只記 log、房間照樣關`);
    }
  }
}

// C3
{
  await post(leaveRoute, { roomId: openTh.roomId, playerId: "e0" }, "e0");
  const m = await thRoom(PIDS);
  await setTotalHands(db, m.roomId, 1);
  await post(startRoute, { roomId: m.roomId, playerId: "e0" }, "e0");
  await seed(m.roomId, 8);
  for (const p of PIDS) {
    const hand = (await (await stateRoute(new Request(`http://x/?roomId=${m.roomId}&playerId=${p}`, { headers: { authorization: `Bearer tk-${p}` } }))).json()).me.hand as Card[];
    const a = autoArrange(hand, await ruleOf(db, m.roomId)), ids = (xs: Card[]) => xs.map((x) => x.id);
    await post(submitRoute, { roomId: m.roomId, playerId: p, front: ids(a.front), middle: ids(a.middle), back: ids(a.back) }, p);
  }
  const ended = !(await exists("th_rooms", m.roomId));
  const closedMj = await closeMahjong();
  // 十三支別房關閉：e0～e3 已經離開舊房，e3 可以開新房
  const closedTh = await closeThirteenRoom();
  sent.length = 0;
  const r = await post(effectRoute, { roomId: m.roomId, effect: "heart", to: "e1" }, "e0");
  const ch = spectatorChannelName(m.code, m.roomId, WATCH);
  eq([ended, closedMj, closedTh, r.status, sent.filter((e) => e.event === "mj_effect").length, sent.filter((e) => e.channel === ch).length], [true, true, true, 200, 5, 1],
    "C3 開了超過 7 天的房剛打完最後一局：自己和兩款別房關閉都沒清掉，比牌中四家和觀戰者照樣各收到一份互動");
  await db.query(`update match_records set ended_at = now() - interval '8 days' where room_id = $1`, [m.roomId]);
  eq([await closeMahjong(), await has(m.roomId)], [true, false], "C3 這場結束超過 7 天後，別房關閉時清掉");
}

// C4
{
  await db.query(`delete from pr_rooms where id = $1`, [openPr]); await db.query(`delete from big2_rooms where id = $1`, [openB2]);
  eq([await closeMahjong(), await left(openPr, openB2)], [true, [false, false]], "C4 撿紅點、大老二的房不在了：別房關閉時把 8 天前的清掉");
}

// C5
{
  const STATS = { wins: [2, 1, 0, 1], dealIns: [1, 0, 1, 0], selfDraws: [1, 0, 0, 0] };
  const st = (extra: object) => ({ status: "finished", gameOver: true, handsCompleted: 2, playerScores: [80, -40, -20, -20], roomSettings: { totalRounds: 1, basePoints: 100, fanPoints: 20 },
    players: [0, 1, 2, 3].map((seat) => ({ id: `mp${seat}`, name: `麻${seat}`, seat, userId: `00000000-0000-4000-8000-0000000005a${seat}` })), ...extra });
  const rec = async (extra: object) => {
    const r = await mjRoom();
    const ok = await closeMahjongRow({ ...r, game_state: st(extra) as never });
    const res = await endedResponse("mahjong", { roomId: r.id });
    return [ok, res?.status, res ? await res.json() : null] as const;
  };
  const [okA, sA, a] = await rec({ handStats: STATS });
  const [, , bad] = await rec({ handStats: { wins: [1, 1, 1, 1], dealIns: [0, 0, 0, 0], selfDraws: [0, 0, "1", 0] } });
  const [, , old] = await rec({});
  const text = JSON.stringify(a);
  eq([okA, sA, a.record.endReason, a.record.handStats, a.record.players.map((p: { playerName: string; totalScore: number }) => `${p.playerName}:${p.totalScore}`), "handStats" in bad.record, "handStats" in old.record,
    /"(playerId|userId)"|0000000005a|"mp[0-3]"/.test(text)],
    [true, 410, "completed", STATS, ["麻0:80", "麻1:-40", "麻2:-20", "麻3:-20"], false, false, false],
    "C5 真的 store：麻將關房時 handStats 存進紀錄，讀摘要帶出來；格式不對、舊房沒有 handStats 都不帶；摘要沒有帳號 id、玩家 id");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
