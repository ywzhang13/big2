// 美國麻將換三張第一輪（決策 334 第二批，老柯 2026-12-24）：走真的 start／next-game／swap／discard／draw／action 路由
//   W1 第一局：開了美國麻將 → 開局後進入換牌（選牌期限＝開局動畫播完＋20 秒），開局不送眼牌選項，公開送 mj_swap
//   W2 換牌中：出牌、摸牌、胡／吃碰槓被拒絕（409），規則函式也擋（打牌、自摸胡、暗槓、自己回合的動作）
//   W3 四家選牌、照順序拿牌、最後一家自動拿、莊家選不換：每人張數正確（莊家 17）、整副 144 張不多不少、每人給 3 拿 3 且各從另外三家拿 1 張
//   W4 不外洩：公開頻道沒有任何牌面；每家的私人頻道只出現自己的牌（自己的手牌、蓋出的、拿到的）
//   W5 下一局：同樣進入換牌；選牌超時 → 沒選的人由伺服器隨機補；拿牌超時 → 隨機拿；四家都不動也一路補完
//   W6 送錯：選 2 張、選別人的牌、沒輪到就拿、從自己拿、拿空位置 → 400，狀態不變
//   W7 沒開美國麻將的房：開局沒有 swap、沒有 mj_swap、眼牌選項照舊；swap API 回 409
import { POST as start } from "../support/mj-start-all";
import { POST as nextGame } from "../../app/api/mahjong/next-game/route";
import { POST as discard } from "../../app/api/mahjong/discard/route";
import { POST as draw } from "../../app/api/mahjong/draw/route";
import { POST as action } from "../../app/api/mahjong/action/route";
import { POST as swapRoute } from "../../app/api/mahjong/swap/route";
import { rooms } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { asSeat } from "../support/stub-auth";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../../lib/mahjong/clientCaps";
import { paceClock } from "../../lib/mahjong/pace";
import { declareWin, discardTile, executeConcealedKong, ownTurnActions, seatRng } from "../../lib/mahjong/gameLogic";
import { SWAP_PICK_MS, SWAP_TAKE_MS, SWAP_TAKE_FX_MS, SWAP_DECIDE_MS } from "../../lib/mahjong/swap";
import { privateChannelName } from "../../lib/account/access";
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
const swap = (seat: number, body: object) => call(swapRoute, { playerId: "p" + seat, ...body });
const st = () => rooms.R.game_state as MahjongGameState;
const nonFlower = (s: MahjongGameState, seat: number) => s.players[seat].hand.filter((t) => t.suit !== "f");
const PUB = "mj-T";

