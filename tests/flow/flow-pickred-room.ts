// 撿紅點第二段 A（老柯 2026-12-09），走真的路由；撿紅點和房卡帳都是記憶體 PostgreSQL 跑真的 migration（20261209_pickred_rooms／_room_cards）。
//   P1 四個帳號開房（1 輪、底分 5）、入座；房主按開始、三家同意 → 開場、洗好第一局等莊家切；這時 0 張
//   P2 第 1 局排好「莊家下一家起手鐵支」：莊家切 → 等重洗回覆、0 張；那家選重洗 → 新批次、還是 0 張（重洗那次不扣）
//   P3 換批次之後照常打：正式開打（start）→ 每人扣 1 張、共 4 張；同一局再扣一次（重送）還是 4 張
//   P4 一路打完 4 局（每局結算後四家按下一局）：每局開打各扣 4 張、共 16 張；最後一局結算 → 關房、寫 match_records（pickred）、
//      廣播 pr_room_closed；my_matches 的 pickred 算到 1 場；收益函式的 pickred 欄 16
//   P5 通行票：撿紅點玩家拿到 pr-<房號>＋自己的座位頻道（跟 join 回的一樣）；拿別人座位 403；觀戰 403
//   Q 開房設定和等人階段：輪數 1～4、底分 1～100 整數（自訂 7 可以）、130 加倍可開；不合法 400；沒坐滿不能開始；
//     非房主離開、房主踢人（被踢的人不能再加入）、最後一人離開 → 房間刪掉、廣播 pr_room_closed（沒有紀錄）
//   Q2 取消開局（start-cancel，共用合併 C1 後補測）：別人的座位 403 not_your_seat；舊的 confirmId 409 stale_confirm；
//     座位本人取消 → 回到等人、廣播 pr_start_cancelled（reason cancelled、by）、0 張；再按一次 cancelled false；沒登入 401
//   Q3 確認期間才被暫停（共用合併 C3 後補測，同十三支 S5）：最後一家同意時再檢查一次 → 403 player_suspended、這次確認作廢（suspended）、不開場、0 張
//   L 防外洩：每一局切牌之後、切到的牌翻開之前，非莊家的公開頻道、自己的座位頻道、動作回應、state 回應裡都找不到切到的牌；
//     莊家自己的畫面看得到（證明搜尋有效）
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { addUser, db as cardDb, setSuspended } from "../support/stub-roomcard-store";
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
import { POST as leaveRoute } from "../../app/api/pickred/leave/route";
import { POST as kickRoute } from "../../app/api/pickred/kick/route";
import { POST as startCancelRoute } from "../../app/api/pickred/start-cancel/route";
import { GET as stateRoute } from "../../app/api/pickred/state/route";
import { POST as ticketRoute } from "../../app/api/realtime/ticket/route";
import { privateChannel, publicChannel } from "../../lib/pickred/server";
import { chargePickredHand } from "../../lib/roomCard/charge";
import { nextSeat, type HandState } from "../../lib/pickred/hand";
import type { PickredGameState } from "../../lib/pickred/db";
import type { Seat } from "../../lib/pickred/score";

