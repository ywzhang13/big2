// Taiwan 16-tile Mahjong game logic
// All functions are pure — they return new state without mutating input.

import {
  Tile,
  TileSuit,
  tileKey,
  buildTiles,
  shuffle,
  sortTiles,
  isFlower,
  tileDisplay,
} from "./tiles";
import { secureRandomInt } from "../cards/deck";
import {
  DealRecord,
  DiceRuleBonus,
  Meld,
  PlayerState,
  MahjongGameState,
  RoomSettings,
  Settlement,
  WaitTile,
  WinnerEntry,
} from "./gameState";
import { isWinningHand, findWaitingTiles } from "./winCheck";
import { calculateScore, ScoringContext } from "./scoring";
import { selfDrawWinFx } from "./winFx";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cloneState(state: MahjongGameState): MahjongGameState {
  return JSON.parse(JSON.stringify(state));
}

function nextSeat(seat: number): number {
  return (seat + 1) % 4;
}

/** 美國麻將換三張中（state.swap，lib/mahjong/swap.ts）：所有改牌局的動作都不行 */
function assertNotSwapping(state: MahjongGameState): void {
  if (state.swap) throw new Error("換牌中，不能做這個動作");
}

/** 牌牆剩 16 張（海底）時不能再槓：暗槓、明槓、加槓都不行 */
export function canKongNow(state: MahjongGameState): boolean {
  return state.wall.length > 16;
}

/** 還能從牌牆摸幾張（剩 16 張就流局） */
export function drawableCount(state: MahjongGameState): number {
  return Math.max(0, state.wall.length - 16);
}

/**
 * 吃碰槓別人打的牌，牌底要夠自己再摸一張（老闆 2026-10-19）：
 * 吃、碰後其他三家各摸一張，自己還要摸得到 → 可摸張數 ≥ 4；
 * 明槓多一張補牌 → ≥ 5。暗槓、加槓照 canKongNow；胡不受影響
 */
export function wallAllowsClaim(state: MahjongGameState, type: "chi" | "pong" | "kong"): boolean {
  return drawableCount(state) >= (type === "kong" ? 5 : 4);
}

/**
 * 碰的過水（老闆 2026-10-19）：能碰（或明槓）某張打出的牌卻按過，
 * 在自己下一次摸牌（從牌牆摸、槓後補牌、補花都算）或打出一張牌之前，同一種牌都不能碰、也不能明槓。
 * 只在伺服器，不公開，每局重來
 */
export function isPongPassBlocked(state: MahjongGameState, seat: number, key: string): boolean {
  return !!state.pongPassKeys?.[seat]?.includes(key);
}

/**
 * 有人 pass 時呼叫：他本來能碰或明槓這張打出的牌卻沒要，就記下這種牌。
 * 回傳新的狀態（不能碰槓就原樣回傳）。搶槓窗口沒有碰槓，所以不會記
 */
export function markPongPassOnPass(state: MahjongGameState, seat: number): MahjongGameState {
  if (!state.lastDiscard) return state;
  const couldClaim = getAvailableActions(state).some(
    (a) => a.playerSeat === seat && (a.type === "pong" || a.type === "kong")
  );
  if (!couldClaim) return state;
  const key = tileKey(state.lastDiscard.tile);
  if (isPongPassBlocked(state, seat, key)) return state;
  const s = cloneState(state);
  const keys = { ...(s.pongPassKeys ?? {}) };
  keys[seat] = [...(keys[seat] ?? []), key];
  s.pongPassKeys = keys;
  return s;
}

/** 自己摸牌（從牌牆摸、槓後補牌、補花）或打出一張牌：解除碰的過水。直接改 s */
function clearPongPass(s: MahjongGameState, seat: number): void {
  if (!s.pongPassKeys?.[seat]) return;
  const keys = { ...s.pongPassKeys };
  delete keys[seat];
  s.pongPassKeys = Object.keys(keys).length > 0 ? keys : undefined;
}

/**
 * 吃碰明槓別人打的牌被規則擋下的原因（可以就回 null）。
 * getAvailableActions、action API、executeAction 共用，三層判斷一致
 */
export function claimBlockReason(
  state: MahjongGameState,
  seat: number,
  type: "chi" | "pong" | "kong"
): string | null {
  if (!wallAllowsClaim(state, type)) {
    return type === "kong" ? "牌底不夠補牌再摸，不能明槓" : "牌底不夠再摸一張，不能吃碰";
  }
  if (type !== "chi" && state.lastDiscard && isPongPassBlocked(state, seat, tileKey(state.lastDiscard.tile))) {
    return "這種牌剛才沒碰，要等自己摸牌或打牌後才能碰";
  }
  return null;
}

/**
 * 食替（老闆 2026-10-21）：用手上兩張吃了之後，同一輪不能打出和這兩張湊成順子的牌。
 * 兩張相連（6、7）→ 兩頭（5、8）都不能打；中間隔一張（5、7）→ 中洞（6）不能打。被吃的那張一定在裡面
 */
export function chiForbiddenKeysFor(t1: Tile, t2: Tile): string[] {
  const [a, b] = [t1.rank, t2.rank].sort((x, y) => x - y);
  const ranks = b - a === 1 ? [a - 1, b + 1] : b - a === 2 ? [a + 1] : [];
  return ranks.filter((r) => r >= 1 && r <= 9).map((r) => `${t1.suit}${r}`);
}

/** 這一手吃完還有沒有能打的牌（吃法的兩張拿掉後，手上至少一張不在禁打的牌種裡） */
function chiLeavesDiscard(hand: Tile[], use: Tile[]): boolean {
  const forbid = chiForbiddenKeysFor(use[0], use[1]);
  return hand.some((t) => !use.some((u) => u.id === t.id) && !isFlower(t) && !forbid.includes(tileKey(t)));
}

/**
 * 輪到 seat 打牌時不能打的牌種（剛吃或剛碰完才有，平常是空陣列）。
 * 保險：萬一手上全部都是禁打的牌（例如資料被手動改過），就不限制，免得卡局
 */
export function chiForbiddenKeys(state: MahjongGameState, seat: number): string[] {
  const f = state.chiForbid;
  if (!f || f.seat !== seat || state.currentTurn !== seat) return [];
  const hand = state.players[seat].hand.filter((t) => !isFlower(t));
  return hand.some((t) => !f.keys.includes(tileKey(t))) ? f.keys : [];
}

/** 打出這張是不是被食替（吃）或碰牌限制擋下 */
export function isChiForbidden(state: MahjongGameState, seat: number, tile: Tile): boolean {
  return chiForbiddenKeys(state, seat).includes(tileKey(tile));
}

/** 現在的打牌限制是吃還是碰造成的（給提示文字用）；沒有限制回 null */
export function chiForbiddenBy(state: MahjongGameState, seat: number): "chi" | "pong" | null {
  return chiForbiddenKeys(state, seat).length ? state.chiForbid?.by ?? "chi" : null;
}

/** 打了被限制的牌時的錯誤訊息（吃、碰分開；吃的照舊） */
export const forbiddenDiscardMessage = (by: "chi" | "pong" | null) =>
  by === "pong" ? "剛碰的牌，這輪不能打" : "吃完這輪不能打出和吃的那兩張湊成順子的牌";

/**
 * 剛摸進（或補進）手牌的那張：hand 最後一張（補花後也是最後補進的那張）。
 * 從牌牆摸、槓後補牌、補花都會走這裡，所以也在這裡解除碰的過水
 */
function markDrawn(s: MahjongGameState, seat: number): void {
  const hand = s.players[seat].hand;
  s.drawnTileId = hand.length > 0 ? hand[hand.length - 1].id : undefined;
  clearPongPass(s, seat);
}

// ---------------------------------------------------------------------------
// Initialize
// ---------------------------------------------------------------------------

/**
 * Create a new game with 4 players. Dealer is seat 0 by default.
 */
/** 開局排座位用的亂數：正式流程不設＝安全亂數；只給測試換掉，例如固定成不打亂 */
export const seatRng: { next?: () => number } = {};

/** 開局隨機排座位：回傳新陣列，第 i 個元素坐座位 i */
export function shuffleSeats<T>(list: readonly T[], rng: (() => number) | undefined = seatRng.next): T[] {
  return shuffle(list, rng);
}

/** 嚦咕嚦咕算不算胡牌型：開房設定 liguLigu，沒設（舊房、沒帶設定）＝算（決策 334） */
export function liguOn(state: MahjongGameState): boolean {
  return state.roomSettings?.liguLigu !== false;
}

