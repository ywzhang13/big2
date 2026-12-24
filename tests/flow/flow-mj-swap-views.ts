// 美國麻將換三張第三段（決策 334 第二批，老柯 2026-12-24）：重新整理、觀戰、回放標記、沒胡送胡 400
//   V1 選牌中：本人讀 state（真的 state 路由）有 swap（階段、期限、誰選好）和 mySwap（自己蓋出的 3 張）；手牌＋蓋出的＝16（莊家 17）
//   V2 拿牌中：swap 有輪到誰、期限；mySwap 有這一輪拿到的牌；張數恆等式成立（手牌＋還蓋著的＋被拿走的−拿到的＝16／17）
//   V3 莊家決定中：swap 有 deciderSeat、期限；手牌已經是換完的 16／17 張
//   V4 每個時間點：觀戰者讀到的 hand、mySwap、swap 和被看那一家本人讀到的完全一樣
//   V5 每個時間點：公開 state、別家的 state、觀戰者的 state 都沒有別人蓋出（而且沒被自己拿到）的牌面
//   P1 有換牌（換兩輪）的一局：回放紀錄 swap＝{ rounds: 2, hands: [第一輪換完, 第二輪換完] }，和實際一致；換牌那幾步標 swap；
//      從回放重播，最後一個 swap 步驟之後的四家手牌＝實際換完的手牌，最後一步＝結束時的手牌；存成 JSON 再讀回也一樣
//   P2 沒開美國麻將的局：回放沒有 swap 欄位、沒有 swap 步驟；舊紀錄（沒有 swap）照常解開、重播、算摘要
//   H1 手牌沒胡卻送胡（自摸）：400 not_winning（原本 500），牌局不變
import { POST as start } from "../support/mj-start-all";
import { POST as discard } from "../../app/api/mahjong/discard/route";
import { POST as action } from "../../app/api/mahjong/action/route";
import { POST as swapRoute } from "../../app/api/mahjong/swap/route";
import { GET as stateRoute } from "../../app/api/mahjong/state/route";
import { rooms } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { asSeat } from "../support/stub-auth";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../../lib/mahjong/clientCaps";
import { paceClock } from "../../lib/mahjong/pace";
import { liguOn, seatRng } from "../../lib/mahjong/gameLogic";
import { isWinningHand } from "../../lib/mahjong/winCheck";
import { toSpectatorGameState } from "../../lib/mahjong/db";
import { applySettlement } from "../../lib/mahjong/events";
import { decodeRecord, replayFrames, snapshot, stepReplay, summaryOf, type ReplayRecord } from "../../lib/mahjong/replay/log";
import type { MahjongGameState, RoomSettings } from "../../lib/mahjong/gameState";
import type { Tile } from "../../lib/mahjong/tiles";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
let now = Date.parse("2026-12-24T12:00:00Z");
paceClock.now = () => now;
paceClock.sleep = async (ms: number) => { now += ms; };
seatRng.next = () => 0.999999; // 不打亂座位：座位 i＝p{i}

