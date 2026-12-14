// 撿紅點第二段 B（老柯 2026-12-09），走真的路由；撿紅點和房卡帳都是記憶體 PostgreSQL 跑真的 migration。
//   D1 打完第 1 局、第 2 局開打後，輪到的人超過 3 分鐘沒出牌：別人發起解散，他不計票（他按同意也不算），其餘兩家同意 → 解散關房；
//      紀錄是中途解散、只算打完的 1 局、分數＝第 1 局累計；房卡 8 張（兩局開打各 4），解散不退不多扣；之後的動作 410；戰績 API 查得到
//   D2 還沒 3 分鐘：莊家（該切牌）有投票權，按不同意 → 取消；過了 3 分鐘再發起，發起者重新確認看得到莊家卡住
//   D3 卡住的莊家按不同意不算；他一切牌（牌局動作）就恢復投票權，那張不同意開始算 → 取消
//   D4 一局都沒打完就解散：不寫紀錄、刪房、pr_room_closed recorded=false；房卡不變
//   R1～R3 切牌、重洗確認、選吃哪張三個階段，四家各「斷線重連」一次（重新 join＋my-room＋state）：狀態和斷線前一樣（手牌、海底、牌堆張數、回合、階段）；
//      手牌只有自己的、看不到別家的牌；切到的牌只有莊家拿得到
//   R4 重連後重送已經做過的出牌、選牌 → 409，不會吃兩次；過很久也不會自己推進、不能代打（別家出牌 409 not_your_turn）
//   R5 這局打完：重送最後一步 409、紀錄只記一局；下一局重複按只算一次
//   C1 聊天：同桌送得出，四家各自的座位頻道收到（公開頻道收不到），紀錄讀得到；不在這桌 403；關房後 404
//   C2 互動特效：同桌丟得出，四家座位頻道收到；丟自己 400；不在這桌 403
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { calls as fxCalls } from "../support/stub-effects-store";
import { addUser, db as cardDb } from "../support/stub-roomcard-store";
import { pickredPromo } from "../../lib/roomCard/rules";
import { seeded, stackedHand } from "../support/pickred-sim";
import { POST as createRoute } from "../../app/api/pickred/create/route";
import { POST as joinRoute } from "../../app/api/pickred/join/route";
import { POST as startRoute } from "../../app/api/pickred/start/route";
import { POST as confirmRoute } from "../../app/api/pickred/start-confirm/route";
import { POST as cutRoute } from "../../app/api/pickred/cut/route";
import { POST as redealRoute } from "../../app/api/pickred/redeal/route";
import { POST as playRoute } from "../../app/api/pickred/play/route";
import { POST as chooseRoute } from "../../app/api/pickred/choose/route";
import { POST as nextRoute } from "../../app/api/pickred/next-game/route";
import { GET as stateRoute } from "../../app/api/pickred/state/route";
import { POST as leaveReqRoute } from "../../app/api/pickred/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/pickred/leave-vote/route";
import { GET as myRoomRoute } from "../../app/api/pickred/my-room/route";
import { POST as chatRoute } from "../../app/api/pickred/chat/route";
import { GET as chatHistoryRoute } from "../../app/api/pickred/chat/history/route";
import { POST as effectRoute } from "../../app/api/pickred/effect/route";
import { GET as recordsRoute } from "../../app/api/records/route";
import { privateChannel, publicChannel } from "../../lib/pickred/server";
import { clock } from "../../lib/pickred/startConfirm";
import { IDLE_VOTE_MS } from "../../lib/pickred/leave";
import { nextSeat, type HandState } from "../../lib/pickred/hand";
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
const charges = async (roomId: string) => Number((await cards.query<{ n: number }>(`select count(*)::int n from room_card_ledger where kind = 'charge' and room_id = $1`, [roomId])).rows[0].n);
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

