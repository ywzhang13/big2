// 撿紅點末局聊天寬限、閒置房自動清除（老柯 2026-12-09，老闆決策 23、24；做法對齊十三支），走真的路由；撿紅點和房卡帳都是記憶體 PostgreSQL 跑真的 migration。
//   G1 整場打完關房後 3 秒內：同桌送聊天成功（四家座位頻道收到、公開頻道收不到），不存紀錄（/chat/history 404）；冷卻照算
//   G2 寬限內丟互動成功；關房前丟過的特效冷卻跨過關房照算（429 cooldown）
//   G3 寬限內不在這桌的人送不出（聊天、特效都 403 not_in_room）
//   G4 寬限過了（關房 3 秒後）：聊天、特效都回 404 room_not_found（跟十三支一樣）
//   G5 解散關房沒有寬限：馬上 404
//   I1 等人中超過 2 小時沒動的房會被清（刪房、不寫紀錄）；1 小時的不清
//   I2 開局後超過 12 小時沒動的房會被清：記中途解散、只算打完的局；已扣的房卡不退也不重扣；11 小時的不清
//   I3 整場已打完但沒關成的房被清：記整場完成，但沒有寬限（之後聊天 404）
//   I4 選中之後有人出牌（row_version 變了）：不清（changed），房間和牌局照常，房卡不變
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { addUser, db as cardDb } from "../support/stub-roomcard-store";
import { pickredPromo } from "../../lib/roomCard/rules";
import { seeded } from "../support/pickred-sim";
import { POST as createRoute } from "../../app/api/pickred/create/route";
import { POST as joinRoute } from "../../app/api/pickred/join/route";
import { POST as startRoute } from "../../app/api/pickred/start/route";
import { POST as confirmRoute } from "../../app/api/pickred/start-confirm/route";
import { POST as cutRoute } from "../../app/api/pickred/cut/route";
import { POST as redealRoute } from "../../app/api/pickred/redeal/route";
import { POST as playRoute } from "../../app/api/pickred/play/route";
import { POST as chooseRoute } from "../../app/api/pickred/choose/route";
import { POST as nextRoute } from "../../app/api/pickred/next-game/route";
import { POST as leaveReqRoute } from "../../app/api/pickred/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/pickred/leave-vote/route";
import { POST as chatRoute } from "../../app/api/pickred/chat/route";
import { GET as chatHistoryRoute } from "../../app/api/pickred/chat/history/route";
import { POST as effectRoute } from "../../app/api/pickred/effect/route";
import { closeIdleRoom, privateChannel, publicChannel, sweepIdlePickredRooms } from "../../lib/pickred/server";
import { listIdlePickredRooms } from "../../lib/pickred/db";
import { clock } from "../../lib/pickred/startConfirm";
import type { HandState } from "../../lib/pickred/hand";
import type { PickredGameState } from "../../lib/pickred/db";
import type { Seat } from "../../lib/pickred/score";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const pr = await setupThirteenDb();
const cards = await cardDb();
pickredPromo.free = false; // 這支測原本的扣卡規則（限時免費開關關掉）；開關打開的情況在 flow-pickred-promo.ts
let NOW = Date.parse("2026-12-09T04:00:00Z");
clock.now = () => NOW;
const KEYS = ["a", "b", "c", "d", "e"];
const U = Object.fromEntries(KEYS.map((k, i) => [k, `00000000-0000-4000-8000-0000000000${(0xa1 + i).toString(16)}`]));
for (const k of KEYS) { tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false }; await addUser(U[k], `玩家${k}`); }
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function get(fn: (r: Request) => Promise<Response>, qs: string, as: string): Promise<Res> {
  const r = await fn(new Request(`http://x/?${qs}`, { headers: { authorization: `Bearer tk-${as}` } }));
  return { status: r.status, body: await r.json() };
}
const gs = async (roomId: string) => (await pr.query<{ g: PickredGameState }>(`select game_state g from pr_rooms where id = $1`, [roomId])).rows[0]?.g;
const rng = seeded(912);

