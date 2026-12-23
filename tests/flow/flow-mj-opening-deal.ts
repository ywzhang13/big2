// 開局動畫的伺服器部分（決策 334，老柯 2026-12-24）：每局開局把原始發牌私人給本人，開局等待加上動畫長度
//   O1 第一局（真的 start＋四家同意）：每家 mj_deal_hand 的 deal＝自己的原始發牌——order 整理後＝手牌、補花輪數和張數對得上、
//      只含自己的牌；公開的 mj_game_start 沒有任何人的原始發牌
//   O2 下一局（真的 next-game）：同 O1
//   O3 狀態：本人 state 的 myDeal＝自己那份；觀戰 state 的 myDeal＝被看那一家那份；公開 state 沒有；有人打牌後就不給
//   O4 等待時間：paceUntil＝開局時間＋openingPaceMs（擲骰＋抓牌＋補花＋理牌）
//   O5 大量發牌（2000 局真的洗牌）：每一局四家都對得上；補花 0／1／2 輪以上都有遇到；等待時間照規格表
//   O6 打牌中補花不受影響：handleFlowers 不傳回呼時行為和原本一樣
import { POST as start } from "../support/mj-start-all";
import { POST as nextGame } from "../../app/api/mahjong/next-game/route";
import { POST as discard } from "../../app/api/mahjong/discard/route";
import { rooms } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { asSeat } from "../support/stub-auth";
import { paceClock } from "../../lib/mahjong/pace";
import { dealTiles, handleFlowers, initGame, seatRng } from "../../lib/mahjong/gameLogic";
import { openingPaceMs, OPENING_DICE_MS, OPENING_GRAB_MS, OPENING_FLOWER_MS, OPENING_FLOWER_EXTRA_MS, OPENING_SORT_MS } from "../../lib/mahjong/opening";
import { toPlayerGameState, toPublicGameState, toSpectatorGameState } from "../../lib/mahjong/db";
import type { DealRecord, MahjongGameState } from "../../lib/mahjong/gameState";
import type { Tile } from "../../lib/mahjong/tiles";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
let now = Date.parse("2026-12-24T12:00:00Z");
paceClock.now = () => now;
paceClock.sleep = async (ms: number) => { now += ms; };

async function call(fn: (r: Request) => Promise<Response>, body: object) {
  const r = await fn(new Request("http://x", { method: "POST", headers: asSeat({ roomId: "R", ...body }), body: JSON.stringify({ roomId: "R", ...body }) }));
  return { status: r.status, body: await r.json() };
}
const st = () => rooms.R.game_state as MahjongGameState;
const ids = (ts: Tile[]) => ts.map((t) => t.id);
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

/** 一家的原始發牌是否和他開局後的手牌、花對得上；回傳問題清單（空＝對） */
function checkDeal(d: DealRecord | undefined, s: MahjongGameState, seat: number): string[] {
  const p = s.players[seat];
  if (!d) return ["沒有 deal"];
  const bad: string[] = [];
  if (d.order.length !== (seat === s.dealerSeat ? 17 : 16)) bad.push(`order ${d.order.length} 張`);
  const allFlowers = d.flowerRounds.flatMap((r) => r.flowers);
  const allDrawn = d.flowerRounds.flatMap((r) => r.drawn);
  const rebuilt = [...d.order, ...allDrawn].filter((t) => !allFlowers.some((f) => f.id === t.id));
  if (JSON.stringify(sorted(ids(rebuilt))) !== JSON.stringify(sorted(ids(p.hand)))) bad.push("order 拿掉花、加補牌後≠手牌");
  if (JSON.stringify(sorted(ids(allFlowers))) !== JSON.stringify(sorted(ids(p.flowers)))) bad.push("補花的花≠花牌區");
  if (allFlowers.some((t) => t.suit !== "f")) bad.push("補花輪裡有不是花的牌");
  d.flowerRounds.forEach((r, i) => {
    if (r.flowers.length === 0) bad.push(`第 ${i + 1} 輪沒有花`);
    const from = i === 0 ? d.order : d.flowerRounds[i - 1].drawn;
    if (r.flowers.some((f) => !from.some((t) => t.id === f.id))) bad.push(`第 ${i + 1} 輪的花不是來自${i === 0 ? "原始抓牌" : "上一輪補進來的牌"}`);
    if (r.drawn.length > r.flowers.length) bad.push(`第 ${i + 1} 輪補太多`);
  });
  if (d.flowerRounds.length > 0 && d.flowerRounds.at(-1)!.drawn.some((t) => t.suit === "f")) bad.push("最後一輪補進來的還有花");
  if (d.flowerRounds.length === 0 && d.order.some((t) => t.suit === "f")) bad.push("有花卻沒補花輪");
  return bad;
}
/** 這家的 deal 裡出現的牌，是不是全都屬於他自己（原始抓牌＋自己補進來的） */
function onlyOwn(d: DealRecord, s: MahjongGameState, seat: number): boolean {
  const mine = new Set(ids([...s.deal![seat].order, ...s.deal![seat].flowerRounds.flatMap((r) => r.drawn)]));
  return [...d.order, ...d.flowerRounds.flatMap((r) => [...r.flowers, ...r.drawn])].every((t) => mine.has(t.id));
}

