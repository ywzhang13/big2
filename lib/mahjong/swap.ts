// 美國麻將換三張（決策 334 第二批，規則定案第 3 節）：伺服器狀態機，這一張只做第一輪。
//   開局補完花（開局花胡除外）→ pick：四家各選 3 張蓋出（20 秒）→ take：從莊家開始照出牌順序，
//   每人從另外三家各拿 1 張（只能選位置、看不到牌面；每拿一張限 10 秒）→ 最後一家（莊家上家）直接拿剩下的 → 換完。
// 逾時沒有伺服器計時器：照開局確認的做法，下一個請求進來時用受理時刻結算（settleSwap），過期就隨機補；
// 每一步的期限從上一步的期限往後接，所以就算四家都斷線很久，回來時也會一步一步補完，不會卡住。
// 換牌中（state.swap 存在）：出牌、摸牌、吃碰槓胡、眼牌、搶花都擋掉（gameLogic 的 assertNotSwapping 和各路由）。
// 還沒做（下一張卡）：莊家決定換第二輪、換完才判定天胡／地聽／眼牌／MIGI、重連與觀戰輸出、回放標記。
import type { MahjongGameState, SwapState } from "./gameState";
import { sortTiles, type Tile } from "./tiles";
import { secureRandomInt } from "../cards/deck";

export const SWAP_PICK_MS = 20_000;   // 選 3 張蓋出
export const SWAP_TAKE_MS = 10_000;   // 每拿一張
export const SWAP_TAKE_FX_MS = 1_200; // 拿一張的動畫（設計規格 v2：飛 0.3＋停 0.6＋滑進去 0.3）；最後一家自動拿 3 張，換完要等它播完莊家才能打

/** 這房有沒有開美國麻將（開房設定；沒設＝關） */
export function americanOn(s: MahjongGameState): boolean {
  return s.roomSettings?.americanMahjong === true;
}

/** 換牌中？（有 swap 就是） */
export function inSwap(s: Pick<MahjongGameState, "swap">): boolean {
  return !!s.swap;
}

/** 開局（含下一局）發完牌後呼叫：開了美國麻將、而且這局沒有開局花胡，就進入換牌。startAt＝開局動畫播完的時間（選牌倒數從這時開始） */
export function beginSwap(s: MahjongGameState, startAt: number): void {
  delete s.swapDone;
  if (!americanOn(s) || s.status !== "playing") return;
  const d = s.dealerSeat;
  s.swap = {
    round: 1, phase: "pick", deadline: startAt + SWAP_PICK_MS,
    piles: [[], [], [], []], takeOrder: [0, 1, 2, 3].map((k) => (d + k) % 4), takerIdx: 0,
    takenFrom: [[], [], [], []], received: [[], [], [], []],
  };
}

/** 玩家送錯（不是他的階段、選錯牌…）：路由回 400，狀態不變 */
export class SwapError extends Error {}

/** 選 3 張蓋出（從手上拿掉，放到自己前面）。四家都選好就進入拿牌 */
export function pickTiles(s: MahjongGameState, seat: number, tileIds: number[], now: number): void {
  const w = s.swap;
  if (!w || w.phase !== "pick") throw new SwapError("現在不是選牌階段");
  if (w.piles[seat].length > 0) throw new SwapError("已經選好了");
  if (!Array.isArray(tileIds) || tileIds.length !== 3 || new Set(tileIds).size !== 3) throw new SwapError("要選 3 張不同的牌");
  const hand = s.players[seat].hand;
  const tiles = tileIds.map((id) => hand.find((t) => t.id === id));
  if (tiles.some((t) => !t || t.suit === "f")) throw new SwapError("只能選自己手上的牌");
  putPile(s, seat, tiles as Tile[]);
  if (w.piles.every((p) => p.length === 3)) toTake(w, now);
}

function putPile(s: MahjongGameState, seat: number, tiles: Tile[]): void {
  const ids = new Set(tiles.map((t) => t.id));
  s.players[seat].hand = s.players[seat].hand.filter((t) => !ids.has(t.id));
  s.swap!.piles[seat] = [...tiles];
}

function toTake(w: SwapState, at: number): void {
  w.phase = "take";
  w.takerIdx = 0;
  w.deadline = at + SWAP_TAKE_MS;
}

/** 輪到 seat 從 fromSeat 前面拿第 index 張（0～2，只看位置） */
export function takeTile(s: MahjongGameState, seat: number, fromSeat: number, index: number, now: number): void {
  const w = s.swap;
  if (!w || w.phase !== "take") throw new SwapError("現在不是拿牌階段");
  if (w.takeOrder[w.takerIdx] !== seat) throw new SwapError("還沒輪到你拿牌");
  if (!Number.isInteger(fromSeat) || fromSeat < 0 || fromSeat > 3 || fromSeat === seat) throw new SwapError("只能從另外三家拿");
  if (w.takenFrom[seat].includes(fromSeat)) throw new SwapError("這一家已經拿過了");
  if (!Number.isInteger(index) || !w.piles[fromSeat][index]) throw new SwapError("這個位置沒有牌");
  take(s, seat, fromSeat, index, now, false);
}

