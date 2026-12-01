// 麻將房主踢人（老柯 2026-12-02，老闆拍板：只能開局前、還沒進開局確認；被踢的人不能再加入同一房，但可以觀戰）：POST /api/mahjong/kick
//   M1 房主踢人成功：座位刪掉、人數 3、房主不變、kickedUserIds 記帳號、廣播 mj_player_left（kicked: true）
//   M2 非房主 403 not_host；踢自己 400 cannot_kick_self；目標不在房 404；沒入座 404 not_in_room；沒登入 401；缺欄位 400
//   M3 開局確認中踢 409 start_confirming（確認不動）；開局後踢 409 game_in_progress
//   M4 被踢的人再加入 403 kicked（換玩家 id 也一樣）；別人照常補位；房主離開交接後名單仍有效
//   M5 被踢的人開局後申請觀戰：和沒被踢過的人得到一樣的結果（不禁止）；這時再加入回 started
//   M6 踢人和房主按開始同時送（三種先後各 4 次）：要嘛踢成功、沒有確認，要嘛確認先成立、踢人 409；之後都能正常操作，不會開出少人的局
//   M7 踢人和被踢的人自己離開同時送：座位只少一個
import { POST as kick } from "../../app/api/mahjong/kick/route";
import { POST as leave } from "../../app/api/mahjong/leave/route";
import { POST as join } from "../../app/api/mahjong/join/route";
import { POST as startOnly } from "../../app/api/mahjong/start/route";
import { POST as start } from "../support/mj-start-all";
import { POST as spectate } from "../../app/api/mahjong/spectate/request/route";
import { rooms, seats } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import type { MahjongGameState } from "../../lib/mahjong/gameState";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const as = (pid: string) => ({ authorization: `Bearer as:${pid}`, "content-type": "application/json" });
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(fn: (r: Request) => Promise<Response>, body: object, pid?: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: pid ? as(pid) : { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json().catch(() => null) };
}
let n = 0;
/** 等人中的麻將房：order＝加入先後；帳號是 u:<玩家 id>（stub-auth 的 as:） */
function mjRoom(order: [string, number][], host = order[0]?.[0]) {
  const id = "KK" + ++n, code = String(7600 + n);
  rooms[id] = { id, code, status: "waiting", host_id: host, game_state: { roomSettings: { totalRounds: 1, basePoints: 100, fanPoints: 20 } } as unknown as MahjongGameState, updated_at: "2026-12-02T10:00:00Z" };
  seats[id] = order.map(([pid, seat]) => ({ player_id: pid, name: "N" + pid, seat, user_id: `u:${pid}` }));
  return { id, code };
}
const ids = (id: string) => (seats[id] ?? []).map((p) => p.player_id);
const lobby = (id: string) => rooms[id]?.game_state as unknown as Record<string, unknown>;
const left = () => sent.filter((e) => e.event === "mj_player_left").map((e) => e.payload);

// M1
{
  const r = mjRoom([["a0", 0], ["a1", 1], ["a2", 2], ["a3", 3]]);
  sent.length = 0;
  const k = await call(kick, { roomId: r.id, targetPlayerId: "a2" }, "a0");
  eq([k.status, k.body, ids(r.id), rooms[r.id].host_id, lobby(r.id).kickedUserIds, left()],
    [200, { ok: true, hostId: "a0", playerCount: 3 }, ["a0", "a1", "a3"], "a0", ["u:a2"], [{ playerId: "a2", seat: 2, playerCount: 3, hostId: "a0", kicked: true }]],
    "M1 房主 a0 踢 a2：200、座位剩 3、房主不變、kickedUserIds 記 u:a2、廣播 mj_player_left 帶 kicked:true");
}

// M2
{
  const r = mjRoom([["b0", 0], ["b1", 1], ["b2", 2]]);
  const notHost = await call(kick, { roomId: r.id, targetPlayerId: "b2" }, "b1");
  const self = await call(kick, { roomId: r.id, targetPlayerId: "b0" }, "b0");
  const gone = await call(kick, { roomId: r.id, targetPlayerId: "zz" }, "b0");
  const outsider = await call(kick, { roomId: r.id, targetPlayerId: "b1" }, "q9");
  const anon = await call(kick, { roomId: r.id, targetPlayerId: "b1" });
  const missing = await call(kick, { roomId: r.id }, "b0");
  eq([notHost.status, notHost.body.error, self.status, self.body.error, gone.status, gone.body.error, outsider.status, outsider.body.error, anon.status, missing.status, ids(r.id), lobby(r.id).kickedUserIds],
    [403, "not_host", 400, "cannot_kick_self", 404, "target_not_in_room", 404, "not_in_room", 401, 400, ["b0", "b1", "b2"], undefined],
    "M2 非房主 403、踢自己 400、目標不在房 404、沒入座 404、沒登入 401、缺欄位 400；座位、名單都沒動");
}