type Room = Awaited<ReturnType<typeof openRoom>>;
/** 四人（a 房主、b、c、d）開房、開場；回傳房間和工具 */
async function openRoom(tag: string) {
  const c = (await post(createRoute, { hostId: `h-${tag}`, rounds: 1, baseScore: 2 }, "a")).body as { roomId: string; code: string };
  const keys = ["a", "b", "c", "d"];
  const pids = keys.map((k, i) => (i === 0 ? `h-${tag}` : `${tag}-${k}`));
  const joins: Res[] = [];
  for (const [i, k] of keys.entries()) joins.push(await post(joinRoute, { code: c.code, playerId: pids[i], name: `玩家${k}` }, k));
  await post(startRoute, { roomId: c.roomId, playerId: pids[0] }, "a");
  const cid = (await gs(c.roomId))!.startConfirm?.id;
  for (const i of [1, 2, 3]) await post(confirmRoute, { roomId: c.roomId, playerId: pids[i], confirmId: cid }, keys[i]);
  const R = c.roomId;
  const who = async (seat: Seat) => { const p = (await gs(R))!.players.find((x) => x.seat === seat)!; return { pid: p.id, key: keys[pids.indexOf(p.id)], userId: p.userId, seat }; };
  const all = async () => Promise.all(([0, 1, 2, 3] as Seat[]).map(who));
  /** 做一步合法動作 */
  const step = async (choice: "continue" | "redeal" = "continue") => {
    const h = (await gs(R))!.hand!;
    let seat: Seat, fn, body: Record<string, unknown>;
    if (h.phase === "cut") { seat = h.dealer; fn = cutRoute; body = { batchId: h.batchId, index: Math.floor(rng() * 52) }; }
    else if (h.phase === "redeal") { seat = ([0, 1, 2, 3] as Seat[]).find((p) => h.redeal!.eligible[p] && !h.redeal!.continued.includes(p))!; fn = redealRoute; body = { batchId: h.batchId, choice }; }
    else if (h.phase === "play") { seat = h.current; fn = playRoute; body = { cardId: h.hands[seat][Math.floor(rng() * h.hands[seat].length)].id }; }
    else if (h.phase === "choose") { seat = h.current; fn = chooseRoute; body = { targetId: h.pending!.options[0] }; }
    else throw new Error(`step：${h.phase}`);
    const w = await who(seat);
    const res = await post(fn, { roomId: R, playerId: w.pid, ...body }, w.key);
    if (res.status !== 200) throw new Error(`step 被擋 ${res.status} ${JSON.stringify(res.body)}`);
    return { res, w, fn, body };
  };
  const until = async (ok: (h: HandState) => boolean) => { for (let g = 0; g < 300; g++) { const h = (await gs(R))!.hand!; if (ok(h)) return; await step(); } throw new Error("until：步數超過上限"); };
  return { ...c, R, keys, pids, joins, who, all, step, until };
}
const allNext = async (r: Room) => { for (const w of await r.all()) await post(nextRoute, { roomId: r.R, playerId: w.pid }, w.key); };


const playToEnd = async (r: Room, beforeLast?: () => Promise<void>) => {
  let armed = false;
  for (let g = 0; g < 2000; g++) {
    const s = await gs(r.R);
    if (!s) return;
    if (!armed && beforeLast && s.hand && s.match && s.hand.handNo === s.match.totalHands && s.hand.phase !== "settled") { armed = true; await beforeLast(); }
    if (s.hand?.phase === "settled") await allNext(r); else await r.step();
  }
  throw new Error("playToEnd：步數超過上限");
};
const seatChannels = async (r: Room) => (await r.all()).map((w) => privateChannel(r.R, r.code, w.pid, w.userId)).sort();
/** 把房間的最後活動時間往回調（真的資料庫由 trigger 填；暫時關掉 trigger，row_version 不變；同 flow-thirteen-room） */
async function age(id: string, hours: number) {
  await pr.exec(`alter table pr_rooms disable trigger trg_pr_rooms_updated_at`);
  await pr.query(`update pr_rooms set updated_at = now() - make_interval(hours => $2) where id = $1`, [id, hours]);
  await pr.exec(`alter table pr_rooms enable trigger trg_pr_rooms_updated_at`);
}
const ledger = async (roomId: string) => (await cards.query<{ kind: string; n: number }>(`select kind, count(*)::int n from room_card_ledger where room_id = $1 group by kind order by kind`, [roomId])).rows.map((x) => [x.kind, x.n]);
const records = async (roomId: string) => (await pr.query<{ end_reason: string; hands_played: number }>(`select end_reason, hands_played from match_records where room_id = $1`, [roomId])).rows.map((x) => [x.end_reason, x.hands_played]);