// ---------- D1 打到一半解散，卡住的人不計票 ----------
{
  const r = await openRoom("d1");
  await r.until((h) => h.phase === "settled");
  const totals1 = (await gs(r.R))!.match!.totals;
  await allNext(r);
  await r.until((h) => h.phase === "play"); // 第 2 局開打
  const ch = await charges(r.R);
  const g = (await gs(r.R))!;
  const stuck = await r.who(g.hand!.current);
  const others = (await r.all()).filter((w) => w.seat !== stuck.seat);
  const [req, v1, v2] = others;
  NOW += IDLE_VOTE_MS + 1000;
  const q = await post(leaveReqRoute, { roomId: r.R, playerId: req.pid }, req.key);
  const sv = await post(leaveVoteRoute, { roomId: r.R, playerId: stuck.pid, approve: true }, stuck.key);
  const a1 = await post(leaveVoteRoute, { roomId: r.R, playerId: v1.pid, approve: true }, v1.key);
  const since = sent.length;
  const a2 = await post(leaveVoteRoute, { roomId: r.R, playerId: v2.pid, approve: true }, v2.key);
  const gone = await gs(r.R);
  const rec = (await pr.query<{ id: string; end_reason: string; hands_played: number }>(`select id, end_reason, hands_played from match_records where room_id = $1`, [r.R])).rows;
  const ps = rec.length ? (await pr.query<{ s: number }>(`select total_score s from match_record_players where match_id = $1 order by seat`, [rec[0].id])).rows.map((x) => x.s) : [];
  const late = await post(playRoute, { roomId: r.R, playerId: stuck.pid, cardId: g.hand!.hands[stuck.seat][0].id }, stuck.key);
  const evs = sent.slice(since).filter((e) => e.channel === publicChannel(r.code)).map((e) => [e.event, e.payload.result ?? e.payload.endReason]);
  eq([q.body.result, q.body.needed, q.body.idleSeats.map((x: { seat: number }) => x.seat), sv.body.result, sv.body.counted, a1.body.result, a2.body.result, gone ?? null],
    ["vote", 2, [stuck.seat], "vote", false, "vote", "granted", null],
    "D1 第 2 局輪到的人超過 3 分鐘沒出牌：發起後他不計票（需要 2 票；他按同意 counted=false），其餘兩家同意 → 解散、房刪掉");
  eq([ch, await charges(r.R), rec.map((x) => [x.end_reason, x.hands_played]), ps, late.status, late.body.error, evs],
    [8, 8, [["dissolved", 1]], totals1, 410, "ended", [["pr_leave_vote", "granted"], ["pr_room_closed", "dissolved"]]],
    "D1 紀錄＝中途解散、只算打完的 1 局、分數＝第 1 局累計；房卡 8 張（兩局開打各 4），解散不退不多扣；之後出牌 410；公開頻道廣播解散結果和關房");
  const hist = await get(recordsRoute, "game=pickred&limit=50", req.key);
  const item = hist.body.items?.find((x: { roomCode: string }) => x.roomCode === r.code);
  eq([hist.status, item?.game, item?.endReason, item?.totalHands, item?.handsPlayed, hist.body.counts?.pickred >= 1], [200, "pickred", "dissolved", 4, 1, true],
    "D1 戰績 API（/api/records?game=pickred）查得到這場：撿紅點、中途解散、共 4 局打了 1 局");
}

