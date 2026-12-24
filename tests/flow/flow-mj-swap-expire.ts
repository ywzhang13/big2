// 換牌過期改由讀狀態也能結算（老柯 2026-12-24，正式站 1403 房的追蹤）：四家畫面都沒送「時間到」，牌局也不能停在原地
//   X1 期限還沒到：本人讀狀態、觀戰者讀狀態都不寫任何東西（版本、寫入次數、廣播都不變）
//   X2 第一輪：選牌、每一次拿牌、莊家決定（要換）都只靠讀狀態在期限後往下走；第二輪選牌、拿牌靠觀戰者讀狀態走完；換完張數正確、整副 144 張
//   X3 下一局：莊家決定超時（＝不換）也靠讀狀態結算；過期很久時一次讀狀態一路補完
//   X4 同一個到期由讀狀態結算和由「時間到」結算：狀態和廣播逐欄相同（同一組亂數）
//   X5 同一個到期同時被本人讀狀態、觀戰者讀狀態、「時間到」觸發：只寫一次，不會重複補牌或多拿牌（選牌、拿牌各測一次）
//   X6 沒登入、別人的座位讀狀態：照舊 403，不會觸發結算
import { POST as start } from "../support/mj-start-all";
import { POST as nextGame } from "../../app/api/mahjong/next-game/route";
import { POST as swapRoute } from "../../app/api/mahjong/swap/route";
import { GET as stateRoute } from "../../app/api/mahjong/state/route";
import { GET as viewRoute } from "../../app/api/mahjong/spectate/view/route";
import { rooms, stats } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { asSeat, tokens } from "../support/stub-auth";
import { clock, db } from "../support/stub-spectate-store";
import { fixCrypto } from "../support/fixed-crypto";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../../lib/mahjong/clientCaps";
import { paceClock } from "../../lib/mahjong/pace";
import { seatRng } from "../../lib/mahjong/gameLogic";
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
/** 本人讀狀態（真的 state 路由）；auth＝用誰的身分（預設座位本人） */
async function readState(seat: number, auth: Record<string, string> = asSeat({ playerId: "p" + seat })) {
  const r = await stateRoute(new Request(`http://x/api/mahjong/state?roomId=R&playerId=p${seat}`, { headers: auth }));
  return r.status;
}
/** 觀戰者看 p0 視角（真的 spectate/view 路由）；觀戰限流每秒 10 次，每次往後推 1 秒 */
async function spectate() {
  clock.now += 1000;
  const r = await viewRoute(new Request("http://x/api/mahjong/spectate/view?roomId=R&target=p0", { headers: { authorization: "Bearer spec" } }));
  return r.status;
}
const st = () => rooms.R.game_state as MahjongGameState;
const nonFlower = (s: MahjongGameState, seat: number) => s.players[seat].hand.filter((t) => t.suit !== "f");
function lobby(settings: Partial<RoomSettings>) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 2, basePoints: 100, fanPoints: 20, ...settings } } as unknown as MahjongGameState };
  sent.length = 0;
}
function tileCount(s: MahjongGameState): [number, number] {
  const all = [...s.players.flatMap((p) => [...p.hand, ...p.flowers]), ...s.wall, ...(s.swap?.piles.flat().filter((t): t is Tile => !!t) ?? [])];
  return [all.length, new Set(all.map((t) => t.id)).size];
}
const full = (s: MahjongGameState, seat: number) => (seat === s.dealerSeat ? 17 : 16);
const handSizes = (s: MahjongGameState) => s.players.map((p) => nonFlower(s, p.seat).length);
const swapEvents = (from: number) => sent.slice(from).filter((e) => e.event === "mj_swap" || e.event === "mj_swap_hand").length;
/** 拿牌進度：這一輪四家各拿了幾張 */
const takenCounts = (s: MahjongGameState) => s.swap!.received.map((r) => r.length);