process.env.SUPABASE_JWT_SECRET = "flow-test-jwt-secret-pickred-0123456789";
const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const pr = await setupThirteenDb();
const cards = await cardDb();
pickredPromo.free = false; // 這支測原本的扣卡規則（限時免費開關關掉）；開關打開的情況在 flow-pickred-promo.ts
const KEYS = ["a", "b", "c", "d"];
const U = Object.fromEntries(KEYS.map((k, i) => [k, `00000000-0000-4000-8000-0000000000${(0xa1 + i).toString(16)}`]));
for (const k of KEYS) { tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false }; await addUser(U[k], `玩家${k}`); }
tokens["tk-w"] = { id: "00000000-0000-4000-8000-0000000000ff", displayName: "w", pictureUrl: null, isGuest: false };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function state(roomId: string, as: string, pid: string): Promise<Res> {
  const r = await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${pid}`, { headers: { authorization: `Bearer tk-${as}` } }));
  return { status: r.status, body: await r.json() };
}
const gs = async (roomId: string) => (await pr.query<{ g: PickredGameState; status: string }>(`select game_state g, status from pr_rooms where id = $1`, [roomId])).rows[0];
const charges = async (roomId: string) => Number((await cards.query<{ n: number }>(`select count(*)::int n from room_card_ledger where kind = 'charge' and room_id = $1`, [roomId])).rows[0].n);
const chargesByHand = async (roomId: string) => (await cards.query<{ h: number; n: number }>(
  `select hand_no h, count(*)::int n from room_card_ledger where kind = 'charge' and room_id = $1 group by 1 order by 1`, [roomId])).rows.map((r) => [r.h, r.n]);

// ---------- P1 開房、入座、開場 ----------
const c = (await post(createRoute, { hostId: "h-a", rounds: 1, baseScore: 5 }, "a")).body as { roomId: string; code: string };
const R = c.roomId;
const pids = KEYS.map((k, i) => (i === 0 ? "h-a" : `x-${k}`));
const joins: Res[] = [];
for (const [i, k] of KEYS.entries()) joins.push(await post(joinRoute, { code: c.code, playerId: pids[i], name: `玩家${k}` }, k));
const st = await post(startRoute, { roomId: R, playerId: pids[0] }, "a");
const cid = (await gs(R)).g.startConfirm?.id;
for (const i of [1, 2, 3]) await post(confirmRoute, { roomId: R, playerId: pids[i], confirmId: cid }, KEYS[i]);
const lateConfirm = await post(confirmRoute, { roomId: R, playerId: pids[1], confirmId: cid }, "b");
const g0 = await gs(R);
eq([joins.map((j) => j.status), st.status, g0.status, g0.g.settings, g0.g.match?.totalHands, g0.g.hand?.phase, g0.g.hand?.handNo, await charges(R),
  sent.filter((e) => e.event === "pr_match_start" || e.event === "pr_hand_start").map((e) => [e.event, e.channel])],
[[200, 200, 200, 200], 200, "playing", { rounds: 1, baseScore: 5, double130: false }, 4, "cut", 1, 0,
  [["pr_match_start", publicChannel(c.code)], ["pr_hand_start", publicChannel(c.code)]]],
"P1 開房（1 輪、底分 5、130 加倍預設關）、四家入座、開始＋三家同意 → 開場、第 1 局等莊家切；還沒扣卡、開場事件走公開頻道");
eq([lateConfirm.status, lateConfirm.body], [200, { ok: true, started: true, handNo: 1 }], "P1 開場後再按同意：200 { ok, started: true, handNo: 1 }（共用合併 C2 後補測）");

// 誰是誰
const seatKey = (g: PickredGameState, seat: Seat) => {
  const p = g.players.find((x) => x.seat === seat)!;
  return { pid: p.id, key: KEYS[pids.indexOf(p.id)], userId: p.userId };
};
const chan = (g: PickredGameState, seat: Seat) => { const s = seatKey(g, seat); return privateChannel(R, c.code, s.pid, s.userId); };

// ---------- 推進一步＋防外洩檢查 ----------
const rng = seeded(20261209);
const leaks: string[] = [];
let dealerSaw = 0, checkedSteps = 0;
/** 這一步之前切到的牌還沒翻開：非莊家的頻道、回應、state 裡都不能有它 */
async function leakCheck(g: PickredGameState, cutId: string, since: number, responses: { key: string; seat: Seat; body: unknown }[], label: string) {
  const h = g.hand!;
  const has = (x: unknown) => JSON.stringify(x).includes(`"id":"${cutId}"`);
  const dealerChan = chan(g, h.dealer);
  for (const e of sent.slice(since)) if (e.channel !== dealerChan && has(e.payload)) leaks.push(`${label} 頻道 ${e.channel} 事件 ${e.event}`);
  for (const r of responses) if (r.seat !== h.dealer && has(r.body)) leaks.push(`${label} ${r.key} 的動作回應`);
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const s = seatKey(g, seat);
    const v = await state(R, s.key, s.pid);
    if (seat === h.dealer) { if (has(v.body)) dealerSaw++; } else if (has(v.body)) leaks.push(`${label} ${s.key} 的 state`);
  }
  checkedSteps++;
}

/** 做一步合法動作（choice：重洗回覆要選什麼） */
async function step(choice: "continue" | "redeal" = "continue"): Promise<{ res: Res; who: { key: string; seat: Seat } }> {
  const g = (await gs(R)).g;
  const h = g.hand!;
  let seat: Seat; let fn; let body: Record<string, unknown>;
  if (h.phase === "cut") { seat = h.dealer; fn = cutRoute; body = { batchId: h.batchId, index: Math.floor(rng() * 52) }; }
  else if (h.phase === "redeal") {
    seat = ([0, 1, 2, 3] as Seat[]).find((p) => h.redeal!.eligible[p] && !h.redeal!.continued.includes(p))!;
    fn = redealRoute; body = { batchId: h.batchId, choice };
  } else if (h.phase === "play") { seat = h.current; fn = playRoute; body = { cardId: h.hands[seat][Math.floor(rng() * h.hands[seat].length)].id }; }
  else if (h.phase === "choose") { seat = h.current; fn = chooseRoute; body = { targetId: h.pending!.options[0] }; }
  else throw new Error(`step：${h.phase} 不能再動`);
  const s = seatKey(g, seat);
  const res = await post(fn, { roomId: R, playerId: s.pid, ...body }, s.key);
  if (res.status !== 200) throw new Error(`step：${h.phase} 被擋 ${res.status} ${JSON.stringify(res.body)}`);
  return { res, who: { key: s.key, seat } };
}

/** 從現在一路打到這局結算（每一步都做防外洩檢查）；回傳最後一步的回應 */
async function playHand(label: string): Promise<Res> {
  for (let guard = 0; guard < 500; guard++) {
    const since = sent.length;
    const { res, who } = await step();
    if (res.body.closed) return res; // 整場打完：房間已經刪掉
    const after = (await gs(R)).g;
    // 這一步之後切到的牌還沒翻開（翻開的那一步本來就會公開它）
    const h = after.hand;
    if (h && h.cutCard && !h.cutRevealed)
      await leakCheck(after, h.cutCard.id, since, [{ ...who, body: res.body }], `${label} 第 ${h.handNo} 局批次 ${h.batchId}`);
    if (res.body.closed || h?.phase === "settled") return res;
    if (h?.phase === "anomaly") throw new Error(`${label} 異常局：${h.anomaly}`);
  }
  throw new Error("playHand：步數超過上限");
}

// ---------- P2 第 1 局排好重洗 ----------
{
  const g = (await gs(R)).g;
  const dealer = g.hand!.dealer;
  const lucky = nextSeat(dealer);
  const stacked: HandState = stackedHand({ dealer, hands: { [lucky]: "H9 D9 S9 C9" }, ok: (s) => s.phase === "redeal" && !!s.redeal?.eligible[lucky] });
  stacked.batchId = g.hand!.batchId;
  stacked.baseScore = 5;
  await pr.query(`update pr_rooms set game_state = jsonb_set(game_state, '{hand}', $2::jsonb) where id = $1`, [R, JSON.stringify(stacked)]);
  const d = seatKey(g, dealer), l = seatKey(g, lucky);
  const since = sent.length;
  const cutRes = await post(cutRoute, { roomId: R, playerId: d.pid, batchId: stacked.batchId, index: 51 }, d.key);
  const mid = (await gs(R)).g.hand!;
  await leakCheck((await gs(R)).g, mid.cutCard!.id, since, [{ key: d.key, seat: dealer, body: cutRes.body }], "P2 切牌後等重洗");
  const offers = sent.slice(since).filter((e) => e.event === "pr_redeal_offer").map((e) => e.channel);
  const c1 = await charges(R);
  const since2 = sent.length;
  const rd = await post(redealRoute, { roomId: R, playerId: l.pid, batchId: mid.batchId, choice: "redeal" }, l.key);
  const after = (await gs(R)).g.hand!;
  eq([cutRes.status, mid.phase, offers.includes(chan(g, lucky)), offers.every((ch) => ch !== publicChannel(c.code)), c1,
    rd.status, after.phase, after.handNo, after.batchId, after.redeals, sent.slice(since2).map((e) => [e.event, e.payload.kind]), await charges(R)],
  [200, "redeal", true, true, 0, 200, "cut", 1, mid.batchId + 1, 1, [["pr_redeal", "voluntary"]], 0],
  "P2 莊家下一家起手鐵支：切完等重洗（提示只送他的座位頻道）、0 張；他選重洗 → 同一局換新批次回到切牌、重洗那次 0 張");
}

// ---------- P3 換批次後開打：每人 1 張 ----------
{
  let started = false;
  for (let guard = 0; guard < 50 && !started; guard++) {
    const since = sent.length;
    const before = (await gs(R)).g.hand!;
    const { res, who } = await step();
    const h = (await gs(R)).g.hand!;
    if (h.cutCard && !h.cutRevealed) await leakCheck((await gs(R)).g, h.cutCard.id, since, [{ ...who, body: res.body }], `P3 第 1 局批次 ${h.batchId}`);
    started = h.started && !before.started;
    if (!started && h.batchId !== before.batchId) eq(await charges(R), 0, `P3 強制／自願重洗（批次 ${before.batchId} → ${h.batchId}）不扣卡`);
  }
  const g = (await gs(R)).g;
  const n1 = await charges(R);
  const again = await chargePickredHand(R, c.code, 1, g.players.map((p) => p.userId));
  eq([started, n1, await chargesByHand(R), again, await charges(R)], [true, 4, [[1, 4]], 0, 4],
    "P3 正式開打 → 第 1 局每人 1 張、共 4 張；同一局再扣一次（重送）0 張、總數不變");
}

// ---------- P5 通行票 ----------
{
  const g = (await gs(R)).g;
  const b = seatKey(g, g.players.find((p) => p.id === "x-b")!.seat);
  const t = await post(ticketRoute, { game: "pickred", roomId: R, playerId: "x-b" }, "b");
  const other = await post(ticketRoute, { game: "pickred", roomId: R, playerId: "x-c" }, "b");
  const spec = await post(ticketRoute, { game: "pickred", roomId: R, as: "spectator", target: "x-b" }, "w");
  eq([t.status, t.body.topics, joins[1].body.channel, other.status, spec.status],
    [200, [publicChannel(c.code), privateChannel(R, c.code, "x-b", b.userId)], privateChannel(R, c.code, "x-b", b.userId), 403, 403],
    "P5 通行票：撿紅點玩家拿到 pr-<房號>＋自己的座位頻道（跟 join 回的一樣）；拿別人座位 403；沒被同意的觀戰者 403");
}

// ---------- P4 打完整場 ----------
{
  let last = await playHand("P4");
  const perHand: number[] = [];
  for (let hand = 1; hand <= 4; hand++) {
    if (hand > 1) last = await playHand("P4");
    perHand.push(await charges(R));
    if (last.body.closed) break;
    const g = (await gs(R)).g;
    for (const p of g.players) await post(nextRoute, { roomId: R, playerId: p.id }, KEYS[pids.indexOf(p.id)]);
  }
  const room = await gs(R);
  const rec = (await pr.query<{ game: string; code: string; n: number }>(`select r.game, r.room_code code, (select count(*)::int from match_record_players p where p.match_id = r.id) n from match_records r where r.room_code = $1`, [c.code])).rows;
  const closedEv = sent.filter((e) => e.event === "pr_room_closed").map((e) => [e.channel, e.payload.endReason, e.payload.recorded]);
  const mine = (await pr.query<{ m: { counts: Record<string, number> } }>(`select my_matches($1::uuid, 'pickred', 50, null) m`, [U.a]).catch(() => ({ rows: [] }))).rows[0]?.m;
  const rev = await cards.query<{ n: number }>(`select coalesce(sum((d->>'pickred')::int), 0)::int n from jsonb_array_elements(public.room_card_revenue_daily(null, null)) d`);
  eq([perHand, last.body.closed, room ?? null, rec.map((r) => [r.game, r.code, r.n]), closedEv, await chargesByHand(R)],
    [[4, 8, 12, 16], true, null, [["pickred", c.code, 4]], [[publicChannel(c.code), "completed", true]], [[1, 4], [2, 4], [3, 4], [4, 4]]],
    "P4 一路打完 1 輪 4 局：每局開打各扣 4 張（共 16 張）；最後一局結算 → 關房、寫 match_records（pickred）、公開頻道廣播 pr_room_closed");
  eq([mine?.counts?.pickred ?? "沒查到", rev.rows[0].n], [1, 16], "P4 my_matches 的 pickred 算到 1 場；收益函式的 pickred 欄合計 16");
}

// ---------- Q 開房設定、等人階段 ----------
{
  const bad = await Promise.all([{ rounds: 5, baseScore: 1 }, { rounds: 1, baseScore: 101 }, { rounds: 1, baseScore: 2.5 }, { rounds: 0, baseScore: 1 }]
    .map((x) => post(createRoute, { hostId: "h-q", ...x }, "a")));
  const q = await post(createRoute, { hostId: "h-q", rounds: 4, baseScore: 7, double130: true }, "a");
  const Q = q.body.roomId as string;
  for (const k of ["a", "b", "c"]) await post(joinRoute, { code: q.body.code, playerId: k === "a" ? "h-q" : `q-${k}`, name: `玩家${k}` }, k);
  const notFull = await post(startRoute, { roomId: Q, playerId: "h-q" }, "a");
  const cLeave = await post(leaveRoute, { roomId: Q }, "c");
  const kick = await post(kickRoute, { roomId: Q, targetPlayerId: "q-b" }, "a");
  const rejoin = await post(joinRoute, { code: q.body.code, playerId: "q-b", name: "玩家b" }, "b");
  const since = sent.length;
  const last = await post(leaveRoute, { roomId: Q }, "a");
  const gone = (await pr.query(`select 1 from pr_rooms where id = $1`, [Q])).rows.length;
  eq([bad.map((r) => [r.status, r.body.error]), q.status, q.body.settings, notFull.status, cLeave.status, cLeave.body.closed, kick.status, rejoin.status, rejoin.body.error,
    last.status, last.body.closed, gone, sent.slice(since).filter((e) => e.event === "pr_room_closed").map((e) => [e.channel, e.payload.recorded]), await charges(Q)],
  [[[400, "bad_rounds"], [400, "bad_base_score"], [400, "bad_base_score"], [400, "bad_rounds"]], 200, { rounds: 4, baseScore: 7, double130: true }, 400, 200, false, 200, 403, "kicked",
    200, true, 0, [[publicChannel(q.body.code), false]], 0],
  "Q 開房設定：輪數 1～4、底分 1～100 整數（自訂 7）、130 加倍可開，不合法 400；沒坐滿不能開始；非房主離開、房主踢人、被踢的不能再加入；最後一人離開 → 刪房、廣播 pr_room_closed（沒紀錄）、0 張");
  eq(rejoin.body.message, "你已被房主請出這間房，不能再加入", "Q 撿紅點被踢的訊息（沒有觀戰那半句；共用合併 C2 後補測）");
}

// ---------- Q2 取消開局 ----------
{
  const q = await post(createRoute, { hostId: "h-c", rounds: 1, baseScore: 5 }, "a");
  const Q = q.body.roomId as string;
  for (const [i, k] of KEYS.entries()) await post(joinRoute, { code: q.body.code, playerId: i === 0 ? "h-c" : `c-${k}`, name: `玩家${k}` }, k);
  await post(startRoute, { roomId: Q, playerId: "h-c" }, "a");
  const qcid = (await gs(Q)).g.startConfirm?.id;
  const anon = await startCancelRoute(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roomId: Q, playerId: "c-d", confirmId: qcid }) }));
  const notMine = await post(startCancelRoute, { roomId: Q, playerId: "c-d", confirmId: qcid }, "c");
  const stale = await post(startCancelRoute, { roomId: Q, playerId: "c-d", confirmId: "old-confirm" }, "d");
  const since = sent.length;
  const ok = await post(startCancelRoute, { roomId: Q, playerId: "c-d", confirmId: qcid }, "d");
  const after = await gs(Q);
  const again = await post(startCancelRoute, { roomId: Q, playerId: "c-d", confirmId: qcid }, "d");
  eq([anon.status, notMine.status, notMine.body.error, stale.status, stale.body.error, ok.status, ok.body.cancelled, after.status, after.g.startConfirm ?? null,
    sent.slice(since).filter((e) => e.event === "pr_start_cancelled").map((e) => [e.channel, e.payload.reason, e.payload.by]), await charges(Q), again.status, again.body.cancelled],
  [401, 403, "not_your_seat", 409, "stale_confirm", 200, true, "waiting", null, [[publicChannel(q.body.code), "cancelled", "c-d"]], 0, 200, false],
  "Q2 取消開局：沒登入 401、別人的座位 403、舊確認 409；座位本人取消 → 回到等人、廣播 pr_start_cancelled（cancelled、by）、0 張；再按一次 cancelled false");
}

// ---------- Q3 確認期間才被暫停 ----------
{
  const q = await post(createRoute, { hostId: "h-s", rounds: 1, baseScore: 5 }, "a");
  const Q = q.body.roomId as string;
  for (const [i, k] of KEYS.entries()) await post(joinRoute, { code: q.body.code, playerId: i === 0 ? "h-s" : `s-${k}`, name: `玩家${k}` }, k);
  await post(startRoute, { roomId: Q, playerId: "h-s" }, "a");
  const scid = (await gs(Q)).g.startConfirm?.id;
  await post(confirmRoute, { roomId: Q, playerId: "s-b", confirmId: scid }, "b");
  await post(confirmRoute, { roomId: Q, playerId: "s-c", confirmId: scid }, "c");
  await setSuspended(U.a, U.d, true, "00000000-0000-4000-9000-000000000701");
  const since = sent.length;
  const last = await post(confirmRoute, { roomId: Q, playerId: "s-d", confirmId: scid }, "d");
  const after = await gs(Q);
  await setSuspended(U.a, U.d, false, "00000000-0000-4000-9000-000000000702");
  eq([last.status, last.body.error, last.body.players, sent.slice(since).filter((e) => e.event.startsWith("pr_")).map((e) => [e.event, e.payload.reason]),
    after.status, after.g.startConfirm ?? null, after.g.lastStartConfirm?.reason, after.g.match ?? null, await charges(Q)],
  [403, "player_suspended", [{ seat: 3, name: "玩家d" }], [["pr_start_cancelled", "suspended"]], "waiting", null, "suspended", null, 0],
  "Q3 確認期間才被暫停：最後一家同意時 403 player_suspended、廣播 pr_start_cancelled（suspended）、回到等人、不開場、0 張");
}

// ---------- L 防外洩總結 ----------
eq([leaks, checkedSteps > 80, dealerSaw > 0], [[], true, true],
  `L 防外洩：${checkedSteps} 個「切到的牌還沒翻開」的時間點，非莊家的頻道、動作回應、state 都找不到切到的牌；莊家自己的畫面看得到（${dealerSaw} 次）`);

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
