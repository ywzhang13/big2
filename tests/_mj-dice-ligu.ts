// 麻將開房玩法（決策 333／334 第一批）：骰規的骰型與結算、嚦咕嚦咕開關。純函式，不碰資料庫。
//   ① 骰型：216 種擲法全部比對（不看順序）；② 放槍、莊家自摸、閒家自摸（含連莊）、一炮多響、八仙過海、七搶一都照算，流局不算
//   ③ 骰規關（沒設、設 false）或骰型沒效果：結算和原本一模一樣，也不帶 diceRule；④ 嚦咕嚦咕關：不能胡、不算聽、不給 8 台；開：照舊
import { calculateSettlement, diceRuleBonus, eyeDiscardOptions, liguOn, ownTurnActions } from "../lib/mahjong/gameLogic";
import { findWaitingTiles, isWinningHand } from "../lib/mahjong/winCheck";
import { calculateScore } from "../lib/mahjong/scoring";
import { waitsLeft } from "../lib/mahjong/tingInfo";
import type { MahjongGameState, RoomSettings, WinnerEntry } from "../lib/mahjong/gameState";
import type { Tile, TileSuit } from "../lib/mahjong/tiles";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}\n   預期=${JSON.stringify(e)} 實際=${JSON.stringify(a)}`);
}

// ---------- ① 骰型 ----------
{
  const want = (sorted: string) => {
    if (sorted === "111" || sorted === "444") return ["red_triple", 2, 2];
    if (/^(\d)\1\1$/.test(sorted)) return ["triple", 0, 2];
    if (sorted === "114" || sorted === "144") return ["all_red", 2, 1];
    if (["123", "234", "345", "456"].includes(sorted)) return ["straight", 1, 1];
    return null;
  };
  const bad: string[] = [];
  const seen: Record<string, number> = {};
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) {
    const r = diceRuleBonus([a, b, c]);
    const got = r ? [r.kind, r.addFan, r.multiplier] : null;
    const w = want([a, b, c].sort().join(""));
    if (JSON.stringify(got) !== JSON.stringify(w) || (r && JSON.stringify(r.dice) !== JSON.stringify([a, b, c]))) bad.push(`${a}${b}${c}=${JSON.stringify(got)}`);
    const k = r?.kind ?? "none";
    seen[k] = (seen[k] ?? 0) + 1;
  }
  eq(bad, [], "D1 216 種擲法逐一比對：順子 123／234／345／456 不看順序＋1 台、114／144＋2 台、222／333／555／666 ×2、111／444 先＋2 台再 ×2，其他沒效果；dice 照原本順序帶出");
  // 順子 4 種 × 6 種排列＝24；全紅 2 種 × 3 種排列＝6；豹子 4、紅豹子 2；其餘 180
  eq(Object.fromEntries(Object.entries(seen).sort()), { all_red: 6, none: 180, red_triple: 2, straight: 24, triple: 4 }, "D2 各骰型出現次數：順子 24、全紅 6、豹子 4、紅豹子 2、沒效果 180（合計 216）");
  eq([diceRuleBonus([3, 1, 2])?.kind, diceRuleBonus([6, 4, 5])?.kind, diceRuleBonus([4, 1, 4])?.kind, diceRuleBonus([1, 3, 5]), diceRuleBonus([1, 1, 2])],
    ["straight", "straight", "all_red", null, null], "D3 例：312、645 是順子；414 是全紅；135、112 沒效果");
}

// ---------- ② ③ 結算 ----------
const BASE = 100, FAN = 20;
const pl = (seat: number, dealer: boolean) => ({ id: "p" + seat, name: "P" + seat, seat, hand: [], revealed: [], flowers: [], discards: [], isDealer: dealer });
function game(o: { winners: WinnerEntry[]; dice: [number, number, number]; rule?: boolean; dealer?: number; consecutive?: number }): MahjongGameState {
  const dealer = o.dealer ?? 0;
  const settings: RoomSettings = { totalRounds: 1, basePoints: BASE, fanPoints: FAN, ...(o.rule === undefined ? {} : { diceRule: o.rule }) };
  return {
    roomCode: "T", status: "finished", players: [0, 1, 2, 3].map((s) => pl(s, s === dealer)), wall: [], currentTurn: 0, lastDiscard: null,
    dealerSeat: dealer, prevalentWind: 1, turnCount: 9, hasDrawn: false, isFirstRound: false, isAfterKong: false,
    roomSettings: settings, roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: o.consecutive ?? 0, initialDealerSeat: 0 },
    playerScores: [0, 0, 0, 0], dice: o.dice, winners: o.winners, winner: o.winners[0],
  } as MahjongGameState;
}
const W = (seat: number, fans: [string, number][], from?: number): WinnerEntry =>
  ({ seat, ...(from === undefined ? {} : { from }), score: { fans: fans.map(([name, value]) => ({ name, value })), totalFan: fans.reduce((a, [, v]) => a + v, 0) } }) as WinnerEntry;

const STRAIGHT: [number, number, number] = [2, 4, 3], ALLRED: [number, number, number] = [4, 1, 1], TRIPLE: [number, number, number] = [5, 5, 5];
const REDTRIPLE: [number, number, number] = [4, 4, 4], NONE: [number, number, number] = [1, 3, 6];
const pay = (fan: number, add: number, mul: number) => (BASE + (fan + add) * FAN) * mul;

// 放槍：p2 胡 p1 打的，3 台
{
  const ws = () => [W(2, [["門清", 1], ["獨聽", 1], ["紅中", 1]], 1)];
  const row = (dice: [number, number, number]) => { const r = calculateSettlement(game({ winners: ws(), dice, rule: true })); return [r.deltas, r.fanTotal, r.paymentPerPlayer, r.diceRule?.kind ?? null]; };
  eq([row(STRAIGHT), row(ALLRED), row(TRIPLE), row(REDTRIPLE)],
    [[[0, -pay(3, 1, 1), pay(3, 1, 1), 0], 4, 180, "straight"], [[0, -pay(3, 2, 1), pay(3, 2, 1), 0], 5, 200, "all_red"],
     [[0, -pay(3, 0, 2), pay(3, 0, 2), 0], 3, 320, "triple"], [[0, -pay(3, 2, 2), pay(3, 2, 2), 0], 5, 400, "red_triple"]],
    "S1 放槍（3 台，底 100、每台 20）：順子 180、全紅 200、豹子 (100＋60)×2＝320、紅豹子 (100＋100)×2＝400，只有放槍的人付");
}
// 莊家自摸：三家各付
{
  const r = calculateSettlement(game({ winners: [W(0, [["自摸", 1], ["莊家", 1], ["門清", 1], ["平胡", 2]])], dice: REDTRIPLE, rule: true }));
  eq([r.reason, r.deltas, r.fanTotal, r.paymentPerPlayer, r.diceRule], ["self_draw", [pay(5, 2, 2) * 3, -pay(5, 2, 2), -pay(5, 2, 2), -pay(5, 2, 2)], 7, 480,
    { kind: "red_triple", dice: [4, 4, 4], addFan: 2, multiplier: 2 }], "S2 莊家自摸 5 台遇紅豹子：三家各付 (100＋7×20)×2＝480，莊家收 1440；結算帶 diceRule");
}
// 閒家自摸、莊家連 1（莊家多付 莊1＋連1＋拉1＝3 台）
{
  const ws = () => [W(1, [["自摸", 1], ["門清", 1], ["紅中", 1], ["莊家", 1], ["連1", 1], ["拉1", 1]])]; // 6 台，其中 3 台是莊家那段
  const run = (dice: [number, number, number]) => calculateSettlement(game({ winners: ws(), dice, rule: true, consecutive: 1 })).deltas;
  eq([run(STRAIGHT), run(REDTRIPLE)],
    [[-(pay(3, 1, 1) + 3 * FAN), pay(3, 1, 1) * 2 + pay(3, 1, 1) + 3 * FAN, -pay(3, 1, 1), -pay(3, 1, 1)],
     [-(pay(3, 2, 2) + 3 * FAN * 2), pay(3, 2, 2) * 2 + pay(3, 2, 2) + 3 * FAN * 2, -pay(3, 2, 2), -pay(3, 2, 2)]],
    "S3 閒家自摸（莊家連 1）：三家都加台、整筆都乘；順子 閒 180、莊 240；紅豹子 閒 (100＋5×20)×2＝400、莊 400＋3×20×2＝520");
}
// 一炮多響：p1、p2 都胡 p3 打的，各自加台、各自乘
{
  // 一炮三響三家都算（兩家胡只算順位優先的那一家，是原本的規則，骰規不改）
  const three = () => [W(0, [["莊家", 1], ["獨聽", 1]], 3), W(1, [["門清", 1], ["獨聽", 1], ["紅中", 1]], 3), W(2, [["清一色", 8]], 3)];
  const r = calculateSettlement(game({ winners: three(), dice: TRIPLE, rule: true }));
  eq([r.deltas, r.fanTotal, r.diceRule?.kind], [[pay(2, 0, 2), pay(3, 0, 2), pay(8, 0, 2), -(pay(2, 0, 2) + pay(3, 0, 2) + pay(8, 0, 2))], 13, "triple"],
    "S4 一炮三響遇豹子：p0 (100＋40)×2＝280、p1 (100＋60)×2＝320、p2 (100＋160)×2＝520，放槍的 p3 付 1120");
  const s = calculateSettlement(game({ winners: three(), dice: STRAIGHT, rule: true }));
  eq([s.deltas, s.fanTotal], [[pay(2, 1, 1), pay(3, 1, 1), pay(8, 1, 1), -(pay(2, 1, 1) + pay(3, 1, 1) + pay(8, 1, 1))], 16], "S5 一炮三響遇順子：三位胡家各＋1 台（160、180、280），fanTotal 各加 1");
  const two = calculateSettlement(game({ winners: [W(1, [["門清", 1], ["獨聽", 1]], 3), W(2, [["清一色", 8]], 3)], dice: TRIPLE, rule: true }));
  eq([two.deltas.filter((d) => d > 0).length, two.diceRule?.kind], [1, "triple"], "S5b 兩家同時胡：照原本規則只算一家，那一家照樣 ×2");
}
// 開局花胡：八仙過海（照自摸，三家付）、七搶一（照放槍，只有那 1 張花的人付）
{
  const bx = calculateSettlement(game({ winners: [W(2, [["八仙過海", 8], ["莊家", 1]])], dice: ALLRED, rule: true }));
  eq([bx.reason, bx.deltas, bx.diceRule?.kind], ["self_draw", [-320, -300, 920, -300], "all_red"],
    "S6 八仙過海（p2，9 台含莊家 1 台）遇全紅：照自摸三家付，閒家各 100＋10×20＝300、莊家 300＋20＝320");
  const qq = calculateSettlement(game({ winners: [W(1, [["七搶一", 8]], 3)], dice: TRIPLE, rule: true }));
  eq([qq.reason, qq.deltas], ["win", [0, pay(8, 0, 2), 0, -pay(8, 0, 2)]], "S7 七搶一（p1 搶 p3 的花）遇豹子：只有 p3 付 (100＋160)×2＝520");
}
// 流局不算
{
  const r = calculateSettlement(game({ winners: [], dice: REDTRIPLE, rule: true }));
  eq([r.reason, r.deltas, r.fanTotal, "diceRule" in r], ["draw", [0, 0, 0, 0], 0, false], "S8 流局遇紅豹子：不算骰規，全部 0、不帶 diceRule");
}
// ③ 骰規關、或骰型沒效果：和原本完全一樣
{
  const cases: (() => WinnerEntry[])[] = [
    () => [W(2, [["門清", 1], ["獨聽", 1], ["紅中", 1]], 1)],
    () => [W(0, [["自摸", 1], ["莊家", 1], ["門清", 1], ["平胡", 2]])],
    () => [W(1, [["自摸", 1], ["門清", 1], ["紅中", 1], ["莊家", 1], ["連1", 1], ["拉1", 1]])],
    () => [W(1, [["門清", 1], ["獨聽", 1]], 3), W(2, [["清一色", 8]], 3)],
    () => [W(0, [["莊家", 1], ["獨聽", 1]], 3), W(1, [["門清", 1], ["獨聽", 1], ["紅中", 1]], 3), W(2, [["清一色", 8]], 3)],
    () => [W(2, [["八仙過海", 8], ["莊家", 1]])],
    () => [W(1, [["七搶一", 8]], 3)],
    () => [],
  ];
  const bad: string[] = [];
  const allDice: [number, number, number][] = [];
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) allDice.push([a, b, c]);
  cases.forEach((ws, i) => {
    const base = JSON.stringify(calculateSettlement(game({ winners: ws(), dice: NONE, consecutive: i === 2 ? 1 : 0 })));
    for (const d of allDice) for (const rule of [undefined, false] as const) {
      const got = JSON.stringify(calculateSettlement(game({ winners: ws(), dice: d, rule, consecutive: i === 2 ? 1 : 0 })));
      if (got !== base) bad.push(`case${i} ${d.join("")} rule=${rule}`);
    }
    const none = JSON.stringify(calculateSettlement(game({ winners: ws(), dice: NONE, rule: true, consecutive: i === 2 ? 1 : 0 })));
    if (none !== base) bad.push(`case${i} 沒效果骰型 rule=true`);
  });
  eq(bad, [], "S9 骰規沒設／設 false：8 種結束方式 × 216 種擲法，結算和原本逐字相同（不帶 diceRule）；骰規開但骰到 136 這種沒效果的，也和原本相同");
}

// ---------- ④ 嚦咕嚦咕開關 ----------
let nextId = 1;
const t = (k: string): Tile => ({ id: nextId++, suit: k[0] as TileSuit, rank: parseInt(k.slice(1), 10), display: k });
const tiles = (s: string) => s.split(" ").filter(Boolean).map(t);
const LG16 = "m1 m1 m5 m5 p3 p3 p7 p7 s2 s2 z2 z2 s9 s9 s9 p9"; // 6 對＋1 刻＋單張 p9：只有嚦咕嚦咕聽 p9
const BOTH = "m1 m1 m2 m2 m3 m3 p1 p1 p2 p2 p3 p3 s5 s5 s5 z1 z1"; // 7 對＋1 刻，也拆得成 4 順＋1 刻＋對
const sc = (concealed: Tile[], ligu?: boolean) => {
  const w = concealed[concealed.length - 1];
  return calculateScore({ concealed, revealed: [], winTile: w, isSelfDraw: false, isDealer: false, seatWind: 3, prevalentWind: 1, flowers: [],
    isLastTile: false, isAfterKong: false, isRobbingKong: false, isFirstDraw: false, ...(ligu === undefined ? {} : { ligu }) });
};
{
  const hand = [...tiles(LG16), t("p9")];
  eq([isWinningHand(hand), isWinningHand(hand, 0, true), isWinningHand(hand, 0, false)], [true, true, false], "L1 7 對＋1 刻：開（預設、true）可以胡；關就不能胡");
  eq([findWaitingTiles(tiles(LG16)), findWaitingTiles(tiles(LG16), 0, false)], [["p9"], []], "L2 聽牌：開時聽 p9；關時不算聽");
  const on = sc([...tiles(LG16), t("p9")]);
  eq([on.fans.some((f) => f.name === "嚦咕嚦咕" && f.value === 8), sc([...tiles(LG16), t("p9")], true).totalFan === on.totalFan], [true, true], "L3 開：照舊 8 台嚦咕嚦咕");
  const bothOn = sc(tiles(BOTH)), bothOff = sc(tiles(BOTH), false);
  eq([bothOn.fans.some((f) => f.name === "嚦咕嚦咕"), bothOff.fans.some((f) => f.name === "嚦咕嚦咕"), bothOff.totalFan > 0, isWinningHand(tiles(BOTH), 0, false)], [true, false, true, true],
    "L4 同一手也拆得成一般胡：關時照一般胡算台，不會出現嚦咕嚦咕");
  const view = { hand: tiles(LG16), players: [0, 1, 2, 3].map((seat) => ({ seat, revealed: [], discards: [] })) };
  eq([waitsLeft(view, 1).map((w) => w.key), waitsLeft({ ...view, ligu: false }, 1), waitsLeft({ ...view, ligu: true }, 1).map((w) => w.key)], [["p9"], [], ["p9"]],
    "L5 聽牌提示（tingInfo）：沒帶、ligu:true 聽 p9；ligu:false 不聽");
}
{
  // 牌局：p1 剛摸到 p9 湊成嚦咕嚦咕；看伺服器給不給「胡」，眼牌選項（打出後還聽不聽）
  const mk = (liguLigu?: boolean) => {
    const s = game({ winners: [], dice: NONE, rule: false });
    s.status = "playing"; s.winners = undefined; s.winner = undefined;
    if (liguLigu !== undefined) s.roomSettings = { ...s.roomSettings!, liguLigu };
    s.players.forEach((p) => (p.discards = tiles("z7")));
    s.players[1].hand = [...tiles(LG16), t("p9")];
    s.currentTurn = 1; s.hasDrawn = true; s.drawnTileId = s.players[1].hand[16].id; s.wall = tiles(Array(40).fill("m9").join(" "));
    return s;
  };
  const wins = (s: MahjongGameState) => ownTurnActions(s, 1).some((a) => a.type === "win");
  eq([wins(mk()), wins(mk(true)), wins(mk(false))], [true, true, false], "L6 自摸：沒設、開時有「胡」；關時沒有");
  eq([liguOn(mk()), liguOn(mk(true)), liguOn(mk(false))], [true, true, false], "L7 liguOn：沒設＝開");
  const eye = (s: MahjongGameState) => { s.players[1].hand = [...tiles(LG16), t("z6")]; s.drawnTileId = s.players[1].hand[16].id; return eyeDiscardOptions(s, 1).map((x) => x.display); };
  eq([eye(mk()).includes("z6"), eye(mk(false))], [true, []], "L8 眼牌：開時打 z6 後聽 p9 可以宣告；關時打哪張都不聽，不能宣告");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
