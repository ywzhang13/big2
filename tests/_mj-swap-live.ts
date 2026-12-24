// 美國麻將換三張接真牌局（決策 334 第二批，玩家本人視角）：伺服器真的路由（開局、換牌、出牌）送出的事件，照收到的順序餵給
// useMahjong 用的同一組函式（components/mahjong/opening/swapLive.ts reduceSwapPublic／reduceSwapHand），看牌桌狀態。
//   ① 第一輪：依序進入選牌 → 輪流拿牌（莊家、下家、對家；最後一家伺服器直接給）→ 莊家決定；手牌一路和伺服器一致
//   ② 莊家選換 → 第二輪走完；莊家選不換、決定超時 → 直接換完
//   ③ 選牌超時、拿牌超時由伺服器補選：手牌和伺服器一致
//   ④ 換牌中出牌被擋（前端擋＋伺服器 409）；換完、最後一家動畫播完莊家可以出（伺服器 200）；換完的開局選項照伺服器給
//   ⑤ 別家補兩輪花、自己沒有：開局事件的 paceUntil 對準後，動畫結束時間＝paceUntil
//   ⑥ 沒開美國麻將的房：沒有任何換牌事件、牌桌狀態不變；接法（原始碼）
// 執行：node --import ./tests/support/register.mjs tests/_mj-swap-live.ts
import { readFileSync } from "node:fs";
import { POST as start } from "./support/mj-start-all";
import { POST as nextGame } from "../app/api/mahjong/next-game/route";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../lib/mahjong/clientCaps"; // 照新前端 api() 帶能力標頭（美國麻將房開始／下一局沒帶會 409）
import { POST as discard } from "../app/api/mahjong/discard/route";
import { POST as swapRoute } from "../app/api/mahjong/swap/route";
import { rooms } from "./support/stub-db";
import { sent } from "./support/stub-broadcast";
import { asSeat } from "./support/stub-auth";
import { paceClock } from "../lib/mahjong/pace";
import { dealTiles, initGame, seatRng } from "../lib/mahjong/gameLogic";
import { SWAP_DECIDE_MS } from "../lib/mahjong/swap";
import { openingPaceMs, openingDealOf } from "../lib/mahjong/opening";
import { privateChannelName } from "../lib/account/access";
import { safeHand } from "../lib/mahjong/handOrder";
import { canDiscardNow } from "../lib/realtime/stateSync";
import type { MahjongGameState, RoomSettings } from "../lib/mahjong/gameState";
import type { Tile } from "../lib/mahjong/tiles";
import { polledDrawnTileId, reduceSwapHand, reduceSwapPublic, swapCounts, swapDonePlayers, swapTakeable, swapTurn, swapUi, SWAP_LAST_FX_MS, type SwapClientFields, type SwapHandMsg, type SwapPublicMsg } from "../components/mahjong/opening/swapLive";
import { OpeningSession, isDealRecord, openingActive } from "../components/mahjong/opening/realDeal";
import { swapBlocking } from "../hooks/useMahjong";
import { swapTakesBetween } from "../components/mahjong/opening/MjSwapLive";
import { toPlayerGameState } from "../lib/mahjong/db";

const results: string[] = [];
const ok = (c: boolean, msg: string, detail?: unknown) => results.push(`${c ? "✅" : "❌"} ${msg}${c || detail === undefined ? "" : `\n   ${JSON.stringify(detail)}`}`);
const T0 = Date.parse("2026-12-24T12:00:00Z");
let now = T0;
paceClock.now = () => now;
paceClock.sleep = async (ms: number) => { now += ms; };
seatRng.next = () => 0.999999; // 不打亂座位：座位 i＝p{i}
const C = 80_000; // 前端 performance.now 和伺服器時鐘的差（兩邊時鐘不同，只靠 deadline − serverNow 換算）
const perf = () => C + (now - T0);

