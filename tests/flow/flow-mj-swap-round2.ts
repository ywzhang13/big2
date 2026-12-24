// 美國麻將換三張第二段（決策 334 第二批，老柯 2026-12-24）：莊家決定換第二輪、全部換完才判定、開局事件帶 paceUntil
//   S1 第一局：開局 mj_game_start 有 paceUntil／serverNow，等於存下來的等待時間（＝開局動畫長度），選牌期限從 paceUntil 起算
//   S2 第一局：第一輪換完莊家選「換」→ 四家走完第二輪：每人張數不變（莊家 17）、整副 144 張、第二輪每人給 3 拿 3 各來自另外三家；
//      第二輪拿牌中、換完之後都不能要第三輪；不是莊家不能決定
//   S3 下一局：mj_game_start 一樣有 paceUntil／serverNow；第一輪四家都不動（全部超時）→ 莊家決定也超時＝不換，直接換完
//   S4 下一局：莊家選「換」、第二輪四家都斷線 → 一個請求一路補完，張數正確
//   S5 時間邊界：莊家在第一輪動畫播完前（剛換完／前 1ms）、剛好、之後按換，四家立刻選好、連續拿牌：
//      拿牌不能早於動畫播完（提前拿 400），期限從實際開始起算 10 秒；之後斷線一個請求補完；第一輪對開局動畫也一樣
//   T1 換牌前能天胡（莊家 17 張已胡）→ 換走一組 → 換完不能胡（換完的私人事件 canWin=false、送胡 400）
//   T2 換牌前不能天胡 → 換進缺的那組 → 換完能胡，胡的台有「天胡」
//   T3 換牌前能地聽（打一張就聽）→ 換完不聽 → 眼牌選項是空的、宣告眼牌 400
//      （eyeWithTing＝「現在宣告眼牌就算地聽」的時機，莊家第一張一直是 true；能不能聽看 eyeOptions 有沒有牌）
//   T4 換牌前不能地聽 → 換完能 → 眼牌選項只在換完那一刻私人送給莊家本人（別家空陣列、公開頻道沒有），宣告後記成地聽（MIGI）
//   T5 換牌中規則函式本身就不給眼牌／地聽（就算有人直接讀狀態也一樣）
import { POST as start } from "../support/mj-start-all";
import { POST as nextGame } from "../../app/api/mahjong/next-game/route";
import { POST as discard } from "../../app/api/mahjong/discard/route";
import { POST as action } from "../../app/api/mahjong/action/route";
import { POST as swapRoute } from "../../app/api/mahjong/swap/route";
import { rooms } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { asSeat } from "../support/stub-auth";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../../lib/mahjong/clientCaps";
import { paceClock } from "../../lib/mahjong/pace";
import { canDeclareTingNow, eyeDiscardOptions, ownTurnActions, seatRng } from "../../lib/mahjong/gameLogic";
import { SWAP_DECIDE_MS, SWAP_PICK_MS, SWAP_TAKE_FX_MS, SWAP_TAKE_MS } from "../../lib/mahjong/swap";
import { openingPaceMs } from "../../lib/mahjong/opening";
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

function lobby(settings: Partial<RoomSettings> = {}) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, americanMahjong: true, ...settings } } as unknown as MahjongGameState };
  sent.length = 0;
}
function tileCount(s: MahjongGameState): [number, number] {
  const all = [...s.players.flatMap((p) => [...p.hand, ...p.flowers]), ...s.wall, ...(s.swap?.piles.flat().filter((t): t is Tile => !!t) ?? [])];
  return [all.length, new Set(all.map((t) => t.id)).size];
}
const lastPublic = (ev: string) => [...sent].reverse().find((e) => e.channel === PUB && e.event === ev)?.payload as Record<string, unknown>;

