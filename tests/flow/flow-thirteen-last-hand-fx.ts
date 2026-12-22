// 十三支整場最後一局比牌時的互動道具（老柯 2026-12-04；老闆同意）：最後一局亮牌就關房，POST /api/thirteen/effect 要開放到比牌動畫播完。
//   L1 關房後照樣能丟：四家座位頻道各一份、格式和關房前一樣；開了新房也不影響
//   L2 擋人的規則和關房前一樣（沒登入、觀戰者、別桌、遊客、冒用 playerId、目標不在桌、丟自己、不存在的道具）
//   L3 冷卻和保護期跨過關房照算（關房前丟的，關房後不能重複丟）
//   L4 開放時間照伺服器這一局的實際長度（有全壘打、打槍、大牌的長局）：settleAt＋3 秒以內可以，過了 404
//   L5 解散（上一局已經亮牌）、等人時關房 → 404
//   L6 已同意的觀戰者照樣收到；沒同意、已收回的收不到；觀戰 API 關房後照樣拿不到；留下的觀戰列之後會清掉
//   L7 送到一半房間剛好關掉：整場打完照送、解散 404 不廣播
//   L8 聊天也跟著開放（老闆 2026-12-07 選 B；細項見 flow-thirteen-last-hand-chat.ts）
import { setTotalHands, setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { clock as fxClock } from "../support/stub-effects-store";
import { clock as spClock, loadRoomSpectate, requestSpectate, respondSpectate, revokeSpectate } from "../support/stub-spectate-store";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { GET as myRoomRoute } from "../../app/api/thirteen/my-room/route";
import { GET as viewRoute } from "../../app/api/thirteen/spectate/view/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { POST as leaveRoute } from "../../app/api/thirteen/leave/route";
import { POST as leaveReqRoute } from "../../app/api/thirteen/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/thirteen/leave-vote/route";
import { POST as chatRoute } from "../../app/api/thirteen/chat/route";
import { POST as effectRoute } from "../../app/api/thirteen/effect/route";
import { clock, revealDurationMs, REVEAL_TIMING } from "../../lib/thirteen/flow";
import { privateChannel } from "../../lib/thirteen/server";
import { spectatorChannelName } from "../../lib/account/access";
import { autoArrange } from "../../lib/thirteen/arrange";
import { buildDeck, type Card } from "../../lib/cards/deck";
import type { RoundResult } from "../../lib/thirteen/score";
import { ruleOf } from "../support/thirteen-rule";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
let NOW = Date.parse("2026-12-04T12:00:00Z");
clock.now = () => NOW;
const tick = (ms: number) => { NOW += ms; fxClock.now = NOW; spClock.now = NOW; };
tick(0);
const PIDS = ["e0", "e1", "e2", "e3"];
const uid = (i: number) => `00000000-0000-4000-8000-0000000003a${i}`;
const user = (id: string, isGuest = false) => ({ id, displayName: null, pictureUrl: null, isGuest });
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = user(uid(i)); });
const WATCH = "00000000-0000-4000-8000-0000000003c9", WATCH2 = "00000000-0000-4000-8000-0000000003c8", WATCH3 = "00000000-0000-4000-8000-0000000003c7";
tokens["tk-watch"] = user(WATCH);
tokens["tk-stranger"] = user("00000000-0000-4000-8000-0000000003d9");
tokens["tk-guest"] = user(uid(2), true); // 同一個座位帳號、但以遊客身分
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
const fx = (roomId: string, as: string | undefined, to: string, effect = "heart", extra: object = {}) => post(effectRoute, { roomId, effect, to, ...extra }, as);
const effects = () => sent.filter((e) => e.event === "mj_effect");
const chans = () => effects().map((e) => e.channel).sort();
const seatChans = (m: Room) => PIDS.map((p, i) => privateChannel(m.roomId, m.code, p, uid(i)));
const roomN = async (id: string) => Number((await db.query<{ n: number }>(`select count(*)::int n from th_rooms where id = $1`, [id])).rows[0].n);

type Room = { roomId: string; code: string };
async function newMatch(hands = 1): Promise<Room> {
  const c = (await post(createRoute, { hostId: "e0", arrangeSec: 60, totalHands: 8 }, "e0")).body as Room;
  for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.code, playerId: p, name: `玩家${i}` }, p);
  await setTotalHands(db, c.roomId, hands);
  await post(startRoute, { roomId: c.roomId, playerId: "e0" }, "e0");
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
type Final = { settleAt: number; revealedAt: number; result: RoundResult };
const finalHand = async (m: Room) => (await db.query<{ f: Final }>(`select settings->'finalHand' f from match_records where room_id = $1`, [m.roomId])).rows[0].f;
const dissolve = async (m: Room) => {
  await post(leaveReqRoute, { roomId: m.roomId, playerId: "e0" }, "e0");
  for (const p of ["e1", "e2", "e3"]) await post(leaveVoteRoute, { roomId: m.roomId, playerId: p, approve: true }, p);
};
/** 下一個讀 th_rooms 的請求回應之後，插進來做一件事（模擬送到一半房間剛好關掉） */
function afterNextRoomRead(fn: () => Promise<unknown>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (i: RequestInfo | URL, init?: RequestInit) => {
    const r = await real(i, init);
    if (globalThis.fetch !== real && String(i instanceof Request ? i.url : i).includes("/th_rooms")) { globalThis.fetch = real; await fn(); }
    return r;
  }) as typeof fetch;
}