function lobby(settings: Partial<RoomSettings>) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 2, basePoints: 100, fanPoints: 20, ...settings } } as unknown as MahjongGameState };
  sent.length = 0;
}
/** 整副牌：四家手牌＋花＋牌牆＋換牌中蓋著的牌，id 不重複、剛好 144 張 */
function tileCount(s: MahjongGameState): [number, number] {
  const all = [...s.players.flatMap((p) => [...p.hand, ...p.flowers]), ...s.wall, ...(s.swap?.piles.flat().filter((t): t is Tile => !!t) ?? [])];
  return [all.length, new Set(all.map((t) => t.id)).size];
}
/** 換牌開始時記下每家的手牌，換完核對：張數、給 3 拿 3、各從另外三家拿 1 張 */
function checkDone(tag: string, s: MahjongGameState, startHands: number[][], gave: number[][]) {
  eq([s.swap ?? null, s.players.map((p) => nonFlower(s, p.seat).length), tileCount(s)],
    [null, s.players.map((p) => (p.seat === s.dealerSeat ? 17 : 16)), [144, 144]], `${tag} 換完：沒有 swap、每人張數不變（莊家 17）、整副 144 張不多不少`);
  const rec = s.swapDone!.received;
  const fromOf = (id: number) => gave.findIndex((g) => g.includes(id));
  eq(s.players.map((p) => {
    const hand = new Set(p.hand.map((t) => t.id));
    const keptAll = startHands[p.seat].filter((id) => !gave[p.seat].includes(id)).every((id) => hand.has(id));
    const gaveGone = gave[p.seat].every((id) => !hand.has(id));
    const from = rec[p.seat].map((t) => fromOf(t.id)).sort();
    return [gave[p.seat].length, rec[p.seat].length, keptAll, gaveGone, JSON.stringify(from) === JSON.stringify([0, 1, 2, 3].filter((x) => x !== p.seat)), rec[p.seat].every((t) => hand.has(t.id))];
  }), [0, 1, 2, 3].map(() => [3, 3, true, true, true, true]), `${tag} 每人給 3 拿 3：留下的 13（莊家 14）張還在、給出去的不在手上、拿到的 3 張各來自另外三家、都在手上`);
  eq(s.players[s.dealerSeat].hand.some((t) => t.id === s.drawnTileId), true, `${tag} 莊家的「摸進的牌」指到手上的牌（第 17 張被換走也重新指定）`);
}
/** 這段期間每家私人頻道收到的牌 id，只能是他自己的 */
function checkPrivacy(tag: string, from: number, s: MahjongGameState, startHands: number[][], gave: number[][]) {
  const evs = sent.slice(from);
  const pubTiles = evs.filter((e) => e.channel === PUB).some((e) => /"suit"/.test(JSON.stringify(e.payload)));
  eq([pubTiles, evs.some((e) => e.channel === PUB && e.event === "mj_swap"), evs.some((e) => e.channel === PUB && e.event === "mj_swap_hand")], [false, true, false],
    `${tag} 公開頻道：有 mj_swap 進度，沒有任何牌面，也沒有 mj_swap_hand`);
  const rec = s.swapDone!.received;
  eq([0, 1, 2, 3].map((k) => {
    const mine = new Set([...startHands[k], ...rec[k].map((t) => t.id)]);
    const ch = privateChannelName("T", "p" + k);
    const seen = evs.filter((e) => e.channel === ch && e.event === "mj_swap_hand").flatMap((e) => (JSON.stringify(e.payload).match(/"id":\d+/g) ?? []).map((x) => Number(x.slice(5))));
    const othersPiles = gave.filter((_, i) => i !== k).flat().filter((id) => !rec[k].some((t) => t.id === id));
    return [seen.length > 0, seen.every((id) => mine.has(id)), seen.some((id) => othersPiles.includes(id))];
  }), [0, 1, 2, 3].map(() => [true, true, false]), `${tag} 每家的私人 mj_swap_hand 只有自己的牌；別家蓋出（而且沒被自己拿到）的牌面一張都沒出現`);
}

// ---------- W1 第一局 ----------
lobby({ americanMahjong: true });
let startHands: number[][] = [];
{
  const t0 = now;
  const r = await call(start, { playerId: "p0" });
  const s = st();
  const deal = sent.filter((e) => e.event === "mj_deal_hand").map((e) => e.payload as { eyeOptions: number[]; eyeWithTing: boolean });
  eq([r.status, s.status, s.swap?.phase, s.swap?.deadline, s.swap?.takeOrder, deal.map((d) => [d.eyeOptions.length, d.eyeWithTing]), sent.some((e) => e.channel === PUB && e.event === "mj_swap")],
    [200, "playing", "pick", s.paceUntil! + SWAP_PICK_MS, [0, 1, 2, 3].map((k) => (s.dealerSeat + k) % 4), [[0, false], [0, false], [0, false], [0, false]], true],
    `W1 第一局開了美國麻將：進入選牌（期限＝開局動畫播完＋20 秒，開局等待 ${s.paceUntil! - t0}ms），拿牌從莊家 seat${s.dealerSeat} 開始照出牌順序，開局不送眼牌選項，公開送 mj_swap`);
  startHands = s.players.map((p) => nonFlower(s, p.seat).map((t) => t.id));
}