async function call(fn: (r: Request) => Promise<Response>, body: object) {
  const r = await fn(new Request("http://x", { method: "POST", headers: { ...asSeat({ roomId: "R", ...body }), [MJ_CLIENT_HEADER]: MJ_CLIENT_CAPS }, body: JSON.stringify({ roomId: "R", ...body }) }));
  return { status: r.status, body: await r.json() };
}
const swap = (seat: number, body: object) => call(swapRoute, { playerId: "p" + seat, ...body });
const st = () => rooms.R.game_state as MahjongGameState;
const nonFlower = (s: MahjongGameState, seat: number) => s.players[seat].hand.filter((t) => t.suit !== "f");
const ids = (ts: Tile[]) => ts.map((t) => t.id).join(",");
const PUB = "mj-T";

function lobby(settings: Partial<RoomSettings> = {}) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, americanMahjong: true, ...settings } } as unknown as MahjongGameState };
  sent.length = 0;
}

/** 一位玩家的牌桌（只有換牌相關欄位）：照收到順序套用公開 mj_swap、本人 mj_swap_hand；trace 記每一段（輪-階段-輪到誰） */
class Client {
  s: SwapClientFields & { status: string };
  read = 0;
  trace: string[] = [];
  constructor(public seat: number) {
    const g = st();
    const raw = nonFlower(g, seat);
    this.s = { status: "playing", myHand: safeHand(raw), drawnTileId: raw.length === 17 ? raw[16].id : null, eyeOptions: [], eyeWithTing: false, availableActions: [], swap: null, swapReadyAt: 0 };
    this.read = sent.length;
  }
  pump() {
    const ch = privateChannelName("T", "p" + this.seat);
    for (; this.read < sent.length; this.read++) {
      const e = sent[this.read];
      if (e.channel === PUB && e.event === "mj_swap") this.s = reduceSwapPublic(this.s, e.payload as SwapPublicMsg, perf());
      else if (e.channel === ch && e.event === "mj_swap_hand") this.s = reduceSwapHand(this.s, e.payload as unknown as SwapHandMsg);
      else continue;
      const w = this.s.swap;
      const tag = w ? `${w.round}-${w.phase}${w.phase === "take" ? `-${w.takerSeat}` : ""}` : "done";
      if (this.trace[this.trace.length - 1] !== tag) this.trace.push(tag);
    }
    return this;
  }
  /** 手牌和伺服器一致（換牌中：蓋出的不在、拿到的在；排好） */
  handOk() { return ids(this.s.myHand) === ids(safeHand(nonFlower(st(), this.seat))); }
  canDiscard(at = perf()) {
    const g = st();
    return canDiscardNow({ currentTurn: g.dealerSeat, mySeat: this.seat, hasDrawn: true, myHand: this.s.myHand, status: "playing", pendingAddKong: null, pendingFlowerRob: null, slowDraw: null, flowerAnimating: false })
      && !swapBlocking(this.s, at);
  }
}
const clients = () => [0, 1, 2, 3].map((k) => new Client(k));
const pumpAll = (cs: Client[]) => cs.forEach((c) => c.pump());

/** 開局、跳過開局動畫；回傳四家牌桌 */
async function begin(next = false): Promise<Client[]> {
  if (!next) { lobby(); await call(start, { playerId: "p0" }); }
  else {
    const s = st();
    s.status = "finished"; rooms.R.status = "finished";
    s.winners = [{ seat: s.dealerSeat, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s.winner = s.winners![0];
    s.nextGameReady = [];
    for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  }
  const cs = clients();
  // 開局那一批的 mj_swap（pick）在 mj_game_start 後面：從開局那一批開始讀
  const startAt = [...sent].map((e) => e.event).lastIndexOf("mj_game_start");
  cs.forEach((c) => { c.read = startAt; });
  pumpAll(cs);
  now = st().paceUntil! + 1;
  return cs;
}
/** 一家照畫面操作拿牌：從畫面上能點的位置（swapTakeable）依序拿，每次都先確認畫面說輪到自己 */
async function takeTurn(c: Client): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (swapTurn(c.s.swap ?? null, c.seat, perf()) !== "take") return false;
    const [from, slot] = swapTakeable(c.s.swap!, c.seat)[0];
    const r = await swap(c.seat, { action: "take", fromSeat: from, index: slot });
    if (r.status !== 200) return false;
    c.pump();
  }
  return true;
}
/** 一輪：四家照畫面選 3 張按換牌，再照順序拿牌（最後一家不用操作） */
async function playRound(cs: Client[]): Promise<boolean> {
  let good = true;
  for (const c of cs) {
    good &&= swapTurn(c.s.swap ?? null, c.seat, perf()) === "pick";
    await swap(c.seat, { action: "pick", tileIds: c.s.myHand.slice(0, 3).map((t) => t.id) });
    pumpAll(cs);
  }
  for (const seat of cs[0].s.swap!.takeOrder.slice(0, 3)) { good &&= await takeTurn(cs[seat]); pumpAll(cs); }
  return good;
}
const doneHand = (seat: number) => [...sent].reverse().find((e) => e.channel === privateChannelName("T", "p" + seat) && e.event === "mj_swap_hand")?.payload as unknown as SwapHandMsg;