/** 擲三顆骰子，各 1～6（安全亂數，取不到就丟錯） */
export function rollDice(): [number, number, number] {
  return [1 + secureRandomInt(6), 1 + secureRandomInt(6), 1 + secureRandomInt(6)];
}

export function initGame(
  players: { id: string; name: string }[],
  settings?: RoomSettings
): MahjongGameState {
  if (players.length !== 4) {
    throw new Error("Exactly 4 players required");
  }

  const playerStates: PlayerState[] = players.map((p, i) => ({
    id: p.id,
    name: p.name,
    seat: i,
    hand: [],
    revealed: [],
    flowers: [],
    discards: [],
    isDealer: i === 0,
  }));

  const state: MahjongGameState = {
    roomCode: "",
    status: "waiting",
    players: playerStates,
    wall: [],
    currentTurn: 0,
    lastDiscard: null,
    dealerSeat: 0,
    prevalentWind: 1, // 東
    turnCount: 0,
    hasDrawn: false,
    isFirstRound: true,
    isAfterKong: false,
  };

  if (settings) {
    state.roomSettings = settings;
    state.roundInfo = {
      currentRound: 1,
      currentGame: 1,
      dealerConsecutive: 0,
      initialDealerSeat: 0,
    };
    state.playerScores = [0, 0, 0, 0];
  }

  return state;
}

// ---------------------------------------------------------------------------
// Deal
// ---------------------------------------------------------------------------

/**
 * Shuffle the wall, deal 16 tiles to each player (dealer gets 17),
 * then handle flowers for all players.
 */
export function dealTiles(state: MahjongGameState): MahjongGameState {
  let s = cloneState(state);
  const allTiles = shuffle(buildTiles());

  // Wall = all 144 tiles, shuffled
  s.wall = allTiles;
  s.status = "playing";
  s.lastDiscard = null;
  s.turnCount = 0;
  s.isFirstRound = true;
  s.isAfterKong = false;

  // Roll 3 dice, compute door seat (開門)
  // 骰子從自己(莊家)=1 開始往右(CCW)算
  const [d1, d2, d3] = rollDice();
  const sum = d1 + d2 + d3;
  s.dice = [d1, d2, d3];
  s.doorSeat = (s.dealerSeat + ((sum - 1) % 4)) % 4;

  // Reset players
  for (const p of s.players) {
    p.hand = [];
    p.revealed = [];
    p.flowers = [];
    p.discards = [];
    p.isDealer = p.seat === s.dealerSeat;
  }

  // Deal: 16 tiles each, dealer gets 17
  for (let round = 0; round < 4; round++) {
    for (let seat = 0; seat < 4; seat++) {
      const count = 4; // deal 4 tiles per round
      const tiles = s.wall.splice(0, count);
      s.players[seat].hand.push(...tiles);
    }
  }
  // Dealer gets 1 extra (17th tile)
  const extraTile = s.wall.splice(0, 1);
  s.players[s.dealerSeat].hand.push(...extraTile);

  // 開局動畫（決策 334）：記下每家的原始抓牌順序（整理前、含花），補花時再記每一輪
  const deal: DealRecord[] = s.players.map((p) => ({ order: [...p.hand], flowerRounds: [] }));

  // Handle flowers for all players
  for (let seat = 0; seat < 4; seat++) {
    s = handleFlowers(s, seat, (flowers, drawn) => deal[seat].flowerRounds.push({ flowers: [...flowers], drawn: [...drawn] }));
  }
  s.deal = deal;

  // Sort hands
  for (const p of s.players) {
    p.hand = sortTiles(p.hand);
  }

  s.currentTurn = s.dealerSeat;
  s.hasDrawn = true; // Dealer already has 17 tiles, so they should discard
  markDrawn(s, s.dealerSeat);

  return checkDealFlowerWin(s);
}

/**
 * 開局補花完就湊成花牌立刻胡（和打牌中同規則）：
 *   - 一家 8 張花 → 八仙過海，立刻結束
 *   - 一家 7 張、另一家 1 張 → 七搶一，立刻結束（老闆 2026-10-22：不再詢問）
 */
export function checkDealFlowerWin(s: MahjongGameState): MahjongGameState {
  const eight = s.players.find((p) => p.flowers.length === 8);
  if (eight) return finishFlowerWin(s, eight.seat, "八仙過海", eight.flowers[eight.flowers.length - 1], null);
  return checkQiangyi(s);
}

/**
 * 七搶一（老闆 2026-10-22）：場上一家剛好 7 張花、另一家剛好 1 張（8 張花全出）就立刻成立，不管誰先誰後、不再詢問。
 * 7 張那家拿走那 1 張花胡牌；只有那 1 張花的人付錢（見 finishFlowerWin、calculateSettlement）
 */
function checkQiangyi(s: MahjongGameState): MahjongGameState {
  const robber = s.players.find((p) => p.flowers.length === 7);
  const holder = s.players.find((p) => p.flowers.length === 1);
  if (!robber || !holder) return s;
  const tile = holder.flowers[0];
  holder.flowers = [];
  robber.flowers.push(tile);
  return finishFlowerWin(s, robber.seat, "七搶一", tile, holder.seat);
}

// ---------------------------------------------------------------------------
// Handle Flowers
// ---------------------------------------------------------------------------

/**
 * Remove any flower tiles from a player's hand, add to their flowers array,
 * and draw replacement tiles from the END of the wall.
 * Repeats until no flowers remain in hand.
 */
export function handleFlowers(
  state: MahjongGameState,
  seat: number,
  onRound?: (flowers: Tile[], drawn: Tile[]) => void // 開局原始發牌用（dealTiles）：每補一輪回報這輪的花和補進來的牌；打牌中不傳
): MahjongGameState {
  const s = cloneState(state);
  const player = s.players[seat];

  let hasFlower = true;
  while (hasFlower) {
    hasFlower = false;
    const flowersInHand = player.hand.filter(isFlower);
    if (flowersInHand.length > 0) {
      hasFlower = true;
      // Move flowers out
      for (const f of flowersInHand) {
        player.flowers.push(f);
        player.hand = player.hand.filter((t) => t.id !== f.id);
      }
      // Draw replacements from end of wall，最多補到剩 16 張（海底）就不能再補
      // （老闆 2026-11-07：最後一張可摸／補到的牌是花，沒湊成七搶一／八仙過海就直接流局，牌牆不能少於 16 張）
      const replaceable = Math.min(flowersInHand.length, Math.max(0, s.wall.length - 16));
      let replacements: Tile[] = [];
      if (replaceable > 0) {
        replacements = s.wall.splice(
          s.wall.length - replaceable,
          replaceable
        );
        player.hand.push(...replacements);
      }
      onRound?.(flowersInHand, replacements);
    }
  }

  return s;
}

// ---------------------------------------------------------------------------
// 八仙過海 / 七搶一（花牌立刻胡）
// ---------------------------------------------------------------------------

export const FLOWER_WIN_FAN = 8;

/** 拿掉胡的那張後，手牌原本聽哪些牌（給攤牌畫面用） */
function waitsOf(concealed: Tile[], winTileId: number, meldCount: number, ligu: boolean): WaitTile[] {
  const rest = concealed.filter((t) => t.id !== winTileId);
  return findWaitingTiles(rest, meldCount, ligu).map((k) => {
    const suit = k[0] as TileSuit;
    const rank = parseInt(k.slice(1), 10);
    return { suit, rank, display: tileDisplay({ id: -1, suit, rank, display: "" }) };
  });
}

/**
 * 攤牌用：四家手牌、吃碰槓（暗槓也給牌面）、花牌。mj_game_over 和結束後的 state 用同一份格式。
 * 贏家的 hand 一律不含胡的那張（自摸也拿掉），胡的那張在 winners[].winTile。
 */
export function allHands(s: MahjongGameState) {
  return s.players.map((p) => {
    const winTileId = s.winners?.find((w) => w.seat === p.seat)?.winTile?.id;
    return {
      seat: p.seat,
      name: p.name,
      hand: p.hand.filter((t) => t.id !== winTileId),
      revealed: p.revealed,
      flowers: p.flowers,
    };
  });
}

/**
 * 直接以八仙過海／七搶一結束這局：8 台，不加其他牌型台。
 *   - 八仙過海：莊家台照自摸的原則（莊家胡三家都加，閒家胡只有莊家那份加），結算走自摸的算法
 *   - 七搶一（2026-10-22）：只有那 1 張花的人（from）付；莊家台照放槍的原則——莊家胡、或付錢的是莊家才加，其他不加
 */