// ---------- W2 換牌中擋動作 ----------
{
  now = st().paceUntil! + 1; // 動畫播完，不用等
  const s = st();
  const d = s.dealerSeat, dp = "p" + d;
  const v0 = s.stateVersion;
  const tile = nonFlower(s, d)[0];
  const rs = [
    await call(discard, { playerId: dp, tileId: tile.id }),
    await call(draw, { playerId: "p" + ((d + 1) % 4) }),
    await call(action, { playerId: dp, actionType: "win" }),
    await call(action, { playerId: "p" + ((d + 1) % 4), actionType: "pong" }),
  ];
  eq([rs.map((x) => x.status), st().stateVersion === v0, !!st().swap], [[409, 409, 409, 409], true, true], "W2 換牌中：莊家出牌、下家摸牌、胡、碰都回 409，狀態沒動");
  const thrown = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
  eq([thrown(() => discardTile(s, tile.id)), thrown(() => declareWin(s, d, true)), thrown(() => executeConcealedKong(s, nonFlower(s, d).slice(0, 4))), ownTurnActions(s, d)],
    [true, true, true, []], "W2 規則函式也擋：打牌、自摸胡、暗槓都丟錯，莊家自己回合沒有任何動作");
}

// ---------- W6 送錯 ----------
{
  const s = st();
  const v0 = s.stateVersion;
  const other = nonFlower(s, 1)[0].id;
  const rs = [
    await swap(0, { action: "pick", tileIds: nonFlower(s, 0).slice(0, 2).map((t) => t.id) }),
    await swap(0, { action: "pick", tileIds: [...nonFlower(s, 0).slice(0, 2).map((t) => t.id), other] }),
    await swap(0, { action: "take", fromSeat: 1, index: 0 }),
  ];
  eq([rs.map((x) => x.status), st().stateVersion === v0], [[400, 400, 400], true], "W6 選 2 張、選到別人的牌、選牌階段就想拿：都 400，狀態不變");
}

// ---------- W3／W4 四家選、照順序拿、最後一家自動 ----------
let gave: number[][] = [];
{
  const mark = sent.length;
  for (const k of [0, 1, 2, 3]) {
    const ids = nonFlower(st(), k).slice(0, 3).map((t) => t.id);
    gave[k] = ids;
    const r = await swap(k, { action: "pick", tileIds: ids });
    if (r.status !== 200) eq(r.body, "200", `W3 seat${k} 選牌`);
  }
  const s = st();
  eq([s.swap?.phase, s.swap?.takeOrder[s.swap.takerIdx], tileCount(s), s.players.map((p) => nonFlower(s, p.seat).length)],
    ["take", s.dealerSeat, [144, 144], s.players.map((p) => (p.seat === s.dealerSeat ? 14 : 13))], "W3 四家都選好：進入拿牌、輪到莊家；蓋出的 3 張離開手牌，整副還是 144 張");
  const order = s.swap!.takeOrder;
  const wrong = await swap(order[1], { action: "take", fromSeat: order[0], index: 0 });
  const self = await swap(order[0], { action: "take", fromSeat: order[0], index: 0 });
  eq([wrong.status, self.status], [400, 400], "W6 沒輪到就拿、從自己前面拿：400");
  for (const taker of order.slice(0, 3)) {
    for (const from of [0, 1, 2, 3].filter((x) => x !== taker)) {
      const idx = st().swap!.piles[from].findIndex((t) => t);
      if (taker === order[0] && from === order[1]) {
        const empty = await swap(taker, { action: "take", fromSeat: from, index: 5 });
        eq(empty.status, 400, "W6 拿不存在的位置：400");
      }
      const r = await swap(taker, { action: "take", fromSeat: from, index: idx });
      if (r.status !== 200) eq(r.body, "200", `W3 seat${taker} 從 seat${from} 拿`);
    }
  }
  const dec = st();
  eq([dec.swap?.phase, dec.swap?.deadline], ["decide", now + 3 * SWAP_TAKE_FX_MS + SWAP_DECIDE_MS], "W3 第一輪換完：等最後一家的動畫（3×1.2 秒）播完後，莊家有 10 秒決定要不要再換");
  const notDealer = await swap((dec.dealerSeat + 1) % 4, { action: "decide", again: true });
  const r0 = await swap(dec.dealerSeat, { action: "decide", again: false });
  eq([notDealer.status, r0.status, r0.body.phase], [400, 200, "done"], "W3 不是莊家不能決定（400）；莊家選不換 → 換完");
  const done = st();
  checkDone("W3 第一局", done, startHands, gave);
  eq(done.paceUntil, now + 3 * SWAP_TAKE_FX_MS, "W3 動畫還沒播完莊家就按不換：一樣等最後一家的動畫播完莊家才能打");
  checkPrivacy("W4 第一局", mark, done, startHands, gave);
  // 換完可以照常打牌
  now = done.paceUntil! + 1;
  const d = done.dealerSeat;
  const r = await call(discard, { playerId: "p" + d, tileId: done.drawnTileId! });
  eq(r.status, 200, "W3 換完：莊家照常打出第一張");
}

