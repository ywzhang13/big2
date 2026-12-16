// 四款遊戲洗牌、骰子、座位用同一份安全亂數（決策 157，老柯 2026-12-14）。房號在 flow-seats-wall（麻將）、flow-big2-rounds（大老二）。
//   S1 Math.random 一被呼叫就丟錯：大老二發牌、麻將發牌、骰子、抽座位照常完成
//   S2 大老二 52 張、麻將 144 張：每次都不多不少不重複，四家張數正確，不動到原本的牌組
//   S3 骰子只出 1～6，六個點數機率相同；門位照骰子算
//   S4 每張牌落在每個位置的機率相同（兩款）；座位 24 種排列都出現
//   S5 取不到安全亂數：全部丟錯，不退回一般亂數
import { ALL_CARDS } from "../lib/big2/constants";
import { deal } from "../lib/big2/deck";
import { dealTiles, initGame, rollDice, shuffleSeats } from "../lib/mahjong/gameLogic";
import { buildTiles, shuffle, tileKey } from "../lib/mahjong/tiles";
import { shuffle as sharedShuffle } from "../lib/cards/deck";
import { fixCrypto } from "./support/fixed-crypto";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const newGame = () => initGame(["a", "b", "c", "d"].map((id) => ({ id, name: id })), { totalRounds: 1, basePoints: 100, fanPoints: 20 });
const allTiles = (s: ReturnType<typeof dealTiles>) => [...s.wall, ...s.players.flatMap((p) => [...p.hand, ...p.flowers])];

// S1
{
  const orig = Math.random;
  Math.random = () => { throw new Error("不該用 Math.random"); };
  let info = "照常完成";
  try { deal(); dealTiles(newGame()); rollDice(); shuffleSeats([1, 2, 3, 4]); } catch (e) { info = (e as Error).message; }
  Math.random = orig;
  eq(info, "照常完成", "S1 Math.random 會丟錯時，大老二發牌、麻將發牌、骰子、抽座位照常完成");
  eq(shuffle === sharedShuffle, true, "S1 麻將洗牌和十三支、撿紅點是同一個函式");
}

// S2
{
  const deck = JSON.stringify(ALL_CARDS), want = [...ALL_CARDS].sort().join();
  let bad = 0;
  for (let i = 0; i < 500; i++) { const h = deal(); if (h.some((x) => x.length !== 13) || h.flat().sort().join() !== want) bad++; }
  eq([ALL_CARDS.length, bad, JSON.stringify(ALL_CARDS) === deck], [52, 0, true], "S2 大老二發 500 次：每次四家各 13 張，合起來剛好 52 張不重複，原本的牌組沒被改到");

  const full = buildTiles(), keys = full.map(tileKey).sort().join();
  let badT = 0;
  for (let i = 0; i < 500; i++) {
    const s = dealTiles(newGame()), all = allTiles(s);
    const size = s.players.every((p) => p.hand.length === (p.isDealer ? 17 : 16));
    if (!size || all.length !== 144 || new Set(all.map((t) => t.id)).size !== 144 || all.map(tileKey).sort().join() !== keys) badT++;
  }
  eq([full.length, badT], [144, 0], "S2 麻將發 500 次：手牌＋花牌＋牌牆每次剛好 144 張不重複、每種張數正確；莊家 17 張、其他 16 張");
}

/** 各格出現次數和平均的偏差（卡方值） */
const chi2 = (xs: number[]) => { const avg = xs.reduce((a, b) => a + b, 0) / xs.length; return xs.reduce((a, x) => a + (x - avg) ** 2 / avg, 0); };
/** 固定種子（mulberry32）：統計類的檢查每次跑結果都一樣 */
let seed = 157;
const restore = fixCrypto(() => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; });

// S3
{
  const count = [0, 0, 0].map(() => new Array(7).fill(0) as number[]);
  let bad = 0;
  for (let i = 0; i < 12000; i++) rollDice().forEach((d, k) => { if (!Number.isInteger(d) || d < 1 || d > 6) bad++; else count[k][d]++; });
  eq([bad, count.map((c) => chi2(c.slice(1)) < 20.5)], [0, [true, true, true]], `S3 三顆骰子各擲 12000 次：只出 1～6，六個點數平均（卡方 < 20.5＝千分之一門檻）`);
  const s = dealTiles(newGame()), sum = s.dice!.reduce((a, b) => a + b, 0);
  eq([s.dice!.length, s.doorSeat], [3, (s.dealerSeat + ((sum - 1) % 4)) % 4], "S3 發牌時的三顆骰子照舊決定開門位置");
}

// S4
{
  const N = 10400, first = new Map<string, number>(ALL_CARDS.map((c) => [String(c), 0]));
  for (let i = 0; i < N; i++) { const c = String(sharedShuffle(ALL_CARDS)[0]); first.set(c, first.get(c)! + 1); }
  eq(chi2([...first.values()]) < 87.97, true, "S4 大老二洗 10400 次：52 張牌排在第一張的機率相同（卡方 < 87.97＝千分之一門檻）");
  const tiles = buildTiles(), pos = new Array(144).fill(0) as number[];
  for (let i = 0; i < 14400; i++) pos[shuffle(tiles).findIndex((t) => t.id === 0)]++;
  eq(chi2(pos) < 197.5, true, "S4 麻將洗 14400 次：同一張牌落在 144 個位置的機率相同（卡方 < 197.5＝千分之一門檻）");
  const seats = new Map<string, number>();
  for (let i = 0; i < 4800; i++) { const k = shuffleSeats(["A", "B", "C", "D"]).join(""); seats.set(k, (seats.get(k) ?? 0) + 1); }
  eq([seats.size, chi2([...seats.values()]) < 49.7], [24, true], "S4 抽座位 4800 次：24 種排列都出現而且平均（卡方 < 49.7＝千分之一門檻）");
}
restore();

// S5
{
  const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
  const threw = [deal, () => dealTiles(newGame()), rollDice, () => shuffleSeats([1, 2, 3, 4])].map((f) => { try { f(); return "沒丟錯"; } catch (e) { return (e as Error).message.includes("密碼學安全"); } });
  Object.defineProperty(globalThis, "crypto", desc);
  eq(threw, [true, true, true, true], "S5 取不到安全亂數：大老二發牌、麻將發牌、骰子、抽座位都丟錯");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