// ---------- G 末局寬限 ----------
{
  const r = await openRoom("g");
  let wa!: Awaited<ReturnType<Room["who"]>>, wb!: typeof wa;
  let preFx: Res | null = null, chans: string[] = [];
  await playToEnd(r, async () => { [wa, wb] = await r.all(); chans = await seatChannels(r); preFx = await post(effectRoute, { roomId: r.R, effect: "heart", to: wb.pid }, wa.key); });
  const rec = await records(r.R);
  // G1
  const since = sent.length;
  const m1 = await post(chatRoute, { roomId: r.R, text: "再一局？" }, wb.key);
  const chats = sent.slice(since).filter((e) => e.event === "mj_chat");
  const m2 = await post(chatRoute, { roomId: r.R, text: "太快" }, wb.key);
  const hist = await get(chatHistoryRoute, `roomId=${r.R}`, wb.key);
  const kept = Number((await pr.query<{ n: number }>(`select count(*)::int n from mj_chat_messages where room_id = $1`, [r.R])).rows[0].n);
  eq([(await gs(r.R)) ?? null, rec, preFx!.status, m1.status, m1.body.message?.text, chats.map((e) => e.channel).sort(), chats.some((e) => e.channel === publicChannel(r.code)), m2.status, m2.body.error, hist.status, kept],
    [null, [["completed", 4]], 200, 200, "再一局？", chans, false, 429, "rate_limited", 404, 0],
    "G1 整場打完已關房：3 秒內同桌送聊天成功、四家座位頻道收到（公開頻道收不到）；冷卻照算（連送 429）；不存紀錄（history 404、資料表沒有）");
  // G2
  const since2 = sent.length;
  const fx = await post(effectRoute, { roomId: r.R, effect: "egg", to: wb.pid }, wa.key);
  const fxEv = sent.slice(since2).filter((e) => e.event === "mj_effect");
  const again = await post(effectRoute, { roomId: r.R, effect: "heart", to: wb.pid }, wa.key);
  eq([fx.status, fx.body.effect?.from, fxEv.map((e) => e.channel).sort(), again.status, again.body.error],
    [200, wa.pid, chans, 429, "cooldown"],
    "G2 寬限內丟互動成功、四家座位頻道收到；關房前丟過的愛心冷卻跨過關房照算（429 cooldown）");
  // G3
  const outChat = await post(chatRoute, { roomId: r.R, text: "我不在" }, "e");
  const outFx = await post(effectRoute, { roomId: r.R, effect: "egg", to: wb.pid }, "e");
  eq([outChat.status, outChat.body.error, outFx.status, outFx.body.error], [403, "not_in_room", 403, "not_in_room"], "G3 寬限內不在這桌的人送不出：聊天、特效都 403 not_in_room");
  // G4
  NOW += 3001;
  const lateChat = await post(chatRoute, { roomId: r.R, text: "還在嗎" }, wa.key);
  const lateFx = await post(effectRoute, { roomId: r.R, effect: "clap", to: wb.pid }, wa.key);
  eq([lateChat.status, lateChat.body.error, lateFx.status, lateFx.body.error], [404, "room_not_found", 404, "room_not_found"],
    "G4 寬限過了（關房 3 秒後）：聊天、特效都 404 room_not_found（同十三支）");
}
{
  const r = await openRoom("g5");
  await r.until((h) => h.phase === "settled");
  const [req, ...rest] = await r.all();
  await post(leaveReqRoute, { roomId: r.R, playerId: req.pid }, req.key);
  for (const w of rest) await post(leaveVoteRoute, { roomId: r.R, playerId: w.pid, approve: true }, w.key);
  const c = await post(chatRoute, { roomId: r.R, text: "解散了？" }, req.key);
  const f = await post(effectRoute, { roomId: r.R, effect: "clap", to: rest[0].pid }, req.key);
  eq([(await gs(r.R)) ?? null, await records(r.R), c.status, c.body.error, f.status, f.body.error], [null, [["dissolved", 1]], 404, "room_not_found", 404, "room_not_found"],
    "G5 解散關房沒有寬限：馬上 404");
}