/** 開局後檢查四家的私人事件、公開事件、各種 state 輸出 */
function checkOpening(tag: string, startedAt: number) {
  const s = st();
  const dealEvs = sent.filter((e) => e.event === "mj_deal_hand");
  const per = s.players.map((p) => dealEvs.find((e) => e.payload.playerId === p.id)?.payload as { deal?: DealRecord; hand: Tile[] } | undefined);
  eq(per.map((x, seat) => checkDeal(x?.deal, s, seat)), [[], [], [], []], `${tag} 四家 mj_deal_hand 的 deal：order 整理後＝手牌、補花輪數和張數對得上（補花輪數 ${s.deal!.map((d) => d.flowerRounds.length).join("／")}）`);
  eq(per.map((x, seat) => !!x?.deal && onlyOwn(x.deal, s, seat)), [true, true, true, true], `${tag} 每家拿到的 deal 只有自己的牌，沒有別家的牌面`);
  const pubEvs = sent.filter((e) => e.event !== "mj_deal_hand");
  const leak = JSON.stringify(pubEvs.map((e) => e.payload));
  eq([/"deal"|"flowerRounds"|"order"|"myDeal"/.test(leak), pubEvs.map((e) => e.event).includes("mj_game_start")], [false, true], `${tag} 公開事件（mj_game_start 等）沒有任何人的原始發牌`);
  const pub = JSON.stringify(toPublicGameState(s));
  eq(/"deal"|"flowerRounds"|"myDeal"/.test(pub), false, `${tag} 公開 state 沒有原始發牌`);
  eq(s.players.map((p) => JSON.stringify(toPlayerGameState(s, p.id).myDeal) === JSON.stringify(s.deal![p.seat])), [true, true, true, true], `${tag} 本人 state 的 myDeal＝自己那份（重新整理接得上動畫）`);
  eq(s.players.map((p) => { const v = toPlayerGameState(s, p.id).myDeal; return !!v && onlyOwn(v, s, p.seat); }), [true, true, true, true], `${tag} 本人 state 的 myDeal 沒有別家的牌`);
  eq(s.players.map((p) => JSON.stringify(toSpectatorGameState(s, p.id).myDeal) === JSON.stringify(per[p.seat]?.deal)), [true, true, true, true], `${tag} 觀戰 state 的 myDeal＝被看那一家本人拿到的那份`);
  eq(s.paceUntil, startedAt + openingPaceMs(s), `${tag} paceUntil＝開局時間＋開局動畫 ${openingPaceMs(s)} 毫秒`);
}

// ---------- O1 第一局 ----------
seatRng.next = () => 0.999999; // 不打亂座位（座位 i＝p{i}）
rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: true } } as unknown as MahjongGameState };
sent.length = 0;
{
  const t0 = now;
  const r = await call(start, { playerId: "p0" });
  eq([r.status, st().status], [200, "playing"], "O1 第一局開局成功");
  checkOpening("O1 第一局", t0);
}

// ---------- O3 有人打牌後就不給 ----------
{
  const s = st();
  now = (s.paceUntil ?? now) + 1; // 動畫播完
  const dealer = s.players[s.dealerSeat];
  const tile = dealer.hand.find((t) => t.suit !== "f")!;
  const r = await call(discard, { playerId: dealer.id, tileId: tile.id });
  const after = st();
  eq([r.status, after.players.map((p) => toPlayerGameState(after, p.id).myDeal ?? null), toSpectatorGameState(after, "p1").myDeal ?? null], [200, [null, null, null, null], null],
    "O3 莊家打出第一張後：本人、觀戰 state 都不再帶 myDeal");
}

// ---------- O2 下一局 ----------
{
  const s = st();
  s.status = "finished"; rooms.R.status = "finished";
  s.winners = [{ seat: 0, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s.winner = s.winners![0];
  s.nextGameReady = [];
  sent.length = 0;
  const t0 = now;
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k });
  eq(st().status, "playing", "O2 下一局開局成功");
  checkOpening("O2 下一局", t0);
}