// ---------- W5 下一局：超時 ----------
{
  const s = st();
  s.status = "finished"; rooms.R.status = "finished";
  s.winners = [{ seat: 0, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s.winner = s.winners![0];
  s.nextGameReady = [];
  sent.length = 0;
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  const n = st();
  eq([n.status, n.swap?.phase, n.swap?.deadline], ["playing", "pick", n.paceUntil! + SWAP_PICK_MS], "W5 下一局也進入換牌（選牌期限＝開局動畫播完＋20 秒）");
  startHands = n.players.map((p) => nonFlower(n, p.seat).map((t) => t.id));
  const mark = sent.length;
  now = n.paceUntil! + 1;
  gave = [[], [], [], []];
  for (const k of [0, 1]) { gave[k] = nonFlower(st(), k).slice(-3).map((t) => t.id); await swap(k, { action: "pick", tileIds: gave[k] }); }
  const early = await swap(2, { action: "timeout" });
  eq([early.status, st().swap?.phase, st().swap?.piles.map((p) => p.length)], [200, "pick", [3, 3, 0, 0]], "W5 還沒到期就送時間到：什麼都不做");
  now = st().swap!.deadline; // 選牌期限到
  const t = await swap(0, { action: "timeout" });
  const a = st();
  gave[2] = a.swap!.piles[2].map((t) => t!.id); gave[3] = a.swap!.piles[3].map((t) => t!.id);
  eq([t.status, a.swap?.phase, a.swap?.piles.map((p) => p.length), [2, 3].map((k) => gave[k].every((id) => startHands[k].includes(id))), a.swap?.deadline],
    [200, "take", [3, 3, 3, 3], [true, true], now + SWAP_TAKE_MS], "W5 選牌超時：seat2、seat3 由伺服器從自己手上隨機選 3 張，進入拿牌（期限 10 秒）");
  const first = a.swap!.takeOrder[0];
  const from = [0, 1, 2, 3].find((x) => x !== first)!;
  await swap(first, { action: "take", fromSeat: from, index: 0 });
  now = st().swap!.deadline; // 拿牌期限到：這一位隨機拿 1 張
  await swap(2, { action: "timeout" });
  const b = st();
  eq([b.swap?.phase, b.swap?.received[first].length, b.swap?.lastTake?.auto, b.swap?.lastTake?.taker], ["take", 2, true, first], "W5 拿牌超時：輪到的人由伺服器隨機拿 1 張");
  now += 10 * 60_000; // 四家都斷線很久：一個請求一路補完
  const r = await swap(1, { action: "timeout" });
  const c = st();
  eq([r.status, r.body.phase], [200, "done"], "W5 四家都不動：下一個請求進來就一路隨機補完，不會卡住");
  checkDone("W5 下一局", c, startHands, gave);
  checkPrivacy("W4 下一局", mark, c, startHands, gave);
  const late = await swap(3, { action: "timeout" });
  eq(late.status, 200, "W5 換完後晚到的時間到請求：200 不算錯");
}

// ---------- W7 沒開美國麻將 ----------
{
  lobby({});
  const r = await call(start, { playerId: "p0" });
  const s = st();
  const dealerEye = sent.find((e) => e.event === "mj_deal_hand" && e.payload.playerId === "p" + s.dealerSeat)?.payload as { eyeOptions: number[] };
  const sw = await swap(0, { action: "pick", tileIds: nonFlower(s, 0).slice(0, 3).map((t) => t.id) });
  eq([r.status, s.swap ?? null, sent.some((e) => e.event === "mj_swap"), Array.isArray(dealerEye.eyeOptions), sw.status],
    [200, null, false, true, 409], "W7 沒開美國麻將：開局沒有換牌、沒有 mj_swap、眼牌選項照舊送；swap API 回 409");
  now = s.paceUntil! + 1;
  const d = await call(discard, { playerId: "p" + s.dealerSeat, tileId: s.drawnTileId! });
  eq(d.status, 200, "W7 沒開美國麻將：莊家照常打第一張");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
