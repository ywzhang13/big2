// 十三支鬼牌房：每局記四家各發到幾張鬼、整場統計 stats[seat].ghosts 加總（老闆 2026-12-24「鬼牌模式結算順便結算鬼牌總共拿幾張」）。
// 路由、db 層、SQL 都是真的（PGlite 跑真 migration）；發牌指定每家幾張鬼。
//   K1 鬼牌房連打 3 局：每局 hands[i].ghosts＝實際發到的鬼（含沒排進三墩的）、四家每局合計 3；整場 ghosts＝三局相加
//   K2 只在亮牌後才算進去：理牌中 stats 只含已亮牌的局，看不出這局誰拿鬼；別人的手牌照舊拿不到
//   K3 四條路數字相同：玩家讀狀態、觀戰讀取、正常打完（410 紀錄＋關房廣播）、中途解散（410 紀錄＋關房廣播）
//   K4 前 2 局是舊資料（沒有 ghosts）＋第 3 局新資料 → 整場 ghosts 全是 null（不完整），解散紀錄也是 null，不給少算的數字
//   K5 彩金房：stats 沒有 ghosts 這欄、hands 也不記
import { setupThirteenDb, setTotalHands } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { GET as viewRoute } from "../../app/api/thirteen/spectate/view/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { POST as nextRoute } from "../../app/api/thirteen/next-game/route";
import { POST as leaveReqRoute } from "../../app/api/thirteen/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/thirteen/leave-vote/route";
import { requestSpectate, respondSpectate } from "../support/stub-spectate-store";
import { clock, dealer } from "../../lib/thirteen/flow";
import { autoArrange } from "../../lib/thirteen/arrange";
import { buildDeck, isGhost, shuffle, type Card } from "../../lib/cards/deck";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
let NOW = Date.parse("2026-12-25T12:00:00Z");
clock.now = () => NOW;
const PIDS = ["p0", "p1", "p2", "p3"];
const uid = (i: number) => `00000000-0000-4000-8000-00000000250${i}`;
[...PIDS, "watch"].forEach((p, i) => { tokens[`tk-${p}`] = { id: uid(i), displayName: null, pictureUrl: null, isGuest: false }; });

// 指定每家幾張鬼的發牌（依座位）；用完就照正式的洗牌
const realDeal = dealer.deal;
const deals: { hands: Card[][]; rest: Card[] }[] = [];
dealer.deal = (mode) => deals.shift() ?? realDeal(mode);
let seed = 11;
function ghostDeal(counts: number[]) {
  const deck = buildDeck("ghost");
  const ghosts = deck.filter(isGhost);
  const reals = shuffle(deck.filter((c) => !isGhost(c)), () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
  const hands = counts.map((n) => [...ghosts.splice(0, n), ...reals.splice(0, 17 - n)]);
  return { hands, rest: [] };
}

const read = async (r: Response) => ({ status: r.status, body: await r.json() });
const post = async (fn: (r: Request) => Promise<Response>, body: object, as: string) =>
  read(await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) })));
const state = async (roomId: string, as: string) => read(await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${as}`, { headers: { authorization: `Bearer tk-${as}` } })));
const view = async (roomId: string) => { NOW += 5_000; return read(await viewRoute(new Request(`http://x/?roomId=${roomId}&target=p1`, { headers: { authorization: "Bearer tk-watch" } }))); };
const ghostsOf = (stats: { ghosts?: number | null }[] | null | undefined) => stats?.map((x) => ("ghosts" in x ? x.ghosts : "沒有這欄")) ?? null;
const dbHands = async (roomId: string) => (await db.query<{ h: { handNo: number; ghosts?: number[] }[] }>(`select game_state->'hands' h from th_rooms where id = $1`, [roomId])).rows[0].h;

/** 開房（鬼牌或彩金）、四家入座、開局（第一局用 deals 的第一份），觀戰者看 p1 */
async function started(mode: "ghost" | null, totalHands = 8): Promise<{ roomId: string; code: string }> {
  const c = (await post(createRoute, { hostId: "p0", arrangeSec: 30, totalHands: 8, ...(mode ? { mode } : {}) }, "p0")).body as { roomId: string; code: string };
  for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.code, playerId: p, name: `玩家${i}` }, p);
  if (totalHands !== 8) await setTotalHands(db, c.roomId, totalHands);
  await post(startRoute, { roomId: c.roomId, playerId: "p0" }, "p0");
  const rq = await requestSpectate(c.roomId, uid(4), "p1", "觀戰員", null);
  if (rq.ok) await respondSpectate(c.roomId, "p1", rq.requestId, true);
  return c;
}
/** 四家送出；hideGhostSeat 那一家把鬼全留在沒用到的牌裡（只用 15 張真牌排）。回傳亮牌那一刻 p0 看到的畫面 */
async function submitAll(roomId: string, hideGhostSeat = -1) {
  for (const [seat, p] of PIDS.entries()) {
    const v = (await state(roomId, p)).body;
    const hand = v.me.hand as Card[];
    const a = autoArrange(seat === hideGhostSeat ? hand.filter((c) => !isGhost(c)) : hand);
    await post(submitRoute, { roomId, playerId: p, front: a.front.map((x) => x.id), middle: a.middle.map((x) => x.id), back: a.back.map((x) => x.id) }, p);
  }
  return state(roomId, "p0");
}
const nextAll = async (roomId: string) => { for (const p of PIDS) await post(nextRoute, { roomId, playerId: p }, p); };
const closedEv = (from: number) => sent.slice(from).find((e) => e.event === "th_room_closed")?.payload as { stats?: { ghosts?: number | null }[] } | undefined;

