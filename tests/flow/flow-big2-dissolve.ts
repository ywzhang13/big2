// 大老二解散投票（決策 136、139，老柯 2026-12-14）：規則同撿紅點。和 flow-big2-rounds 一樣全部跑真程式碼＋記憶體 PostgreSQL（含 20261214_big2_vote.sql）。
//   D1 打完 2 局、第 3 局中途全員同意：總結算＝前 2 局加總，四家各扣 3 張，歷史紀錄是中途解散
//   D2 投票內容：讀狀態拿得到（重新整理還在）、格式和撿紅點一樣；改票；不同意就取消、馬上可以再發起；投票中照樣出牌、過、發下一局
//   D3 權限和錯誤碼：沒登入、別人的帳號、不在房裡、還沒開局、已經有投票、發起者投票
//   D4 輪到他超過 3 分鐘沒動作不計票；他一動作就恢復；發起者重新確認；局間卡住的是還沒按下一局的人；投票不會更新最後動作時間
//   D5 局間發起；第一局沒打完就解散：沒有紀錄、只扣第 1 局
//   D6 同時：兩家投最後一票／投票和出牌／投票和發下一局／投票和整場最後一手：只結束一次、一筆紀錄、扣卡＝發過的局數
//   D7 舊房：不能解散，其他照舊；D8 關房失敗：什麼都沒改，重按就好
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") {
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1", TEST_SPECTATE_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { setupThirteenDb } = await import("../support/thirteen-pg");
const { asUser, uidOf } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const card = await import("../support/stub-roomcard-store");
const { legacyCreate, legacyJoin } = await import("../support/big2-legacy");
type Final = import("../../lib/big2/match").Big2Final;
type Card = import("../../lib/big2/constants").Card;

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const db = await setupThirteenDb();
for (const f of ["20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_base_score", "20261213_big2_deal", "20261214_big2_rounds", "20261214_big2_vote"])
  await db.exec(readFileSync(path.join(MIG, `${f}.sql`), "utf8"));
// 資料庫請求加一點點隨機延遲（同時送出的請求才會交錯）；failClose＝關房函式回錯誤
let failClose = false;
const dbFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  await new Promise((r) => setTimeout(r, Math.random() * 3));
  if (failClose && String(input).includes("/rpc/close_room_with_record")) return new Response(JSON.stringify({ code: "XX000", message: "模擬資料庫錯誤" }), { status: 500, headers: { "content-type": "application/json" } });
  return dbFetch(input, init);
}) as typeof fetch;

const route = async (n: string) => (await import(`../../app/api/${n}/route`)) as Record<"POST" | "GET", (r: Request) => Promise<Response>>;
const [create, join, readyCheck, ready, play, pass, cont, request, voteRoute] = await Promise.all(["create", "join", "ready-check", "ready", "play", "pass", "continue", "leave-request", "leave-vote"].map(async (n) => (await route(`game/${n}`)).POST));
const stateGet = (await route("game/state")).GET, recordsGet = (await route("records")).GET;

type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = async (r: Response): Promise<Res> => ({ status: r.status, body: await r.json() });
/** as＝用誰的帳號登入（沒給＝body 裡那個玩家本人，null＝沒登入） */
const headersOf = (body: object, as?: string | null) => (as === null ? {} : as?.startsWith("tok:") ? { authorization: `Bearer ${as}` } : asUser(as ?? body));
const post = (fn: (r: Request) => Promise<Response>, body: object, as?: string | null) => fn(new Request("http://x", { method: "POST", headers: headersOf(body, as), body: JSON.stringify(body) })).then(read);
const get = (fn: (r: Request) => Promise<Response>, q: string, as: string | null) => {
  const url = `http://x/api?${q}`;
  return fn(Object.assign(new Request(url, { headers: headersOf({}, as) }), { nextUrl: new URL(url) })).then(read);
};
const getState = (roomId: string, p: string, as: string | null = p) => get(stateGet, `roomId=${roomId}&playerId=${p}`, as);