/** 這一局直接當作打完（p0 胡），四家按下一局（同 flow-mj-swap W5） */
async function newHand() {
  const s = st();
  s.status = "finished"; rooms.R.status = "finished";
  s.winners = [{ seat: 0, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s.winner = s.winners![0];
  s.nextGameReady = [];
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
}

// 觀戰者：已同意看 p0
tokens.spec = { id: "uid-spec-expire", displayName: "觀戰", pictureUrl: null, isGuest: false };
await (await db()).query("insert into mj_spectate values ('R', 'uid-spec-expire', 'p0', gen_random_uuid(), 'approved', '觀戰', null, $1, $1)", [new Date(clock.now).toISOString()]);

lobby({ americanMahjong: true });
await call(start, { playerId: "p0" });
eq([st().swap?.round, st().swap?.phase], [1, "pick"], "開局：美國麻將進入第一輪選牌");

// ---------- X1 期限還沒到：讀狀態不寫 ----------
{
  now = st().paceUntil! + 1;
  const v0 = st().stateVersion, w0 = stats.writes, m = sent.length;
  const codes = [await readState(0), await readState(3), await spectate()];
  now = st().swap!.deadline - 1; // 差 1 毫秒到期
  codes.push(await readState(1), await spectate());
  eq([codes, st().stateVersion === v0, stats.writes - w0, sent.length - m, st().swap?.phase], [[200, 200, 200, 200, 200], true, 0, 0, "pick"],
    "X1 期限還沒到（含差 1 毫秒）：本人、觀戰者讀狀態都 200，版本、寫入次數、廣播都不變，還在選牌");
}

// ---------- X6 沒權限的讀取不觸發 ----------
{
  now = st().swap!.deadline; // 已經到期
  const v0 = st().stateVersion;
  const codes = [await readState(1, {}), await readState(1, asSeat({ playerId: "p2" }))];
  eq([codes, st().stateVersion === v0, st().swap?.phase], [[401, 403], true, "pick"], "X6 沒登入、用別人的身分讀 p1：401／403，不會觸發結算，還在選牌");
}

// ---------- X2 第一輪全部靠讀狀態、第二輪靠觀戰者讀狀態 ----------
{
  const m = sent.length;
  const r = await readState(2);
  const a = st();
  eq([r, a.swap?.phase, a.swap?.piles.map((p) => p.length), a.swap?.deadline, swapEvents(m) > 0], [200, "take", [3, 3, 3, 3], now + 10_000, true],
    "X2 第一輪選牌到期、四家都沒送時間到：本人讀狀態就隨機補 3 張、進入拿牌（期限 10 秒），並廣播 mj_swap");
  // 拿牌：每次到期只讀一次狀態，每次剛好多拿 1 張，直到莊家決定
  let steps = 0, okEach = true;
  while (st().swap?.phase === "take" && steps < 20) {
    const before = takenCounts(st()).reduce((x, y) => x + y, 0);
    now = st().swap!.deadline;
    await readState(steps % 4);
    const s = st();
    const after = s.swap?.phase === "take" ? takenCounts(s).reduce((x, y) => x + y, 0) : 12;
    if (after <= before) okEach = false;
    steps++;
  }
  const d = st();
  eq([okEach, d.swap?.round, d.swap?.phase, d.swap?.received.map((x) => x.length), handSizes(d), tileCount(d)],
    [true, 1, "decide", [3, 3, 3, 3], d.players.map((p) => full(d, p.seat)), [144, 144]],
    `X2 第一輪拿牌：每次到期讀一次狀態就往下走（共 ${steps} 次），四家各拿 3 張、進入莊家決定，張數正確、整副 144 張`);
  await swap(d.dealerSeat, { action: "decide", again: true });
  eq([st().swap?.round, st().swap?.phase], [2, "pick"], "X2 莊家按換：進入第二輪選牌");
  now = st().swap!.deadline;
  const sp = await spectate();
  eq([sp, st().swap?.phase, st().swap?.piles.map((p) => p.length)], [200, "take", [3, 3, 3, 3]], "X2 第二輪選牌到期：觀戰者讀狀態就隨機補、進入拿牌");
  steps = 0;
  while (st().swap && steps < 20) { now = st().swap!.deadline; await spectate(); steps++; }
  const e = st();
  eq([e.swap ?? null, e.swapDone?.rounds, handSizes(e), tileCount(e)], [null, 2, e.players.map((p) => full(e, p.seat)), [144, 144]],
    `X2 第二輪拿牌：每次到期觀戰者讀一次狀態就往下走（共 ${steps} 次），換完兩輪、沒有 swap，張數正確、整副 144 張`);
}

// ---------- X3 下一局：莊家決定超時，過期很久一次補完 ----------
{
  now = st().paceUntil! + 1;
  await newHand();
  eq([st().swap?.round, st().swap?.phase], [1, "pick"], "X3 下一局：進入第一輪選牌");
  now = st().swap!.deadline + 10 * 60_000; // 四家畫面都停住很久
  const w0 = stats.writes;
  await readState(0);
  const s = st();
  eq([s.swap ?? null, s.swapDone?.rounds, handSizes(s), tileCount(s), stats.writes - w0], [null, 1, s.players.map((p) => full(s, p.seat)), [144, 144], 1],
    "X3 過期很久：一次讀狀態一路補完選牌、拿牌，莊家決定超時＝不換，只換一輪；只寫一次");
}

// ---------- X4 讀狀態結算和時間到結算：完全相同 ----------
{
  now = st().paceUntil! + 1;
  await newHand();
  await swap(0, { action: "pick", tileIds: nonFlower(st(), 0).slice(-3).map((t) => t.id) });
  now = st().swap!.deadline;
  const base = JSON.parse(JSON.stringify(st()));
  const seed = () => { let x = 12345; return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); };
  const run = async (how: () => Promise<unknown>) => {
    rooms.R.game_state = JSON.parse(JSON.stringify(base));
    const m = sent.length;
    const restore = fixCrypto(seed());
    const realNow = Date.now;
    Date.now = () => now; // 回放紀錄存檔時用 Date.now（四捨五入到 0.1 秒）：固定住，三條路才不會因為跑得快慢差一格（電腦很忙時觀戰那條較慢）
    try { await how(); } finally { Date.now = realNow; restore(); }
    return { state: JSON.parse(JSON.stringify(st())), events: JSON.parse(JSON.stringify(sent.slice(m))) };
  };
  const byRead = await run(() => readState(2));
  const byTimeout = await run(() => swap(2, { action: "timeout" }));
  const bySpec = await run(() => spectate());
  eq([byRead.state.swap?.phase, byRead.events.length > 0, JSON.stringify(byRead.state) === JSON.stringify(byTimeout.state), JSON.stringify(byRead.events) === JSON.stringify(byTimeout.events),
    JSON.stringify(bySpec.state) === JSON.stringify(byTimeout.state), JSON.stringify(bySpec.events) === JSON.stringify(byTimeout.events)],
    ["take", true, true, true, true, true],
    "X4 同一個選牌到期、同一組亂數：本人讀狀態、觀戰者讀狀態結算的狀態和廣播，和送「時間到」逐欄相同");
}

// ---------- X5 同時觸發只處理一次 ----------
{
  now = st().paceUntil! + 1;
  await newHand();
  const picked0 = nonFlower(st(), 0).slice(-3).map((t) => t.id);
  await swap(0, { action: "pick", tileIds: picked0 });
  now = st().swap!.deadline;
  const w0 = stats.writes, m = sent.length;
  const codes = await Promise.all([readState(1), readState(2), spectate(), swap(3, { action: "timeout" }).then((r) => r.status), readState(3)]);
  const a = st();
  const pubSwap = sent.slice(m).filter((e) => e.event === "mj_swap" && e.channel === "mj-T").length;
  eq([codes, stats.writes - w0, a.swap?.phase, a.swap?.piles.map((p) => p.length), a.swap?.piles[0].map((t) => t!.id), handSizes(a).map((n, k) => n + a.swap!.piles[k].length), tileCount(a), pubSwap],
    [[200, 200, 200, 200, 200], 1, "take", [3, 3, 3, 3], picked0, a.players.map((p) => full(a, p.seat)), [144, 144], 1],
    "X5 選牌到期同時有 3 個本人讀狀態、1 個觀戰、1 個時間到：只寫一次、只廣播一次；每家剛好蓋 3 張，自己選好的不被換掉，整副 144 張");
  // 拿牌到期：同時觸發只多拿 1 張
  const first = a.swap!.takeOrder[0];
  now = a.swap!.deadline;
  const w1 = stats.writes;
  await Promise.all([readState(0), readState(1), spectate(), swap(2, { action: "timeout" }), readState(3)]);
  const b = st();
  eq([stats.writes - w1, b.swap?.phase, takenCounts(b), b.swap?.lastTake?.auto, b.swap?.lastTake?.taker, tileCount(b)],
    [1, "take", [0, 1, 2, 3].map((k) => (k === first ? 1 : 0)), true, first, [144, 144]],
    "X5 拿牌到期同時被 5 個請求觸發：只寫一次，輪到的人只多拿 1 張（隨機拿），整副 144 張");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
