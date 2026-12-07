// 十三支整場最後一局比牌時的聊天（老柯 2026-12-07；老闆選 B）：最後一局亮牌就關房，POST /api/thirteen/chat、GET /chat/history
// 開放到比牌動畫播完（settleAt＋3 秒），規則同互動道具（flow-thirteen-last-hand-fx.ts）。PGlite 跑真的聊天 SQL。
//   G1 寬限內送得出：四家座位頻道＋已同意的觀戰者各一份、格式和關房前一樣；不存進紀錄（房間不在，SQL 不寫）
//   G2 寬限內讀得到：同桌玩家、已同意的觀戰者讀到關房前的紀錄；外人、沒同意的照舊 403
//   G3 擋人的規則和關房前一樣（沒登入、觀戰者、別桌、遊客、冒用 playerId）
//   G4 冷卻跨過關房照算
//   G5 寬限過了：送、讀都 404、不廣播
//   G6 解散：聊天紀錄照舊馬上刪，送、讀都 404
//   G7 送到一半房間剛好關掉：整場打完照送；解散照舊 410、不廣播
//   G8 不是最後一局：照舊存進紀錄、讀得到
import { setTotalHands, setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { clock as spClock, requestSpectate, respondSpectate } from "../support/stub-spectate-store";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { POST as leaveReqRoute } from "../../app/api/thirteen/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/thirteen/leave-vote/route";
import { POST as chatRoute } from "../../app/api/thirteen/chat/route";
import { GET as historyRoute } from "../../app/api/thirteen/chat/history/route";
import { clock } from "../../lib/thirteen/flow";
import { privateChannel } from "../../lib/thirteen/server";
import { spectatorChannelName } from "../../lib/mahjong/access";
import { autoArrange } from "../../lib/thirteen/arrange";
import type { Card } from "../../lib/thirteen/cards";
import { ruleOf } from "../support/thirteen-rule";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
let NOW = Date.parse("2026-12-07T12:00:00Z");
clock.now = () => NOW;
const tick = (ms: number) => { NOW += ms; spClock.now = NOW; };
tick(0);
const PIDS = ["g0", "g1", "g2", "g3"];
const uid = (i: number) => `00000000-0000-4000-8000-0000000004a${i}`;
const user = (id: string, isGuest = false) => ({ id, displayName: null, pictureUrl: null, isGuest });
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = user(uid(i)); });
const WATCH = "00000000-0000-4000-8000-0000000004c9", WATCH3 = "00000000-0000-4000-8000-0000000004c7";
tokens["tk-watch"] = user(WATCH);
tokens["tk-watch3"] = user(WATCH3);
tokens["tk-stranger"] = user("00000000-0000-4000-8000-0000000004d9");
tokens["tk-guest"] = user(uid(2), true);
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const headers = (as?: string) => ({ "content-type": "application/json", ...(as ? { authorization: `Bearer tk-${as}` } : {}) });
async function post(fn: (r: Request) => Promise<Response>, body: object, as?: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: headers(as), body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function get(fn: (r: Request) => Promise<Response>, q: string, as: string): Promise<Res> {
  const r = await fn(new Request(`http://x/?${q}`, { headers: headers(as) }));
  return { status: r.status, body: await r.json() };
}
const say = (m: Room, as: string | undefined, text: string, extra: object = {}) => post(chatRoute, { roomId: m.roomId, text, ...extra }, as);
const history = (m: Room, as: string) => get(historyRoute, `roomId=${m.roomId}`, as);
const texts = (r: Res) => ((r.body.messages ?? []) as { text?: string }[]).map((x) => x.text);
const chats = () => sent.filter((e) => e.event === "mj_chat");
const chans = () => chats().map((e) => e.channel).sort();
const seatChans = (m: Room) => PIDS.map((p, i) => privateChannel(m.roomId, m.code, p, uid(i)));
const roomN = async (id: string) => Number((await db.query<{ n: number }>(`select count(*)::int n from th_rooms where id = $1`, [id])).rows[0].n);
const chatRows = async (id: string) => Number((await db.query<{ n: number }>(`select count(*)::int n from mj_chat_messages where room_id = $1`, [id])).rows[0].n);

type Room = { roomId: string; code: string };
async function newMatch(hands = 1): Promise<Room> {
  const c = (await post(createRoute, { hostId: "g0", arrangeSec: 60, totalHands: 8 }, "g0")).body as Room;
  for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.code, playerId: p, name: `玩家${i}` }, p);
  await setTotalHands(db, c.roomId, hands);
  await post(startRoute, { roomId: c.roomId, playerId: "g0" }, "g0");
  return c;
}
const ids = (xs: Card[]) => xs.map((x) => x.id);
async function submit(m: Room, p: string) {
  const hand = (await get(stateRoute, `roomId=${m.roomId}&playerId=${p}`, p)).body.me.hand as Card[];
  const a = autoArrange(hand, await ruleOf(db, m.roomId));
  return post(submitRoute, { roomId: m.roomId, playerId: p, front: ids(a.front), middle: ids(a.middle), back: ids(a.back) }, p);
}
async function approve(m: Room, spectator: string, target: string) {
  const r = await requestSpectate(m.roomId, spectator, target, "觀戰員", null);
  if (r.ok) await respondSpectate(m.roomId, target, r.requestId, true);
}
const settleAt = async (m: Room) => (await db.query<{ s: number }>(`select (settings->'finalHand'->>'settleAt')::bigint s from match_records where room_id = $1`, [m.roomId])).rows[0].s;
const dissolve = async (m: Room) => {
  await post(leaveReqRoute, { roomId: m.roomId, playerId: "g0" }, "g0");
  for (const p of ["g1", "g2", "g3"]) await post(leaveVoteRoute, { roomId: m.roomId, playerId: p, approve: true }, p);
};
function afterNextRoomRead(fn: () => Promise<unknown>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (i: RequestInfo | URL, init?: RequestInit) => {
    const r = await real(i, init);
    if (globalThis.fetch !== real && String(i instanceof Request ? i.url : i).includes("/th_rooms")) { globalThis.fetch = real; await fn(); }
    return r;
  }) as typeof fetch;
}

