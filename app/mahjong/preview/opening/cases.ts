// 開局動畫預覽的假牌局：用真的發牌程式（initGame、shuffle(buildTiles())、handleFlowers、sortTiles）產生，
// 只把亂數換成固定種子，同一組網址參數每次都是同一副牌（重播、截圖、量測都對得上）。
//   flowers=many：總共至少 5 張花、自己至少 2 張、自己補到又是花（補兩輪）
//   flowers=few ：總共 1～2 張花、自己剛好 1 張
//   flowers=none：沒有人有花（補花這段跳過）
//   deck=n：同一種條件的第 n 副（「換一副」用）
import { initGame } from "@/lib/mahjong/gameLogic";
import { buildTiles, shuffle } from "@/lib/mahjong/tiles";
import { traceDeal, type DealTrace } from "@/components/mahjong/opening/dealTrace";

export type FlowerMode = "many" | "few" | "none";
export const NAMES = ["老闆", "小美", "阿明", "小華"];

export type OpeningCase = { trace: DealTrace; dice: [number, number, number]; doorSeat: number; seed: number };

/** 固定種子的亂數（0 ≤ x < 1） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fits(tr: DealTrace, mySeat: number, mode: FlowerMode): boolean {
  if (tr.flowerWin) return false;
  const total = tr.flowers.reduce((n, f) => n + f.length, 0);
  const mine = tr.flowers[mySeat].length;
  if (mode === "none") return total === 0;
  if (mode === "few") return total >= 1 && total <= 2 && mine === 1;
  return total >= 5 && mine >= 2 && tr.flowerRounds[mySeat].length >= 2;
}

export function makeCase(mySeat: number, dealerSeat: number, mode: FlowerMode, deck = 0): OpeningCase {
  let hit = 0;
  for (let seed = 1; seed < 200000; seed++) {
    const rng = mulberry32(seed);
    const state = initGame(NAMES.map((name, i) => ({ id: `p${i}`, name })));
    state.dealerSeat = dealerSeat;
    const trace = traceDeal(state, shuffle(buildTiles(), rng));
    if (!fits(trace, mySeat, mode) || hit++ < deck) continue;
    const dice: [number, number, number] = [1, 2, 3].map(() => 1 + Math.floor(rng() * 6)) as [number, number, number];
    const doorSeat = (dealerSeat + ((dice[0] + dice[1] + dice[2] - 1) % 4)) % 4; // 和 dealTiles 同一個算法
    return { trace, dice, doorSeat, seed };
  }
  throw new Error("makeCase：找不到符合條件的牌");
}