async function call(fn: (r: Request) => Promise<Response>, body: object) {
  const r = await fn(new Request("http://x", { method: "POST", headers: { ...asSeat({ roomId: "R", ...body }), [MJ_CLIENT_HEADER]: MJ_CLIENT_CAPS }, body: JSON.stringify({ roomId: "R", ...body }) }));
  return { status: r.status, body: await r.json() };
}
type View = { hand: Tile[]; mySwap?: { myPile: Tile[]; myPileSlots: boolean[]; received: Tile[]; hand: Tile[] }; swap?: Record<string, unknown> } & Record<string, unknown>;
async function readState(seat: number | null): Promise<View> {
  const q = seat === null ? "roomId=R" : `roomId=R&playerId=p${seat}`;
  const r = await stateRoute(new Request(`http://x/api/mahjong/state?${q}`, { headers: seat === null ? {} : asSeat({ playerId: "p" + seat }) }));
  return (await r.json()).gameState as View;
}
const swap = (seat: number, body: object) => call(swapRoute, { playerId: "p" + seat, ...body });
const st = () => rooms.R.game_state as MahjongGameState;
const nonFlower = (s: MahjongGameState, seat: number) => s.players[seat].hand.filter((t) => t.suit !== "f");
function lobby(settings: Partial<RoomSettings>) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, ...settings } } as unknown as MahjongGameState };
  sent.length = 0;
}
const idsIn = (x: unknown) => new Set((JSON.stringify(x).match(/"id":\d+/g) ?? []).map((m) => Number(m.slice(5))));
const noServerNow = (x: unknown) => JSON.parse(JSON.stringify(x ?? null, (k, v) => (k === "serverNow" ? undefined : v)));
const full = (s: MahjongGameState, seat: number) => (seat === s.dealerSeat ? 17 : 16);

/** 一個時間點的檢查：四家本人 state、觀戰者 state、公開 state */
async function checkPoint(tag: string, phase: string) {
  const s = st();
  const w = s.swap!;
  const views = await Promise.all([0, 1, 2, 3].map((k) => readState(k)));
  const pub = await readState(null);
  // 欄位齊全、和伺服器狀態一致
  eq(views.map((v) => [v.swap?.phase, v.swap?.round, v.swap?.deadline, v.swap?.takerSeat, v.swap?.deciderSeat, !!v.mySwap]),
    [0, 1, 2, 3].map(() => [phase, w.round, w.deadline, w.phase === "take" ? w.takeOrder[w.takerIdx] : null, w.phase === "decide" ? s.dealerSeat : null, true]),
    `${tag}：四家重新讀 state 都有 swap（階段 ${phase}、第 ${w.round} 輪、期限、輪到誰、誰決定）和自己的 mySwap`);
  eq(views.map((v, k) => [
    v.hand.map((t) => t.id).join(), nonFlower(s, k).map((t) => t.id).join(),
    v.mySwap!.myPile.map((t) => t.id).join(), w.piles[k].filter((t): t is Tile => !!t).map((t) => t.id).join(),
    v.mySwap!.received.map((t) => t.id).join(), w.received[k].map((t) => t.id).join(),
  ]).map(([a, b, c, d, e, f]) => [a === b, c === d, e === f]), [0, 1, 2, 3].map(() => [true, true, true]),
  `${tag}：每家的手牌、自己蓋著的牌、這一輪拿到的牌都和伺服器一致`);
  eq(views.map((v) => {
    const pileLeft = v.mySwap!.myPile.length;
    const takenFromMe = v.mySwap!.myPileSlots.length ? v.mySwap!.myPileSlots.filter((x) => !x).length : 0;
    return v.hand.length + pileLeft + takenFromMe - v.mySwap!.received.length;
  }), [0, 1, 2, 3].map((k) => full(s, k)),
  `${tag}：張數沒有少：手牌＋還蓋著的＋被拿走的−拿到的＝16（莊家 17）；手牌 ${views.map((v) => v.hand.length).join("/")}、蓋著 ${views.map((v) => v.mySwap!.myPile.length).join("/")}`);
  // 觀戰者＝被看的那一家
  eq([0, 1, 2, 3].map((k) => {
    const sp = toSpectatorGameState(s, "p" + k);
    return JSON.stringify(noServerNow([sp.hand, sp.mySwap, sp.swap])) === JSON.stringify(noServerNow([views[k].hand, views[k].mySwap, views[k].swap]));
  }), [true, true, true, true], `${tag}：觀戰者讀到的手牌、mySwap、swap 和被看那一家本人完全一樣`);
  // 不外洩：別人蓋著的牌（沒被自己拿到）不能出現在公開、別家、觀戰者的 state
  const hidden = (k: number) => new Set(w.piles.flatMap((p, i) => (i === k ? [] : p.filter((t): t is Tile => !!t).map((t) => t.id))));
  const allHidden = new Set(w.piles.flatMap((p) => p.filter((t): t is Tile => !!t).map((t) => t.id)));
  const leak = (x: unknown, ban: Set<number>) => [...idsIn(x)].some((id) => ban.has(id));
  eq([leak(pub, allHidden), [0, 1, 2, 3].map((k) => leak(views[k], hidden(k))), [0, 1, 2, 3].map((k) => leak(toSpectatorGameState(s, "p" + k), hidden(k))), pub.mySwap === undefined, !!pub.swap],
    [false, [false, false, false, false], [false, false, false, false], true, true],
    `${tag}：公開 state（有 swap 進度、沒有 mySwap）、別家 state、觀戰者 state 都沒有別人蓋著的牌面`);
}
const hands = (s: MahjongGameState) => snapshot(s).map((x) => x.h);

