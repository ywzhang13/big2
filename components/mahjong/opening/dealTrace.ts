// 開局抓牌的「過程紀錄」（決策 334／336）：真程式 dealTiles 只留下補完花、排好的結果，動畫要的是
// 「每家每一輪抓到哪 4 張、剛抓完的亂序（含花）、每一輪補花哪個位置換成哪張」。
// 做法：拿同一副洗好的牌牆，照 dealTiles 一樣的順序發（每輪每家 4 張、莊家多 1 張），補花和排序直接呼叫真程式
// （handleFlowers、sortTiles、checkDealFlowerWin），自己只另外記下「哪個位置換成哪張」；最後再和真程式的結果比對，對不上就丟錯。
// tests/_mj-opening-preview.ts 用同一副牌牆跑真的 dealTiles，逐張比對手牌、花、摸牌格、牌牆剩幾張都一樣。
import { checkDealFlowerWin, handleFlowers } from "@/lib/mahjong/gameLogic";
import type { MahjongGameState } from "@/lib/mahjong/gameState";
import { isFlower, sortTiles, type Tile } from "@/lib/mahjong/tiles";

/** 補花一次：第 slot 個位置的花換成 repl（slot 0..15＝四輪抓到的順序，16＝莊家第 17 張） */
export type FlowerSwap = { slot: number; flower: Tile; repl: Tile };

export type DealTrace = {
  dealerSeat: number;
  /** [輪][座位]：這一輪這一家抓到的 4 張 */
  grabs: Tile[][][];
  /** 莊家第 17 張 */
  extra: Tile;
  /** 每家剛抓完（亂的、含花）：0..15 是四輪抓到的順序，莊家 16 是第 17 張 */
  raw: Tile[][];
  /** [座位][第幾輪補花]：這一輪換掉哪些位置 */
  flowerRounds: FlowerSwap[][][];
  /** 補完花、排好的手牌（真程式的結果，和真牌桌同一個順序） */
  hands: Tile[][];
  /** 補花後每家的花（真程式的順序） */
  flowers: Tile[][];
  /** 莊家摸牌格那張（真程式 markDrawn：排好後的最後一張） */
  drawnTileId: number;
  wallRemaining: number;
  /** 開局就八仙過海／七搶一（這種局沒有理牌，預覽不用） */
  flowerWin: boolean;
};

const ids = (ts: Tile[]) => ts.map((t) => t.id).join(",");
const idSet = (ts: Tile[]) => ts.map((t) => t.id).sort((a, b) => a - b).join(",");

/** state：initGame 出來、dealerSeat 已設好；wall：洗好的 144 張（真程式 shuffle(buildTiles()) 的結果） */
export function traceDeal(state: MahjongGameState, wall: readonly Tile[]): DealTrace {
  let s: MahjongGameState = structuredClone(state);
  s.wall = [...wall];
  s.status = "playing";
  for (const p of s.players) {
    p.hand = [];
    p.revealed = [];
    p.flowers = [];
    p.discards = [];
    p.isDealer = p.seat === s.dealerSeat;
  }
  // 發牌：和 dealTiles 同一個順序（每輪座位 0→3 各 4 張，再給莊家 1 張）
  const grabs: Tile[][][] = [];
  for (let round = 0; round < 4; round++) {
    grabs.push([]);
    for (let seat = 0; seat < 4; seat++) {
      const tiles = s.wall.splice(0, 4);
      grabs[round].push(tiles);
      s.players[seat].hand.push(...tiles);
    }
  }
  const [extra] = s.wall.splice(0, 1);
  s.players[s.dealerSeat].hand.push(extra);
  const raw = s.players.map((p) => [...p.hand]);

  // 補花：照真程式的順序（座位 0→3，每家補到沒花），自己記「哪個位置換成哪張」；牌牆用另一份照抄真程式的取法
  const sim = [...s.wall];
  const flowerRounds: FlowerSwap[][][] = [];
  for (let seat = 0; seat < 4; seat++) {
    const slots = [...raw[seat]];
    const rounds: FlowerSwap[][] = [];
    for (;;) {
      const at = slots.flatMap((t, i) => (isFlower(t) ? [i] : []));
      if (at.length === 0) break;
      const n = Math.min(at.length, Math.max(0, sim.length - 16));
      if (n < at.length) throw new Error("traceDeal：開局補花牌牆不夠（真程式不會發生）");
      const repl = sim.splice(sim.length - n, n);
      rounds.push(at.map((slot, j) => ({ slot, flower: slots[slot], repl: repl[j] })));
      at.forEach((slot, j) => (slots[slot] = repl[j]));
    }
    flowerRounds.push(rounds);
    s = handleFlowers(s, seat);
    // 自己記的結果要和真程式是同一組牌（順序不用管：畫面最後用真程式排好的手牌）
    if (idSet(slots) !== idSet(s.players[seat].hand)) throw new Error(`traceDeal：座位 ${seat} 補花結果和真程式不一樣`);
  }
  if (ids(sim) !== ids(s.wall)) throw new Error("traceDeal：牌牆和真程式不一樣");

  const hands = s.players.map((p) => sortTiles(p.hand));
  const dealerHand = hands[s.dealerSeat];
  const flowerWin = checkDealFlowerWin(structuredClone({ ...s, players: s.players.map((p, i) => ({ ...p, hand: hands[i] })) })).status !== "playing";
  return {
    dealerSeat: s.dealerSeat,
    grabs,
    extra,
    raw,
    flowerRounds,
    hands,
    flowers: s.players.map((p) => [...p.flowers]),
    drawnTileId: dealerHand[dealerHand.length - 1].id,
    wallRemaining: s.wall.length,
    flowerWin,
  };
}