// ---------- O4／O5 大量發牌 ----------
{
  const rounds = new Map<number, number>();
  const kinds = new Set<string>();
  let wrong = 0, paceWrong = 0;
  for (let i = 0; i < 2000; i++) {
    const base = initGame([0, 1, 2, 3].map((k) => ({ id: "q" + k, name: "Q" + k })), { totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: i % 2 === 0 });
    base.dealerSeat = i % 4;
    const s = dealTiles(base);
    if (s.status !== "playing") continue; // 開局八仙／七搶一另有測試
    for (let seat = 0; seat < 4; seat++) if (checkDeal(s.deal?.[seat], s, seat).length > 0) wrong++;
    const r = Math.max(...s.deal!.map((d) => d.flowerRounds.length));
    rounds.set(Math.min(r, 3), (rounds.get(Math.min(r, 3)) ?? 0) + 1);
    const [a, b, c] = [...s.dice!].sort((x, y) => x - y);
    const kind = !s.roomSettings?.diceRule ? "none"
      : a === b && b === c ? (a === 1 || a === 4 ? "red_triple" : "triple")
      : [a, b, c].every((x) => x === 1 || x === 4) ? "all_red"
      : b === a + 1 && c === b + 1 ? "straight" : "none";
    kinds.add(kind);
    const want = OPENING_DICE_MS[kind] + OPENING_GRAB_MS + (r === 0 ? 0 : OPENING_FLOWER_MS + (r >= 2 ? OPENING_FLOWER_EXTRA_MS : 0)) + OPENING_SORT_MS;
    if (openingPaceMs(s) !== want) paceWrong++;
  }
  eq(wrong, 0, `O5 2000 局真的洗牌：每一局四家的原始發牌都和手牌、花對得上（最多補花輪數分布 ${JSON.stringify(Object.fromEntries([...rounds].sort()))}，3＝3 輪以上）`);
  eq([rounds.has(0), rounds.has(1), rounds.has(2)], [true, true, true], "O5 沒有花、補一輪、補兩輪以上都有遇到");
  eq(paceWrong, 0, `O4 等待時間照規格表：擲骰（沒中／骰規關 1550、順子全紅 2650、豹子 3150、紅豹子 3450）＋抓牌 1800＋補花（0／900／1500）＋理牌 700；這次遇到的骰型 ${[...kinds].sort().join("、")}`);
  const fixed = (dice: [number, number, number], diceRule: boolean, flowerRounds: number) => openingPaceMs({
    dice, roomSettings: { totalRounds: 1, basePoints: 1, fanPoints: 1, diceRule },
    deal: [{ order: [], flowerRounds: Array(flowerRounds).fill({ flowers: [], drawn: [] }) }, { order: [], flowerRounds: [] }],
  } as unknown as MahjongGameState);
  eq([fixed([2, 5, 6], true, 1), fixed([2, 5, 6], false, 0), fixed([2, 3, 4], true, 1), fixed([5, 5, 5], true, 1), fixed([4, 4, 4], true, 2), fixed([4, 4, 4], true, 5), fixed([4, 4, 4], false, 1)],
    [4950, 4050, 6050, 6550, 7450, 7450, 4950],
    "O4 對照規格 v2 第 5 節的表：最常見 4.95 秒、沒花 4.05、順子 6.05、豹子 6.55、紅豹子補兩輪 7.45（三輪以上不再加）、骰規關骰到紅豹子＝沒中");
}

// ---------- O6 打牌中補花不受影響 ----------
{
  const s = dealTiles(initGame([0, 1, 2, 3].map((k) => ({ id: "z" + k, name: "Z" + k })), { totalRounds: 1, basePoints: 1, fanPoints: 1 }));
  const f = { id: 999, suit: "f" as const, rank: 1, display: "f1" };
  s.players[0].hand.push(f);
  const a = handleFlowers(JSON.parse(JSON.stringify(s)), 0);
  const calls: number[] = [];
  const b = handleFlowers(JSON.parse(JSON.stringify(s)), 0, (fl) => calls.push(fl.length));
  eq([JSON.stringify(a.players[0]) === JSON.stringify(b.players[0]), JSON.stringify(a.wall) === JSON.stringify(b.wall), calls.length >= 1], [true, true, true],
    "O6 handleFlowers 傳不傳回呼，手牌、花、牌牆結果都一樣");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