// ---------- D2、D3、D4 第 1 局切牌前（一局都沒打完） ----------
{
  const r = await openRoom("d2");
  const g = (await gs(r.R))!;
  const dealer = await r.who(g.hand!.dealer);
  const [req, x, y] = (await r.all()).filter((w) => w.seat !== dealer.seat);
  // D2
  const q1 = await post(leaveReqRoute, { roomId: r.R, playerId: req.pid }, req.key);
  const dup = await post(leaveReqRoute, { roomId: r.R, playerId: x.pid }, x.key);
  const self = await post(leaveVoteRoute, { roomId: r.R, playerId: req.pid, approve: true }, req.key);
  const deny = await post(leaveVoteRoute, { roomId: r.R, playerId: dealer.pid, approve: false }, dealer.key);
  const after = (await gs(r.R))!.leaveRequest ?? null;
  eq([q1.body.result, q1.body.needed, q1.body.idleSeats, dup.status, dup.body.error, self.status, deny.body.result, deny.body.counted, after],
    ["vote", 3, [], 409, "already_requested", 403, "denied", true, null],
    "D2 還沒 3 分鐘：沒人卡住（需要 3 票）；重複發起 409；發起者不能投；莊家按不同意 → 取消");
  const q2 = await post(leaveReqRoute, { roomId: r.R, playerId: req.pid }, req.key);
  NOW += IDLE_VOTE_MS + 1000;
  const chk = await post(leaveVoteRoute, { roomId: r.R, playerId: req.pid, check: true }, req.key);
  const notReq = await post(leaveVoteRoute, { roomId: r.R, playerId: x.pid, check: true }, x.key);
  const st = await get(stateRoute, `roomId=${r.R}&playerId=${x.pid}`, x.key);
  eq([q2.body.result, chk.body.result, chk.body.needed, chk.body.idleSeats.map((s: { seat: number }) => s.seat), notReq.status, st.body.leaveVote?.idleSeats?.map((s: { seat: number }) => s.seat), st.body.leaveVote?.requesterSeat],
    ["vote", "vote", 2, [dealer.seat], 403, [dealer.seat], req.seat],
    "D2 過了 3 分鐘：發起者重新確認看得到莊家卡住（需要 2 票）；別人不能重新確認；state 帶著投票狀態（重連也看得到）");
  // D3
  const dDeny = await post(leaveVoteRoute, { roomId: r.R, playerId: dealer.pid, approve: false }, dealer.key);
  await r.step(); // 莊家切牌：牌局動作，恢復投票權
  const ax = await post(leaveVoteRoute, { roomId: r.R, playerId: x.pid, approve: true }, x.key);
  const ay = await post(leaveVoteRoute, { roomId: r.R, playerId: y.pid, approve: true }, y.key);
  eq([dDeny.body.result, dDeny.body.counted, ax.body.idleSeats, ax.body.requesterIdle, ax.body.result, ay.status, ay.body.error, (await gs(r.R))!.leaveRequest ?? null],
    ["vote", false, [], false, "denied", 409, "no_request", null],
    "D3 卡住的莊家按不同意不算；他一切牌就恢復投票權（計時從切牌重新算，接著輪到的人也不算卡住），他那張不同意開始算 → 取消（再投 409 no_request）");
  // D4：局還沒打完就解散（三家都同意）
  const ch = await charges(r.R);
  await post(leaveReqRoute, { roomId: r.R, playerId: req.pid }, req.key);
  for (const w of [x, y, dealer]) await post(leaveVoteRoute, { roomId: r.R, playerId: w.pid, approve: true }, w.key);
  const rec = (await pr.query(`select 1 from match_records where room_id = $1`, [r.R])).rows.length;
  const closedEv = sent.filter((e) => e.event === "pr_room_closed" && e.channel === publicChannel(r.code)).map((e) => [e.payload.endReason, e.payload.recorded]);
  eq([(await gs(r.R)) ?? null, rec, closedEv, await charges(r.R) === ch], [null, 0, [["dissolved", false]], true],
    "D4 一局都沒打完就解散：刪房、不寫紀錄、pr_room_closed recorded=false；房卡不變（扣過的不退、也不多扣）");
}