function finishFlowerWin(
  s: MahjongGameState,
  seat: number,
  name: "八仙過海" | "七搶一",
  winTile: Tile,
  from: number | null
): MahjongGameState {
  const fans: { name: string; value: number }[] = [{ name, value: FLOWER_WIN_FAN }];
  const consecutive = s.roundInfo?.dealerConsecutive ?? 0;
  const dealerInvolved = name === "八仙過海" || seat === s.dealerSeat || from === s.dealerSeat;
  if (dealerInvolved) fans.push({ name: seat === s.dealerSeat ? "莊家" : "莊家(斷)", value: 1 });
  if (dealerInvolved && consecutive > 0) {
    fans.push({ name: `連${consecutive}`, value: consecutive });
    fans.push({ name: `拉${consecutive}`, value: consecutive });
  }
  const totalFan = fans.reduce((n, f) => n + f.value, 0);
  const entry: WinnerEntry = { seat, score: { fans, totalFan }, winTile, from, waits: [] };
  s.winners = [entry];
  s.winner = entry;
  s.status = "finished";
  s.pendingActions = undefined;
  s.pendingAddKong = undefined;
  s.pendingFlowerRob = undefined;
  return s;
}

/**
 * 摸牌／補牌後檢查花牌：
 *   - 摸的人湊滿 8 張花 → 八仙過海，立刻結束
 *   - 場上變成一家 7 張、另一家 1 張 → 七搶一，立刻結束（摸到花的是 1 張那家或 7 張那家都算）
 * prev 是摸牌前的狀態（用來判斷這次有沒有摸到花）。
 */
export function checkFlowerWin(
  prev: MahjongGameState,
  s: MahjongGameState,
  seat: number
): MahjongGameState {
  const before = prev.players[seat].flowers.length;
  const mine = s.players[seat].flowers;
  if (mine.length === before) return s;
  if (mine.length === 8) return finishFlowerWin(s, seat, "八仙過海", mine[mine.length - 1], null);
  return checkQiangyi(s);
}

/**
 * 摸花／補花（handleFlowers）跑完之後的收尾：先看有沒有湊成七搶一／八仙過海（checkFlowerWin），
 * 沒有的話，若牌牆已經補到底（剩 16 張）導致這次有花沒補到牌，直接流局，不再繼續這一手
 * （老闆 2026-11-07：最後一張可摸的牌是花，除非湊成七搶一／八仙過海，否則直接流局；牌牆不能少於 16 張）。
 * handLenBeforeFlowers：這次摸到／補到的牌加進手牌、尚未呼叫 handleFlowers 前的手牌張數，
 * 用來判斷有沒有補滿（牌牆到底時手牌會比這個數字少）。
 */
function finishFlowerPull(
  prev: MahjongGameState,
  s: MahjongGameState,
  seat: number,
  handLenBeforeFlowers: number
): MahjongGameState {
  const result = checkFlowerWin(prev, s, seat);
  if (result.status === "finished") return result; // 湊成七搶一／八仙過海，立刻胡
  if (s.players[seat].hand.length < handLenBeforeFlowers) {
    return { ...result, status: "finished" }; // 牌牆到底沒補到牌，沒湊成花胡就流局
  }
  return result;
}

/** 舊版七搶一（要選搶不搶）：2026-10-22 起不會再產生 pendingFlowerRob；留著給上線時還在等待中的牌局用 */
export function robFlower(state: MahjongGameState): MahjongGameState {
  assertNotSwapping(state);
  if (!state.pendingFlowerRob) throw new Error("沒有可以搶的花");
  const { robberSeat, fromSeat, tile } = state.pendingFlowerRob;
  const s = cloneState(state);
  s.players[fromSeat].flowers = s.players[fromSeat].flowers.filter((f) => f.id !== tile.id);
  s.players[robberSeat].flowers.push(tile);
  return finishFlowerWin(s, robberSeat, "七搶一", tile, fromSeat);
}

/** 七搶一不搶：清掉等待，摸到花的人照常繼續 */
export function passFlowerRob(state: MahjongGameState): MahjongGameState {
  assertNotSwapping(state);
  if (!state.pendingFlowerRob) throw new Error("沒有可以搶的花");
  const s = cloneState(state);
  s.pendingFlowerRob = undefined;
  return s;
}

/**
 * 輪到自己、摸牌後可以做的動作（自摸胡、暗槓、加槓）。
 * 沒摸牌（吃碰後、等待別人決定時）回空陣列。牌牆剩 16 張時不給槓。
 */
export function ownTurnActions(
  state: MahjongGameState,
  seat: number
): { type: "win" | "kong" | "add_kong" | "declare_eye"; tiles?: Tile[]; ting?: boolean }[] {
  if (
    state.status !== "playing" ||
    !!state.swap || // 換三張中：沒有自摸、槓、眼牌可做
    state.currentTurn !== seat ||
    !state.hasDrawn ||
    state.drawnTileId === undefined ||
    state.lastDiscard ||
    state.pendingAddKong ||
    state.pendingFlowerRob
  ) {
    return [];
  }
  const p = state.players[seat];
  const actions: { type: "win" | "kong" | "add_kong" | "declare_eye"; tiles?: Tile[]; ting?: boolean }[] = [];
  if (!isGuoShui(state, seat) && isWinningHand(p.hand, p.revealed.length, liguOn(state))) actions.push({ type: "win" });
  // 地聽、眼牌後不能改聽：不給暗槓／加槓
  if (canKongNow(state) && !isLocked(state, seat)) {
    for (const group of canConcealedKong(p.hand)) actions.push({ type: "kong", tiles: group });
    for (const t of canAddKong(p)) actions.push({ type: "add_kong", tiles: [t] });
  }
  const eye = eyeDiscardOptions(state, seat);
  if (eye.length > 0) actions.push({ type: "declare_eye", tiles: eye, ting: canDeclareTingNow(state, seat) });
  return actions;
}

// ---------------------------------------------------------------------------
// 地聽
// ---------------------------------------------------------------------------

/**
 * 現在是不是地聽的時機（這時宣告眼牌就同時算地聽）：
 *   - 輪到自己、已摸牌（莊家開局 17 張也算）、沒有等待中的窗口、還沒宣告過
 *   - 桌上打出的牌還在 5 張以內（這張是第 1～5 張）
 *   - 自己第一輪打牌；莊家多一次機會：第 1 張或第 5 張（自己的第 2 張）
 *   - 在那之前沒有任何人吃、碰、槓（含暗槓）
 */
export function canDeclareTingNow(state: MahjongGameState, seat: number): boolean {
  const p = state.players[seat];
  if (
    state.status !== "playing" ||
    !!state.swap || // 美國麻將換三張中：換完才判定（規則定案第 3 節，老闆選 A）
    state.currentTurn !== seat ||
    !state.hasDrawn ||
    state.lastDiscard ||
    state.pendingActions ||
    state.pendingAddKong ||
    state.pendingFlowerRob ||
    state.tingSeats?.includes(seat)
  ) {
    return false;
  }
  if (state.turnCount > 4) return false;
  if (state.players.some((x) => x.revealed.length > 0)) return false;
  return p.discards.length === 0 || (p.isDealer && p.discards.length === 1);
}

// ---------------------------------------------------------------------------
// 眼牌（地聽不用單獨宣告：在可以地聽的時機宣告眼牌，就同時算地聽）
// ---------------------------------------------------------------------------

/** 已地聽或已眼牌：不能改聽（不能吃碰槓、只能打摸到的牌） */
export function isLocked(state: MahjongGameState, seat: number): boolean {
  return !!state.tingSeats?.includes(seat) || !!state.eyeSeats?.includes(seat);
}

/**
 * 現在能不能宣告眼牌（打出這張的同時宣告）：輪到自己打牌（摸牌後或吃碰後）、
 * 沒有等待中的窗口、還沒宣告過。第一輪以後也可以。
 */
function canDeclareEyeNow(state: MahjongGameState, seat: number): boolean {
  return (
    state.status === "playing" &&
    !state.swap && // 美國麻將換三張中：換完才判定眼牌
    state.currentTurn === seat &&
    state.hasDrawn &&
    !state.lastDiscard &&
    !state.pendingActions &&
    !state.pendingAddKong &&
    !state.pendingFlowerRob &&
    !isLocked(state, seat)
  );
}