// M3
{
  const r = mjRoom([["c0", 0], ["c1", 1], ["c2", 2], ["c3", 3]]);
  const st = await call(startOnly, { roomId: r.id, playerId: "c0" }, "c0");
  const scBefore = JSON.stringify(lobby(r.id).startConfirm);
  const k = await call(kick, { roomId: r.id, targetPlayerId: "c3" }, "c0");
  eq([st.status, !!lobby(r.id).startConfirm, k.status, k.body.error, JSON.stringify(lobby(r.id).startConfirm) === scBefore, ids(r.id).length],
    [200, true, 409, "start_confirming", true, 4], "M3 開局確認中踢人 409 start_confirming：確認和座位都不動");
  const r2 = mjRoom([["c4", 0], ["c5", 1], ["c6", 2], ["c7", 3]]);
  await call(start, { roomId: r2.id, playerId: "c4" }, "c4");
  const k2 = await call(kick, { roomId: r2.id, targetPlayerId: "c7" }, "c4");
  eq([rooms[r2.id].status, k2.status, k2.body.error, ids(r2.id).length], ["playing", 409, "game_in_progress", 4], "M3 開局後踢人 409 game_in_progress，座位不動");
}

// M4、M5
{
  const r = mjRoom([["d0", 0], ["d1", 1], ["d2", 2], ["d3", 3]]);
  await call(kick, { roomId: r.id, targetPlayerId: "d3" }, "d0");
  const again = await call(join, { code: r.code, name: "Nd3", playerId: "d3" }, "d3");
  const newPid = await call(join, { code: r.code, name: "Nd3", playerId: "d3-2" }, "d3");
  const other = await call(join, { code: r.code, name: "Nd4", playerId: "d4" }, "d4");
  eq([again.status, again.body.error, newPid.status, newPid.body.error, other.status, ids(r.id).length], [403, "kicked", 403, "kicked", 200, 4],
    "M4 被踢的 d3 再加入 403 kicked（換玩家 id 也一樣），d4 照常補位");
  await call(leave, { roomId: r.id }, "d0");
  const afterHandover = await call(join, { code: r.code, name: "Nd3", playerId: "d3-3" }, "d3");
  eq([rooms[r.id].host_id, afterHandover.status, afterHandover.body.error], ["d1", 403, "kicked"], "M4 房主 d0 離開、房主交給 d1 之後，d3 還是不能加入");
  await call(join, { code: r.code, name: "Nd5", playerId: "d5" }, "d5");
  await call(start, { roomId: r.id, playerId: "d1" }, "d1");
  const spec = await call(spectate, { roomId: r.id, targetPlayerId: "d1" }, "d3");
  const outsider = await call(spectate, { roomId: r.id, targetPlayerId: "d2" }, "z9");
  const joinStarted = await call(join, { code: r.code, name: "Nd3", playerId: "d3-4" }, "d3");
  eq([rooms[r.id].status, spec.status, spec.status === outsider.status, spec.body?.error === "kicked", joinStarted.status, joinStarted.body.started],
    ["playing", outsider.status, true, false, 400, true],
    `M5 開局後被踢的 d3 申請觀戰，和沒被踢過的人結果一樣（${spec.status}），不會回 kicked；這時再加入回 started（前端改走觀戰）`);
}

// M6 踢人 vs 房主按開始
{
  const outcomes = new Set<string>();
  const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  for (let i = 0; i < 12; i++) {
    const r = mjRoom([["e0", 0], ["e1", 1], ["e2", 2], ["e3", 3]]);
    const [k, s] = await Promise.all([
      sleep(i % 3 === 1 ? 30 : 0).then(() => call(kick, { roomId: r.id, targetPlayerId: "e3" }, "e0")),
      sleep(i % 3 === 0 ? 30 : 0).then(() => call(startOnly, { roomId: r.id, playerId: "e0" }, "e0")),
    ]);
    const sc = lobby(r.id)?.startConfirm;
    const cnt = ids(r.id).length;
    const kickWon = k.status === 200 && s.status !== 200 && cnt === 3 && !sc;
    const startWon = k.status === 409 && k.body.error === "start_confirming" && s.status === 200 && cnt === 4 && !!sc;
    outcomes.add(kickWon ? "kick" : startWon ? "start" : `bad:${k.status}/${s.status}/${cnt}/${JSON.stringify(sc)}`);
    if (kickWon) {
      const j = await call(join, { code: r.code, name: "Ne4", playerId: "e4" }, "e4");
      if (j.status !== 200) outcomes.add(`stuck-join:${j.status}`);
    }
    if (rooms[r.id]?.status === "playing" && ids(r.id).length !== 4) outcomes.add("short-game");
  }
  eq([...outcomes].every((o) => o === "kick" || o === "start"), true,
    `M6 踢人和開始同時送（三種先後）：只有「踢成功、沒確認」或「確認成立、踢人 409」，不會卡房、不會少人開局（這次出現：${[...outcomes].join("、")}）`);
}

// M7
{
  const r = mjRoom([["f0", 0], ["f1", 1], ["f2", 2], ["f3", 3]]);
  const [k, l] = await Promise.all([call(kick, { roomId: r.id, targetPlayerId: "f2" }, "f0"), call(leave, { roomId: r.id }, "f2")]);
  eq([[k.status, l.status].includes(200), ids(r.id)], [true, ["f0", "f1", "f3"]], `M7 踢 f2 和 f2 自己離開同時送：座位只少 f2（踢 ${k.status}／離開 ${l.status}）`);
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