/** 換牌前把指定的牌換進某家手上（和別家手牌或牌牆對調，整副牌不變）。spec 例："m1"、"z5" */
const locked = new Set<number>();
function place(s: MahjongGameState, seat: number, specs: string[]): number[] {
  const ids: number[] = [];
  for (const spec of specs) {
    const suit = spec[0], rank = Number(spec.slice(1));
    const hand = s.players[seat].hand;
    const already = hand.find((t) => t.suit === suit && t.rank === rank && !locked.has(t.id));
    if (already) { locked.add(already.id); ids.push(already.id); continue; }
    const out = hand.findIndex((t) => t.suit !== "f" && !locked.has(t.id));
    const pools = [...s.players.filter((p) => p.seat !== seat).map((p) => p.hand), s.wall];
    const pool = pools.find((h) => h.some((t) => t.suit === suit && t.rank === rank && !locked.has(t.id)))!;
    const at = pool.findIndex((t) => t.suit === suit && t.rank === rank && !locked.has(t.id));
    [hand[out], pool[at]] = [pool[at], hand[out]];
    locked.add(hand[out].id);
    ids.push(hand[out].id);
  }
  return ids;
}
/** 開局（第一局）並且把動畫時間跳過：回傳莊家座位 */
async function startGame(): Promise<number> {
  lobby();
  locked.clear();
  await call(start, { playerId: "p0" });
  return st().dealerSeat;
}
/** 莊家手牌換成指定的 17 張，別家各放 1 張指定的牌（給莊家拿）；回傳莊家要蓋出的 id 和別家要蓋出的 id */
function setup(dealerHand: string[], dealerGives: string[], othersGive: string[]) {
  const s = st();
  const d = s.dealerSeat;
  const dh = place(s, d, dealerHand);
  // 莊家手上只剩這 17 張（place 已經把多的換出去）
  s.drawnTileId = dh[dh.length - 1];
  const gives: number[][] = [[], [], [], []];
  gives[d] = dealerGives.map((spec) => dh[dealerHand.indexOf(spec)]);
  const others = [1, 2, 3].map((k) => (d + k) % 4);
  others.forEach((seat, i) => {
    const [id] = place(s, seat, [othersGive[i]]);
    gives[seat] = [id, ...nonFlower(s, seat).filter((t) => !locked.has(t.id)).slice(0, 2).map((t) => t.id)];
    gives[seat].forEach((g) => locked.add(g)); // 後面幫別家放牌時不能把這幾張換走
  });
  return { d, gives, others };
}
/** 走完一輪：四家照 gives 蓋出；拿牌照順序，每家都從另外三家各拿第一張還在的牌（莊家先拿，所以拿到的是別家 gives 的第一張） */
async function playRound(gives: number[][]) {
  for (const k of [0, 1, 2, 3]) {
    const r = await swap(k, { action: "pick", tileIds: gives[k] });
    if (r.status !== 200) eq(r.body, "200", `seat${k} 選牌`);
  }
  const order = st().swap!.takeOrder;
  for (const taker of order.slice(0, 3)) {
    for (const from of [0, 1, 2, 3].filter((x) => x !== taker)) {
      const r = await swap(taker, { action: "take", fromSeat: from, index: st().swap!.piles[from].findIndex((t) => t) });
      if (r.status !== 200) eq(r.body, "200", `seat${taker} 從 seat${from} 拿`);
    }
  }
}
/** 一輪的檢查：每人張數、144 張、每人給 3 拿 3 各來自另外三家 */
function checkRound(tag: string, s: MahjongGameState, startHands: number[][], gave: number[][], received: Tile[][]) {
  eq([s.players.map((p) => nonFlower(s, p.seat).length), tileCount(s)], [s.players.map((p) => (p.seat === s.dealerSeat ? 17 : 16)), [144, 144]],
    `${tag}：每人張數不變（莊家 17、其他 16），整副 144 張不多不少`);
  const fromOf = (id: number) => gave.findIndex((g) => g.includes(id));
  eq(s.players.map((p) => {
    const hand = new Set(p.hand.map((t) => t.id));
    return [gave[p.seat].length, received[p.seat].length,
      startHands[p.seat].filter((id) => !gave[p.seat].includes(id)).every((id) => hand.has(id)),
      gave[p.seat].every((id) => !hand.has(id)),
      JSON.stringify(received[p.seat].map((t) => fromOf(t.id)).sort()) === JSON.stringify([0, 1, 2, 3].filter((x) => x !== p.seat)),
      received[p.seat].every((t) => hand.has(t.id))];
  }), [0, 1, 2, 3].map(() => [3, 3, true, true, true, true]), `${tag}：每人給 3 拿 3，留下的還在、給出的不在、拿到的 3 張各來自另外三家`);
}
const hands = (s: MahjongGameState) => s.players.map((p) => nonFlower(s, p.seat).map((t) => t.id));
function finishHand() {
  const s = st();
  s.status = "finished"; rooms.R.status = "finished";
  s.winners = [{ seat: s.dealerSeat, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s.winner = s.winners![0];
  s.nextGameReady = [];
  sent.length = 0;
}
/** 換完那一刻（最後一次 mj_swap_hand）各家私人收到的開局選項 */
function doneHands() {
  return [0, 1, 2, 3].map((k) => [...sent].reverse().find((e) => e.channel === privateChannelName("T", "p" + k) && e.event === "mj_swap_hand")?.payload as
    { eyeOptions?: number[]; eyeWithTing?: boolean; canWin?: boolean });
}

// ---------- S1／S2 第一局：開局事件 paceUntil、莊家選換、第二輪 ----------
{
  const t0 = now;
  lobby();
  await call(start, { playerId: "p0" });
  const s = st();
  const gs = lastPublic("mj_game_start") as { paceUntil: number; serverNow: number };
  eq([gs.paceUntil, gs.serverNow, gs.paceUntil - gs.serverNow, s.swap?.deadline], [s.paceUntil, t0, openingPaceMs(s), gs.paceUntil + SWAP_PICK_MS],
    `S1 第一局 mj_game_start：paceUntil＝伺服器存的等待時間、serverNow＝伺服器時間，差＝開局動畫 ${gs.paceUntil - gs.serverNow}ms；選牌期限從 paceUntil 起算`);

  now = s.paceUntil! + 1;
  let start1 = hands(st());
  let gave = [0, 1, 2, 3].map((k) => nonFlower(st(), k).slice(0, 3).map((t) => t.id));
  await playRound(gave);
  const a = st();
  const animEnd = now + 3 * SWAP_TAKE_FX_MS;
  eq([a.swap?.round, a.swap?.phase, a.swap?.deadline, lastPublic("mj_swap").deciderSeat], [1, "decide", animEnd + SWAP_DECIDE_MS, a.dealerSeat],
    "S2 第一輪換完 → 莊家決定（期限＝最後一家動畫播完＋10 秒），公開 mj_swap 標出由莊家決定");
  checkRound("S2 第一輪", a, start1, gave, a.swap!.received);
  const notDealer = await swap((a.dealerSeat + 2) % 4, { action: "decide", again: true });
  const bad = await swap(a.dealerSeat, { action: "decide", again: "yes" });
  const v0 = st().stateVersion;
  eq([notDealer.status, bad.status, st().stateVersion === v0, st().swap?.phase], [400, 400, true, "decide"], "S2 不是莊家決定、送的不是換或不換：400，狀態不變");

  const r = await swap(a.dealerSeat, { action: "decide", again: true });
  const b = st();
  eq([r.status, r.body.phase, b.swap?.round, b.swap?.phase, b.swap?.deadline, b.swap?.piles, b.swap?.received],
    [200, "pick", 2, "pick", animEnd + SWAP_PICK_MS, [[], [], [], []], [[], [], [], []]],
    "S2 莊家選換（動畫還沒播完就按）→ 第二輪選牌，期限從動畫播完起算 20 秒；蓋牌、拿到的牌清空重來");
  now = animEnd + 1;
  start1 = hands(b);
  gave = [0, 1, 2, 3].map((k) => nonFlower(b, k).slice(-3).map((t) => t.id));
  // 第二輪拿牌中途想要第三輪：不行
  for (const k of [0, 1, 2, 3]) await swap(k, { action: "pick", tileIds: gave[k] });
  const mid = await swap(b.dealerSeat, { action: "decide", again: true });
  eq([mid.status, mid.body.error], [400, "最多換兩輪"], "S2 第二輪拿牌中送決定：400「最多換兩輪」");
  const order = st().swap!.takeOrder;
  for (const taker of order.slice(0, 3)) {
    for (const from of [0, 1, 2, 3].filter((x) => x !== taker)) {
      await swap(taker, { action: "take", fromSeat: from, index: st().swap!.piles[from].findIndex((t) => t) });
    }
  }
  const c = st();
  eq([c.swap ?? null, c.swapDone?.rounds, lastPublic("mj_swap").phase, lastPublic("mj_swap").round, c.paceUntil], [null, 2, "done", 2, now + 3 * SWAP_TAKE_FX_MS],
    "S2 第二輪換完直接結束（不再問莊家）：沒有 swap、記成換了 2 輪，公開 mj_swap 是 done／round 2；等最後一家動畫播完莊家才能打");
  checkRound("S2 第二輪", c, start1, gave, c.swapDone!.received);
  const third = await swap(c.dealerSeat, { action: "decide", again: true });
  eq([third.status, st().swap ?? null], [409, null], "S2 兩輪換完後要第三輪：409，不會再開始換牌");
  eq(c.players[c.dealerSeat].hand.some((t) => t.id === c.drawnTileId), true, "S2 莊家的「摸進的牌」指到手上的牌");
  now = c.paceUntil! + 1;
  const d = await call(discard, { playerId: "p" + c.dealerSeat, tileId: c.drawnTileId! });
  eq(d.status, 200, "S2 換完莊家直接出牌");
}

// ---------- S3 下一局：全部超時，莊家決定也超時＝不換 ----------
{
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  const n = st();
  const gs = lastPublic("mj_game_start") as { paceUntil: number; serverNow: number };
  eq([gs.paceUntil, gs.serverNow, gs.paceUntil - gs.serverNow, n.swap?.deadline], [n.paceUntil, now, openingPaceMs(n), gs.paceUntil + SWAP_PICK_MS],
    `S3 下一局 mj_game_start：一樣帶 paceUntil／serverNow（差 ${gs.paceUntil - gs.serverNow}ms），選牌期限從 paceUntil 起算`);
  // 第一輪：選牌、拿牌全部超時（一個請求補到「莊家決定」為止）
  const startH = hands(n);
  now = n.swap!.deadline + 3 * 10_000; // 選牌到期＋三個人各拿 3 張的期限都過（9 張要 90 秒，這裡只過 30 秒：補到一半）
  await swap(0, { action: "timeout" });
  eq(st().swap?.phase, "take", "S3 選牌超時 → 隨機補；拿牌期限只過了一部分，還在拿牌");
  now += 10 * 60_000;
  await swap(1, { action: "timeout" });
  // 這一個請求就把拿牌補完、而且莊家決定的 10 秒也過了 → 不換
  const t = st();
  eq([t.swap ?? null, t.swapDone?.rounds, lastPublic("mj_swap").phase], [null, 1, "done"], "S3 四家都不動、莊家也沒決定：決定超時＝不換，換一輪就結束");
  eq([t.players.map((p) => nonFlower(t, p.seat).length), tileCount(t), t.players.map((p, k) => nonFlower(t, k).filter((x) => !startH[k].includes(x.id)).length)],
    [t.players.map((p) => (p.seat === t.dealerSeat ? 17 : 16)), [144, 144], [3, 3, 3, 3]], "S3 張數不變、整副 144 張、每人換進 3 張");
}

// ---------- S3b 下一局：莊家決定剛好到期 → 不換 ----------
{
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  now = st().paceUntil! + 1;
  await playRound([0, 1, 2, 3].map((k) => nonFlower(st(), k).slice(0, 3).map((t) => t.id)));
  const dl = st().swap!.deadline;
  now = dl - 1;
  const early = await swap(2, { action: "timeout" });
  eq([early.status, st().swap?.phase], [200, "decide"], "S3b 莊家決定還沒到期就送時間到：什麼都不做，還在等莊家");
  now = dl;
  const late = await swap(2, { action: "timeout" });
  const tooLate = await swap(st().dealerSeat, { action: "decide", again: true });
  eq([late.body.phase, st().swapDone?.rounds, tooLate.status], ["done", 1, 409], "S3b 莊家決定 10 秒到 → 不換、換完；之後莊家才按換：409");
}

// ---------- S4 下一局：莊家選換、第二輪四家都斷線 ----------
{
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  now = st().paceUntil! + 1;
  await playRound([0, 1, 2, 3].map((k) => nonFlower(st(), k).slice(0, 3).map((t) => t.id)));
  await swap(st().dealerSeat, { action: "decide", again: true });
  const startH = hands(st());
  eq([st().swap?.round, st().swap?.phase], [2, "pick"], "S4 下一局莊家選換 → 第二輪");
  now += 30 * 60_000;
  const r = await swap(3, { action: "timeout" });
  const s = st();
  eq([r.body.phase, s.swapDone?.rounds, s.players.map((p) => nonFlower(s, p.seat).length), tileCount(s), s.players.map((p, k) => nonFlower(s, k).filter((x) => !startH[k].includes(x.id)).length)],
    ["done", 2, s.players.map((p) => (p.seat === s.dealerSeat ? 17 : 16)), [144, 144], [3, 3, 3, 3]],
    "S4 第二輪四家都斷線：一個請求一路隨機補完；張數不變、144 張、每人第二輪換進 3 張");
}

// ---------- S5 時間邊界：上一段動畫播完前不能推進到拿牌（審伯 2026-12-24 必修） ----------
/** 下一局走到第一輪換完、等莊家決定；回傳第一輪最後一家動畫播完的時間 */
async function toDecide(): Promise<number> {
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  now = st().paceUntil! + 1;
  await playRound([0, 1, 2, 3].map((k) => nonFlower(st(), k).slice(0, 3).map((t) => t.id)));
  return now + 3 * SWAP_TAKE_FX_MS;
}
/** 莊家在 decideAt 按換、四家立刻選好、接著連續拿牌：拿牌不能早於 animEnd，期限從實際開始起算 10 秒 */
async function edge(tag: string, decideAt: (animEnd: number) => number) {
  const animEnd = await toDecide();
  now = decideAt(animEnd);
  const d = st().dealerSeat;
  await swap(d, { action: "decide", again: true });
  const begin = Math.max(now, animEnd);
  for (const k of [0, 1, 2, 3]) await swap(k, { action: "pick", tileIds: nonFlower(st(), k).slice(0, 3).map((x) => x.id) });
  const a = st();
  const early = now < animEnd ? await swap(d, { action: "take", fromSeat: (d + 1) % 4, index: 0 }) : null;
  eq([a.swap?.round, a.swap?.phase, a.swap?.startAt, a.swap?.deadline, early?.status ?? "—", st().swap?.takenFrom[d]],
    [2, "take", begin, begin + SWAP_TAKE_MS, now < animEnd ? 400 : "—", []],
    `S5 ${tag}：四家立刻選好 → 拿牌期限＝${begin - animEnd >= 0 ? "動畫播完" : ""}後 ${begin - animEnd}ms 起算＋10 秒${now < animEnd ? "；動畫播完前拿牌 400，沒有推進" : ""}`);
  now = begin;
  const order = st().swap!.takeOrder;
  const deadlines: number[] = [];
  for (const from of [0, 1, 2, 3].filter((x) => x !== order[0])) {
    const r = await swap(order[0], { action: "take", fromSeat: from, index: 0 });
    if (r.status !== 200) eq(r.body, "200", `S5 ${tag} 拿牌`);
    deadlines.push(st().swap!.deadline);
    now += 500;
  }
  eq(deadlines, [begin + SWAP_TAKE_MS, begin + 500 + SWAP_TAKE_MS, begin + 1000 + SWAP_TAKE_MS], `S5 ${tag}：連續拿牌，每一張的期限都是拿的當下＋10 秒`);
  now += 30 * 60_000; // 剩下的人都斷線：一個請求補完
  const r = await swap(order[2], { action: "timeout" });
  eq([r.body.phase, st().swapDone?.rounds, tileCount(st())], ["done", 2, [144, 144]], `S5 ${tag}：之後都斷線，一個請求一路補完兩輪`);
}
await edge("第一輪剛換完（動畫要 3600ms）就按換", (e) => e - 3 * SWAP_TAKE_FX_MS);
await edge("動畫播完前 1ms 按換", (e) => e - 1);
await edge("動畫剛好播完時按換", (e) => e);
await edge("動畫播完 5 秒後才按換", (e) => e + 5000);
{
  // 第一輪也一樣：開局動畫播完前四家就選好，拿牌也是從開局動畫播完才開始
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  const pu = st().paceUntil!;
  for (const k of [0, 1, 2, 3]) await swap(k, { action: "pick", tileIds: nonFlower(st(), k).slice(0, 3).map((x) => x.id) });
  const early = await swap(st().dealerSeat, { action: "take", fromSeat: (st().dealerSeat + 1) % 4, index: 0 });
  eq([now < pu, st().swap?.phase, st().swap?.deadline, early.status], [true, "take", pu + SWAP_TAKE_MS, 400], "S5 第一輪：開局動畫播完前四家就選好 → 拿牌期限從開局動畫播完起算，提前拿 400");
}

// ---------- T1 換牌前能天胡 → 換完不能 ----------
const WIN17 = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "p1", "p2", "p3", "p4", "p5", "p6", "s5", "s5"];
{
  await startGame();
  const { d, gives } = setup(WIN17, ["p4", "p5", "p6"], ["z1", "z2", "z3"]);
  const pre = structuredClone(st()); delete pre.swap;
  const preWin = ownTurnActions(pre, d).some((a) => a.type === "win");
  now = st().paceUntil! + 1;
  await playRound(gives);
  await swap(d, { action: "decide", again: false });
  const s = st();
  const got = s.players[d].hand.filter((t) => !locked.has(t.id) || t.suit === "z").map((t) => t.suit + t.rank).sort();
  const opt = doneHands()[d];
  now = s.paceUntil! + 1;
  const w = await call(action, { playerId: "p" + d, actionType: "win" });
  eq([preWin, got, opt.canWin, w.status >= 400, st().status], [true, ["z1", "z2", "z3"], false, true, "playing"],
    `T1 換牌前莊家 17 張已經胡（能天胡）→ 蓋出 p456、拿到東南西 → 換完的私人事件 canWin=false，送胡被拒（${w.status}），牌局照常`);
}

// ---------- T2 換牌前不能天胡 → 換完能 ----------
{
  await startGame();
  const pre17 = [...WIN17.filter((x) => !["p4", "p5", "p6"].includes(x)), "z1", "z2", "z3"];
  const { d, gives } = setup(pre17, ["z1", "z2", "z3"], ["p4", "p5", "p6"]);
  const pre = structuredClone(st()); delete pre.swap;
  const preWin = ownTurnActions(pre, d).some((a) => a.type === "win");
  now = st().paceUntil! + 1;
  await playRound(gives);
  await swap(d, { action: "decide", again: false });
  const opt = doneHands()[d];
  now = st().paceUntil! + 1;
  const w = await call(action, { playerId: "p" + d, actionType: "win" });
  const s = st();
  eq([preWin, opt.canWin, w.status, s.status, s.winners?.[0]?.seat, s.winners?.[0]?.score.fans.some((f) => f.name === "天胡")], [false, true, 200, "finished", d, true],
    "T2 換牌前不能胡 → 拿到 p4 p5 p6 → 換完的私人事件 canWin=true，莊家胡、台有「天胡」");
}

// ---------- T3 換牌前能地聽 → 換完不聽 ----------
const TING17 = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "p1", "p2", "p3", "p4", "p5", "s5", "s5", "z1"]; // 打東就聽 p3/p6
{
  await startGame();
  const { d, gives } = setup(TING17, ["p4", "s5", "z1"], ["z5", "z6", "z7"]);
  const pre = structuredClone(st()); delete pre.swap;
  const preTing = [eyeDiscardOptions(pre, d).length > 0, canDeclareTingNow(pre, d)];
  eq([eyeDiscardOptions(st(), d), canDeclareTingNow(st(), d)], [[], false], "T5 換牌中規則函式本身就不給眼牌、地聽");
  now = st().paceUntil! + 1;
  await playRound(gives);
  await swap(d, { action: "decide", again: false });
  const opt = doneHands()[d];
  now = st().paceUntil! + 1;
  const tile = nonFlower(st(), d).find((t) => t.suit === "z")!;
  const r = await call(discard, { playerId: "p" + d, tileId: tile.id, declareEye: true });
  eq([preTing, opt.eyeOptions, r.status, st().tingSeats ?? [], st().eyeSeats ?? []], [[true, true], [], 400, [], []],
    "T3 換牌前打東就聽（能地聽）→ 蓋出 p4 s5 東、拿到中發白 → 換完眼牌選項空（沒有一張打了會聽），宣告眼牌 400，沒有記地聽");
}

