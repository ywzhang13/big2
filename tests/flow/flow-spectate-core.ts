// 十三支 6 支觀戰 API 抽成共用（lib/spectate，決策 167；老柯 2026-12-15）：網址、回應欄位、錯誤碼、檢查順序不變。
// T1～T5 抽共用前的程式（f1d08bc）也要全過；十三支路由、db 走真程式碼＋記憶體 PostgreSQL，觀戰表跑真的 SQL 函式（tests/support）。
//   T1 六支的錯誤碼，同時有好幾個問題時先回哪一個也固定
//   T2 六支成功時的回應欄位、廣播事件和頻道；回應和公開廣播沒有任何帳號編號
//   T3 沒同意、申請中、被拒絕、被收回、遊客（就算表裡有同意）、同桌、沒登入：都拿不到任何一張手牌
//   T4 申請的三種拒絕（申請中、冷卻、已同意）附的時間；看畫面一秒超過 10 次 429
//   T5 已關房：看畫面 410 附紀錄或 404，其他五支 404；房裡資料讀取失敗 500 server_error
//   T6 共用處理本身（假的遊戲）：沒通過檢查之前，不會叫遊戲產生畫面，也不會送對齊事件
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { clock as spClock, db as spDb, failNext } from "../support/stub-spectate-store";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { GET as roomRoute } from "../../app/api/thirteen/spectate/room/route";
import { POST as requestRoute } from "../../app/api/thirteen/spectate/request/route";
import { POST as respondRoute } from "../../app/api/thirteen/spectate/respond/route";
import { POST as revokeRoute } from "../../app/api/thirteen/spectate/revoke/route";
import { GET as manageRoute } from "../../app/api/thirteen/spectate/manage/route";
import { GET as viewRoute } from "../../app/api/thirteen/spectate/view/route";
import { privateChannel, publicChannel } from "../../lib/thirteen/server";
import { spectatorChannelName } from "../../lib/account/access";
import { spectateRoutes } from "../../lib/spectate/routes";
import type { Card } from "../../lib/cards/deck";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
const PIDS = ["p0", "p1", "p2", "p3"];
const UID: Record<string, string> = { watch: "00000000-0000-4000-8000-0000000000c9", w2: "00000000-0000-4000-8000-0000000000c8", guest: "00000000-0000-4000-8000-0000000000e1" };
PIDS.forEach((p, i) => { UID[p] = `00000000-0000-4000-8000-0000000000b${i}`; });
for (const [k, id] of Object.entries(UID)) tokens[`tk-${k}`] = { id, displayName: k === "w2" ? null : `名字${k}`, pictureUrl: k === "watch" ? "https://x/pic.png" : k === "w2" ? "http://x/pic.png" : null, isGuest: k === "guest" };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const auth = (as: string | null): Record<string, string> => (as ? { authorization: `Bearer tk-${as}` } : {});
type Fn = (r: Request) => Promise<Response>;
const post = async (fn: Fn, body: unknown, as: string | null): Promise<Res> => {
  const r = await fn(new Request("http://x", { method: "POST", headers: auth(as), body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const get = async (fn: Fn, q: Record<string, string>, as: string | null): Promise<Res> => {
  const r = await fn(new Request(`http://x/?${new URLSearchParams(q)}`, { headers: auth(as) }));
  return { status: r.status, body: await r.json() };
};
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);
async function lobby() {
  const c = (await post(createRoute, { hostId: "p0", arrangeSec: 60, totalHands: 8 }, "p0")).body as { roomId: string; code: string };
  for (const p of PIDS) await post(joinRoute, { code: c.code, playerId: p, name: p }, p);
  return c;
}
async function table() {
  const m = await lobby();
  await post(startRoute, { roomId: m.roomId, playerId: "p0" }, "p0");
  return m;
}
const drop = (id: string) => db.query(`delete from th_rooms where id = $1`, [id]); // 同一個帳號一次只能在一間房
/** 往後撥：過了申請時效、冷卻和看畫面的限流 */
const later = () => { spClock.now += 31_000; };
const pendingId = async (roomId: string, p: string) => (await get(manageRoute, { roomId, playerId: p }, p)).body.pending[0]?.requestId as string;
const grant = async (roomId: string, p: string, as: string) => {
  later();
  const r = await post(requestRoute, { roomId, targetPlayerId: p }, as);
  if (r.status !== 200) throw new Error(JSON.stringify(r));
  return post(respondRoute, { roomId, playerId: p, requestId: await pendingId(roomId, p), approve: true }, p);
};
const NONE = "00000000-0000-4000-8000-00000000dead", RID = "00000000-0000-4000-8000-00000000beef";

const wait = await lobby();
const waitRes = [await post(requestRoute, { roomId: wait.roomId, targetPlayerId: "p0" }, "watch"), await get(manageRoute, { roomId: wait.roomId, playerId: "p0" }, "p0"),
  await post(respondRoute, { roomId: wait.roomId, playerId: "p0", requestId: RID, approve: true }, "p0"), await post(revokeRoute, { roomId: wait.roomId, playerId: "p0" }, "p0"), await get(viewRoute, { roomId: wait.roomId, target: "p0" }, "watch")].map(code);
await drop(wait.roomId);
const m = await table();
const R = m.roomId;

// ---------- T1 ----------
{
  const bad: string[] = [];
  const check = (what: string, r: Res, want: string) => { if (code(r) !== want || JSON.stringify(Object.keys(r.body)) !== '["error"]') bad.push(`${what}：${JSON.stringify(r)} 預期 ${want}`); };
  // 房號查房：身分 → 房號格式 → 房間 → 自己這桌
  check("room 沒登入先於格式", await get(roomRoute, { code: "x" }, null), "401 not_logged_in");
  check("room 遊客先於格式", await get(roomRoute, {}, "guest"), "403 guest_not_allowed");
  check("room 格式", await get(roomRoute, { code: "12a4" }, "watch"), "400 bad_request");
  check("room 沒這房", await get(roomRoute, { code: m.code === "9999" ? "9998" : "9999" }, "watch"), "404 room_not_found");
  check("room 自己這桌", await get(roomRoute, { code: m.code }, "p1"), "403 own_table");
  // 申請：格式 → 身分 → 房間 → 自己這桌 → 對象
  for (const b of ["不是 json", {}, { roomId: R }, { roomId: "123", targetPlayerId: "p1" }, { roomId: R, targetPlayerId: 1 }]) check("request 格式先於登入", await post(requestRoute, b, null), "400 bad_request");
  check("request 沒登入", await post(requestRoute, { roomId: NONE, targetPlayerId: "p1" }, null), "401 not_logged_in");
  check("request 遊客", await post(requestRoute, { roomId: R, targetPlayerId: "p1" }, "guest"), "403 guest_not_allowed");
  check("request 沒這房", await post(requestRoute, { roomId: NONE, targetPlayerId: "p1" }, "watch"), "404 room_not_found");
  check("request 自己這桌先於對象", await post(requestRoute, { roomId: R, targetPlayerId: "nobody" }, "p0"), "403 own_table");
  check("request 對象不在桌", await post(requestRoute, { roomId: R, targetPlayerId: "nobody" }, "watch"), "400 bad_target");
  // 管理、回應、收回：格式 → 房間 → 座位本人 → 申請編號
  check("manage 格式", await get(manageRoute, { roomId: R }, null), "400 bad_request");
  check("manage 房間先於登入", await get(manageRoute, { roomId: NONE, playerId: "p1" }, null), "404 room_not_found");
  for (const [name, fn, extra] of [["respond", respondRoute, { requestId: "x", approve: true }], ["revoke", revokeRoute, {}]] as const) {
    const B = { roomId: R, playerId: "p1", ...extra };
    check(`${name} 格式`, await post(fn, { ...B, roomId: "x" }, null), "400 bad_request");
    check(`${name} 沒給座位`, await post(fn, { ...B, playerId: undefined }, "p1"), "400 bad_request");
    check(`${name} 房間先於登入`, await post(fn, { ...B, roomId: NONE }, null), "404 room_not_found");
    check(`${name} 沒登入`, await post(fn, B, null), "401 not_logged_in");
    for (const who of ["p2", "watch", "guest"]) check(`${name} 不是本人 ${who}`, await post(fn, B, who), "403 not_your_seat");
    check(`${name} 沒這個座位`, await post(fn, { ...B, playerId: "nobody" }, "p1"), "403 not_your_seat");
  }
  check("respond 要寫明同不同意", await post(respondRoute, { roomId: R, playerId: "p1", requestId: RID, approve: "yes" }, "p1"), "400 bad_request");
  check("respond 編號格式不對也是沒有申請", await post(respondRoute, { roomId: R, playerId: "p1", requestId: "x", approve: true }, "p1"), "409 not_pending");
  check("respond 沒有這個申請", await post(respondRoute, { roomId: R, playerId: "p1", requestId: RID, approve: true }, "p1"), "409 not_pending");
  check("revoke 編號格式不對先於登入", await post(revokeRoute, { roomId: R, playerId: "p1", requestId: "x" }, null), "400 bad_request");
  check("manage 沒登入", await get(manageRoute, { roomId: R, playerId: "p1" }, null), "401 not_logged_in");
  for (const who of ["p0", "watch"]) check(`manage 不是本人 ${who}`, await get(manageRoute, { roomId: R, playerId: "p1" }, who), "403 not_your_seat");
  // 看畫面：格式 → 身分 → 房間 → 同意
  check("view 格式", await get(viewRoute, { roomId: R }, null), "400 bad_request");
  check("view 沒登入", await get(viewRoute, { roomId: NONE, target: "p1" }, null), "401 not_logged_in");
  check("view 遊客", await get(viewRoute, { roomId: NONE, target: "p1" }, "guest"), "403 guest_not_allowed");
  check("view 沒這房", await get(viewRoute, { roomId: NONE, target: "p1" }, "watch"), "404 room_not_found");
  check("view 沒這個人", await get(viewRoute, { roomId: R, target: "nobody" }, "watch"), "403 not_approved");
  eq(bad, [], "T1 六支的錯誤碼和檢查順序都照舊，錯誤回應只有 error 一個欄位");
  eq(waitRes, Array(5).fill("409 not_started"), "T1 還沒開局：申請、管理、同意、收回、看畫面五支都是 409 not_started（查房等人中改回 200，決策 283，見 flow-lobby-b1b2）");
}

const hands: Record<string, Card[]> = {};
for (const p of PIDS) hands[p] = (await get(stateRoute, { roomId: R, playerId: p }, p)).body.me.hand;
const seen = (x: unknown, of: string[]) => { const t = JSON.stringify(x, (k, v) => (k === "luckyCard" ? undefined : v)); return of.flatMap((p) => hands[p]).filter((c) => t.includes(`"${c.id}"`)).length; };

// ---------- T2 ----------
{
  later();
  const all: unknown[] = [];
  const keys = (o: object) => Object.keys(o).sort().join();
  const look = await get(roomRoute, { code: m.code }, "watch");
  eq([keys(look.body), keys(look.body.players[0]), look.body.roomId === R, look.body.serverNow === spClock.now, look.body.players.map((p: { seat: number }) => p.seat)],
    ["code,players,roomId,serverNow,status,viewers", "avatarUrl,canRequest,cooldownUntil,expiresAt,name,playerId,seat,status,viewerCount", true, true, [0, 1, 2, 3]], "T2 房號查房的欄位");
  sent.length = 0;
  const rq = await post(requestRoute, { roomId: R, targetPlayerId: "p1" }, "watch"), rq2 = await post(requestRoute, { roomId: R, targetPlayerId: "p1" }, "w2");
  const until = spClock.now + 30_000;
  eq([rq.body, sent.map((e) => [e.event, e.channel === privateChannel(R, m.code, "p1", UID.p1), keys(e.payload), e.payload.name, e.payload.avatarUrl, e.payload.expiresAt === until])],
    [{ status: "pending", expiresAt: until, serverNow: spClock.now }, [["th_spectate_request", true, "avatarUrl,expiresAt,name,playerId,requestId,serverNow", "名字watch", "https://x/pic.png", true], ["th_spectate_request", true, "avatarUrl,expiresAt,name,playerId,requestId,serverNow", "LINE 使用者", null, true]]],
    "T2 申請：回應欄位；只通知被申請的人（他的座位頻道），沒名字用「LINE 使用者」、不是 https 的頭像不給");
  const mg = await get(manageRoute, { roomId: R, playerId: "p1" }, "p1");
  eq([keys(mg.body), mg.body.pending.map(keys), mg.body.approved], ["approved,pending,serverNow", Array(2).fill("avatarUrl,expiresAt,name,requestId"), []], "T2 管理清單的欄位");
  const [a, b] = mg.body.pending.map((x: { requestId: string }) => x.requestId);
  sent.length = 0;
  const yes = await post(respondRoute, { roomId: R, playerId: "p1", requestId: a, approve: true }, "p1"), no = await post(respondRoute, { roomId: R, playerId: "p1", requestId: b, approve: false }, "p1");
  const mg2 = await get(manageRoute, { roomId: R, playerId: "p1" }, "p1");
  const vw = await get(viewRoute, { roomId: R, target: "p1", sync: "1" }, "watch");
  const before = sent.splice(0);
  const back = await post(revokeRoute, { roomId: R, playerId: "p1" }, "p1");
  const counts = (n: number) => ({ p0: 0, p1: n, p2: 0, p3: 0 });
  eq([yes.body, no.body, back.body, [...before, ...sent].map((e) => [e.event, e.channel === publicChannel(m.code) ? "公開" : e.channel === privateChannel(R, m.code, "p1", UID.p1) ? "p1" : "?", e.payload.counts ?? e.payload])],
    [{ status: "approved" }, { status: "rejected" }, { revoked: 1 }, [["th_spectators", "公開", counts(1)], ["th_spectators", "公開", counts(1)], ["th_draft_sync", "p1", { handNo: 1 }], ["th_spectators", "公開", counts(0)]]],
    "T2 同意、拒絕、收回：回應欄位；人數變化送公開頻道；看畫面帶 sync=1 只請被看的人送排法");
  eq([mg2.body.pending, mg2.body.approved.map(keys)], [[], ["avatarUrl,name,requestId"]], "T2 回應後：申請清單清空，已同意的看得到");
  eq([Object.keys(vw.body).join(), vw.body.target, vw.body.spectatorCounts, vw.body.channels, vw.body.me, seen({ ...vw.body, targetHand: null }, PIDS), seen(vw.body.targetHand, ["p1"]) === hands.p1.length, seen(vw.body, ["p0", "p2", "p3"])],
    ["roomId,code,status,sv,target,spectatorCounts,channels,phase,handNo,settings,baseScore,scoreRule,mode,luckyCard,serverNow,arrangeDeadline,nextHandAt,nextReady,playerScores,history,stats,players,me,reveal,leaveRequest,targetHand",
      { playerId: "p1", name: "p1", seat: 1 }, counts(1), { public: publicChannel(m.code), spectator: spectatorChannelName(m.code, R, UID.watch) }, null, 0, true, 0],
    "T2 看畫面：欄位和順序照舊，只有同意者自己的牌");
  all.push(look.body, rq.body, rq2.body, mg.body, yes.body, no.body, mg2.body, vw.body, back.body, before, sent.map((e) => e.payload));
  const raw = JSON.stringify(all);
  eq([Object.values(UID).filter((id) => raw.includes(id)), PIDS.filter((p) => JSON.stringify([look.body, mg.body, vw.body]).includes(privateChannel(R, m.code, p, UID[p])))], [[], []], "T2 全部回應和廣播都沒有帳號編號，回應沒有玩家的座位頻道名稱");
}

// ---------- T3 ----------
{
  const peek = async (as: string | null, target = "p1") => { later(); const r = await get(viewRoute, { roomId: R, target, sync: "1" }, as); return [code(r), seen(r.body, PIDS)]; };
  sent.length = 0;
  const got: unknown[] = [["沒登入", ...await peek(null)], ["被收回", ...await peek("watch")], ["被拒絕", ...await peek("w2")]];
  later();
  await post(requestRoute, { roomId: R, targetPlayerId: "p1" }, "w2");
  got.push(["申請中", code(await get(viewRoute, { roomId: R, target: "p1" }, "w2"))]);
  // 表裡硬塞一筆同意：遊客照樣擋；同桌的人就算有，也是靠申請那關擋（申請 own_table）
  await (await spDb()).query(`insert into mj_spectate values ($1, $2, 'p1', gen_random_uuid(), 'approved', '遊客', null, now(), now())`, [R, UID.guest]);
  got.push(["遊客", ...await peek("guest")], ["同桌", ...await peek("p0")], ["同桌申請", code(await post(requestRoute, { roomId: R, targetPlayerId: "p1" }, "p0"))]);
  await grant(R, "p2", "watch");
  got.push(["只同意看 p2、去看 p1", ...await peek("watch")], ["看 p2", (await peek("watch", "p2"))[0]]);
  eq(got, [["沒登入", "401 not_logged_in", 0], ["被收回", "403 not_approved", 0], ["被拒絕", "403 not_approved", 0], ["申請中", "403 not_approved"], ["遊客", "403 guest_not_allowed", 0], ["同桌", "403 not_approved", 0], ["同桌申請", "403 own_table"],
    ["只同意看 p2、去看 p1", "403 not_approved", 0], ["看 p2", 200]], "T3 沒登入、沒同意、申請中、被拒絕、被收回、遊客、同桌都拿不到任何一張牌；同意看 p2 不等於看得到 p1");
  eq([sent.filter((e) => e.event === "th_draft_sync").map((e) => e.channel === privateChannel(R, m.code, "p2", UID.p2)), seen(sent.map((e) => e.payload), PIDS)], [[true], 0], "T3 被擋下的人帶 sync=1 也不會送對齊事件；廣播裡沒有任何一張牌");
}

// ---------- T4 ----------
{
  later();
  const t0 = spClock.now;
  const ok = await post(requestRoute, { roomId: R, targetPlayerId: "p3" }, "w2");
  spClock.now += 1000;
  const again = await post(requestRoute, { roomId: R, targetPlayerId: "p3" }, "w2");
  await post(respondRoute, { roomId: R, playerId: "p3", requestId: await pendingId(R, "p3"), approve: false }, "p3");
  const cool = await post(requestRoute, { roomId: R, targetPlayerId: "p3" }, "w2");
  const done = await post(requestRoute, { roomId: R, targetPlayerId: "p2" }, "watch");
  eq([ok.status, again, cool, done], [200, { status: 409, body: { error: "already_pending", expiresAt: t0 + 30_000, serverNow: t0 + 1000 } }, { status: 429, body: { error: "cooldown", cooldownUntil: t0 + 30_000, serverNow: t0 + 1000 } }, { status: 409, body: { error: "already_approved", serverNow: t0 + 1000 } }],
    "T4 申請中、冷卻中、已同意：錯誤碼和附的時間照舊");
  later();
  const rs: Res[] = [];
  for (let i = 0; i < 11; i++) rs.push(await get(viewRoute, { roomId: R, target: "p2" }, "watch"));
  eq([rs.slice(0, 10).every((r) => r.status === 200), rs[10]], [true, { status: 429, body: { error: "rate_limited", retryAfterMs: 1000 } }], "T4 看畫面一秒內第 11 次 429 rate_limited 附等待時間");
}

// ---------- T5 ----------
{
  later();
  const log = console.error, logs: string[] = []; console.error = (...a: unknown[]) => { logs.push(a.join(" ")); };
  failNext.load = true;
  const boom = await get(viewRoute, { roomId: R, target: "p2" }, "watch");
  console.error = log;
  eq([boom, logs], [{ status: 500, body: { error: "server_error" } }, ["[th-spectate] view 模擬觀戰資料查詢失敗"]], "T5 資料讀取失敗：500 server_error，原因只記在伺服器");
  await drop(R);
  const gone = [await get(roomRoute, { code: m.code }, "watch"), await post(requestRoute, { roomId: R, targetPlayerId: "p2" }, "watch"), await get(manageRoute, { roomId: R, playerId: "p2" }, "p2"),
    await post(respondRoute, { roomId: R, playerId: "p2", requestId: RID, approve: true }, "p2"), await post(revokeRoute, { roomId: R, playerId: "p2" }, "p2"), await get(viewRoute, { roomId: R, target: "p2" }, "watch")];
  eq(gone.map(code), Array(6).fill("404 room_not_found"), "T5 房間不在、沒有紀錄：六支都 404");
  await db.query(`insert into match_records (game, room_id, room_code, end_reason, hands_played, settings, ended_at) values ('thirteen', $1, $2, 'dissolved', 1, '{}', now())`, [R, m.code]);
  const rec = await get(viewRoute, { roomId: R, target: "p2" }, "watch");
  eq([rec.status, rec.body.error, typeof rec.body.record, code(await get(manageRoute, { roomId: R, playerId: "p2" }, "p2"))], [410, "ended", "object", "404 room_not_found"], "T5 打完關房後看畫面：410 附紀錄；其他照舊 404");
}

// ---------- T6 ----------
{
  const calls: string[] = [];
  const players = ["a", "b", "c", "d"].map((id, seat) => ({ id, name: id, seat, userId: id === "d" ? null : `u-${id}` })); // d＝沒綁帳號的舊座位
  const G = "00000000-0000-4000-8000-0000000000f1";
  const fake = spectateRoutes({
    prefix: "pr", loadRoom: async (id) => (id === G ? { id: G, code: "4321", status: "playing" } : null), loadRoomByCode: async () => null,
    started: async (room) => (room ? { players } : Response.json({ error: "room_not_found" }, { status: 404 })),
    atTable: async (_r, _s, u) => players.some((p) => p.userId === u), gone: async () => Response.json({ error: "room_not_found" }, { status: 404 }),
    send: async (_r, evs) => { calls.push(...evs.map((e) => `${e.event}>${e.to?.playerId ?? "公開"}`)); }, sv: () => 7,
    view: async (_r, _s, target) => { calls.push(`view ${target}`); return { hand: target }; }, syncEvent: (_s, target) => ({ event: "pr_sync", payload: {}, to: { playerId: target, userId: null } }),
  });
  const see = (as: string | null, target = "a") => { later(); return get(fake.view, { roomId: G, target, sync: "1" }, as); };
  const blocked = [await see(null), await see("guest"), await see("watch"), await see("watch", "nobody")].map(code);
  const quiet = calls.splice(0);
  later(); await post(fake.request, { roomId: G, targetPlayerId: "a" }, "watch"); await post(fake.request, { roomId: G, targetPlayerId: "d" }, "watch");
  tokens["tk-a"] = { id: "u-a", displayName: null, pictureUrl: null, isGuest: false };
  const id = (await get(fake.manage, { roomId: G, playerId: "a" }, "a")).body.pending[0].requestId;
  const early = code(await see("watch")), legacy = code(await post(fake.respond, { roomId: G, playerId: "d", requestId: id, approve: true }, "a"));
  later(); await post(fake.request, { roomId: G, targetPlayerId: "a" }, "watch");
  const id2 = (await get(fake.manage, { roomId: G, playerId: "a" }, "a")).body.pending[0].requestId;
  await post(fake.respond, { roomId: G, playerId: "a", requestId: id2, approve: true }, "a");
  const steps = calls.splice(0);
  const ok = await see("watch"), other = code(await see("watch", "b")), seeCalls = calls.splice(0);
  await post(fake.revoke, { roomId: G, playerId: "a" }, "a");
  const after = code(await see("watch"));
  eq([blocked, quiet, early, legacy, steps, [ok.status, ok.body.hand, ok.body.sv, ok.body.channels.public], other, seeCalls, after, calls],
    [["401 not_logged_in", "403 guest_not_allowed", "403 not_approved", "403 not_approved"], [], "403 not_approved", "403 not_your_seat",
      ["pr_spectate_request>a", "pr_spectate_request>d", "pr_spectate_request>a", "pr_spectators>公開"], [200, "a", 7, "pr-4321"], "403 not_approved", ["pr_sync>a", "view a"], "403 not_approved", ["pr_spectators>公開"]],
    "T6 共用處理接別款：沒通過檢查之前不會叫遊戲產生畫面、不送對齊事件；只拿得到同意的那一位，收回後馬上沒有；沒綁帳號的座位沒辦法同意");
}


console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
