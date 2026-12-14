// 大老二房主踢人＋退出要本人（老柯 2026-12-02，老闆拍板）：POST /api/game/kick、/api/game/leave
//   S1 退出要本人登入（2026-12-14 起）：沒登入 401、用別人的帳號填這個玩家 id 403 not_your_seat，座位不動；本人照常 200
//   S2 舊座位（上線登入前入座、沒有帳號）照舊認入座憑證：不帶憑證、帶別人的憑證、亂猜都 403 not_your_seat，座位不動；本人帶自己的憑證照常 200
//      （換回舊寫法——只看 body 的 playerId——這一項會變紅）；不在房裡的 id 照舊 404（前端當成已經離開）
//   G1 房主踢人成功：座位刪掉、人數 3、房主不變、kicked_ids 記玩家 id、廣播 player_left（kicked: true）
//   G2 非房主 403 not_host；用別人的帳號填房主 id 403 not_your_seat；踢自己 400；目標不在房 404；沒入座 403；缺欄位 400
//   G3 開局確認中（ready_check）踢 409 start_confirming（確認不動）；開打後踢 409 game_in_progress
//   G4 被踢的人用同一個玩家 id 再加入 403 kicked；別人照常補位；房主退出交接後名單仍有效
//      2026-12-14 起被踢的帳號也記下來，換一個新玩家 id（換瀏覽器）也回不來
//   G5 踢人和房主按開始同時送（三種先後各 4 次）：要嘛踢成功、沒進確認（3 人），要嘛確認先成立、踢人 409；之後都能正常操作
//   G6 踢人和被踢的人自己退出同時送：座位只少一個
import { POST as join } from "../../app/api/game/join/route";
import { legacyJoin } from "../support/big2-legacy";
import { POST as leave } from "../../app/api/game/leave/route";
import { POST as kick } from "../../app/api/game/kick/route";
import { POST as readyCheck } from "../../app/api/game/ready-check/route";
import { asUser, uidOf } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import * as rs from "../support/stub-records-store";
import { extra } from "../support/stub-big2-leave-store";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
/** as＝用誰的帳號登入（沒給＝body.playerId 本人，null＝沒登入） */
const post = (fn: (r: Request) => Promise<Response>, body: object, as?: string | null): Promise<Res> =>
  fn(new Request("http://x", { method: "POST", headers: as === null ? {} : asUser(as ?? body), body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const doJoin = (code: string, p: string, as?: string) => post(join, { code, playerId: p, name: "N" + p }, as);
let n = 0;
async function seated(count = 4, via = doJoin): Promise<{ id: string; code: string; ps: string[] }> {
  const id = "KB" + ++n, code = String(7800 + n);
  const ps = ["a", "b", "c", "d"].slice(0, count).map((x) => `${x}${n}`);
  rs.big2Rooms[id] = { room: { id, code, status: "waiting", created_at: "2026-12-02T08:00:00Z", records_enabled: true, scores: null, updated_at: "2026-12-02T08:00:00Z", row_version: 1 }, players: [] };
  extra[id] = { host_id: ps[0], ready_players: [] };
  for (const p of ps) await via(code, p);
  return { id, code, ps };
}
const pids = (id: string) => rs.big2Rooms[id]?.players.map((p) => p.player_id) ?? [];
const left = () => sent.filter((e) => e.event === "player_left").map((e) => e.payload);
const kickAs = (r: { id: string }, actor: string, target: string, as?: string) => post(kick, { roomId: r.id, playerId: actor, targetPlayerId: target }, as);

// S1
{
  const r = await seated();
  const [h, b, c, d] = r.ps;
  const anon = await post(leave, { roomId: r.id, playerId: c }, null);
  const other = await post(leave, { roomId: r.id, playerId: c }, b);
  const mid = pids(r.id);
  const self = await post(leave, { roomId: r.id, playerId: c });
  const ghost = await post(leave, { roomId: r.id, playerId: "nobody" });
  eq([anon.status, anon.body.error, other.status, other.body.error, mid, self.status, pids(r.id), ghost.status, extra[r.id].host_id],
    [401, "not_logged_in", 403, "not_your_seat", [h, b, c, d], 200, [h, b, d], 404, h],
    "S1 退出：沒登入 401、用別人的帳號 403，座位不動；本人 200；不在房的 id 404");
}
// S2
{
  const keys: Record<string, string> = {};
  const r = await seated(4, async (code, p) => { const x = await post(legacyJoin, { code, playerId: p, name: "N" + p }); keys[p] = x.body.seatKey; return x; });
  const [h, b, c, d] = r.ps;
  const out = [];
  for (const seatKey of [undefined, keys[b], "猜的"]) out.push((await post(leave, { roomId: r.id, playerId: c, seatKey })).body.error);
  const badKick = await post(kick, { roomId: r.id, playerId: h, seatKey: keys[b], targetPlayerId: b });
  const mid = pids(r.id);
  const self = await post(leave, { roomId: r.id, playerId: c, seatKey: keys[c] }, null);
  const okKick = await post(kick, { roomId: r.id, playerId: h, seatKey: keys[h], targetPlayerId: b }, null);
  eq([out, badKick.body.error, mid, self.status, okKick.status, pids(r.id)], [Array(3).fill("not_your_seat"), "not_your_seat", [h, b, c, d], 200, 200, [h, d]],
    "S2 舊座位：不帶憑證、別人的憑證、亂猜都 403；帶自己的憑證不用登入也能退出、踢人");
}

// G1
{
  const r = await seated();
  sent.length = 0;
  const k = await kickAs(r, r.ps[0], r.ps[2]);
  eq([k.status, k.body, pids(r.id), extra[r.id].host_id, extra[r.id].kicked_ids, left()],
    [200, { ok: true, hostId: r.ps[0], playerCount: 3 }, [r.ps[0], r.ps[1], r.ps[3]], r.ps[0], [r.ps[2]],
      [{ playerId: r.ps[2], seat: 2, playerCount: 3, hostId: r.ps[0], readyCheckCancelled: false, kicked: true }]],
    "G1 房主踢 c：200、座位剩 3、房主不變、kicked_ids 記 c、廣播 player_left 帶 kicked:true");
}

// G2
{
  const r = await seated(3);
  const [h, b, c] = r.ps;
  const notHost = await kickAs(r, b, c);
  const stolen = await kickAs(r, h, c, b); // 填房主的 id、登入自己的帳號
  const self = await kickAs(r, h, h);
  const gone = await kickAs(r, h, "nobody");
  const outsider = await post(kick, { roomId: r.id, playerId: "zz", targetPlayerId: b });
  const missing = await post(kick, { roomId: r.id, playerId: h });
  eq([notHost.status, notHost.body.error, stolen.status, stolen.body.error, self.status, self.body.error, gone.status, gone.body.error, outsider.status, missing.status, pids(r.id), extra[r.id].kicked_ids],
    [403, "not_host", 403, "not_your_seat", 400, "cannot_kick_self", 404, "target_not_in_room", 403, 400, [h, b, c], undefined],
    "G2 非房主 403 not_host、冒用房主 id 403 not_your_seat、踢自己 400、目標不在房 404、沒入座 403、缺欄位 400；座位、名單都沒動");
}

// G3
{
  const r = await seated();
  const st = await post(readyCheck, { roomId: r.id, playerId: r.ps[0], proto: 2 });
  const scBefore = JSON.stringify(extra[r.id].start_confirm);
  const k = await kickAs(r, r.ps[0], r.ps[3]);
  eq([st.status, rs.big2Rooms[r.id].room.status, k.status, k.body.error, JSON.stringify(extra[r.id].start_confirm) === scBefore, pids(r.id).length],
    [200, "ready_check", 409, "start_confirming", true, 4], "G3 開局確認中踢人 409 start_confirming：確認和座位都不動");
  const r2 = await seated();
  rs.big2Rooms[r2.id].room.status = "playing";
  const k2 = await kickAs(r2, r2.ps[0], r2.ps[3]);
  eq([k2.status, k2.body.error, pids(r2.id).length], [409, "game_in_progress", 4], "G3 開打後踢人 409 game_in_progress，座位不動");
}

// G4
{
  const r = await seated();
  const [h, b, , d] = r.ps;
  await kickAs(r, h, d);
  const again = await doJoin(r.code, d);
  const other = await doJoin(r.code, "e-new");
  eq([again.status, again.body.error, other.status, pids(r.id).length], [403, "kicked", 200, 4], "G4 被踢的 d 用同一個 id 再加入 403 kicked，別人照常補位");
  await post(leave, { roomId: r.id, playerId: h });
  const afterHandover = await doJoin(r.code, d);
  eq([extra[r.id].host_id, afterHandover.status, afterHandover.body.error], [b, 403, "kicked"], "G4 房主退出、房主交給 b 之後，d 還是不能加入");
  const newId = await doJoin(r.code, `${d}-新瀏覽器`, d);
  eq([newId.status, newId.body.error, extra[r.id].kicked_user_ids], [403, "kicked", [uidOf(d)]], "G4 被踢的人換一個新玩家 id（換瀏覽器）、同一個帳號，也回不來");
}

// G5 踢人 vs 房主按開始
{
  const outcomes = new Set<string>();
  const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  for (let i = 0; i < 12; i++) {
    const r = await seated();
    const [k, s] = await Promise.all([
      sleep(i % 3 === 1 ? 20 : 0).then(() => kickAs(r, r.ps[0], r.ps[3])),
      sleep(i % 3 === 0 ? 20 : 0).then(() => post(readyCheck, { roomId: r.id, playerId: r.ps[0], proto: 2 })),
    ]);
    const status = rs.big2Rooms[r.id].room.status, cnt = pids(r.id).length;
    const kickWon = k.status === 200 && s.status !== 200 && cnt === 3 && status === "waiting";
    const startWon = k.status === 409 && k.body.error === "start_confirming" && s.status === 200 && cnt === 4 && status === "ready_check";
    outcomes.add(kickWon ? "kick" : startWon ? "start" : `bad:${k.status}/${s.status}/${cnt}/${status}`);
    if (kickWon && (await doJoin(r.code, `f${i}`)).status !== 200) outcomes.add("stuck-join");
  }
  eq([...outcomes].every((o) => o === "kick" || o === "start"), true,
    `G5 踢人和開始同時送（三種先後）：只有「踢成功、沒進確認」或「確認成立、踢人 409」，之後都能正常操作（這次出現：${[...outcomes].join("、")}）`);
}

// G6
{
  const r = await seated();
  const c = r.ps[2];
  const [k, l] = await Promise.all([kickAs(r, r.ps[0], c), post(leave, { roomId: r.id, playerId: c })]);
  eq([[k.status, l.status].includes(200), pids(r.id)], [true, [r.ps[0], r.ps[1], r.ps[3]]], `G6 踢 c 和 c 自己退出同時送：座位只少 c（踢 ${k.status}／退出 ${l.status}）`);
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