// K1、K2、K3（正常打完）：3 局的房，每局指定鬼的分布；第 3 局座位 3 拿 2 張鬼但全留在沒用到的牌
const K1_COUNTS = [[3, 0, 0, 0], [1, 1, 1, 0], [0, 0, 1, 2]];
{
  deals.push(...K1_COUNTS.map(ghostDeal));
  const { roomId } = await started("ghost");
  // K2：第 1 局理牌中，還沒有任何一局亮牌 → 四家 0；p0 的畫面裡沒有別人的手牌
  const arranging = (await state(roomId, "p0")).body, watching1 = (await view(roomId)).body;
  eq([arranging.phase, ghostsOf(arranging.stats), ghostsOf(watching1.stats), arranging.reveal, watching1.me],
    ["arranging", [0, 0, 0, 0], [0, 0, 0, 0], null, null], "K2 第 1 局理牌中（座位 0 手上有 3 張鬼）：玩家和觀戰的整場鬼牌數都還是 0，沒有亮牌內容、觀戰沒有手牌");

  const seen: { db: number[] | undefined; unusedGhosts: number[]; stats: unknown }[] = [];
  for (let i = 0; i < 3; i++) {
    const rv = (await submitAll(roomId, i === 2 ? 3 : -1)).body;
    const hands = await dbHands(roomId);
    seen.push({ db: hands[i]?.ghosts, unusedGhosts: (rv.reveal.unusedCards as Card[][]).map((u) => u.filter(isGhost).length), stats: ghostsOf(rv.stats) });
    if (i === 0) {
      // K2：第 2 局理牌中 → 只算第 1 局
      await nextAll(roomId);
      const v = (await state(roomId, "p1")).body;
      eq([v.phase, v.handNo, ghostsOf(v.stats), v.me.hand.length, "hand" in (v.players[0] ?? {})], ["arranging", 2, [3, 0, 0, 0], 17, false],
        "K2 第 2 局理牌中：整場只算已亮牌的第 1 局 [3,0,0,0]，看不出這局誰拿鬼；p1 只拿到自己的 17 張");
      continue;
    }
    if (i < 2) await nextAll(roomId);
  }
  eq(seen.map((x) => x.db), K1_COUNTS, "K1 每局存下的 ghosts＝實際發到的鬼：[3,0,0,0]、[1,1,1,0]、[0,0,1,2]");
  eq(seen.map((x) => x.db?.reduce((a, b) => a + b, 0)), [3, 3, 3], "K1 四家每局合計都是 3");
  eq(seen[2].unusedGhosts, [0, 0, 0, 2], "K1 第 3 局座位 3 的 2 張鬼都沒排進三墩（在沒用到的牌裡）");
  eq(seen.map((x) => x.stats), [[3, 0, 0, 0], [4, 1, 1, 0], [4, 1, 2, 2]], "K1 整場 ghosts 逐局累加，第 3 局後＝三局相加 [4,1,2,2]（沒排進三墩的也算）");

  // K3 正常打完：把這場改成 3 局，下一次讀狀態就整場結束、關房（410）；玩家和觀戰拿到的紀錄是同一份
  const live = (await state(roomId, "p3")).body, liveView = (await view(roomId)).body;
  eq([live.phase, ghostsOf(live.stats), ghostsOf(liveView.stats)], ["revealed", [4, 1, 2, 2], [4, 1, 2, 2]], "K3 第 3 局亮牌後：玩家讀狀態和觀戰讀取都是 [4,1,2,2]");
  await setTotalHands(db, roomId, 3);
  const done = await state(roomId, "p2"), doneView = await view(roomId);
  eq([done.status, done.body.record?.endReason, ghostsOf(done.body.record?.stats), doneView.status, ghostsOf(doneView.body.record?.stats)],
    [410, "completed", [4, 1, 2, 2], 410, [4, 1, 2, 2]], "K3 正常打完：玩家重新整理和觀戰拿到的 410 紀錄 ghosts 都是 [4,1,2,2]");
  const rec = (await db.query<{ s: { stats: { ghosts?: number }[] } }>(`select settings s from match_records where room_id = $1`, [roomId])).rows[0].s;
  eq(ghostsOf(rec.stats), [4, 1, 2, 2], "K3 對局紀錄 settings.stats 的 ghosts 也是 [4,1,2,2]");
}
// K3 正常打完的關房廣播：另開一間 1 局的房，看最後一局亮牌那次請求送出的 th_room_closed
{
  deals.push(ghostDeal([0, 2, 1, 0]));
  const { roomId } = await started("ghost", 1);
  const mark = sent.length;
  await submitAll(roomId);
  eq(ghostsOf(closedEv(mark)?.stats), [0, 2, 1, 0], "K3 正常打完的關房廣播 th_room_closed.stats 帶 ghosts [0,2,1,0]");
  eq(ghostsOf((await state(roomId, "p0")).body.record?.stats), [0, 2, 1, 0], "K3 1 局房打完：玩家讀到的紀錄和廣播相同");
}