/** 把 fromSeat 第 index 張移給 seat；拿滿 3 張換下一家；輪到最後一家就直接把剩下的給他並結束換牌 */
function take(s: MahjongGameState, seat: number, fromSeat: number, index: number, at: number, auto: boolean): void {
  const w = s.swap!;
  move(s, seat, fromSeat, index, auto);
  w.deadline = at + SWAP_TAKE_MS;
  if (w.takenFrom[seat].length < 3) return;
  w.takerIdx++;
  if (w.takerIdx < 3) return;
  const last = w.takeOrder[3]; // 最後一家：另外三家剛好各剩 1 張
  for (const from of [0, 1, 2, 3].filter((x) => x !== last)) move(s, last, from, w.piles[from].findIndex((t) => t), true);
  finishSwap(s, at);
}

function move(s: MahjongGameState, seat: number, fromSeat: number, index: number, auto: boolean): void {
  const w = s.swap!;
  const tile = w.piles[fromSeat][index]!;
  w.piles[fromSeat][index] = null;
  w.takenFrom[seat].push(fromSeat);
  w.received[seat].push(tile);
  s.players[seat].hand.push(tile);
  w.lastTake = { taker: seat, from: fromSeat, index, auto };
}

/** 換完：排好手牌、重新指定莊家的「摸進的牌」（第 17 張可能被換走）、拿掉 swap；等最後一家自動拿的動畫播完莊家才能打 */
function finishSwap(s: MahjongGameState, at: number): void {
  const w = s.swap!;
  const dealer = s.players[s.dealerSeat];
  const keep = dealer.hand.some((t) => t.id === s.drawnTileId);
  if (!keep) s.drawnTileId = w.received[s.dealerSeat].at(-1)?.id;
  for (const p of s.players) p.hand = sortTiles(p.hand);
  s.swapDone = { received: w.received.map((r) => [...r]) };
  delete s.swap;
  s.paceUntil = Math.max(s.paceUntil ?? 0, at + 3 * SWAP_TAKE_FX_MS);
}

/** 過期的步驟由伺服器隨機補（受理時刻 now）：選牌期限到→沒選的人隨機 3 張；拿牌期限到→這一位隨機拿 1 張。回傳有沒有變動 */
export function settleSwap(s: MahjongGameState, now: number): boolean {
  let changed = false;
  while (s.swap && now >= s.swap.deadline) {
    const w = s.swap;
    const at = w.deadline;
    changed = true;
    if (w.phase === "pick") {
      for (let seat = 0; seat < 4; seat++) {
        if (w.piles[seat].length > 0) continue;
        const hand = s.players[seat].hand.filter((t) => t.suit !== "f");
        const chosen: Tile[] = [];
        while (chosen.length < 3) chosen.push(...hand.splice(secureRandomInt(hand.length), 1));
        putPile(s, seat, chosen);
      }
      toTake(w, at);
    } else {
      const seat = w.takeOrder[w.takerIdx];
      const froms = [0, 1, 2, 3].filter((x) => x !== seat && !w.takenFrom[seat].includes(x));
      const from = froms[secureRandomInt(froms.length)];
      const slots = w.piles[from].map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
      take(s, seat, from, slots[secureRandomInt(slots.length)], at, true);
    }
  }
  return changed;
}

/** 公開的換牌進度（四家都看得到）：階段、期限、誰選好了、各家前面還剩哪幾個位置、輪到誰拿、最近一次拿哪裡。沒有任何牌面 */
export function swapPublic(s: MahjongGameState, now: number) {
  const w = s.swap;
  if (!w) return { phase: "done" as const, round: 1, serverNow: now };
  return {
    round: w.round, phase: w.phase, deadline: w.deadline, serverNow: now,
    picked: w.piles.map((p) => p.length === 3),
    slots: w.piles.map((p) => p.map((t) => t !== null)),
    takerSeat: w.phase === "take" ? w.takeOrder[w.takerIdx] : null,
    takeOrder: w.takeOrder,
    takenFrom: w.takenFrom,
    lastTake: w.lastTake ?? null,
  };
}

/** 本人的換牌資料（只送給本人）：現在的手牌、自己蓋出的 3 張、拿到的牌 */
export function swapPrivate(s: MahjongGameState, seat: number) {
  const w = s.swap;
  return {
    playerId: s.players[seat].id,
    hand: s.players[seat].hand.filter((t) => t.suit !== "f"),
    myPile: w ? w.piles[seat].filter((t): t is Tile => !!t) : [],
    myPileSlots: w ? w.piles[seat].map((t) => t !== null) : [],
    received: w ? w.received[seat] : s.swapDone?.received[seat] ?? [],
    ...(w ? {} : { drawnTileId: seat === s.dealerSeat ? s.drawnTileId : undefined }),
  };
}