// L1、L3、L6、L8
{
  const m = await newMatch();
  await approve(m, WATCH, "e1");
  await approve(m, WATCH2, "e1");
  await revokeSpectate(m.roomId, "e1", (await loadRoomSpectate(m.roomId)).find((r) => r.spectatorId === WATCH2)!.requestId); // 收回同意的
  await requestSpectate(m.roomId, WATCH3, "e1", "沒回應的", null);                                                        // 還沒同意的
  for (const p of ["e0", "e1", "e2"]) await submit(m, p);
  sent.length = 0;
  const before = await fx(m.roomId, "e0", "e1", "egg"); // 關房前：重組丟 e1
  const liveShape = effects().map((e) => [Object.keys(e.payload), Object.keys(e.payload.effect as object)]);
  await submit(m, "e3");
  const closed = await roomN(m.roomId);
  const sender = await fx(m.roomId, "e0", "e2", "punch");
  const target = await fx(m.roomId, "e2", "e1", "water");
  tick(4_900);
  const still = await fx(m.roomId, "e2", "e1", "water");
  tick(200);
  const released = await fx(m.roomId, "e2", "e1", "water");
  eq([before.status, closed, sender.status, sender.body.error, target.status, target.body.error, still.body.error, released.status],
    [200, 0, 429, "cooldown", 429, "target_protected", "target_protected", 200], "L3 關房前丟的重組，關房後發送冷卻和目標保護期照算；4.9 秒還擋、5.1 秒可以（決策 325）");

  const opened = await post(createRoute, { hostId: "e0", arrangeSec: 60, totalHands: 8 }, "e0"); // 同帳號馬上開新房
  await post(joinRoute, { code: opened.body.code, playerId: "e0", name: "玩家0" }, "e0");
  sent.length = 0;
  const ok = await fx(m.roomId, "e0", "e1", "heart", { playerId: "e0" });
  const want = [...seatChans(m), spectatorChannelName(m.code, m.roomId, WATCH)].sort();
  const shape = effects().map((e) => [Object.keys(e.payload), Object.keys(e.payload.effect as object)]);
  const mine = await get(myRoomRoute, "", "e0");
  eq([ok.status, ok.body.effect?.from, ok.body.effect?.fromName, ok.body.effect?.fromSeat, ok.body.effect?.to, ok.body.effect?.toSeat, ok.body.cooldownMs, JSON.stringify(shape) === JSON.stringify(liveShape)],
    [200, "e0", "玩家0", 0, "e1", 1, 3500, true], "L1 最後一局關房後照樣能丟，回應和廣播格式和關房前一樣");
  eq([opened.status, mine.body.room?.roomId === opened.body.roomId, await roomN(m.roomId)], [200, true, 0], "L1 馬上開新房不受影響：找回的是新房，舊房沒有復活");
  eq(chans(), want, "L1、L6 四家座位頻道和已同意的觀戰者各收到一份；收回的、沒同意的收不到");
  const view = await get(viewRoute, `roomId=${m.roomId}&target=e1`, "watch");
  const kept = (await loadRoomSpectate(m.roomId)).length;
  eq([view.status, kept], [410, 3], "L6 關房後觀戰畫面照樣 410；觀戰列先留著");

  sent.length = 0;
  const chat = await post(chatRoute, { roomId: m.roomId, text: "最後一局" }, "e0");
  eq([chat.status, sent.filter((e) => e.event === "mj_chat").length], [200, 5], "L8 聊天也開放：關房後照樣送到四家和已同意的觀戰者");

  // L2
  tick(5_000);
  sent.length = 0;
  const tries = [
    await fx(m.roomId, undefined, "e1"), await fx(m.roomId, "watch", "e1"), await fx(m.roomId, "stranger", "e1"), await fx(m.roomId, "guest", "e1"),
    await fx(m.roomId, "e0", "e1", "heart", { playerId: "e3" }), await fx(m.roomId, "e0", "nobody"), await fx(m.roomId, "e0", "e0"), await fx(m.roomId, "e0", "e1", "bomb"),
  ];
  eq([tries.map((t) => [t.status, t.body.error]), effects().length],
    [[[401, "not_logged_in"], [403, "not_in_room"], [403, "not_in_room"], [403, "guest_not_allowed"], [403, "not_your_seat"], [400, "bad_target"], [400, "cannot_target_self"], [400, "unknown_effect"]], 0],
    "L2 關房後擋人的規則和關房前一樣，都不廣播");
  await post(leaveRoute, { roomId: opened.body.roomId, playerId: "e0" }, "e0");

  // L6 清理：8 天後別房關房時，這房留下的觀戰列一起清掉
  tick(8 * 86_400_000);
  const w = (await post(createRoute, { hostId: "e0", arrangeSec: 60, totalHands: 8 }, "e0")).body as Room;
  await post(joinRoute, { code: w.code, playerId: "e0", name: "玩家0" }, "e0");
  await post(leaveRoute, { roomId: w.roomId, playerId: "e0" }, "e0");
  eq([await roomN(w.roomId), (await loadRoomSpectate(m.roomId)).length], [0, 0], "L6 留下的觀戰列，7 天後別房關房時清掉");
  // L5 等人時關房
  const waiting = await fx(w.roomId, "e0", "e1");
  eq([waiting.status, waiting.body.error], [404, "room_not_found"], "L5 等人時關掉的房不開放");
}