// G1、G2、G3、G4、G5、G8
{
  const m = await newMatch();
  await approve(m, WATCH, "g1");
  await requestSpectate(m.roomId, WATCH3, "g1", "沒回應的", null);
  for (const p of ["g0", "g1", "g2"]) await submit(m, p);
  sent.length = 0;
  const live = await say(m, "g0", "關房前");
  const liveShape = chats().map((e) => [Object.keys(e.payload), Object.keys(e.payload.message as object).sort()]);
  const liveHist = await history(m, "g1");
  eq([live.status, texts(liveHist)], [200, ["關房前"]], "G8 還沒到最後亮牌：照舊存進紀錄、讀得到");

  await submit(m, "g3"); // 最後一局亮牌 → 關房
  const closed = await roomN(m.roomId);
  const kept = await chatRows(m.roomId);
  tick(2_000);
  sent.length = 0;
  const ok = await say(m, "g1", "比牌中", { playerId: "g1" });
  const shape = chats().map((e) => [Object.keys(e.payload), Object.keys(e.payload.message as object).sort()]);
  eq([closed, kept, ok.status, ok.body.message?.text, ok.body.message?.fromName, ok.body.message?.fromSeat, JSON.stringify(shape) === JSON.stringify(liveShape)],
    [0, 1, 200, "比牌中", "玩家1", 1, true], "G1 最後一局關房後，寬限內送得出；回應和廣播格式和關房前一樣");
  eq(chans(), [...seatChans(m), spectatorChannelName(m.code, m.roomId, WATCH)].sort(), "G1 四家座位頻道和已同意的觀戰者各一份；沒同意的收不到");
  eq(await chatRows(m.roomId), 1, "G1 寬限內送的不存進紀錄（房間不在，SQL 不寫）；關房前的紀錄留著");

  const pRead = await history(m, "g2"), wRead = await history(m, "watch"), w3 = await history(m, "watch3"), out = await history(m, "stranger");
  eq([pRead.status, texts(pRead), pRead.body.role, wRead.status, texts(wRead), wRead.body.spectatorChannel, w3.status, out.status],
    [200, ["關房前"], "player", 200, ["關房前"], spectatorChannelName(m.code, m.roomId, WATCH), 403, 403],
    "G2 寬限內同桌玩家、已同意的觀戰者讀得到關房前的紀錄；沒同意的、外人照舊 403");

  sent.length = 0;
  const tries = [await say(m, undefined, "x"), await say(m, "watch", "x"), await say(m, "stranger", "x"), await say(m, "guest", "x"), await say(m, "g0", "x", { playerId: "g3" })];
  eq([tries.map((t) => [t.status, t.body.error]), chats().length],
    [[[401, "not_logged_in"], [403, "not_in_room"], [403, "not_in_room"], [403, "guest_not_allowed"], [403, "not_your_seat"]], 0],
    "G3 寬限內擋人的規則和關房前一樣，都不廣播");

  const again = await say(m, "g1", "太快");
  eq([again.status, again.body.error, again.body.retryAfterMs > 0], [429, "rate_limited", true], "G4 冷卻照算：同一人 2 秒內再送 429");

  tick((await settleAt(m)) + 3000 - NOW);
  const edge = await say(m, "g2", "最後 1 毫秒");
  const edgeRead = await history(m, "g2");
  tick(1);
  sent.length = 0;
  const late = await say(m, "g3", "太晚");
  const lateRead = await history(m, "g3");
  eq([edge.status, edgeRead.status, late.status, late.body.error, lateRead.status, lateRead.body.error, chats().length],
    [200, 200, 404, "room_not_found", 404, "room_not_found", 0], "G5 settleAt＋3 秒以內送、讀都可以；超過就 404、不廣播");
}

// G6 解散（上一局已經亮牌）
{
  const m = await newMatch(2);
  for (const p of PIDS) await submit(m, p);
  await say(m, "g0", "第一局");
  tick(10_000);
  await dissolve(m);
  sent.length = 0;
  const s = await say(m, "g1", "解散後"), r = await history(m, "g1");
  eq([await roomN(m.roomId), await chatRows(m.roomId), s.status, r.status, chats().length], [0, 0, 404, 404, 0],
    "G6 比牌中解散：聊天紀錄照舊馬上刪，送、讀都 404、不廣播");
}

// G7 送到一半房間剛好關掉
{
  const m = await newMatch();
  await approve(m, WATCH, "g1");
  for (const p of ["g0", "g1", "g2"]) await submit(m, p);
  afterNextRoomRead(() => submit(m, "g3"));
  sent.length = 0;
  const done = await say(m, "g0", "剛好打完");
  eq([done.status, await roomN(m.roomId), chans(), await chatRows(m.roomId)],
    [200, 0, [...seatChans(m), spectatorChannelName(m.code, m.roomId, WATCH)].sort(), 0],
    "G7 送到一半整場剛好打完：照樣送到四家和觀戰者（不存紀錄）");
  const m2 = await newMatch(2);
  for (const p of PIDS) await submit(m2, p);
  tick(10_000);
  afterNextRoomRead(() => dissolve(m2));
  sent.length = 0;
  const gone = await say(m2, "g0", "剛好解散");
  eq([gone.status, gone.body.error, await roomN(m2.roomId), chats().length], [410, "room_closed", 0, 0], "G7 送到一半房間剛好解散：照舊 410、不廣播");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