// ---------- I 閒置清除 ----------
{
  // 等人中的房：a 開房、b 入座（沒開局）
  const lobby = async (tag: string) => {
    const c = (await post(createRoute, { hostId: `h-${tag}`, rounds: 1, baseScore: 2 }, "a")).body as { roomId: string; code: string };
    await post(joinRoute, { code: c.code, playerId: `h-${tag}`, name: "玩家a" }, "a");
    await post(joinRoute, { code: c.code, playerId: `${tag}-b`, name: "玩家b" }, "b");
    return c;
  };
  const w3 = await lobby("i1a"), w1 = await lobby("i1b");
  await age(w3.roomId, 3); await age(w1.roomId, 1);
  // 開局後第 2 局打到一半的房：13 小時、11 小時
  const p13 = await openRoom("i2a"), p11 = await openRoom("i2b");
  for (const r of [p13, p11]) { await r.until((h) => h.phase === "settled"); await allNext(r); await r.until((h) => h.phase === "play"); }
  await post(chatRoute, { roomId: p13.R, text: "有人嗎" }, "a");
  const totals = (await gs(p13.R))!.match!.totals;
  const led13 = await ledger(p13.R), led11 = await ledger(p11.R);
  await age(p13.R, 13); await age(p11.R, 11);
  // 整場打完、但關房沒成功的房（打完 1 局後把狀態改成 finished，模擬關房一直失敗）：13 小時
  const fin = await openRoom("i3");
  await fin.until((h) => h.phase === "settled");
  await pr.query(`update pr_rooms set game_state = jsonb_set(game_state, '{match,finished}', 'true') where id = $1`, [fin.R]);
  const finAt = (await gs(fin.R))!;
  await age(fin.R, 13);

  const since = sent.length;
  const n = await sweepIdlePickredRooms(Date.now());
  const closedEv = sent.slice(since).filter((e) => e.event === "pr_room_closed" && e.channel?.startsWith("pr-")).map((e) => [e.channel, e.payload.endReason, e.payload.recorded]);
  const exists = async (id: string) => !!(await gs(id));
  eq([n, await exists(w3.roomId), await records(w3.roomId), await exists(w1.roomId)], [3, false, [], true],
    "I1 等人中 3 小時沒動的房被清（刪房、不寫紀錄）；1 小時的不清（這輪共清 3 間）");
  const ps = (await pr.query<{ s: number }>(`select p.total_score s from match_record_players p join match_records m on m.id = p.match_id where m.room_id = $1 order by p.seat`, [p13.R])).rows.map((x) => x.s);
  const chatLeft = Number((await pr.query<{ n: number }>(`select count(*)::int n from mj_chat_messages where room_id = $1`, [p13.R])).rows[0].n);
  eq([await exists(p13.R), await records(p13.R), ps, led13, await ledger(p13.R), chatLeft, await exists(p11.R), await ledger(p11.R)],
    [false, [["dissolved", 1]], totals, [["charge", 8]], [["charge", 8]], 0, true, led11],
    "I2 開局後 13 小時沒動的房被清：記中途解散、只算打完的 1 局、分數＝第 1 局累計；房卡維持 8 張（不退、不重扣）；聊天清掉；11 小時的不清");
  const finChat = await post(chatRoute, { roomId: fin.R, text: "還在嗎" }, "a");
  eq([await exists(fin.R), await records(fin.R), finChat.status, closedEv.map((x) => x[1]).sort()],
    [false, [["completed", finAt.match!.history.length]], 404, ["completed", "dissolved", "dissolved"]],
    "I3 整場打完但沒關成的房被清：記整場完成；閒置清除沒有寬限（之後聊天 404）；三間都廣播 pr_room_closed");

  // I4 選中之後有人出牌
  const busy = await openRoom("i4");
  await busy.until((h) => h.phase === "play");
  await age(busy.R, 13);
  const picked = (await listIdlePickredRooms(new Date(Date.now() - 2 * 3600e3).toISOString(), new Date(Date.now() - 12 * 3600e3).toISOString(), 10)).find((x) => x.id === busy.R)!;
  const led = await ledger(busy.R);
  await busy.step();
  const res = await closeIdleRoom(picked);
  const again = await sweepIdlePickredRooms(Date.now());
  eq([!!picked, res, await exists(busy.R), await records(busy.R), await ledger(busy.R), again],
    [true, "changed", true, [], led, 0],
    "I4 清除選中後有人出牌：row_version 對不上就不清（changed），房間、牌局、房卡都不變；剛動過的房下一輪也不會被選");
}

console.log(results.join("\n"));
if (results.some((x) => x.startsWith("❌"))) process.exit(1);