// L4 長局：e0 頭墩三條 A、中墩四條 K、尾墩同花順，三家全打槍＋全壘打
{
  const m = await newMatch();
  const front = ["SA1", "SA2", "HA1"], middle = ["SK1", "SK2", "HK1", "DK1", "D21"], back = ["S51", "S61", "S71", "S81", "S91"];
  const deck = buildDeck();
  const mine = new Set([...front, ...middle, ...back, "C21", "H21", "C31"]);
  const rest = deck.filter((c) => !mine.has(c.id));
  const hands = [deck.filter((c) => mine.has(c.id)), ...[0, 1, 2].map((k) => rest.slice(0, 48).filter((_, i) => i % 3 === k))];
  for (const [i, h] of hands.entries()) {
    await db.query(`update th_rooms set game_state = jsonb_set(game_state, array['players', $2::text, 'hand'], $3::jsonb) where id = $1`, [m.roomId, String(i), JSON.stringify(h)]);
  }
  await db.query(`update th_rooms set game_state = jsonb_set(game_state, '{rest}', $2::jsonb) where id = $1`, [m.roomId, JSON.stringify(rest.slice(48))]);
  const first = await post(submitRoute, { roomId: m.roomId, playerId: "e0", front, middle, back }, "e0");
  for (const p of ["e1", "e2", "e3"]) await submit(m, p);
  const f = await finalHand(m);
  const normal = REVEAL_TIMING.START_MS + 3 * REVEAL_TIMING.ROW_MS + REVEAL_TIMING.SETTLE_PAUSE_MS;
  const extra = 3 * REVEAL_TIMING.GUN_MS + REVEAL_TIMING.HOME_RUN_MS + 3 * REVEAL_TIMING.SPECIAL_MS;
  eq([first.status, f.result.homeRun, f.settleAt - f.revealedAt === revealDurationMs(f.result), f.settleAt - f.revealedAt >= normal + extra], [200, 0, true, true],
    "L4 前提：最後一局是全壘打＋三槍＋三個大牌的長局");
  tick(f.settleAt - NOW);
  const atSettle = await fx(m.roomId, "e0", "e1");
  tick(3000);
  const atGrace = await fx(m.roomId, "e2", "e1", "heart", { ts: 0, settleAt: NOW + 1e9 });
  tick(1);
  sent.length = 0;
  const late = await fx(m.roomId, "e3", "e1", "heart", { ts: 0, settleAt: NOW + 1e9 });
  eq([atSettle.status, atGrace.status, late.status, late.body.error, effects().length], [200, 200, 404, "room_not_found", 0],
    "L4 結算面板出現時、再過 3 秒都還能丟；超過就 404、不廣播，前端帶時間也沒用");
}

// L5 解散（第一局已經亮牌，紀錄裡也有最後亮的那一局）
{
  const m = await newMatch(2);
  await approve(m, WATCH, "e1");
  for (const p of PIDS) await submit(m, p);
  const live = await fx(m.roomId, "e0", "e1");
  tick(10_000);
  await dissolve(m);
  const f = await finalHand(m);
  sent.length = 0;
  const r = await fx(m.roomId, "e0", "e1");
  eq([live.status, await roomN(m.roomId), f.settleAt > NOW, r.status, r.body.error, effects().length, (await loadRoomSpectate(m.roomId)).length],
    [200, 0, true, 404, "room_not_found", 0, 0], "L5 比牌中解散：前面幾局比牌時可以丟，解散後 404；觀戰列照舊馬上刪");
}

// L7 送到一半房間剛好關掉
{
  const m = await newMatch();
  await approve(m, WATCH, "e1");
  for (const p of ["e0", "e1", "e2"]) await submit(m, p);
  afterNextRoomRead(() => submit(m, "e3"));
  sent.length = 0;
  const done = await fx(m.roomId, "e0", "e1");
  eq([done.status, await roomN(m.roomId), chans()], [200, 0, [...seatChans(m), spectatorChannelName(m.code, m.roomId, WATCH)].sort()],
    "L7 送到一半整場剛好打完：照樣送到，四家和觀戰者各一份");
  const m2 = await newMatch(2);
  for (const p of PIDS) await submit(m2, p);
  tick(10_000);
  afterNextRoomRead(() => dissolve(m2));
  sent.length = 0;
  const gone = await fx(m2.roomId, "e0", "e1");
  eq([gone.status, await roomN(m2.roomId), effects().length], [404, 0, 0], "L7 送到一半房間剛好解散：404、不廣播");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