// ---------- R 斷線重連 ----------
const r = await openRoom("r");
/** 四家各重連一次：重新 join（認回座位）＋my-room＋state，和斷線前一樣；手牌只有自己的、切到的牌只有莊家 */
async function reconnectAll(label: string) {
  const g = (await gs(r.R))!;
  const h = g.hand!;
  const out: unknown[] = [];
  for (const w of await r.all()) {
    const before = await get(stateRoute, `roomId=${r.R}&playerId=${w.pid}`, w.key);
    const j = await post(joinRoute, { code: r.code, playerId: w.pid, name: "改名不會生效" }, w.key);
    const my = await get(myRoomRoute, "", w.key);
    const after = await get(stateRoute, `roomId=${r.R}&playerId=${w.pid}`, w.key);
    const v = after.body.hand;
    const strip = (x: Record<string, unknown>) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== "sv"));
    const text = JSON.stringify(after.body);
    const othersLeak = ([0, 1, 2, 3] as Seat[]).filter((q) => q !== w.seat).flatMap((q) => h.hands[q]).filter((c) => text.includes(`"id":"${c.id}"`)).length;
    const cutExpected = w.seat === h.dealer && h.cutCard && !h.cutRevealed ? h.cutCard.id : null;
    const cutLeak = w.seat !== h.dealer && !!h.cutCard && !h.cutRevealed && text.includes(`"id":"${h.cutCard.id}"`); // 非莊家整包回應裡找不到切到的牌
    out.push([
      j.status, j.body.rejoined, j.body.channel === privateChannel(r.R, r.code, w.pid, w.userId), my.body.room?.roomId === r.R && my.body.room?.playerId === w.pid,
      JSON.stringify(strip(after.body)) === JSON.stringify(strip(before.body)),
      v.hand.map((c: { id: string }) => c.id).join() === h.hands[w.seat].map((c) => c.id).join(), v.sea.length === h.sea.length, v.pileCount === h.pile.length,
      v.phase === h.phase, v.current === (h.phase === "cut" ? h.dealer : h.current), v.turn === h.turn, (v.cutCard?.id ?? null) === cutExpected, cutLeak, othersLeak,
      after.body.players.find((p: { seat: number }) => p.seat === w.seat)?.name === g.players[w.seat].name,
    ]);
  }
  eq(out, Array(4).fill([200, true, true, true, true, true, true, true, true, true, true, true, false, 0, true]),
    `${label} 四家各重連一次（重新 join 認回座位與頻道、my-room 找得到房、state）：和斷線前一樣；手牌、海底、牌堆張數、階段、回合都對；切到的牌只有莊家；看不到別家手牌；名字不會被改`);
}
await reconnectAll("R1 切牌階段");
{
  // 排一局：莊家下一家起手四張 9（可以自願重洗），海底兩張 A（他打 9 時有兩張可吃 → 選吃哪張）
  const g = (await gs(r.R))!;
  const dealer = g.hand!.dealer, lucky = nextSeat(dealer);
  const stacked = stackedHand({ dealer, hands: { [lucky]: "H9 D9 S9 C9" }, sea: "SA CA D2 H3", ok: (s) => s.phase === "redeal" && !!s.redeal?.eligible[lucky] });
  stacked.batchId = g.hand!.batchId;
  stacked.baseScore = 2;
  await pr.query(`update pr_rooms set game_state = jsonb_set(game_state, '{hand}', $2::jsonb) where id = $1`, [r.R, JSON.stringify(stacked)]);
  const d = await r.who(dealer);
  await post(cutRoute, { roomId: r.R, playerId: d.pid, batchId: stacked.batchId, index: 51 }, d.key);
  eq((await gs(r.R))!.hand!.phase, "redeal", "R2 準備：切完等重洗回覆");
  await reconnectAll("R2 重洗確認階段");
  await r.until((h) => h.phase !== "redeal"); // 有資格的人都選繼續
  const h = (await gs(r.R))!.hand!;
  const l = await r.who(lucky);
  const p1 = await post(playRoute, { roomId: r.R, playerId: l.pid, cardId: "H9" }, l.key);
  eq([h.phase, h.current, p1.status, (await gs(r.R))!.hand!.phase, (await gs(r.R))!.hand!.pending?.options], ["play", lucky, 200, "choose", ["SA", "CA"]],
    "R3 準備：開打後先手打 9，海底兩張 A 可吃 → 等他選");
  await reconnectAll("R3 選吃哪張階段");
  // R4
  const replayPlay = await post(playRoute, { roomId: r.R, playerId: l.pid, cardId: "H9" }, l.key);
  const c1 = await post(chooseRoute, { roomId: r.R, playerId: l.pid, targetId: "SA" }, l.key);
  const replayChoose = await post(chooseRoute, { roomId: r.R, playerId: l.pid, targetId: "SA" }, l.key);
  const cap = (await gs(r.R))!.hand!.captured[lucky].map((c) => c.id);
  const capCount = cap.filter((x) => x === "H9" || x === "SA").length;
  const before = (await gs(r.R))!.hand!;
  NOW += 60 * 60 * 1000; // 過一小時：不會自己推進
  const waiter = (await r.all()).find((w) => w.seat !== before.current && before.phase === "play")!;
  for (const w of await r.all()) await get(stateRoute, `roomId=${r.R}&playerId=${w.pid}`, w.key);
  const steal = await post(playRoute, { roomId: r.R, playerId: waiter.pid, cardId: before.hands[waiter.seat][0].id }, waiter.key);
  const still = (await gs(r.R))!.hand!;
  eq([replayPlay.status, c1.status, replayChoose.status, capCount, still.turn === before.turn && still.current === before.current && still.phase === before.phase, steal.status, steal.body.error],
    [409, 200, 409, 2, true, 409, "not_your_turn"],
    "R4 重連後重送出牌、重送選牌都 409（H9＋SA 只吃一次）；過一小時讀狀態也不會自己推進；別家想代打 409 not_your_turn");
  // R5 打完這局
  let last: Awaited<ReturnType<typeof r.step>> | null = null;
  for (let g2 = 0; g2 < 300 && (await gs(r.R))!.hand!.phase !== "settled"; g2++) last = await r.step();
  const replayLast = await post(last!.fn, { roomId: r.R, playerId: last!.w.pid, ...last!.body }, last!.w.key);
  const m = (await gs(r.R))!.match!;
  const w0 = (await r.all())[0];
  await post(nextRoute, { roomId: r.R, playerId: w0.pid }, w0.key);
  const again = await post(nextRoute, { roomId: r.R, playerId: w0.pid }, w0.key);
  eq([replayLast.status, m.history.length, m.handNo, again.body.nextReady, await charges(r.R)], [409, 1, 2, [w0.pid], 4],
    "R5 這局打完：重送最後一步 409、只記一局；下一局重複按只算一次；房卡 4 張");
}