// ---------- V1～V5 第一局 ----------
lobby({ americanMahjong: true });
await call(start, { playerId: "p0" });
now = st().paceUntil! + 1;
for (const k of [0, 1]) await swap(k, { action: "pick", tileIds: nonFlower(st(), k).slice(0, 3).map((t) => t.id) });
await checkPoint("V1 選牌中（seat0、seat1 選好）", "pick");
for (const k of [2, 3]) await swap(k, { action: "pick", tileIds: nonFlower(st(), k).slice(0, 3).map((t) => t.id) });
{
  const order = st().swap!.takeOrder;
  // 莊家拿 2 張、下一家拿 1 張
  for (const from of [0, 1, 2, 3].filter((x) => x !== order[0]).slice(0, 2)) await swap(order[0], { action: "take", fromSeat: from, index: 0 });
  await checkPoint("V2 拿牌中（莊家拿了 2 張）", "take");
  await swap(order[0], { action: "take", fromSeat: [0, 1, 2, 3].filter((x) => x !== order[0])[2], index: 0 });
  await swap(order[1], { action: "take", fromSeat: order[0], index: st().swap!.piles[order[0]].findIndex((t) => t) });
  await checkPoint("V2 拿牌中（第二家拿了 1 張，莊家的蓋牌被拿走一張）", "take");
  for (const taker of order.slice(1, 3)) {
    for (const from of [0, 1, 2, 3].filter((x) => x !== taker && !st().swap!.takenFrom[taker].includes(x))) {
      await swap(taker, { action: "take", fromSeat: from, index: st().swap!.piles[from].findIndex((t) => t) });
    }
  }
}
await checkPoint("V3 莊家決定中", "decide");
const round1 = hands(st());
eq(round1.map((h) => h.length), [0, 1, 2, 3].map((k) => full(st(), k)), "V3 莊家決定中：手牌已經是換完的 16／17 張");