// ---- ① 第一輪
{
  const cs = await begin();
  const d = st().dealerSeat, order = st().swap!.takeOrder;
  ok(cs.every((c) => c.s.swap?.phase === "pick" && c.s.swap.round === 1 && swapTurn(c.s.swap, c.seat, perf()) === "pick"), "①-1 開局動畫播完：四家都進入選牌（輪到自己選）");
  const picksDeadline = cs[0].s.swap!.deadline;
  ok(picksDeadline === perf() - 1 + 20_000, "①-2 選牌倒數＝伺服器 20 秒（deadline − serverNow 換算，不用手機時鐘）", [picksDeadline, perf()]);
  // 選牌：按換牌後自己的 3 張蓋出、手牌少 3 張
  const c0 = cs[0];
  const gave = c0.s.myHand.slice(0, 3).map((t) => t.id);
  await swap(0, { action: "pick", tileIds: gave });
  pumpAll(cs);
  ok(ids(c0.s.swapMine!.myPile) === ids(gave.map((id) => nonFlower(st(), 0).find((t) => t.id === id) ?? st().swap!.piles[0].find((t) => t?.id === id)!)) &&
    c0.handOk() && swapTurn(c0.s.swap!, 0, perf()) === null && cs[1].s.swap!.picked[0] && swapTurn(cs[1].s.swap!, 1, perf()) === "pick",
    "①-3 自己按換牌：蓋出的 3 張離開手牌、不能再選；別家畫面看到這家已經選好、自己還要選");
  for (const k of [1, 2, 3]) { await swap(k, { action: "pick", tileIds: cs[k].s.myHand.slice(0, 3).map((t) => t.id) }); pumpAll(cs); }
  ok(cs.every((c) => c.s.swap?.phase === "take" && c.s.swap.takerSeat === d) && swapTurn(cs[d].s.swap!, d, perf()) === "take" && swapTurn(cs[(d + 1) % 4].s.swap!, (d + 1) % 4, perf()) === null,
    "①-4 四家選好 → 拿牌，從莊家開始；只有輪到的人有拿牌操作");
  for (const seat of order.slice(0, 3)) { await takeTurn(cs[seat]); pumpAll(cs); }
  const want = [`1-pick`, `1-take-${order[0]}`, `1-take-${order[1]}`, `1-take-${order[2]}`, `1-decide`];
  ok(cs.every((c) => c.trace.join(">") === want.join(">")), `①-5 四家畫面依序：${want.join(" → ")}（最後一家伺服器直接給，不用操作）`, cs.map((c) => c.trace));
  ok(cs.every((c) => c.handOk()) && cs.every((c) => c.s.myHand.length === (c.seat === d ? 17 : 16)) && cs.every((c) => c.s.swapMine!.received.length === 3),
    "①-6 第一輪換完：四家手牌和伺服器一致（莊家 17、其他 16），各拿到 3 張");
  const sw = cs[d].s.swap!;
  ok(sw.deciderSeat === d && swapTurn(sw, d, perf()) === null && swapTurn(sw, d, sw.readyAt) === "decide" && sw.readyAt === perf() + SWAP_LAST_FX_MS && sw.deadline === sw.readyAt + SWAP_DECIDE_MS &&
    cs.filter((c) => c.seat !== d).every((c) => swapTurn(c.s.swap!, c.seat, sw.readyAt) === null),
    "①-7 莊家決定：最後一家拿牌動畫（3.6 秒）播完才出現換／不換、倒數 10 秒；其他三家只看到等待");
  // ② 莊家選不換 → 直接換完
  now += SWAP_LAST_FX_MS;
  await swap(d, { action: "decide", again: false });
  pumpAll(cs);
  const s = st();
  ok(cs.every((c) => c.trace[c.trace.length - 1] === "done" && c.s.swap === null) && cs.every((c) => c.handOk()) && cs[d].s.drawnTileId === s.drawnTileId,
    "②-1 莊家選不換 → 直接換完：四家手牌和伺服器一致、莊家摸牌格是伺服器指定的那張");
  // ④ 換完：莊家直接出牌
  const dh = doneHand(d);
  ok(JSON.stringify([cs[d].s.eyeOptions, cs[d].s.eyeWithTing]) === JSON.stringify([dh.eyeOptions, dh.eyeWithTing]) &&
    cs[d].s.availableActions.length === (dh.canWin ? 1 : 0) + (dh.kongOptions?.length ?? 0) + (dh.addKongOptions?.length ?? 0),
    "④-1 換完的開局選項（眼牌／地聽時機、天胡、暗槓）照伺服器給");
  ok(cs[d].canDiscard(), "④-2 換完（不換那一刻動畫已播完）莊家可以出牌");
  const r = await call(discard, { playerId: "p" + d, tileId: cs[d].s.drawnTileId! });
  ok(r.status === 200, "④-3 換完莊家出牌：伺服器 200（直接出，不出現開打）", r);
}

