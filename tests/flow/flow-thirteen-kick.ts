// 十三支房主踢人（老柯 2026-12-02，老闆拍板：只能開局前、還沒進開局確認；被踢的人不能再加入同一房，但可以觀戰），走真的路由；
// 十三支是記憶體 PostgreSQL 跑真的 migration（含 20261202_thirteen_lobby_kick.sql）。
//   K1 房主踢人成功：座位刪掉、人數 3、房主不變、廣播 th_player_left（kicked: true）、等人畫面看不到他
//   K2 不是房主踢人 403 not_host；踢自己 400 cannot_kick_self；目標不在房 404 target_not_in_room；沒入座 404 not_in_room；沒登入 401；壞參數 400
//   K3 開局確認中踢 409 start_confirming（確認不動）；開局後踢 409 game_in_progress
//   K4 被踢的人再加入 403 kicked（換玩家 id 也一樣）；別人照常能補位；房主離開交接後名單仍有效
//   K5 被踢的人開局後申請觀戰：照常 200（不禁止）
//   K6 踢人和房主按開始同時送：要嘛踢成功、沒進確認（3 人），要嘛確認先成立、踢人 409；不會卡房（之後都能正常操作）
//   K7 踢人和被踢的人自己離開同時送：只有一邊成功，座位只少一個
//   K8 回滾：20261202_thirteen_lobby_kick_rollback.sql 刪掉 th_lobby_kick、th_lobby_join 換回 20261119（被踢的人又能加入）；再套一次照樣生效
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { addUser, db as cardDb } from "../support/stub-roomcard-store";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../../app/api/thirteen/start/route";
import { POST as confirmRoute } from "../../app/api/thirteen/start-confirm/route";
import { POST as leaveRoute } from "../../app/api/thirteen/leave/route";
import { POST as kickRoute } from "../../app/api/thirteen/kick/route";
import { POST as spectateRoute } from "../../app/api/thirteen/spectate/request/route";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { clock } from "../../lib/thirteen/flow";
import { readFileSync } from "node:fs";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const th = await setupThirteenDb();
await cardDb();
const NOW = Date.parse("2026-12-02T12:00:00Z");
clock.now = () => NOW;
const KEYS = ["a", "b", "c", "d", "e", "f"];
const U = Object.fromEntries(KEYS.map((k, i) => [k, `00000000-0000-4000-8000-0000000001${(0xa1 + i).toString(16)}`]));
for (const k of KEYS) { tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false }; await addUser(U[k], `玩家${k}`); }
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function post(fn: (r: Request) => Promise<Response>, body: object, as?: string): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (as) headers.authorization = `Bearer tk-${as}`;
  const r = await fn(new Request("http://x", { method: "POST", headers, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function state(roomId: string, as: string, pid: string): Promise<Res> {
  const r = await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${pid}`, { headers: { authorization: `Bearer tk-${as}` } }));
  return { status: r.status, body: await r.json() };
}
/** 開一間房，keys 依序入座：keys[0] 是房主 */
async function seated(keys: string[]) {
  const c = (await post(createRoute, { hostId: `h-${keys[0]}`, arrangeSec: 30, totalHands: 8 }, keys[0])).body as { roomId: string; code: string };
  const pids = keys.map((k, i) => (i === 0 ? `h-${k}` : `x-${k}`));
  for (const [i, k] of keys.entries()) await post(joinRoute, { code: c.code, playerId: pids[i], name: `玩家${k}` }, k);
  return { ...c, pids, keys };
}
const seatIds = async (roomId: string) => (await th.query<{ player_id: string }>(`select player_id from th_players where room_id = $1 order by seat`, [roomId])).rows.map((r) => r.player_id);
const roomRow = async (roomId: string) => (await th.query<{ status: string; host_id: string; sc: unknown; kicked: string[] | null }>(
  `select status, host_id, game_state->'startConfirm' sc, game_state->'kickedUserIds' kicked from th_rooms where id = $1`, [roomId])).rows[0];
const leftEvents = () => sent.filter((e) => e.event === "th_player_left").map((e) => { const rest = { ...(e.payload as Record<string, unknown>) }; delete rest.sv; return rest; }); // sv＝牌局版本，send 一律附上
const cid = async (roomId: string) => (await th.query<{ id: string | null }>(`select game_state->'startConfirm'->>'id' id from th_rooms where id = $1`, [roomId])).rows[0]?.id ?? undefined;

// K1
{
  const r = await seated(["a", "b", "c", "d"]);
  sent.length = 0;
  const k = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[2] }, "a");
  const row = await roomRow(r.roomId);
  const w = await state(r.roomId, "b", r.pids[1]);
  const wPids = JSON.stringify(w.body);
  eq([k.status, k.body.ok, k.body.hostId, k.body.playerCount, await seatIds(r.roomId), row.host_id, row.kicked, leftEvents()],
    [200, true, r.pids[0], 3, [r.pids[0], r.pids[1], r.pids[3]], r.pids[0], [U.c], [{ playerId: r.pids[2], seat: 2, playerCount: 3, hostId: r.pids[0], kicked: true }]],
    "K1 房主踢 c：200、座位剩 3 人、房主不變、c 的帳號記進 kickedUserIds、廣播 th_player_left 帶 kicked:true");
  eq([w.status, wPids.includes(`"${r.pids[1]}"`), wPids.includes(`"${r.pids[2]}"`)], [200, true, false], "K1 其他人的等人畫面看得到 b、看不到被踢的 c");
}

// K2
{
  const r = await seated(["a", "b", "c"]);
  const before = await seatIds(r.roomId);
  const notHost = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[2] }, "b");
  const self = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[0] }, "a");
  const gone = await post(kickRoute, { roomId: r.roomId, targetPlayerId: "x-nobody" }, "a");
  const outsider = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[1] }, "f");
  const anon = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[1] });
  const bad = await post(kickRoute, { roomId: "nope", targetPlayerId: r.pids[1] }, "a");
  eq([notHost.status, notHost.body.error, self.status, self.body.error, gone.status, gone.body.error, outsider.status, outsider.body.error, anon.status, bad.status, await seatIds(r.roomId)],
    [403, "not_host", 400, "cannot_kick_self", 404, "target_not_in_room", 404, "not_in_room", 401, 400, before],
    "K2 非房主 403 not_host、踢自己 400、目標不在房 404、沒入座 404、沒登入 401、壞參數 400；座位都沒動");
}

// K3
{
  const r = await seated(["a", "b", "c", "d"]);
  await post(startRoute, { roomId: r.roomId, playerId: r.pids[0] }, "a");
  const scBefore = JSON.stringify((await roomRow(r.roomId)).sc);
  const inConfirm = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[3] }, "a");
  const scAfter = JSON.stringify((await roomRow(r.roomId)).sc);
  eq([inConfirm.status, inConfirm.body.error, scBefore === scAfter, (await seatIds(r.roomId)).length], [409, "start_confirming", true, 4],
    "K3 開局確認中踢人 409 start_confirming：確認狀態和座位都不動");
  for (let i = 1; i < 4; i++) await post(confirmRoute, { roomId: r.roomId, playerId: r.pids[i], confirmId: await cid(r.roomId) }, r.keys[i]);
  const started = (await roomRow(r.roomId)).status;
  const after = await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[3] }, "a");
  eq([started, after.status, after.body.error, (await seatIds(r.roomId)).length], ["playing", 409, "game_in_progress", 4], "K3 開局後踢人 409 game_in_progress，座位不動");
}

// K4、K5
{
  const r = await seated(["a", "b", "c", "d"]);
  await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[3] }, "a");
  const again = await post(joinRoute, { code: r.code, playerId: r.pids[3], name: "玩家d" }, "d");
  const newPid = await post(joinRoute, { code: r.code, playerId: "x-d-2", name: "玩家d" }, "d");
  const other = await post(joinRoute, { code: r.code, playerId: "x-e", name: "玩家e" }, "e");
  eq([again.status, again.body.error, newPid.status, newPid.body.error, other.status, (await seatIds(r.roomId)).length], [403, "kicked", 403, "kicked", 200, 4],
    "K4 被踢的 d 再加入 403 kicked（換玩家 id 也一樣），e 照常補位");
  eq(again.body.message, "你已被房主請出這間房，不能再加入（可以等開局後申請觀戰）", "K4 十三支被踢的訊息有「可以等開局後申請觀戰」（共用合併 C2 後補測）");
  // 房主離開交接後，名單仍有效
  await post(leaveRoute, { roomId: r.roomId }, "a");
  const afterHandover = await post(joinRoute, { code: r.code, playerId: "x-d-3", name: "玩家d" }, "d");
  const row = await roomRow(r.roomId);
  eq([row.host_id, afterHandover.status, afterHandover.body.error], [r.pids[1], 403, "kicked"], "K4 房主離開、房主交給 b 之後，d 還是不能加入");
  // 補滿、開局，d 申請觀戰
  await post(joinRoute, { code: r.code, playerId: "x-f", name: "玩家f" }, "f");
  const pids = await seatIds(r.roomId);
  const keyOf = (pid: string) => ({ [r.pids[1]]: "b", [r.pids[2]]: "c", "x-e": "e", "x-f": "f" })[pid]!;
  await post(startRoute, { roomId: r.roomId, playerId: r.pids[1] }, "b");
  for (const pid of pids.filter((p) => p !== r.pids[1])) await post(confirmRoute, { roomId: r.roomId, playerId: pid, confirmId: await cid(r.roomId) }, keyOf(pid));
  const st = (await roomRow(r.roomId)).status;
  const spec = await post(spectateRoute, { roomId: r.roomId, targetPlayerId: r.pids[1] }, "d");
  const joinStarted = await post(joinRoute, { code: r.code, playerId: "x-d-4", name: "玩家d" }, "d");
  eq([st, spec.status, joinStarted.status, joinStarted.body.error], ["playing", 200, 400, "started"],
    "K5 開局後被踢的 d 申請觀戰 200（不禁止）；這時再加入回 started（前端照常改走觀戰）");
}

// K6 踢人 vs 房主按開始（三種先後各 3 次）
{
  const outcomes = new Set<string>();
  const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  for (let i = 0; i < 9; i++) { // 三種先後：踢人先送、開始先送、同時送
    const r = await seated(["a", "b", "c", "d"]);
    const [k, s] = await Promise.all([
      sleep(i % 3 === 1 ? 40 : 0).then(() => post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[3] }, "a")),
      sleep(i % 3 === 0 ? 40 : 0).then(() => post(startRoute, { roomId: r.roomId, playerId: r.pids[0] }, "a")),
    ]);
    const row = await roomRow(r.roomId);
    const n = (await seatIds(r.roomId)).length;
    const kickWon = k.status === 200 && s.status !== 200 && n === 3 && (row.sc === null || row.sc === undefined);
    const startWon = k.status === 409 && k.body.error === "start_confirming" && s.status === 200 && n === 4 && !!row.sc;
    outcomes.add(kickWon ? "kick" : startWon ? "start" : `bad:${k.status}/${s.status}/${n}/${JSON.stringify(row.sc)}`);
    // 不卡房：踢人贏了之後 e 可以補位；確認先成立的話其他三家同意就開局
    if (kickWon) {
      const e = await post(joinRoute, { code: r.code, playerId: "x-e", name: "玩家e" }, "e");
      if (e.status !== 200) outcomes.add(`stuck-join:${e.status}`);
    } else if (startWon) {
      for (let j = 1; j < 4; j++) await post(confirmRoute, { roomId: r.roomId, playerId: r.pids[j], confirmId: await cid(r.roomId) }, r.keys[j]);
      if ((await roomRow(r.roomId)).status !== "playing") outcomes.add("stuck-start");
    }
  }
  eq([...outcomes].every((o) => o === "kick" || o === "start"), true, `K6 踢人和開始同時送：只有「踢成功、沒進確認」或「確認成立、踢人 409」兩種結果，之後都能正常操作（這次出現：${[...outcomes].join("、")}）`);
}

// K7 踢人 vs 被踢的人自己離開
{
  const r = await seated(["a", "b", "c", "d"]);
  const [k, l] = await Promise.all([
    post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[2] }, "a"),
    post(leaveRoute, { roomId: r.roomId }, "c"),
  ]);
  const ok = [k.status, l.status].filter((x) => x === 200).length;
  eq([ok >= 1, (await seatIds(r.roomId)).length, (await seatIds(r.roomId)).includes(r.pids[2])], [true, 3, false],
    `K7 踢 c 和 c 自己離開同時送：座位只少 c 一個（踢 ${k.status}／離開 ${l.status}）`);
}

// K8 回滾（放最後：會換掉資料庫函式）
{
  const r = await seated(["a", "b", "c"]);
  await post(kickRoute, { roomId: r.roomId, targetPlayerId: r.pids[2] }, "a");
  const mig = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8");
  const fns = async () => (await th.query<{ proname: string; c: string }>(
    `select proname, obj_description(oid, 'pg_proc') c from pg_proc where pronamespace = 'public'::regnamespace and proname in ('th_lobby_join', 'th_lobby_kick', 'th_lobby_leave') order by proname`)).rows.map((x) => `${x.proname}=${x.c}`);
  await th.exec(mig("20261202_thirteen_lobby_kick_rollback.sql"));
  const afterRb = await fns();
  const rejoin = await post(joinRoute, { code: r.code, playerId: "x-c-rb", name: "玩家c" }, "c");
  await th.exec(mig("20261202_thirteen_lobby_kick.sql"));
  const again = await fns();
  eq([afterRb, rejoin.status, again], [["th_lobby_join=th_lobby:20261119", "th_lobby_leave=th_lobby:20261118"], 200, ["th_lobby_join=th_lobby:20261202", "th_lobby_kick=th_lobby:20261202", "th_lobby_leave=th_lobby:20261202"]],
    "K8 回滾後 th_lobby_join 回 20261119、th_lobby_leave 回 20261118、th_lobby_kick 刪掉，被踢的人又能加入；再套一次三個函式都回來");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