// ---------- P1 第二輪 → 換完 → 莊家打一張 → 回放 ----------
let p1rec: ReplayRecord;
{
  await swap(st().dealerSeat, { action: "decide", again: true });
  await checkPoint("V1 第二輪選牌中（還沒人選）", "pick");
  now = st().swap!.startAt;
  for (const k of [0, 1, 2, 3]) await swap(k, { action: "pick", tileIds: nonFlower(st(), k).slice(-3).map((t) => t.id) });
  const order = st().swap!.takeOrder;
  for (const taker of order.slice(0, 3)) {
    for (const from of [0, 1, 2, 3].filter((x) => x !== taker)) {
      await swap(taker, { action: "take", fromSeat: from, index: st().swap!.piles[from].findIndex((t) => t) });
    }
  }
  const s = st();
  const round2 = hands(s);
  const after = await readState(s.dealerSeat);
  eq([s.swap ?? null, after.swap ?? null, after.mySwap ?? null], [null, null, null], "換完：state 不再帶 swap、mySwap");
  now = s.paceUntil! + 1;
  await call(discard, { playerId: "p" + s.dealerSeat, tileId: s.drawnTileId! });
  // 這局在這裡流局結算，取出回放紀錄（和存檔時同一個 stepReplay）
  const end = structuredClone(st());
  end.status = "finished";
  applySettlement(end);
  const rec = stepReplay(end, now)!;
  p1rec = rec;
  const stored = JSON.parse(JSON.stringify(rec)) as ReplayRecord; // 和存進資料庫再讀回一樣
  const view = decodeRecord(stored);
  const frames = replayFrames(view);
  const swapSteps = view.events.map((e, i) => (e.k.includes("swap") ? i : -1)).filter((i) => i >= 0);
  const lastSwap = swapSteps.at(-1)!;
  eq([rec.swap?.rounds, JSON.stringify(rec.swap?.hands) === JSON.stringify([round1, round2])], [2, true],
    "P1 回放紀錄 swap：換了 2 輪，每一輪換完的四家手牌和實際一致");
  eq([swapSteps.length > 0, JSON.stringify(frames[lastSwap + 1]?.map((x) => x.h)) === JSON.stringify(round2), view.events.slice(lastSwap + 1).every((e) => !e.k.includes("swap")),
    JSON.stringify(frames.at(-1)!.map((x) => x.h)) === JSON.stringify(hands(end))],
    [true, true, true, true],
    `P1 重播：換牌 ${swapSteps.length} 步都標 swap，最後一步換牌之後的四家手牌＝實際換完的手牌，之後沒有 swap 步驟；最後一步＝結束時手牌`);
  eq(JSON.stringify(stored.swap) === JSON.stringify(rec.swap), true, "P1 存成 JSON 再讀回：swap 一樣");
}

// ---------- P2 沒開美國麻將、舊紀錄 ----------
{
  lobby({});
  await call(start, { playerId: "p0" });
  now = st().paceUntil! + 1;
  const s = st();
  await call(discard, { playerId: "p" + s.dealerSeat, tileId: s.drawnTileId! });
  const end = structuredClone(st());
  end.status = "finished";
  applySettlement(end);
  const rec = stepReplay(end, now)!;
  const view = decodeRecord(JSON.parse(JSON.stringify(rec)));
  eq(["swap" in rec, view.events.some((e) => e.k.includes("swap")), JSON.stringify(replayFrames(view).at(-1)!.map((x) => x.h)) === JSON.stringify(hands(end))], [false, false, true],
    "P2 沒開美國麻將：回放沒有 swap 欄位、沒有 swap 步驟，重播照常");
  // 舊紀錄：拿 P1 那種有換牌的紀錄刪掉 swap（＝上線前的格式）
  const old = JSON.parse(JSON.stringify(p1rec)) as ReplayRecord;
  delete old.swap;
  const oldView = decodeRecord(old);
  eq([oldView.swap ?? null, replayFrames(oldView).length, summaryOf(old).steps, JSON.stringify(replayFrames(oldView).at(-1)) === JSON.stringify(replayFrames(decodeRecord(p1rec)).at(-1))],
    [null, old.events.length + 1, old.events.length, true], "P2 舊格式紀錄（拿 P1 的紀錄刪掉 swap 欄位）照常解開、重播（結果和有 swap 時相同）、算摘要");

  // ---------- H1 沒胡送胡 ----------
  lobby({});
  await call(start, { playerId: "p0" });
  now = st().paceUntil! + 1;
  const g = st();
  const d = g.dealerSeat;
  const winning = isWinningHand(g.players[d].hand, 0, liguOn(g));
  const v0 = g.stateVersion;
  const r = winning ? { status: 400, body: { reason: "not_winning" } } : await call(action, { playerId: "p" + d, actionType: "win" });
  eq([winning, r.status, r.body.reason, st().stateVersion === v0, st().status], [false, 400, "not_winning", true, "playing"], "H1 莊家手牌沒胡卻送胡：400 not_winning（原本 500），牌局不變");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