/** 打出後仍聽牌（至少聽一種）的手牌；不能宣告眼牌時回空陣列 */
export function eyeDiscardOptions(state: MahjongGameState, seat: number): Tile[] {
  if (!canDeclareEyeNow(state, seat)) return [];
  const p = state.players[seat];
  return p.hand.filter((t) => {
    const rest = p.hand.filter((x) => x.id !== t.id && !isFlower(x));
    return !isFlower(t) && !isChiForbidden(state, seat, t) && findWaitingTiles(rest, p.revealed.length, liguOn(state)).length > 0;
  });
}

/**
 * 宣告眼牌並打出 tileId：照一般打牌處理後記到 eyeSeats；
 * 在可以地聽的時機（第一輪）宣告的，同時記到 tingSeats（結算地聽 8 台）
 */
export function declareEyeAndDiscard(state: MahjongGameState, tileId: number): MahjongGameState {
  const seat = state.currentTurn;
  if (!eyeDiscardOptions(state, seat).some((t) => t.id === tileId)) {
    throw new Error("現在不能宣告眼牌，或打出這張後沒有聽牌");
  }
  const withTing = canDeclareTingNow(state, seat);
  const s = discardTile(state, tileId);
  s.eyeSeats = [...(s.eyeSeats ?? []), seat];
  if (withTing) s.tingSeats = [...(s.tingSeats ?? []), seat];
  return s;
}

/**
 * 地聽／眼牌的人摸牌後不能胡（或過水中）：自動打出剛摸到的牌（回傳打牌後的狀態）；
 * 不需要自動打時回 null（沒宣告、能胡、等待窗口中…）。
 */
export function autoDiscardForTing(state: MahjongGameState): MahjongGameState | null {
  const seat = state.currentTurn;
  if (
    state.status !== "playing" ||
    !isLocked(state, seat) ||
    !state.hasDrawn ||
    state.drawnTileId === undefined ||
    state.lastDiscard ||
    state.pendingActions ||
    state.pendingAddKong ||
    state.pendingFlowerRob
  ) {
    return null;
  }
  const p = state.players[seat];
  if (!isGuoShui(state, seat) && isWinningHand(p.hand, p.revealed.length, liguOn(state))) return null;
  return discardTile(state, state.drawnTileId);
}

// ---------------------------------------------------------------------------
// Draw
// ---------------------------------------------------------------------------

/**
 * Current player draws a tile from the front of the wall.
 */
export function drawTile(state: MahjongGameState): MahjongGameState {
  assertNotSwapping(state);
  let s = cloneState(state);

  if (s.wall.length <= 16) {
    // 流局 — 剩餘 16 張（海底）時結束
    s.status = "finished";
    return s;
  }

  if (s.hasDrawn) {
    throw new Error("Player has already drawn this turn");
  }

  const tile = s.wall.splice(0, 1)[0];
  const player = s.players[s.currentTurn];
  player.hand.push(tile);
  s.hasDrawn = true;
  s.lastDiscard = null;
  // 補花補到的牌也算槓上自摸（老闆 2026-11-07）：摸到花就先標上，連續補花也保持 true，直到打牌才清掉
  s.isAfterKong = isFlower(tile);
  const handLenBeforeFlowers = player.hand.length;

  // Handle flowers drawn
  if (isFlower(tile)) {
    s = handleFlowers(s, s.currentTurn);
  }
  markDrawn(s, s.currentTurn);

  return finishFlowerPull(state, s, s.currentTurn, handLenBeforeFlowers);
}

// ---------------------------------------------------------------------------
// Discard
// ---------------------------------------------------------------------------

/**
 * Current player discards a tile by its id.
 */
export function discardTile(
  state: MahjongGameState,
  tileId: number
): MahjongGameState {
  assertNotSwapping(state);
  const s = cloneState(state);
  const player = s.players[s.currentTurn];

  if (!s.hasDrawn) {
    throw new Error("Must draw before discarding");
  }

  if (isLocked(s, s.currentTurn) && s.drawnTileId !== undefined && tileId !== s.drawnTileId) {
    throw new Error("地聽後只能打出摸到的牌");
  }

  const tileIndex = player.hand.findIndex((t) => t.id === tileId);
  if (tileIndex === -1) {
    throw new Error("Tile not in hand");
  }
  if (isChiForbidden(s, s.currentTurn, player.hand[tileIndex])) {
    throw new Error(forbiddenDiscardMessage(chiForbiddenBy(s, s.currentTurn)));
  }

  const [discarded] = player.hand.splice(tileIndex, 1);
  s.chiForbid = undefined; // 食替、碰牌限制只管吃碰完後的這一次出牌
  player.discards.push(discarded);
  s.lastDiscard = { tile: discarded, from: s.currentTurn };
  s.hasDrawn = false;
  s.drawnTileId = undefined;
  s.isAfterKong = false;
  s.isFirstRound = false;
  s.turnCount++;
  // 過水：打出的是自己（打完後）聽的牌就進入；打出不是聽的牌就解除
  const waits = findWaitingTiles(player.hand.filter((t) => !isFlower(t)), player.revealed.length, liguOn(s));
  setGuoShui(s, s.currentTurn, waits.includes(tileKey(discarded)));
  // 碰的過水：自己打出一張牌就解除（過水中吃碰了別種牌、沒有摸牌的情況）
  clearPongPass(s, s.currentTurn);

  return s;
}

// ---------------------------------------------------------------------------
// 過水
// ---------------------------------------------------------------------------

/** 這個座位現在是否過水中（過水中不能胡任何牌）。只在伺服器判斷，不公開 */
export function isGuoShui(state: MahjongGameState, seat: number): boolean {
  return !!state.guoShuiSeats?.includes(seat);
}

/** 直接改 s（呼叫端要先 clone） */
function setGuoShui(s: MahjongGameState, seat: number, on: boolean): void {
  const rest = (s.guoShuiSeats ?? []).filter((x) => x !== seat);
  s.guoShuiSeats = on ? [...rest, seat] : rest;
}

/**
 * 有人 pass 時呼叫：他本來能胡這張牌（放槍或搶槓）卻沒胡，就進入過水。
 * 回傳新的狀態（不能胡就原樣回傳）。
 */
export function markGuoShuiOnPass(state: MahjongGameState, seat: number): MahjongGameState {
  const couldWin = getAvailableActions(state).some((a) => a.playerSeat === seat && a.type === "win");
  if (!couldWin) return state;
  const s = cloneState(state);
  setGuoShui(s, seat, true);
  return s;
}

// ---------------------------------------------------------------------------
// Available Actions
// ---------------------------------------------------------------------------

export interface AvailableAction {
  type: "chi" | "pong" | "kong" | "win";
  playerSeat: number;
  tiles?: Tile[]; // for chi: which tiles from hand to use
}

/**
 * Check what actions are available after a discard.
 * Priority: win > pong/kong > chi
 */