// ---------- T4 換牌前不能地聽 → 換完能；眼牌選項換完才送、只送本人 ----------
{
  await startGame();
  const pre17 = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "p1", "p2", "p3", "s5", "z1", "z2", "z3", "z5"];
  const { d, gives } = setup(pre17, ["z2", "z3", "z5"], ["p4", "p5", "s5"]);
  const pre = structuredClone(st()); delete pre.swap;
  const preTing = [eyeDiscardOptions(pre, d).length > 0, canDeclareTingNow(pre, d)];
  const mark = sent.length;
  now = st().paceUntil! + 1;
  await playRound(gives);
  const beforeDone = sent.slice(mark).filter((e) => e.event === "mj_swap_hand").some((e) => ((e.payload as { eyeOptions?: number[] }).eyeOptions ?? []).length > 0);
  await swap(d, { action: "decide", again: false });
  const all = doneHands();
  const east = nonFlower(st(), d).find((t) => t.suit === "z" && t.rank === 1)!;
  const pubLeak = sent.slice(mark).some((e) => e.channel === PUB && /eyeOptions|canWin/.test(JSON.stringify(e.payload)));
  eq([preTing, beforeDone, all[d].eyeOptions, all[d].eyeWithTing, all.filter((_, k) => k !== d).map((x) => [x.eyeOptions, x.eyeWithTing, x.canWin]), pubLeak],
    [[false, true], false, [east.id], true, [[[], false, false], [[], false, false], [[], false, false]], false],
    "T4 換牌前不能地聽 → 拿到 p4 p5 s5 → 換完那一刻莊家私人收到眼牌選項［東］＋可地聽；換牌中沒送過、別家是空的、公開頻道沒有");
  now = st().paceUntil! + 1;
  const r = await call(discard, { playerId: "p" + d, tileId: east.id, declareEye: true });
  eq([r.status, st().tingSeats, st().eyeSeats], [200, [d], [d]], "T4 莊家打東宣告眼牌：記成地聽（MIGI）＋眼牌");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