// ---- ② 莊家選換 → 第二輪；決定超時 → 直接結束
{
  const cs = await begin(true);
  const d = st().dealerSeat;
  await playRound(cs);
  // ④ 換牌中出牌被擋
  const blockedUI = cs.every((c) => !c.canDiscard());
  const r409 = await call(discard, { playerId: "p" + d, tileId: cs[d].s.myHand[0].id });
  ok(blockedUI && r409.status === 409, "④-4 換牌中：牌桌不給出牌（needsDiscard 擋），硬送也被伺服器 409", r409);
  // 莊家在動畫播完前就按換（伺服器照動畫播完算）
  await swap(d, { action: "decide", again: true });
  pumpAll(cs);
  const r2 = cs[0].s.swap!;
  ok(r2.round === 2 && r2.phase === "pick" && cs.every((c) => swapTurn(c.s.swap!, c.seat, perf()) === "pick") && cs.every((c) => c.s.swapMine!.received.length === 0),
    "②-2 莊家選換 → 第二輪選牌，四家都要選；上一輪拿到的牌清空");
  now = st().swap!.startAt + 1;
  await playRound(cs);
  const order = st().swapDone ? st().players.map((_, k) => (d + k) % 4) : [];
  const want = ["2-pick", ...order.slice(0, 3).map((x) => `2-take-${x}`), "done"];
  ok(cs.every((c) => c.trace.slice(-want.length).join(">") === want.join(">")), `②-3 第二輪走完：${want.join(" → ")}（不再問莊家）`, cs.map((c) => c.trace));
  ok(cs.every((c) => c.handOk()) && st().swapDone?.rounds === 2, "②-4 第二輪換完：四家手牌和伺服器一致");
  ok(!cs[d].canDiscard() && cs[d].s.swapReadyAt === perf() + SWAP_LAST_FX_MS && cs[d].canDiscard(perf() + SWAP_LAST_FX_MS),
    "④-5 第二輪最後一家自動拿 3 張：動畫（3.6 秒）播完前莊家不能出、播完可以（和伺服器 paceUntil 一樣）");
  now = st().paceUntil! + 1;
  const ok2 = await call(discard, { playerId: "p" + d, tileId: cs[d].s.drawnTileId! });
  ok(ok2.status === 200, "④-6 第二輪換完莊家出牌：伺服器 200", ok2);
}
{
  const cs = await begin(true);
  const d = st().dealerSeat;
  await playRound(cs);
  now = st().swap!.deadline; // 莊家 10 秒沒按
  await swap((d + 1) % 4, { action: "timeout" });
  pumpAll(cs);
  ok(cs.every((c) => c.trace.join(">").endsWith("1-decide>done")) && cs.every((c) => c.handOk()) && st().swapDone?.rounds === 1,
    "②-5 莊家決定 10 秒到（別家倒數到 0 送 timeout）＝不換：直接換完，手牌和伺服器一致");
}