export function getAvailableActions(
  state: MahjongGameState
): AvailableAction[] {
  if (!state.lastDiscard) return [];

  const actions: AvailableAction[] = [];
  const disc = state.lastDiscard.tile;
  const discKey = tileKey(disc);
  const fromSeat = state.lastDiscard.from;

  for (let seat = 0; seat < 4; seat++) {
    if (seat === fromSeat) continue;

    const player = state.players[seat];
    const handKeys = player.hand.map(tileKey);

    // --- Win check ---
    const testHand = [...player.hand, disc];
    if (!isGuoShui(state, seat) && isWinningHand(testHand, player.revealed.length, liguOn(state))) {
      actions.push({ type: "win", playerSeat: seat });
    }

    // --- Kong (明槓): player has 3 of the discarded tile ---
    // 上家打出的牌不能明槓（老闆 2026-10-17）：下家只能碰或吃；對家、上家（打牌者的下下家）照樣可以明槓
    const matchCount = handKeys.filter((k) => k === discKey).length;
    if (matchCount >= 3 && canKongNow(state) && seat !== nextSeat(fromSeat) && !claimBlockReason(state, seat, "kong")) {
      const kongTiles = player.hand.filter((t) => tileKey(t) === discKey);
      actions.push({ type: "kong", playerSeat: seat, tiles: kongTiles });
    }

    // --- Pong: player has 2 of the discarded tile ---
    if (matchCount >= 2 && !claimBlockReason(state, seat, "pong")) {
      const pongTiles = player.hand
        .filter((t) => tileKey(t) === discKey)
        .slice(0, 2);
      actions.push({ type: "pong", playerSeat: seat, tiles: pongTiles });
    }

    // --- Chi: only from left player (上家) ---
    if (seat === nextSeat(fromSeat) && !claimBlockReason(state, seat, "chi")) {
      const suit = disc.suit;
      const rank = disc.rank;

      if (suit === "m" || suit === "p" || suit === "s") {
        // Three possible sequences containing the discarded tile
        const sequences: [number, number][] = [
          [rank - 2, rank - 1], // disc is the high tile
          [rank - 1, rank + 1], // disc is the middle tile
          [rank + 1, rank + 2], // disc is the low tile
        ];

        for (const [r1, r2] of sequences) {
          if (r1 < 1 || r1 > 9 || r2 < 1 || r2 > 9) continue;
          const k1 = `${suit}${r1}`;
          const k2 = `${suit}${r2}`;
          const t1 = player.hand.find((t) => tileKey(t) === k1);
          const t2 = player.hand.find((t) => tileKey(t) === k2);
          // 食替：這種吃法吃完沒有能打的牌，就不給這種吃法
          if (t1 && t2 && chiLeavesDiscard(player.hand, [t1, t2])) {
            actions.push({ type: "chi", playerSeat: seat, tiles: [t1, t2] });
          }
        }
      }
    }
  }

  // 搶槓窗口：加槓那張牌只能拿來胡，不能吃碰槓
  if (state.pendingAddKong) {
    return actions.filter((a) => a.type === "win");
  }
  // 地聽、眼牌的人不能改聽：別人打的牌只能拿來胡，不能吃碰槓
  for (let i = actions.length - 1; i >= 0; i--) {
    if (isLocked(state, actions[i].playerSeat) && actions[i].type !== "win") actions.splice(i, 1);
  }

  // Sort by priority: win > kong > pong > chi
  const priority: Record<string, number> = { win: 0, kong: 1, pong: 2, chi: 3 };
  actions.sort((a, b) => priority[a.type] - priority[b.type]);

  return actions;
}

// ---------------------------------------------------------------------------
// Execute Action
// ---------------------------------------------------------------------------

/**
 * Execute a chi/pong/kong action on the last discard.
 */
export function executeAction(
  state: MahjongGameState,
  action: AvailableAction
): MahjongGameState {
  assertNotSwapping(state);
  let s = cloneState(state);

  if (!s.lastDiscard) {
    throw new Error("No discard to act on");
  }

  const disc = s.lastDiscard.tile;
  const player = s.players[action.playerSeat];
  const blocked = claimBlockReason(s, action.playerSeat, action.type as "chi" | "pong" | "kong");
  if (action.type !== "win" && blocked) {
    throw new Error(blocked);
  }

  if (action.type === "chi") {
    if (!action.tiles || action.tiles.length !== 2) {
      throw new Error("Chi requires exactly 2 tiles from hand");
    }
    if (!chiLeavesDiscard(player.hand, action.tiles)) {
      throw new Error("這樣吃完沒有能打的牌，不能這樣吃");
    }
    // Remove tiles from hand
    for (const t of action.tiles) {
      const idx = player.hand.findIndex((h) => h.id === t.id);
      if (idx === -1) throw new Error("Chi tile not in hand");
      player.hand.splice(idx, 1);
    }
    // Display order: put the taken (discarded) tile in the middle,
    // flanked by the two hand tiles (traditional 台灣麻將 convention).
    const [t1, t2] = action.tiles;
    const meld: Meld = {
      type: "chi",
      tiles: [t1, disc, t2],
      from: s.lastDiscard.from,
    };
    player.revealed.push(meld);
    s.currentTurn = action.playerSeat;
    s.hasDrawn = true; // After chi, player must discard (no draw)
    s.drawnTileId = undefined;
    s.lastDiscard = null;
    s.isAfterKong = false;
    s.chiForbid = { seat: action.playerSeat, keys: chiForbiddenKeysFor(t1, t2), by: "chi" };
  } else if (action.type === "pong") {
    if (!action.tiles || action.tiles.length < 2) {
      throw new Error("Pong requires at least 2 tiles from hand");
    }
    const pongTiles = action.tiles.slice(0, 2);
    for (const t of pongTiles) {
      const idx = player.hand.findIndex((h) => h.id === t.id);
      if (idx === -1) throw new Error("Pong tile not in hand");
      player.hand.splice(idx, 1);
    }
    const meld: Meld = {
      type: "pong",
      tiles: [...pongTiles, disc],
      from: s.lastDiscard.from,
    };
    player.revealed.push(meld);
    s.currentTurn = action.playerSeat;
    s.hasDrawn = true; // After pong, player must discard
    s.drawnTileId = undefined;
    s.lastDiscard = null;
    s.isAfterKong = false;
    // 碰牌限制（老闆 2026-11-18）：碰完這一輪不能打碰的那種牌（例：碰八筒，這輪不能打手上剩的八筒）。
    // 碰完手上一定還有別的牌（碰後手牌 14／11／8／5／2 張，同種牌最多剩 1 張）；萬一都是同種牌，chiForbiddenKeys 會不限制
    s.chiForbid = { seat: action.playerSeat, keys: [tileKey(disc)], by: "pong" };
  } else if (action.type === "kong") {
    if (action.playerSeat === nextSeat(s.lastDiscard.from)) {
      throw new Error("上家打的牌不能明槓");
    }
    if (!canKongNow(s)) {
      throw new Error("牌牆剩 16 張，不能再槓");
    }
    if (!action.tiles || action.tiles.length < 3) {
      throw new Error("Kong requires at least 3 tiles from hand");
    }
    const kongTiles = action.tiles.slice(0, 3);
    for (const t of kongTiles) {
      const idx = player.hand.findIndex((h) => h.id === t.id);
      if (idx === -1) throw new Error("Kong tile not in hand");
      player.hand.splice(idx, 1);
    }
    const meld: Meld = {
      type: "kong",
      tiles: [...kongTiles, disc],
      from: s.lastDiscard.from,
    };
    player.revealed.push(meld);
    s.currentTurn = action.playerSeat;
    s.lastDiscard = null;
    s.isAfterKong = true;

    // Kong: draw a replacement tile from end of wall
    if (s.wall.length > 0) {
      const replacement = s.wall.splice(s.wall.length - 1, 1)[0];
      player.hand.push(replacement);
      s.hasDrawn = true;
      const handLenBeforeFlowers = player.hand.length;

      // Handle flower in replacement
      if (isFlower(replacement)) {
        s = handleFlowers(s, action.playerSeat);
      }
      markDrawn(s, action.playerSeat);
      // 明槓別人的牌、補到胡牌（補花後最後拿到的那張）：進入過水，當下不能自摸。
      // 這時手牌已經胡了，打出哪一張都是自己聽的牌，所以當輪打牌不會解除（照一般過水規則）；
      // 下一輪摸牌也不能胡，要打出不是聽的牌才解除
      const kp = s.players[action.playerSeat];
      if (isWinningHand(kp.hand, kp.revealed.length, liguOn(s))) setGuoShui(s, action.playerSeat, true);
      return finishFlowerPull(state, s, action.playerSeat, handLenBeforeFlowers);
    } else {
      s.status = "finished"; // wall exhausted
      s.hasDrawn = false;
    }
  }

  return s;
}

// ---------------------------------------------------------------------------
// Concealed Kong
// ---------------------------------------------------------------------------

/**
 * Check if a player can declare a concealed kong (暗槓) from their hand.
 * Returns arrays of 4 tiles that can form concealed kongs.
 */
export function canConcealedKong(hand: Tile[]): Tile[][] {
  const countMap = new Map<string, Tile[]>();
  for (const t of hand) {
    if (t.suit === "f") continue;
    const k = tileKey(t);
    if (!countMap.has(k)) countMap.set(k, []);
    countMap.get(k)!.push(t);
  }

  const result: Tile[][] = [];
  for (const [, tiles] of countMap) {
    if (tiles.length === 4) {
      result.push(tiles);
    }
  }
  return result;
}

/**
 * Execute a concealed kong for the current player.
 */