// ---------- C 聊天、互動 ----------
{
  const [wa, wb] = await r.all();
  const since = sent.length;
  const m1 = await post(chatRoute, { roomId: r.R, text: "你好" }, wb.key);
  const chats = sent.slice(since).filter((e) => e.event === "mj_chat");
  const chans = (await r.all()).map((w) => privateChannel(r.R, r.code, w.pid, w.userId)).sort();
  const hist = await get(chatHistoryRoute, `roomId=${r.R}`, wa.key);
  const outsider = await post(chatRoute, { roomId: r.R, text: "我不在" }, "e");
  const outHist = await get(chatHistoryRoute, `roomId=${r.R}`, "e");
  eq([m1.status, m1.body.message?.text, chats.map((e) => e.channel).sort(), chats.some((e) => e.channel === publicChannel(r.code)), hist.status, hist.body.messages?.map((x: { text: string }) => x.text), outsider.status, outHist.status],
    [200, "你好", chans, false, 200, ["你好"], 403, 403],
    "C1 聊天：同桌送得出，四家各自的座位頻道收到、公開頻道收不到；聊天紀錄讀得到；不在這桌送和讀都 403");
  const since2 = sent.length;
  const fx = await post(effectRoute, { roomId: r.R, effect: "heart", to: wb.pid }, wa.key);
  const fxEv = sent.slice(since2).filter((e) => e.event === "mj_effect");
  const selfFx = await post(effectRoute, { roomId: r.R, effect: "egg", to: wa.pid }, wa.key);
  const outFx = await post(effectRoute, { roomId: r.R, effect: "egg", to: wa.pid }, "e");
  eq([fx.status, fx.body.effect?.effect, fx.body.effect?.toSeat, fxEv.map((e) => e.channel).sort(), selfFx.status, selfFx.body.error, outFx.status],
    [200, "heart", wb.seat, chans, 400, "cannot_target_self", 403],
    "C2 互動特效：同桌丟得出，四家座位頻道收到；丟自己 400；不在這桌 403");
  // 解散關房後：聊天紀錄一起刪掉，之後讀、送都 404
  await post(leaveReqRoute, { roomId: r.R, playerId: wa.pid }, wa.key);
  for (const w of (await r.all()).slice(1)) await post(leaveVoteRoute, { roomId: r.R, playerId: w.pid, approve: true }, w.key);
  const leftMsgs = (await pr.query<{ n: number }>(`select count(*)::int n from mj_chat_messages where room_id = $1`, [r.R])).rows[0].n;
  const afterChat = await post(chatRoute, { roomId: r.R, text: "還在嗎" }, wb.key);
  const afterHist = await get(chatHistoryRoute, `roomId=${r.R}`, wb.key);
  const myRoom = await get(myRoomRoute, "", wb.key);
  eq([(await gs(r.R)) ?? null, leftMsgs, afterChat.status, afterHist.status, myRoom.body.room], [null, 0, 404, 404, null],
    "C3 解散關房後：這房的聊天紀錄刪掉，之後送、讀都 404；my-room 找不到房");
  eq(fxCalls.deleteRoomEffects.filter((id) => id === r.R).length, 1, "C4 解散關房：特效冷卻馬上刪掉（整場打完才留到寬限過後）");
}

console.log(results.join("\n"));
if (results.some((x) => x.startsWith("❌"))) process.exit(1);