// ---- ③ 選牌超時、拿牌超時：伺服器補選，畫面跟著更新
{
  const cs = await begin(true);
  // 只有一家選，其他三家不動 → 選牌期限到
  await swap(1, { action: "pick", tileIds: cs[1].s.myHand.slice(0, 3).map((t) => t.id) });
  pumpAll(cs);
  now = st().swap!.deadline;
  await swap(1, { action: "timeout" });
  pumpAll(cs);
  ok(cs.every((c) => c.s.swap?.phase === "take" && c.handOk() && c.s.swapMine!.myPile.length === 3 && c.s.myHand.length === (c.seat === st().dealerSeat ? 14 : 13)),
    "③-1 選牌超時：伺服器替沒選的三家隨機蓋 3 張 → 四家畫面手牌（少 3 張）和伺服器一致、進入拿牌");
  // 拿牌超時：輪到的人都不動，一路超時
  for (let i = 0; i < 9 && st().swap?.phase === "take"; i++) {
    now = st().swap!.deadline;
    await swap(2, { action: "timeout" });
    pumpAll(cs);
  }
  const lt = cs[0].s.swap?.lastTake;
  ok(cs.every((c) => c.s.swap?.phase === "decide" && c.handOk() && c.s.swapMine!.received.length === 3) && !!lt,
    "③-2 拿牌超時：伺服器替輪到的人隨機拿 → 四家畫面手牌和伺服器一致、各拿到 3 張，進莊家決定");
  now = st().swap!.deadline;
  await swap(3, { action: "timeout" });
  pumpAll(cs);
  ok(cs.every((c) => c.s.swap === null && c.handOk()), "③-3 一路超時到換完：四家手牌和伺服器一致");
}

// ---- ⑤ 別家補兩輪、自己沒補：開局事件的 paceUntil 對準
{
  let found = 0, bad = 0;
  for (let g = 0; g < 400 && found < 20; g++) {
    const s0 = initGame(["a", "b", "c", "d"].map((name, i) => ({ id: `q${i}`, name })));
    s0.dealerSeat = g % 4;
    const s = dealTiles(s0);
    const rounds = (s.deal ?? []).map((x) => x.flowerRounds.length);
    const me = rounds.findIndex((r, k) => r === 0 && rounds.some((o, j) => j !== k && o >= 2));
    if (me < 0) continue;
    found++;
    const pace = openingPaceMs(s);
    const raw = nonFlower(s, me);
    const ses = new OpeningSession();
    ses.onGameStart({ dealerSeat: s.dealerSeat, mySeat: me, dice: s.dice, ruleOn: false, flowers: s.players.map((p) => p.flowers), at: C, leftMs: pace });
    const deal = openingDealOf(s, me);
    const op = isDealRecord(deal) ? ses.onDeal({ deal, hand: safeHand(raw), drawnTileId: raw.length === 17 ? raw[16].id : null, flowers: s.players[me].flowers, at: C + 40 }) : null;
    if (!op || op.origin + op.total !== C + pace || op.until !== C + pace || !op.calibrated || !openingActive(op, C + pace - 1) || openingActive(op, C + pace)) bad++;
  }
  ok(found >= 10 && bad === 0, `⑤ 別家補兩輪、自己沒補（${found} 局）：mj_game_start 的 paceUntil − serverNow 直接對準，動畫結束＝莊家能打的時間＝paceUntil（不用再讀 state）`);
}