export function executeConcealedKong(
  state: MahjongGameState,
  tiles: Tile[]
): MahjongGameState {
  assertNotSwapping(state);
  let s = cloneState(state);
  const player = s.players[s.currentTurn];

  if (tiles.length !== 4) {
    throw new Error("Concealed kong requires exactly 4 tiles");
  }
  // 只能在自己剛摸進（或補進）一張牌後暗槓：吃碰後 hasDrawn 也是 true，但還沒摸牌
  if (s.drawnTileId === undefined) {
    throw new Error("現在不能暗槓");
  }
  if (!canKongNow(s)) {
    throw new Error("牌牆剩 16 張，不能再槓");
  }

  // Verify all tiles are in hand and are the same
  const key = tileKey(tiles[0]);
  for (const t of tiles) {
    if (tileKey(t) !== key) throw new Error("All kong tiles must be the same");
    const idx = player.hand.findIndex((h) => h.id === t.id);
    if (idx === -1) throw new Error("Kong tile not in hand");
    player.hand.splice(idx, 1);
  }

  const meld: Meld = {
    type: "concealed_kong",
    tiles: tiles,
  };
  player.revealed.push(meld);
  s.isAfterKong = true;

  // Draw replacement from end of wall
  if (s.wall.length > 0) {
    const replacement = s.wall.splice(s.wall.length - 1, 1)[0];
    player.hand.push(replacement);
    s.hasDrawn = true;
    const handLenBeforeFlowers = player.hand.length;

    if (isFlower(replacement)) {
      s = handleFlowers(s, s.currentTurn);
    }
    markDrawn(s, s.currentTurn);
    return finishFlowerPull(state, s, s.currentTurn, handLenBeforeFlowers);
  } else {
    s.status = "finished";
    s.hasDrawn = false;
  }

  return s;
}

/**
 * Execute adding a tile to an existing pong to make a kong (加槓).
 */
export function executeAddKong(
  state: MahjongGameState,
  tile: Tile
): MahjongGameState {
  assertNotSwapping(state);
  let s = cloneState(state);
  const player = s.players[s.currentTurn];

  // Find a revealed pong with matching tile key
  const k = tileKey(tile);
  const meldIdx = player.revealed.findIndex(
    (m) => m.type === "pong" && tileKey(m.tiles[0]) === k
  );
  if (meldIdx === -1) {
    throw new Error("No matching pong found for add kong");
  }

  // Remove tile from hand
  const handIdx = player.hand.findIndex((t) => t.id === tile.id);
  if (handIdx === -1) throw new Error("Tile not in hand");
  player.hand.splice(handIdx, 1);

  // Upgrade pong to kong
  player.revealed[meldIdx].type = "kong";
  player.revealed[meldIdx].tiles.push(tile);
  s.isAfterKong = true;

  // Draw replacement
  if (s.wall.length > 0) {
    const replacement = s.wall.splice(s.wall.length - 1, 1)[0];
    player.hand.push(replacement);
    s.hasDrawn = true;
    const handLenBeforeFlowers = player.hand.length;

    if (isFlower(replacement)) {
      s = handleFlowers(s, s.currentTurn);
    }
    markDrawn(s, s.currentTurn);
    return finishFlowerPull(state, s, s.currentTurn, handLenBeforeFlowers);
  } else {
    s.status = "finished";
    s.hasDrawn = false;
  }

  return s;
}

/**
 * 手上可以加槓的牌：和自己已碰的刻子同一種牌。
 */
export function canAddKong(player: PlayerState): Tile[] {
  const pongKeys = new Set(
    player.revealed.filter((m) => m.type === "pong").map((m) => tileKey(m.tiles[0]))
  );
  return player.hand.filter((t) => pongKeys.has(tileKey(t)));
}

/**
 * 宣告加槓（當前玩家）。
 * - 沒人能搶：直接完成加槓並補摸一張（同 executeAddKong）
 * - 有人能胡這張：先不完成，把牌放進 lastDiscard（from=加槓者）、
 *   設 pendingAddKong，pendingActions 只列能胡的人，等他們胡或 pass
 */
export function startAddKong(
  state: MahjongGameState,
  tile: Tile
): MahjongGameState {
  assertNotSwapping(state);
  const seat = state.currentTurn;
  const player = state.players[seat];
  // 只能在自己剛摸進（或補進）一張牌後加槓：吃碰後 hasDrawn 也是 true，碰完馬上加槓等於把上家打的牌槓走
  if (!state.hasDrawn || state.drawnTileId === undefined || state.lastDiscard || state.pendingAddKong || state.pendingFlowerRob) {
    throw new Error("現在不能加槓");
  }
  if (!canKongNow(state)) {
    throw new Error("牌牆剩 16 張，不能再槓");
  }
  if (!canAddKong(player).some((t) => t.id === tile.id)) {
    throw new Error("這張牌不能加槓");
  }

  const s = cloneState(state);
  const p = s.players[seat];
  p.hand = p.hand.filter((t) => t.id !== tile.id);
  s.lastDiscard = { tile, from: seat };
  s.pendingAddKong = { seat, tile };

  const robbers = [...new Set(getAvailableActions(s).map((a) => a.playerSeat))];
  if (robbers.length === 0) {
    return executeAddKong(state, tile);
  }
  s.pendingActions = { discardFrom: seat, potentialActors: robbers, passedActors: [] };
  return s;
}

/**
 * 搶槓窗口裡沒人胡（全部 pass）：把牌還給加槓者並完成加槓、補摸一張。
 */
export function completeAddKong(state: MahjongGameState): MahjongGameState {
  assertNotSwapping(state);
  if (!state.pendingAddKong) throw new Error("沒有等待中的加槓");
  const { seat, tile } = state.pendingAddKong;
  const s = cloneState(state);
  s.players[seat].hand.push(tile);
  s.currentTurn = seat;
  s.lastDiscard = null;
  s.pendingAddKong = undefined;
  s.pendingActions = undefined;
  return executeAddKong(s, tile);
}

// ---------------------------------------------------------------------------
// Declare Win
// ---------------------------------------------------------------------------

// 地胡的條件，改這兩個常數即可：
//   DIHU_CHI_BREAKS：有人「吃」過是否也破地胡（老闆確認：吃、碰、槓都破）
//   DIHU_RON_FROM_ANY：胡其他閒家第一輪打的牌是否也算（目前：只有胡莊家打的牌算）
const DIHU_CHI_BREAKS = true;
const DIHU_RON_FROM_ANY = false;

/**
 * 地胡：閒家在自己第一次摸牌（還沒打過牌）時胡，自摸或胡莊家打的牌都算；
 * 在那之前只要任何人吃、碰、明槓、暗槓過就不算。
 */
function isDiHu(s: MahjongGameState, player: PlayerState, isSelfDraw: boolean): boolean {
  if (player.isDealer || player.discards.length > 0) return false;
  const broken = s.players.some((p) =>
    p.revealed.some((m) => m.type !== "chi" || DIHU_CHI_BREAKS)
  );
  if (broken) return false;
  if (isSelfDraw) return true;
  return DIHU_RON_FROM_ANY || s.lastDiscard?.from === s.dealerSeat;
}

/**
 * A player declares win.
 * - isSelfDraw: true if the player drew the winning tile themselves
 * - For ron (not self-draw), the winning tile is lastDiscard
 */