interface T { roomId: string; code: string; ps: string[]; as: (p: string) => string }
let n = 0;
/** 開房＋四家入座 */
async function seated(extra: object = { totalHands: 4 }): Promise<T> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}-${++n}`);
  const as = (p: string) => p;
  for (const p of ps) await card.addUser(uidOf(p), p);
  const { code, roomId } = (await post(create, { hostId: ps[0], ...extra })).body;
  for (const p of ps) { const j = await post(join, { code, playerId: p, name: p }, as(p)); if (j.status !== 200) throw new Error(JSON.stringify(j)); }
  return { roomId, code, ps, as };
}
async function openConfirm(t: T): Promise<string> {
  return (await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], proto: 2 })).body.confirm.id;
}
async function start(t: T): Promise<void> {
  const confirmId = await openConfirm(t);
  for (const p of t.ps.slice(1)) await post(ready, { roomId: t.roomId, playerId: p, confirmId, proto: 2 }, t.as(p));
}
const row = async (t: { roomId: string }) => (await db.query<{ status: string; hand_no: number; total_hands: number | null; scores: Record<string, number> }>(`select status, hand_no, total_hands, scores from big2_rooms where id = $1`, [t.roomId])).rows[0];
const hands = async (t: { roomId: string }) => (await db.query<{ hand: Card[] }>(`select hand from big2_players where room_id = $1 order by seat`, [t.roomId])).rows.map((r) => r.hand);
/** 把這一局改成第 winner 家剩一張、輪到他自由出牌，其他家剩 left；出掉就結束 */
const finishHand = async (t: T, winner: number, left: Card[][], keys?: Record<string, string>): Promise<Res> => {
  let k = 0;
  for (let i = 0; i < 4; i++) {
    const h = i === winner ? ["3S"] : left[k++];
    await db.query(`update big2_players set hand = $3, card_count = $4 where room_id = $1 and seat = $2`, [t.roomId, i, JSON.stringify(h), h.length]);
  }
  await db.query(`update big2_rooms set current_turn = $2, last_play = null, pass_count = 0 where id = $1`, [t.roomId, winner]);
  return post(play, { roomId: t.roomId, playerId: t.ps[winner], seatKey: keys?.[t.ps[winner]], cards: ["3S"] }, keys ? null : t.as(t.ps[winner]));
};
const next = (t: T, i: number) => post(cont, { roomId: t.roomId, playerId: t.ps[i] }, t.as(t.ps[i]));
const nextAll = async (t: T) => { const r: number[] = []; for (let i = 0; i < 4; i++) r.push((await next(t, i)).status); return r; };
const ledger = async (t: { roomId: string }) => (await (await card.db()).query<{ user_id: string; hand_no: number; delta: number; balance_after: number; game: string }>(
  `select user_id, hand_no, delta, balance_after, game from room_card_ledger where room_id = $1 order by id`, [t.roomId])).rows;
/** 每家被扣的局號 */
const charged = async (t: T) => { const l = await ledger(t); return t.ps.map((p) => l.filter((x) => x.user_id === uidOf(p)).map((x) => x.hand_no)); };


const ask = (t: T, i: number, as?: string | null) => post(request, { roomId: t.roomId, playerId: t.ps[i] }, as);
const vote = (t: T, i: number, approve: unknown, as?: string | null) => post(voteRoute, { roomId: t.roomId, playerId: t.ps[i], approve }, as);
const check = (t: T, i: number) => post(voteRoute, { roomId: t.roomId, playerId: t.ps[i], check: true });
const records = async (t: T) => (await db.query<{ end_reason: string; hands_played: number }>(`select end_reason, hands_played from match_records where room_id::text = $1`, [t.roomId])).rows;
const events = () => sent.map((e) => e.event);
const started = async (totalHands = 4) => { const t = await seated({ totalHands }); await start(t); return t; };
/** 從現在往前推 min 分鐘沒有人動作 */
const idle = (t: T, min: number) => db.query(`update big2_rooms set last_action_at = now() - make_interval(mins => $2) where id = $1`, [t.roomId, min]);
const lastAction = async (t: T) => String((await db.query<{ v: string }>(`select last_action_at::text v from big2_rooms where id = $1`, [t.roomId])).rows[0].v);
const setTurn = (t: T, seat: number) => db.query(`update big2_rooms set current_turn = $2 where id = $1`, [t.roomId, seat]);
const LEFT: Card[][] = [["4C"], ["5C", "6C"], ["4D", "6D", "7C", "8C", "9C", "10C", "2C"]]; // 底分 5：贏家 +155，其他 -5、-10、-140
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ═══ D1 ═══
{
  const t = await started();
  await finishHand(t, 0, LEFT); await nextAll(t);
  await finishHand(t, 1, LEFT); await nextAll(t); // 第 3 局打到一半
  sent.length = 0;
  const r = [await ask(t, 2), await vote(t, 0, true), await vote(t, 1, true)];
  const last = await vote(t, 3, true);
  const f = last.body.final as Final;
  eq([r.map((x) => [x.status, x.body.result, x.body.approvedCount, x.body.needed]), last.status, last.body.result], [[[200, "vote", 0, 3], [200, "vote", 1, 3], [200, "vote", 2, 3]], 200, "granted"], "D1 發起後三家依序同意，最後一票成立");
  eq([f.totalHands, f.handsPlayed, f.baseScore, [0, 1, 2, 3].map((s) => f.rows.find((x) => x.seat === s)!.totalScore)], [4, 2, 5, [150, 150, -20, -280]], "D1 總結算＝前 2 局加總（共 4 局、打了 2 局），第 3 局不算");
  eq(await charged(t), Array(4).fill([1, 2, 3]), "D1 四家各扣 3 張：第 3 局發了就扣、不退，第 4 局沒發不扣");
  const closed = sent.at(-1)!;
  eq([events(), closed.payload.endReason, same(closed.payload.final, f)], [["leave_request", "leave_vote", "leave_vote", "room_closed"], "dissolved", true], "D1 廣播：發起、兩次投票、關房（附同一份總結算）");
  const s = await getState(t.roomId, t.ps[0]), again = await vote(t, 3, true), re = await ask(t, 1), p = await finish410(t);
  eq([s, again, re, p].map((x) => [x.status, x.body.record?.endReason, same(x.body.record?.final, f)]), Array(4).fill([410, "dissolved", true]), "D1 之後讀狀態、重送投票、再發起、出牌：都是 410 附同一份總結算");
  const it = (await get(recordsGet, "game=big2", t.ps[3])).body.items[0];
  eq([await records(t), it.endReason, it.totalHands, it.handsPlayed, it.myScore], [[{ end_reason: "dissolved", hands_played: 2 }], "dissolved", 4, 2, -280], "D1 歷史紀錄一筆：中途解散、共 4 局打了 2 局");
}
async function finish410(t: T): Promise<Res> { return post(play, { roomId: t.roomId, playerId: t.ps[0], cards: ["3S"] }); }

// ═══ D2 ═══
{
  const t = await started();
  const none = (await getState(t.roomId, t.ps[0])).body.leaveVote;
  const r = await ask(t, 0);
  const { ok, result, sv, ...view } = r.body;
  const expected = { requesterSeat: 0, requesterName: t.ps[0], approvedIds: [], deniedIds: [], needed: 3, approvedCount: 0, deniedCount: 0, idleSeats: [], idleAfterSec: 180, requesterIdle: false };
  const s = await getState(t.roomId, t.ps[3]);
  eq([none, ok, result, view, s.body.leaveVote, s.body.sv === sv], [null, true, "vote", expected, expected, true], "D2 發起後讀狀態就有投票內容，欄位和撿紅點一樣；沒有投票時是 null");
  // 投票中照樣出牌、過
  await setTurn(t, 1);
  await db.query(`update big2_rooms set last_play = null, pass_count = 1 where id = $1`, [t.roomId]);
  const c = (await hands(t))[1][0];
  const pl = await post(play, { roomId: t.roomId, playerId: t.ps[1], cards: [c] }), pa = await post(pass, { roomId: t.roomId, playerId: t.ps[2] });
  eq([pl.status, pa.status, (await getState(t.roomId, t.ps[3])).body.leaveVote], [200, 200, expected], "D2 投票中照樣出牌、過，投票還在");
  await vote(t, 1, true); await vote(t, 2, true);
  sent.length = 0;
  const no = await vote(t, 3, false);
  eq([no.status, no.body.result, no.body.deniedIds, sent.map((e) => [e.event, e.payload.result, e.payload.voterSeat, e.payload.approve]), (await getState(t.roomId, t.ps[0])).body.leaveVote, (await row(t)).status],
    [200, "denied", [t.ps[3]], [["leave_vote", "denied", 3, false]], null, "playing"], "D2 有人不同意：這次投票結束，牌局繼續");
  const again = await ask(t, 1);
  eq([again.status, again.body.result, again.body.approvedIds], [200, "vote", []], "D2 馬上可以再發起（同撿紅點，沒有冷卻），票從零開始");
  // 換局：投票留著，按下一局照樣發牌
  await finishHand(t, 0, LEFT);
  const st = await nextAll(t), after = await getState(t.roomId, t.ps[0]);
  eq([st, after.body.handNo, after.body.status, after.body.leaveVote?.requesterSeat], [[200, 200, 200, 200], 2, "playing", 1], "D2 投票中打完一局、發下一局照常，投票還在");
}
{
  // 改票：卡住的人先按不同意（不計票）→ 改成同意 → 恢復後算同意
  const t = await started();
  await setTurn(t, 3); await idle(t, 4);
  await ask(t, 0);
  const a = await vote(t, 3, false), b = await vote(t, 3, true), v = b.body;
  eq([a.body.result, a.body.counted, a.body.deniedIds, v.result, v.counted, v.approvedIds, v.deniedIds], ["vote", false, [t.ps[3]], "vote", false, [t.ps[3]], []], "D2 可以改票，每人只留最後一票；卡住的人按不同意不會取消投票");
}

// ═══ D3 ═══
{
  const t = await seated();
  const early = await ask(t, 0);
  await start(t);
  const noVote = [await vote(t, 1, true), await check(t, 0)];
  const anon = await ask(t, 0, null), other = await ask(t, 0, "stranger"), outside = await post(request, { roomId: t.roomId, playerId: "stranger" });
  await ask(t, 0);
  const v = [await vote(t, 1, true, null), await vote(t, 1, true, t.ps[2]), await post(voteRoute, { roomId: t.roomId, playerId: "stranger", approve: true })];
  const bad = [await vote(t, 1, "yes"), await post(request, { roomId: t.roomId }), await post(request, { roomId: uidOf("no-room"), playerId: t.ps[0] })];
  const rule = [await ask(t, 1), await vote(t, 0, true), await check(t, 1)];
  eq([[early, ...noVote].map((r) => [r.status, r.body.error]), [anon, other, outside, ...v].map((r) => r.status), bad.map((r) => r.status), rule.map((r) => [r.status, r.body.error])],
    [[[409, "not_playing"], [409, "no_request"], [409, "no_request"]], [401, 403, 403, 401, 403, 403], [400, 400, 403], [[409, "already_requested"], [403, "cannot_vote_self"], [403, "not_requester"]]],
    "D3 沒登入 401；別人的帳號、不在房裡 403；還沒開局、重複發起、沒有投票、發起者投票、別人重新確認都有對應錯誤");
  eq((await getState(t.roomId, t.ps[0])).body.leaveVote.approvedIds, [], "D3 被擋下的都沒有算進票裡");
}

// ═══ D4 ═══
{
  const t = await started();
  await setTurn(t, 3); await idle(t, 2);
  const before = await lastAction(t);
  await ask(t, 0); await vote(t, 1, true);
  const two = await vote(t, 2, true);
  const kept = (await lastAction(t)) === before;
  eq([two.body.result, two.body.needed, kept], ["vote", 3, true], "D4 輪到他 2 分鐘：還要等他；發起、投票不會更新最後動作時間");
  sent.length = 0;
  const c1 = await check(t, 0), n1 = sent.length;
  await idle(t, 4);
  const view = (await getState(t.roomId, t.ps[1])).body.leaveVote;
  eq([c1.status, c1.body.result, n1, view.needed, view.approvedCount, view.idleSeats.map((x: { seat: number; name: string }) => [x.seat, x.name])], [200, "vote", 0, 2, 2, [[3, t.ps[3]]]], "D4 重新確認沒變就不廣播；超過 3 分鐘：他不計票，讀狀態看得到是誰");
  const c2 = await check(t, 0);
  eq([c2.body.result, (await row(t)) === undefined, await records(t)], ["granted", true, []], "D4 發起者重新確認就成立；時間到本身不會自動解散；一局都沒打完沒有紀錄");
}
{
  const t = await started();
  await setTurn(t, 3); await idle(t, 4);
  await ask(t, 0); await vote(t, 1, true);
  await db.query(`update big2_rooms set last_play = null, pass_count = 1 where id = $1`, [t.roomId]);
  await post(play, { roomId: t.roomId, playerId: t.ps[3], cards: [(await hands(t))[3][0]] });
  const r = await vote(t, 2, true);
  eq([r.body.result, r.body.needed, r.body.idleSeats], ["vote", 3, []], "D4 卡住的人一出牌就恢復投票權");
  await setTurn(t, 0); await idle(t, 4); // 換發起者卡住
  eq((await vote(t, 3, true)).body.result, "granted", "D4 發起者自己卡住：其他三家都同意照樣成立");
}
{
  const t = await started();
  await finishHand(t, 0, LEFT);
  await next(t, 0); await idle(t, 4);
  const r = await ask(t, 0);
  eq([r.body.result, r.body.idleSeats.length, r.body.final.handsPlayed, await charged(t)], ["granted", 3, 1, Array(4).fill([1])], "D4 局間另外三家都超過 3 分鐘沒按下一局：發起當場成立，只扣 1 張");
}

// ═══ D5 ═══
{
  const t = await started();
  await finishHand(t, 2, LEFT); await next(t, 0);
  await ask(t, 0); await vote(t, 1, true); await vote(t, 2, true);
  const r = await vote(t, 3, true);
  eq([r.body.result, r.body.final.handsPlayed, r.body.final.rows[0].seat, await charged(t), (await records(t)).length], ["granted", 1, 2, Array(4).fill([1]), 1], "D5 局間發起、全員同意：用打完的 1 局出總結算，下一局沒發不扣");
}
{
  const t = await started();
  sent.length = 0;
  await ask(t, 0); await vote(t, 1, true); await vote(t, 2, true);
  const r = await vote(t, 3, true);
  eq([r.status, r.body.result, "final" in r.body, sent.at(-1)!.payload.endReason, sent.at(-1)!.payload.recorded, await records(t), await charged(t), (await getState(t.roomId, t.ps[0])).status], [200, "granted", false, "dissolved", false, [], Array(4).fill([1]), 404], "D5 第 1 局沒打完就解散：沒有總結算、沒有紀錄，已扣的 1 張不退");
}

// ═══ D6 同時 ═══
{
  const bad: string[] = [];
  const mode = { both: 0, play: 0, deal: 0, last: 0 };
  const closedN = () => sent.filter((e) => e.event === "room_closed").length;
  for (let i = 0; i < 20; i++) { // 兩家同時投最後一票，各送兩次
    const t = await started();
    await finishHand(t, 0, LEFT); await nextAll(t);
    await ask(t, 0); await vote(t, 1, true);
    sent.length = 0;
    const r = await Promise.all([2, 3, 3, 2].map((k) => vote(t, k, true)));
    const g = r.filter((x) => x.body.result === "granted").length;
    if (g !== 1 || closedN() !== 1 || r.some((x) => ![200, 410].includes(x.status)) || (await records(t)).length !== 1 || !same(await charged(t), Array(4).fill([1, 2]))) bad.push(`最後一票 ${JSON.stringify([g, closedN(), r.map((x) => x.status)])}`);
    mode.both++;
  }
  for (let i = 0; i < 20; i++) { // 一家投票、另一家同時出牌：兩個都要成功
    const t = await started();
    await ask(t, 0);
    await setTurn(t, 1); await db.query(`update big2_rooms set pass_count = 1 where id = $1`, [t.roomId]);
    const c = (await hands(t))[1][0];
    const [a, b, d] = await Promise.all([vote(t, 2, true), post(play, { roomId: t.roomId, playerId: t.ps[1], cards: [c] }), vote(t, 3, true)]);
    const s = (await getState(t.roomId, t.ps[0])).body;
    if ([a, b, d].some((x) => x.status !== 200) || s.leaveVote?.approvedCount !== 2 || s.lastPlay?.cards[0] !== c || s.currentTurn !== 2) bad.push(`出牌 ${JSON.stringify([a.status, b.status, d.status, s.leaveVote?.approvedCount])}`);
    mode.play++;
  }
  const after = (ms: number, f: () => Promise<Res>) => new Promise((r) => setTimeout(r, ms)).then(f); // 第 0 輪固定投票先、第 1 輪固定另一個先，其他輪交錯
  const dealt = { closed: 0, dealtThenClosed: 0 };
  for (let i = 0; i < 30; i++) { // 最後一票和最後一家按下一局同時
    const t = await started();
    await finishHand(t, 0, LEFT);
    for (const k of [0, 1, 2]) await next(t, k);
    await ask(t, 0); await vote(t, 1, true); await vote(t, 2, true);
    sent.length = 0;
    const wait = i === 0 ? 0 : i === 1 ? 500 : Math.random() * 25;
    const [v, c] = await Promise.all([after(wait, () => vote(t, 3, true)), after(i ? 0 : 500, () => next(t, 3))]);
    const deals = sent.filter((e) => e.event === "game_start").length;
    if (deals) dealt.dealtThenClosed++; else dealt.closed++;
    const rec = await records(t);
    if (v.body.result !== "granted" || ![200, 410].includes(c.status) || closedN() !== 1 || !same(rec, [{ end_reason: "dissolved", hands_played: 1 }]) || !same(await charged(t), Array(4).fill(deals ? [1, 2] : [1]))) bad.push(`發牌 ${JSON.stringify([v.status, v.body, c.status, c.body, closedN(), rec, deals, await charged(t)])}`);
    mode.deal++;
  }
  const end = { completed: 0, dissolved: 0 };
  for (let i = 0; i < 40; i++) { // 整場最後一手和最後一票同時
    const t = await started();
    for (let h = 1; h < 4; h++) { await finishHand(t, 0, LEFT); await nextAll(t); }
    await ask(t, 0); await vote(t, 1, true); await vote(t, 2, true);
    sent.length = 0;
    const wait = i === 0 ? 0 : i === 1 ? 500 : Math.random() * 40;
    const [v, p] = await Promise.all([after(wait, () => vote(t, 3, true)), after(i ? 0 : 500, () => finishHand(t, 0, LEFT))]);
    const rec = await records(t);
    const done = rec[0]?.end_reason === "completed";
    if (rec.length === 1) end[done ? "completed" : "dissolved"]++;
    const over = sent.filter((e) => e.event === "game_over").length;
    const good = rec.length === 1 && rec[0].hands_played === (done ? 4 : 3) && closedN() === 1 && over === (done ? 1 : 0)
      && (done ? v.status === 410 && p.status === 200 : v.body.result === "granted" && p.status === 410) && same(await charged(t), Array(4).fill([1, 2, 3, 4]));
    if (!good) bad.push(`最後一手 ${JSON.stringify([v.status, v.body.result ?? v.body.error, p.status, p.body.error, rec, closedN(), over])}`);
    mode.last++;
  }
  console.log(`（發牌賽跑 ${JSON.stringify(dealt)}；最後一手賽跑 ${JSON.stringify(end)}）`);
  eq([bad.slice(0, 5), bad.length, mode], [[], 0, { both: 20, play: 20, deal: 30, last: 40 }], "D6 兩家同時投最後一票、投票和出牌、和發下一局、和整場最後一手同時：只關一次房、一筆紀錄、票和牌都沒丟、扣卡＝發過的局數");
  eq([dealt.closed > 0, dealt.dealtThenClosed > 0, end.completed > 0, end.dissolved > 0], [true, true, true, true], "D6 兩種先後順序都真的跑到了");
}

// ═══ D7 舊房 ═══
{
  const ps = ["oa", "ob", "oc", "od"], keys: Record<string, string> = {};
  const { code, roomId } = (await post(legacyCreate, { hostId: "oa" })).body;
  for (const p of ps) keys[p] = (await post(legacyJoin, { code, playerId: p, name: p })).body.seatKey;
  const t: T = { roomId, code, ps, as: (p) => p };
  const confirmId = (await post(readyCheck, { roomId, playerId: "oa", seatKey: keys.oa, proto: 2 }, null)).body.confirm.id;
  for (const p of ps.slice(1)) await post(ready, { roomId, playerId: p, confirmId, proto: 2 }, null);
  const r = await post(request, { roomId, playerId: "oa", seatKey: keys.oa });
  const st = [(await finishHand(t, 0, LEFT, keys)).status];
  for (const p of ps) st.push((await post(cont, { roomId, playerId: p, seatKey: keys[p] }, null)).status);
  const s = await getState(roomId, "oa", null);
  eq([r.status, r.body.error, st, s.body.status, s.body.leaveVote, s.body.totalHands, s.body.scores.oa], [409, "old_room", Array(5).fill(200), "playing", null, null, 155], "D7 舊房（沒有局數）：不能發起解散，照舊一直打、分數照舊累計");
}

// ═══ D8 關房失敗 ═══
{
  const t = await started();
  await finishHand(t, 0, LEFT); await nextAll(t);
  await ask(t, 0); await vote(t, 1, true); await vote(t, 2, true);
  const err = console.error; console.error = () => {};
  failClose = true; sent.length = 0;
  const r = await vote(t, 3, true);
  failClose = false; console.error = err;
  const s = await getState(t.roomId, t.ps[0]);
  const ok = await vote(t, 3, true);
  eq([r.status, r.body.error, s.body.status, s.body.leaveVote.approvedCount, ok.body.result, (await records(t)).length, sent.filter((e) => e.event === "room_closed").length], [409, "busy", "playing", 2, "granted", 1, 1], "D8 資料庫關房失敗：回 409 busy、牌局和前面的票都沒變，再按一次就成立");
}
console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