// ---- ⑥ 沒開美國麻將：沒有換牌
{
  lobby({ americanMahjong: false });
  await call(start, { playerId: "p0" });
  const cs = clients();
  cs.forEach((c) => { c.read = 0; });
  pumpAll(cs);
  const d = st().dealerSeat;
  ok(!sent.some((e) => e.event === "mj_swap" || e.event === "mj_swap_hand") && cs.every((c) => c.s.swap === null && c.trace.length === 0) && cs[d].canDiscard(),
    "⑥-1 沒開美國麻將的房：沒有任何換牌事件，牌桌狀態不變，莊家照常能打");
  const hook = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
  ok(/onHeld\(channel, "mj_swap", \(\{ payload, at \}\) => \{[\s\S]{0,120}reduceSwapPublic\(prev, payload as SwapPublicMsg, at\)/.test(hook) &&
    /onHeld\(ch, "mj_swap_hand"[\s\S]{0,300}reduceSwapHand\(prev, m\)/.test(hook), "⑥-2 牌桌接上 mj_swap（公開）、mj_swap_hand（本人）兩個事件，都走排隊（開局動畫播完才進換牌）");
  ok(/const needsDiscard = canDiscardNow\(state\) && !openingActive\(state\.opening, performance\.now\(\)\) && !swapBlocking\(state, performance\.now\(\)\);/.test(hook) &&
    /if \(swapBlocking\(stateRef\.current, performance\.now\(\)\)\) return;/.test(hook), "⑥-3 打牌按鈕和送出打牌都擋換牌中");
  ok(/\.\.\.\(msg\.paceUntil && msg\.serverNow \? \{ leftMs: msg\.paceUntil - msg\.serverNow \} : \{\}\)/.test(hook) && /if \(!rid \|\| op\.calibrated\) return;/.test(hook),
    "⑥-4 開局事件帶 paceUntil 就直接對準，不再另外讀 state（舊伺服器沒帶才讀）");
  ok(/id = setTimeout\(fire, Math\.max\(0, sw\.deadline - performance\.now\(\)\) \+ 150\);/.test(hook), "⑥-5 倒數到 0 送 timeout（沒動靜每 2 秒再送）");
}

// ---- ⑦ 畫面：一局換兩輪，每一步四家牌桌顯示的東西、別家張數、拿牌動畫來源都和伺服器一致；換牌中讀狀態莊家第 17 張不跑
{
  const cs = await begin();
  const d = st().dealerSeat;
  let steps = 0, badUi = 0, badCount = 0, badFly = 0, badPoll = 0;
  let midPlayers: { seat: number; tileCount: number }[] = [];
  const seen = new Set<string>();
  const bad: unknown[] = [];
  /** 伺服器現在這一刻每一家該看到什麼 */
  const expectUi = (seat: number, at: number) => {
    const w = st().swap;
    if (!w) return { bar: null, clickable: [] as [number, number][] };
    if (w.phase === "pick") return { bar: w.piles[seat].length === 3 ? "pickWait" : "pick", clickable: [] };
    const ready = cs[seat].s.swap!.readyAt;
    if (at < ready) return { bar: null, clickable: [] };
    if (w.phase === "take") {
      const mine = w.takeOrder[w.takerIdx] === seat;
      const cl = mine ? [0, 1, 2, 3].flatMap((f) => (f === seat || w.takenFrom[seat].includes(f) ? [] : w.piles[f].flatMap((t, j) => (t ? [[f, j] as [number, number]] : [])))) : [];
      return { bar: mine ? "take" : "takeWait", clickable: cl };
    }
    return { bar: seat === st().dealerSeat ? "decide" : "decideWait", clickable: [] };
  };
  const check = (prevSw: (typeof cs)[number]["s"]["swap"][]) => {
    steps++;
    const g = st();
    for (const c of cs) {
      // 這一刻（上一段動畫可能還在播）和上一段動畫播完那一刻各看一次
      for (const at of [perf(), Math.max(perf(), c.s.swap?.readyAt ?? 0)]) {
        const ui = swapUi(c.s.swap ?? null, c.seat, at);
        const want = expectUi(c.seat, at);
        if (JSON.stringify(ui) !== JSON.stringify(want)) { badUi++; bad.push([c.seat, at - perf(), ui, want]); }
        if (ui.bar) seen.add(ui.bar);
      }
      if (c.s.swap && JSON.stringify(swapCounts(c.s.swap, d)) !== JSON.stringify(g.players.map((p) => nonFlower(g, p.seat).length))) badCount++;
      // 換牌中插一次讀狀態：莊家第 17 張仍在手牌裡（摸牌格不分出來）
      const polled = toPlayerGameState(g, "p" + c.seat).myDrawnTileId;
      if (c.s.swap && polledDrawnTileId(c.s, polled) !== null) badPoll++;
    }
    // 換牌中讀狀態拿到的各家張數（蓋出去的不算）：記最後一次，換完要能還原
    if (g.swap) midPlayers = toPlayerGameState(g, "p0").players.map((p) => ({ seat: p.seat, tileCount: p.tileCount }));
    // 拿牌動畫：前後兩份進度比出來的「誰從哪一格拿」＝伺服器實際拿走的位置
    const flies = swapTakesBetween(prevSw[0] ?? null, cs[0].s.swap ?? null);
    const w = st().swap;
    if (w) for (const f of flies) if (w.piles[f.from][f.slot] !== null || !w.takenFrom[f.taker].includes(f.from)) badFly++;
    // 一次拿一張：誰、從哪一家、哪一格都要和伺服器最近一次拿牌一樣
    const lt = w?.lastTake;
    if (w && flies.length === 1 && lt && JSON.stringify(flies[0]) !== JSON.stringify({ taker: lt.taker, from: lt.from, slot: lt.index })) badFly++;
  };
  const step = async (fn: () => Promise<unknown>) => { const prev = cs.map((c) => c.s.swap); await fn(); pumpAll(cs); check(prev); };
  check([]);
  for (let round = 1; round <= 2; round++) {
    for (const c of cs) await step(() => swap(c.seat, { action: "pick", tileIds: c.s.myHand.slice(-3).map((t) => t.id) }));
    if (round === 2) now = Math.max(now, st().swap!.startAt + 1);
    for (const seat of st().swap!.takeOrder.slice(0, 3)) {
      for (let i = 0; i < 3; i++) {
        const c = cs[seat];
        const [from, slot] = swapUi(c.s.swap!, seat, perf()).clickable[0];
        await step(() => swap(seat, { action: "take", fromSeat: from, index: slot }));
      }
    }
    if (round === 1) {
      await step(() => swap(d, { action: "decide", again: true }));
    }
  }
  ok(badUi === 0 && ["pick", "pickWait", "take", "takeWait", "decide", "decideWait"].every((k) => seen.has(k)),
    `⑦-1 一局換兩輪共 ${steps} 步 × 四家（當下、上一段動畫播完各看一次）：牌桌顯示的（選牌、已蓋等待、可點的蓋牌、別人拿牌中、莊家換／不換、等莊家）都和伺服器階段一致`, bad.slice(0, 3));
  ok(badCount === 0, `⑦-2 每一步別家張數＝伺服器實際張數（${steps} 步 × 四家）`);
  ok(badFly === 0, "⑦-3 拿牌動畫：誰拿、從哪一家哪一格飛出＝伺服器實際拿走的位置（最後一家一次拿 3 張也拆得出來）");
  ok(badPoll === 0, "⑦-4 換牌中每一步插一次讀狀態（state 有給莊家 myDrawnTileId）：莊家第 17 張仍在手牌裡、不分到摸牌格");
  ok(polledDrawnTileId({ swap: null, drawnTileId: 5 }, 9) === 9 && polledDrawnTileId({ swap: null, drawnTileId: 5 }, undefined) === 5, "⑦-5 不在換牌中：讀狀態的摸牌格照舊");
  // 第二輪最後一家：換完那一份沒有位置，上一份還在的 3 格都是最後一家拿的
  const g = st();
  ok(cs.every((c) => c.s.swap === null && c.handOk()) && g.swapDone?.rounds === 2, "⑦-6 兩輪換完：四家手牌和伺服器一致");
  const fixed = swapDonePlayers(midPlayers, d, 0);
  ok(midPlayers.some((p) => p.seat !== 0 && p.tileCount < 16) && fixed.every((p) => p.seat === 0 || p.tileCount === nonFlower(g, p.seat).length)
    && /prev\.swap && !next\.swap \? \{ \.\.\.next, players: swapDonePlayers\(next\.players, next\.dealerSeat, next\.mySeat\) \}/.test(readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8")),
    "⑦-7 換牌中讀過狀態（別家張數被蓋成少 3 張）：換完 useMahjong 把別家張數還原成伺服器實際張數", midPlayers);
}

const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
if (fail) process.exit(1);