export function declareWin(
  state: MahjongGameState,
  seat: number,
  isSelfDraw: boolean
): MahjongGameState {
  assertNotSwapping(state);
  if (isGuoShui(state, seat)) {
    throw new Error("現在不能胡");
  }
  const s = cloneState(state);
  const player = s.players[seat];

  let winTile: Tile;
  let concealed: Tile[];

  if (isSelfDraw) {
    // The last tile drawn is the winning tile (last in hand)
    winTile = player.hand[player.hand.length - 1];
    concealed = [...player.hand];
  } else {
    // Winning off someone else's discard
    if (!s.lastDiscard) {
      throw new Error("No discard to win from");
    }
    winTile = s.lastDiscard.tile;
    concealed = [...player.hand, winTile];
  }

  // Verify it's a winning hand
  if (!isWinningHand(concealed, player.revealed.length, liguOn(s))) {
    throw new Error("Not a winning hand");
  }

  // 門風 = relative to 開門 seat (door opener). Door=東(1), next CCW=南(2), etc.
  // Fallback to dealerSeat if dice haven't been rolled yet.
  const refSeat = s.doorSeat ?? s.dealerSeat;
  const seatWindOffset = (seat - refSeat + 4) % 4;
  const seatWind = seatWindOffset + 1; // 1=東 2=南 3=西 4=北

  const scoringCtx: ScoringContext = {
    concealed,
    revealed: player.revealed,
    winTile,
    isSelfDraw,
    isDealer: player.isDealer,
    seatWind,
    prevalentWind: s.prevalentWind,
    flowers: player.flowers,
    // 剩 16 張就流局（drawTile），所以「沒有可摸的牌」是 drawableCount＝0，不是牌牆空了（原本 wall.length === 0 永遠不會成立）
    isLastTile: drawableCount(s) === 0,
    isAfterKong: s.isAfterKong,
    isRobbingKong: !isSelfDraw && !!s.pendingAddKong,
    isTing: !!s.tingSeats?.includes(seat),
    ligu: liguOn(s),
    // 天胡：莊家在打出第一張牌前胡（isFirstRound 會在第一次打牌時關掉）。
    // 開局先暗槓再補牌胡是槓上開花，不是天胡：天胡要莊家還沒有任何槓
    isFirstDraw: player.isDealer
      ? s.isFirstRound && player.revealed.length === 0
      : isDiHu(s, player, isSelfDraw),
  };

  const score = calculateScore(scoringCtx);

  // 莊家 / 連 N / 拉 N 台：只有「付錢或收錢其中一方是莊家」的那筆才算。
  //   - 莊家胡：莊家 1 台已由 scoring.ts 處理；若 consecutive>0 再加 連/拉
  //   - 非莊家自摸：加 莊家(斷) 1 台 + 連N + 拉N，settlement 只向莊家收這段
  //   - 非莊家胡莊家放的槍：加 莊家(斷) 1 台 + 連N + 拉N，莊家全付
  //   - 非莊家胡非莊家放的槍：不加，莊家也不用付
  const consecutive = s.roundInfo?.dealerConsecutive ?? 0;
  const dealerPays = isSelfDraw || s.lastDiscard?.from === s.dealerSeat;
  if (player.isDealer) {
    if (consecutive > 0) {
      score.fans.push({ name: `連${consecutive}`, value: consecutive });
      score.fans.push({ name: `拉${consecutive}`, value: consecutive });
      score.totalFan += consecutive * 2;
    }
  } else if (dealerPays) {
    // 斷莊：莊家 1 台 + 連N + 拉N — 只由莊家付
    score.fans.push({ name: "莊家(斷)", value: 1 });
    score.totalFan += 1;
    if (consecutive > 0) {
      score.fans.push({ name: `連${consecutive}`, value: consecutive });
      score.fans.push({ name: `拉${consecutive}`, value: consecutive });
      score.totalFan += consecutive * 2;
    }
  }

  // Append to winners array (一炮三響 support). Keep `winner` as the first
  // entry for UI back-compat. Caller is responsible for status finalization.
  const entry: WinnerEntry = {
    seat,
    score,
    winTile,
    from: isSelfDraw ? null : s.lastDiscard!.from, // 放槍、搶槓都記那張牌的來源
    waits: waitsOf(concealed, winTile.id, player.revealed.length, liguOn(s)),
  };
  // 帳號專屬的自摸特效：只有自摸才帶（胡別人打的牌、搶槓不帶），大牌自摸也帶
  const winFx = isSelfDraw ? selfDrawWinFx(player) : undefined;
  if (winFx) entry.winFx = winFx;
  // 一砲多響：winners 和 winner 一律照順位（離放槍的人最近的下家優先）排，不照誰先按（老闆 2026-10-22）
  s.winners = sortByWinnerPriority(s, [...(s.winners ?? []), entry]);
  s.winner = s.winners[0];

  return s;
}

// ---------------------------------------------------------------------------
// Advance Turn
// ---------------------------------------------------------------------------

/**
 * Move to the next player's turn (after discard and no one acts).
 */
export function advanceTurn(state: MahjongGameState): MahjongGameState {
  const s = cloneState(state);
  s.currentTurn = nextSeat(s.currentTurn);
  s.hasDrawn = false;
  s.isAfterKong = false;
  return s;
}

// ---------------------------------------------------------------------------
// Check for draw game
// ---------------------------------------------------------------------------

/**
 * Check if the game should end in a draw (流局/荒牌).
 */
export function isDraw(state: MahjongGameState): boolean {
  return state.wall.length <= 16 && state.status === "playing";
}

/**
 * Apply 雙響/三響 rule to state.winners in place:
 *   1 winner → unchanged
 *   2 winners (ron) → keep only the highest-priority seat (closest CCW to
 *                     the discarder); the other forfeits their hu.
 *   3 winners → unchanged (一炮三響, all win simultaneously).
 * Also resyncs state.winner to winners[0] after filtering.
 */
export function applyWinnerOrderRule(state: MahjongGameState): MahjongGameState {
  const s = cloneState(state);
  const winners = s.winners ?? [];
  if (winners.length === 0) return s;
  // Self-draw scenarios never have length 2; only ron can have multi-winners.
  // 三響也照順位排（三家都胡，只影響顯示順序：結算標題是順位第一的那家）
  const sorted = sortByWinnerPriority(s, winners);
  s.winners = sorted.length === 2 ? [sorted[0]] : sorted;
  s.winner = sorted[0];
  return s;
}

/** 一砲多響的順位：離放槍（或加槓）的人最近的下家優先；不是放槍（自摸等單一贏家）時原樣 */
function sortByWinnerPriority(state: MahjongGameState, winners: WinnerEntry[]): WinnerEntry[] {
  const discarder = state.lastDiscard?.from ?? -1;
  const priority = (seat: number) => (discarder >= 0 ? (seat - discarder - 1 + 4) % 4 : seat);
  return [...winners].sort((a, b) => priority(a.seat) - priority(b.seat));
}

// ---------------------------------------------------------------------------
// Settlement (結算)
// ---------------------------------------------------------------------------

/**
 * Calculate point settlement for a finished game.
 * 自摸: 三家各付 (底 + 台數 × 台)
 * 放槍: 放槍者付 (底 + 台數 × 台)
 * 流局: no payment
 * 連莊: adds dealerConsecutive as extra 台 (拉莊)
 */
/**
 * 這局真正算胡的人（結算和整場統計共用）：流局回空陣列。
 * Rule: only 三響 (3 winners) may all hu simultaneously. With exactly 2
 * winners on a single discard (雙響), only the highest-priority seat —
 * closest in CCW order to the discarder — actually gets the hu; the other
 * forfeits. (Self-draw can only have 1 winner, so length === 2 implies ron.)
 */
export function settledWinners(state: MahjongGameState): WinnerEntry[] {
  let winners = state.winners && state.winners.length > 0
    ? state.winners.slice()
    : state.winner ? [state.winner] : [];
  if (winners.length === 0 || winners[0].seat < 0) return [];
  if (winners.length === 2) winners = sortByWinnerPriority(state, winners).slice(0, 1);
  return winners;
}

/** 這個胡算不算自摸：自摸、八仙過海（三家都付）算；放槍、搶槓、七搶一（只有 1 張花的人付）不算。整場統計和斗內計數共用 */
export function isSelfDrawWin(w: WinnerEntry): boolean {
  return w.from == null;
}

/** 把這局的胡牌、放槍、自摸加進整場統計（會直接改 s；每局結算時呼叫一次） */
export function tallyHandStats(s: MahjongGameState): void {
  const st = s.handStats ?? { wins: [0, 0, 0, 0], dealIns: [0, 0, 0, 0], selfDraws: [0, 0, 0, 0] };
  const winners = settledWinners(s);
  let dealIn: number | null = null;
  for (const w of winners) {
    st.wins[w.seat]++;
    // 自摸、八仙過海：三家都付，算自摸；放槍、搶槓、七搶一：記那張牌的來源（七搶一＝那 1 張花的人）
    if (isSelfDrawWin(w)) st.selfDraws[w.seat]++;
    else dealIn = w.from ?? null;
  }
  if (dealIn !== null) st.dealIns[dealIn]++;
  s.handStats = st;
}

/**
 * 骰規（決策 334）：看三顆骰子（不看順序）決定這局的加台和倍數；沒有效果的骰型回 null。
 * 紅豹子 111、444 先判（＋2 台再 ×2），再判豹子（×2）、全紅（114、144：＋2 台）、順子（123、234、345、456：＋1 台）
 */