// K3 中途解散：打完 2 局、第 3 局理牌中解散；解散前玩家和觀戰、解散後玩家和觀戰、關房廣播都一樣
{
  deals.push(...[[2, 1, 0, 0], [0, 0, 0, 3], [1, 1, 1, 0]].map(ghostDeal));
  const { roomId } = await started("ghost");
  await submitAll(roomId); await nextAll(roomId);
  await submitAll(roomId); await nextAll(roomId);
  const live = (await state(roomId, "p3")).body, liveView = (await view(roomId)).body;
  await post(leaveReqRoute, { roomId, playerId: "p0" }, "p0");
  const mark = sent.length;
  for (const p of PIDS.slice(1)) await post(leaveVoteRoute, { roomId, playerId: p, approve: true }, p);
  const me = await state(roomId, "p0"), sp = await view(roomId);
  const want = [2, 1, 0, 3];
  eq([live.phase, live.handNo, ghostsOf(live.stats), ghostsOf(liveView.stats)], ["arranging", 3, want, want],
    "K3 解散前（第 3 局理牌中）：玩家讀狀態和觀戰讀取都是前 2 局相加 [2,1,0,3]，第 3 局的鬼不算進去");
  eq([me.status, me.body.record?.endReason, ghostsOf(me.body.record?.stats), sp.status, ghostsOf(sp.body.record?.stats), ghostsOf(closedEv(mark)?.stats)],
    [410, "dissolved", want, 410, want, want], "K3 中途解散：解散後玩家重新整理、觀戰的 410 紀錄、關房廣播都是 [2,1,0,3]");
}

// K4：前 2 局是舊資料（上線前存的局沒有 ghosts）＋第 3 局新資料 → 不完整＝null
{
  deals.push(...[[1, 1, 1, 0], [0, 1, 1, 1], [3, 0, 0, 0]].map(ghostDeal));
  const { roomId } = await started("ghost");
  await submitAll(roomId); await nextAll(roomId);
  await submitAll(roomId); await nextAll(roomId);
  await db.query(`update th_rooms set game_state = jsonb_set(game_state, '{hands}', (select jsonb_agg(h - 'ghosts') from jsonb_array_elements(game_state->'hands') h)) where id = $1`, [roomId]);
  const old = (await state(roomId, "p0")).body;
  const rv = (await submitAll(roomId)).body;
  const hands = await dbHands(roomId);
  const v = (await view(roomId)).body;
  eq([ghostsOf(old.stats), hands.map((h) => h.ghosts ?? "沒有"), ghostsOf(rv.stats), ghostsOf(v.stats)],
    [[null, null, null, null], ["沒有", "沒有", [3, 0, 0, 0]], [null, null, null, null], [null, null, null, null]],
    "K4 前 2 局舊資料＋第 3 局新資料：第 3 局照樣記 [3,0,0,0]，但整場 ghosts 四家都是 null（不完整），玩家和觀戰一樣");
  await nextAll(roomId);
  await post(leaveReqRoute, { roomId, playerId: "p0" }, "p0");
  const mark = sent.length;
  for (const p of PIDS.slice(1)) await post(leaveVoteRoute, { roomId, playerId: p, approve: true }, p);
  const me = await state(roomId, "p1"), sp = await view(roomId);
  eq([me.status, ghostsOf(me.body.record?.stats), ghostsOf(sp.body.record?.stats), ghostsOf(closedEv(mark)?.stats)],
    [410, [null, null, null, null], [null, null, null, null], [null, null, null, null]], "K4 不完整的房解散：410 紀錄（玩家、觀戰）和關房廣播的 ghosts 也都是 null");
}

// K5：彩金房沒有這欄
{
  const { roomId } = await started(null);
  const rv = (await submitAll(roomId)).body;
  const v = (await view(roomId)).body;
  const hands = await dbHands(roomId);
  eq([rv.mode, ghostsOf(rv.stats), ghostsOf(v.stats), "ghosts" in hands[0]], ["lucky", Array(4).fill("沒有這欄"), Array(4).fill("沒有這欄"), false],
    "K5 彩金房：玩家和觀戰的 stats 都沒有 ghosts 這欄，hands 也不記");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