export function diceRuleBonus(dice: [number, number, number]): DiceRuleBonus | null {
  const [a, b, c] = [...dice].sort((x, y) => x - y);
  const d: [number, number, number] = [dice[0], dice[1], dice[2]];
  if (a === c) {
    return a === 1 || a === 4 ? { kind: "red_triple", dice: d, addFan: 2, multiplier: 2 } : { kind: "triple", dice: d, addFan: 0, multiplier: 2 };
  }
  if ([a, b, c].every((x) => x === 1 || x === 4)) return { kind: "all_red", dice: d, addFan: 2, multiplier: 1 };
  if (b === a + 1 && c === b + 1) return { kind: "straight", dice: d, addFan: 1, multiplier: 1 };
  return null;
}

export function calculateSettlement(state: MahjongGameState): Settlement {
  const settings = state.roomSettings;
  if (!settings) {
    return { deltas: [0, 0, 0, 0], reason: "draw", fanTotal: 0, paymentPerPlayer: 0 };
  }

  const { basePoints, fanPoints } = settings;
  const deltas = [0, 0, 0, 0];

  const winners = settledWinners(state);
  if (winners.length === 0) {
    // 流局
    return { deltas, reason: "draw", fanTotal: 0, paymentPerPlayer: 0 };
  }

  // 骰規：有開才看這局的骰子；每一筆都加台（add）、整筆乘倍（mul）。沒開或骰型沒效果時 add＝0、mul＝1，算法和原本完全一樣
  const bonus = settings.diceRule && state.dice ? diceRuleBonus(state.dice) : null;
  const add = bonus?.addFan ?? 0;
  const mul = bonus?.multiplier ?? 1;
  const withDice = <T extends Settlement>(r: T): T => (bonus ? { ...r, diceRule: bonus } : r);

  const dealerSeat = state.dealerSeat;
  const consecutive = state.roundInfo?.dealerConsecutive ?? 0;
  // 斷莊罰 (只在非莊家贏時由莊家單獨支付)：
  //   莊家 1 台 + 連N 台 + 拉N 台 = 1 + 2*consecutive
  const streakFan = 1 + consecutive * 2;

  // Self-draw can only be a single winner.
  // 八仙過海也是三家都付，照自摸算（莊家台已在 finishFlowerWin 加好）；七搶一照放槍算（2026-10-22）
  // 天胡一定是莊家自摸，但不另算自摸台（2026-10-21），所以看台名時要把天胡也算進來
  const isSelfDraw = winners.length === 1 &&
    (winners[0].score.fans.some(f => f.name.includes("自摸") || f.name === "天胡" || f.name === "八仙過海"));

  if (isSelfDraw) {
    const winnerSeat = winners[0].seat;
    const totalFan = winners[0].score.totalFan;
    const isDealerWin = winnerSeat === dealerSeat;
    if (isDealerWin) {
      // 莊家自摸：三家各付 (底+台×台)
      const payment = (basePoints + (totalFan + add) * fanPoints) * mul;
      for (let i = 0; i < 4; i++) {
        if (i === winnerSeat) deltas[i] = payment * 3;
        else deltas[i] = -payment;
      }
      return withDice({ deltas, reason: "self_draw", fanTotal: totalFan + add, paymentPerPlayer: payment });
    }
    // 非莊家自摸：兩家閒家各付 baseFans 部分；莊家額外多付 streakFan 部分（骰規的加台三家都加、整筆三家都乘）
    const baseFans = Math.max(0, totalFan - streakFan) + add;
    const nonDealerPayment = (basePoints + baseFans * fanPoints) * mul;
    const dealerPayment = nonDealerPayment + streakFan * fanPoints * mul;
    let winnerGain = 0;
    for (let i = 0; i < 4; i++) {
      if (i === winnerSeat) continue;
      const pay = i === dealerSeat ? dealerPayment : nonDealerPayment;
      deltas[i] = -pay;
      winnerGain += pay;
    }
    deltas[winnerSeat] = winnerGain;
    return withDice({
      deltas,
      reason: "self_draw",
      fanTotal: totalFan + add,
      paymentPerPlayer: nonDealerPayment, // representative non-dealer share
    });
  }

  // 放槍 / 一炮多響: discarder pays each winner their individual (底+台×台).
  // 莊家台只在這筆的一方是莊家時才有，已由 declareWin 依此加進 totalFan
  // （莊家胡、或莊家放槍），所以這裡一律由放槍者照 totalFan 付，莊家不另付。
  // 付錢的人：贏家記的來源（放槍、搶槓＝那張牌的來源，七搶一＝那 1 張花的人）
  const loserSeat = winners[0].from ?? state.lastDiscard?.from ?? -1;
  let totalFanSum = 0;
  let paymentSum = 0;
  if (loserSeat >= 0) {
    for (const w of winners) {
      // 一炮多響：每位胡的人各自加台、各自乘倍
      const payment = (basePoints + (w.score.totalFan + add) * fanPoints) * mul;
      deltas[w.seat] += payment;
      deltas[loserSeat] -= payment;
      totalFanSum += w.score.totalFan + add;
      paymentSum += payment;
    }
  }
  return withDice({
    deltas,
    reason: "win",
    fanTotal: totalFanSum,
    paymentPerPlayer: winners.length === 1 ? paymentSum : Math.round(paymentSum / winners.length),
  });
}

// ---------------------------------------------------------------------------
// Next Game (下一局)
// ---------------------------------------------------------------------------

/** 這局打完後莊家留莊（連莊）：莊家胡（一砲多響裡有莊家也算）或流局 */
function dealerStays(state: MahjongGameState): boolean {
  const winnerSeats = (state.winners && state.winners.length > 0
    ? state.winners.map(w => w.seat)
    : state.winner ? [state.winner.seat] : []);
  const isDealerWin = winnerSeats.includes(state.dealerSeat);
  const isDrawGame = winnerSeats.length === 0 || winnerSeats[0] < 0;
  return isDealerWin || isDrawGame;
}

/**
 * Determine if all rounds are complete.
 * 最後一局莊家留莊（莊家胡或流局）時還沒結束，照連莊規則繼續打，直到下莊才結束。
 */
export function isAllRoundsComplete(state: MahjongGameState): boolean {
  if (!state.roomSettings || !state.roundInfo) return true;
  const { totalRounds } = state.roomSettings;
  const { currentRound, currentGame } = state.roundInfo;
  const totalGames = totalRounds * 4;
  const currentGameNumber = (currentRound - 1) * 4 + currentGame;
  return currentGameNumber >= totalGames && !dealerStays(state);
}

/**
 * Prepare state for the next game in a multi-round session.
 * - 莊家胡 or 流局 → 連莊 (dealer stays)
 * - Otherwise → dealer rotates to next seat
 * - When dealer rotates past initial dealer → next 圈
 * - Deals new tiles automatically
 */
export function startNextGame(state: MahjongGameState): MahjongGameState {
  if (!state.roomSettings || !state.roundInfo) {
    throw new Error("No round settings");
  }

  let s = cloneState(state);
  const ri = { ...s.roundInfo! };

  // Determine if dealer stays (dealer wins as part of multi-winner also counts)
  if (dealerStays(s)) {
    ri.dealerConsecutive++;
  } else {
    // Dealer rotates
    ri.dealerConsecutive = 0;
    const newDealer = nextSeat(s.dealerSeat);
    s.dealerSeat = newDealer;

    // Check if we've gone around (new dealer is back to initialDealerSeat)
    if (newDealer === ri.initialDealerSeat) {
      // Next 圈
      ri.currentRound++;
      ri.currentGame = 1;
    } else {
      ri.currentGame++;
    }
  }

  s.roundInfo = ri;

  // Update prevalent wind based on current round
  // 第1圈=東風圈(1), 第2圈=南風圈(2), etc.
  s.prevalentWind = ((ri.currentRound - 1) % 4) + 1;

  // Reset game state for new deal
  s.status = "playing";
  s.winner = undefined;
  s.winners = undefined;
  s.settlement = undefined;
  s.lastDiscard = null;
  s.turnCount = 0;
  s.isFirstRound = true;
  s.isAfterKong = false;
  s.hasDrawn = false;
  s.pendingActions = undefined;
  s.pendingAddKong = undefined;
  s.pendingFlowerRob = undefined;
  s.tingSeats = undefined;
  s.eyeSeats = undefined;
  s.guoShuiSeats = undefined;
  s.pongPassKeys = undefined;
  s.chiForbid = undefined;
  s.gameOver = false;

  // Reset players
  for (const p of s.players) {
    p.hand = [];
    p.revealed = [];
    p.flowers = [];
    p.discards = [];
    p.isDealer = p.seat === s.dealerSeat;
  }

  // Deal new tiles
  s = dealTiles(s);

  return s;
}
