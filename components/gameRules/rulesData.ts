// 玩法說明的內容（老闆 2026-12-08：三款遊戲左上角選單和大廳的「玩法說明」）。文字照小宜〈三款遊戲玩法說明介面文字稿〉2026-12-08，
// 規則照遊戲程式實際的算法（阿妍〈三款遊戲實際規則地圖〉2026-12-08）：
//   ・十三支、大老二：牌型大小、加墩數、花色點數、扣分倍數直接從規則常數算出來（lib/thirteen/hand.ts、score.ts；lib/big2/constants.ts、scoring.ts、big2/match.ts）
//   ・麻將：台數寫在算分程式裡（lib/mahjong/scoring.ts 的 fans.push、gameLogic.ts），沒有可以引用的表，所以這裡另列一份；
//     tests/_game-rules.ts 會讀算分程式的原始碼，核對每一種台的台數和這裡一樣、算分程式有的台這裡都有列
import { CAT, CAT_NAME, CAT_RANK, GHOST_CAT } from "@/lib/thirteen/hand";
import { buildDeck, GHOST_COUNT, GHOST_HAND_SIZE } from "@/lib/cards/deck";
import { SCORING } from "@/lib/thirteen/score";
import { RANK_VALUE, SUIT_VALUE, type Card } from "@/lib/big2/constants";
import { BIG2_SECTIONS } from "@/components/big2/room";
import { BIG2_TOTAL_HANDS, BIG2_TOTAL_HANDS_DEFAULT } from "@/lib/big2/match";
import { BIG2_BASE_SCORE_DEFAULT, BIG2_BASE_SCORE_MAX, BIG2_BASE_SCORE_MIN, scoreBreakdown } from "@/lib/big2/scoring";
import { makeCard, points, type Suit } from "@/lib/pickred/cards";
import { HANDS_PER_ROUND, MAX_BASE_SCORE } from "@/lib/pickred/match";
import { DOUBLE_AT, DOUBLE_ZERO_WIN, FIXED_LOSE, FIXED_WIN, PAR, RED_FIVE_LOSE, RED_FIVE_WIN, TONGSHA_AT, TOTAL_POINTS } from "@/lib/pickred/score";

export type RulesGame = "mahjong" | "thirteen" | "big2" | "pickred";
/** 分頁順序跟大廳一樣：大老二→麻將→十三支→撿紅點（老闆 2026-12-08；撿紅點 2026-12-09）；大廳打開停在第一個看得到的 */
export const RULES_GAMES: { id: RulesGame; name: string }[] = [
  { id: "big2", name: "大老二" },
  { id: "mahjong", name: "麻將" },
  { id: "thirteen", name: "十三支" },
  { id: "pickred", name: "撿紅點" },
];
/** 先不顯示的遊戲：選單那一列、大廳入口和分頁會一起藏起來（大老二 2026-12-13 接回，決策 127） */
export const RULES_HIDDEN: ReadonlySet<RulesGame> = new Set<RulesGame>();
/** 畫面上看得到的分頁 */
export const RULES_SHOWN = RULES_GAMES.filter((g) => !RULES_HIDDEN.has(g.id));
export const rulesShown = (game: string): game is RulesGame => RULES_SHOWN.some((g) => g.id === game);

/** 一列規則：第一行名稱＋數值（靠右），第二行說明 */
export interface RuleRow { name: string; value?: string; note: string }

// ───────── 麻將 ─────────

/**
 * 一種台：tai＝台數；code＝算分程式裡的台名（沒給＝和 name 一樣；null＝沒有單一台名，測試另外核對）。
 * 「每組 1 台」這類的 value 另外寫
 */
export interface MjTai extends RuleRow { tai: number; code?: string | null }
const t = (name: string, tai: number, note: string, extra: Partial<MjTai> = {}): MjTai => ({ name, tai, value: `${tai} 台`, note, ...extra });

export const MJ_MONEY: RuleRow[] = [
  { name: "每一筆", value: "底＋台數×每台", note: "台數照下面各種台型加起來" },
  { name: "自摸", note: "另外三家各付一筆" },
  { name: "放槍", note: "放槍的人付。同一張牌有好幾家胡，放槍的人要付給每一家，各照各的台數算" },
  { name: "流局", note: "牌牆剩 16 張還沒人胡就流局，不用付錢" },
  { name: "多種算法", note: "同一手牌有好幾種組法時，算台數最高的那一種" },
];

export const MJ_TAI_GROUPS: { title: string; items: MjTai[]; after?: string }[] = [
  { title: "莊家和連莊", items: [
    t("莊家", 1, "莊家胡牌，每一家多付 1 台；閒家自摸或莊家放槍，莊家多付 1 台"),
    t("連 N 拉 N", 1, "莊家連莊 N 次，莊家那 1 台之外再加「連 N」「拉 N」。例如連 2 拉 2 就是再加 4 台", { value: "各 N 台", code: null }),
  ], after: "莊家胡牌或流局，莊家繼續做莊，連莊次數加 1；其他情況換下一家做莊。" },
  { title: "胡牌方式", items: [
    t("自摸", 1, "自己摸到胡的那張牌"),
    t("門清", 1, "沒有吃、碰、明槓（只有暗槓也算門清），胡別人打的牌"),
    t("門清自摸", 3, "門清而且自摸。不再另外算門清、自摸"),
    t("獨聽", 1, "只聽一種牌，中洞、邊張、單吊都算"),
    t("全求人", 1, "5 組都是吃、碰、明槓來的，最後胡別人打的牌"),
    t("海底撈月", 1, "摸到最後一張可以摸的牌，自摸"),
    t("河底撈魚", 1, "最後一張摸完以後，胡別人打出來的牌"),
    t("槓上開花", 1, "暗槓、加槓補到自摸才算。明槓別人的牌補到能胡也不能胡（過水），打出不是聽的牌解除"),
    t("搶槓胡", 1, "別人碰了之後加槓的那張，剛好是你要胡的牌"),
  ] },
  { title: "牌型", items: [
    t("平胡", 2, "5 組都是順子，沒有字牌、沒有花牌，聽兩面，胡別人打的牌"),
    t("碰碰胡", 4, "5 組都是三張一樣的牌或槓"),
    t("三暗刻", 2, "自己手上湊成 3 組三張一樣的牌（不是碰來的）"),
    t("四暗刻", 5, "同上，4 組"),
    t("五暗刻", 8, "同上，5 組"),
    t("混一色", 4, "萬、筒、條只有其中一種，加上字牌"),
    t("清一色", 8, "整手只有萬、筒、條其中一種，沒有字牌"),
    t("字一色", 16, "整手都是字牌"),
    t("嚦咕嚦咕", 8, "7 個對子＋1 組三張一樣的牌，必須門清"),
  ], after: "胡別人打的牌時，用那張牌湊成的三張不算暗刻。" },
  { title: "中發白", items: [
    t("三元牌", 1, "中、發、白，三張一樣或槓，一組 1 台", { value: "每組 1 台" }),
    t("小三元", 4, "中、發、白其中兩種各三張，剩下一種當對子"),
    t("大三元", 8, "中、發、白各三張"),
  ] },
  { title: "風牌（東南西北）", items: [
    t("門風", 1, "開門決定每個人的座位風。湊到自己座位的風牌三張", { code: "風牌" }),
    t("圈風", 1, "湊到這一圈的風牌三張", { code: "風牌" }),
    t("小四喜", 8, "東南西北其中三種各三張，剩下一種當對子。圈風有三張的話再加 1 台"),
    t("大四喜", 16, "東南西北各三張"),
  ] },
  { title: "花牌", items: [
    t("正花", 1, "拿到和自己座位對應的花：東＝春、梅，南＝夏、蘭，西＝秋、菊，北＝冬、竹", { value: "每張 1 台", code: null }),
    t("春夏秋冬", 1, "四張全拿到。正花另外照算"),
    t("梅蘭菊竹", 1, "四張全拿到。正花另外照算"),
    t("七搶一", 8, "一家拿到 7 張花，另一家拿到剩下那 1 張，馬上結束。拿 1 張花的那家付錢", { code: null }),
    t("八仙過海", 8, "8 張花全拿到，馬上結束，另外三家都付"),
  ] },
  { title: "開局大牌", items: [
    t("天胡", 24, "莊家拿到牌就胡"),
    t("地胡", 8, "閒家還沒打過牌就胡：第一次摸牌自摸，或胡莊家打的牌。在這之前有人吃、碰、槓就不算"),
    t("MIGI", 8, "第一輪就聽牌並宣告眼牌（還沒有人吃、碰、槓）。宣告後不能換聽的牌，胡了才算", { code: "地聽" }),
  ] },
];

export const MJ_NO_DOUBLE: RuleRow[] = [
  { name: "天胡", note: "不另外算門清、自摸、門清自摸" },
  { name: "MIGI、嚦咕嚦咕", note: "不另外算門清、門清自摸；自摸只加 1 台" },
  { name: "MIGI 和地胡", note: "同時成立只算一個 8 台" },
  { name: "大三元、小三元", note: "不另外算三元牌每組 1 台" },
  { name: "大四喜、小四喜", note: "不另外算門風、圈風（小四喜的圈風 1 台除外）" },
  { name: "八仙過海、七搶一", note: "只算 8 台，不加其他牌型" },
];

/** 開房玩法（決策 333／334 第一批，〈規則定案-骰規-美國麻將-嚦咕開關〉§1、§2）：骰規四種骰型和嚦咕嚦咕開關。
 *  tests/_mj-dice-ui.ts 會拿 lib/mahjong/gameLogic.ts 的 diceRuleBonus 核對每種骰型的加台、倍數 */
export interface MjDiceRow extends RuleRow { kind: "straight" | "all_red" | "triple" | "red_triple"; addFan: number; multiplier: number; examples: [number, number, number][] }
export const MJ_DICE_RULE: MjDiceRow[] = [
  { kind: "straight", name: "順子", value: "＋1 台", note: "123、234、345、456", addFan: 1, multiplier: 1, examples: [[1, 2, 3], [2, 3, 4], [3, 4, 5], [4, 5, 6]] },
  { kind: "all_red", name: "全紅", value: "＋2 台", note: "1 和 4 混著出（114、144）", addFan: 2, multiplier: 1, examples: [[1, 1, 4], [1, 4, 4]] },
  { kind: "triple", name: "豹子", value: "×2", note: "三顆一樣（222、333、555、666），這局每一筆都 ×2", addFan: 0, multiplier: 2, examples: [[2, 2, 2], [3, 3, 3], [5, 5, 5], [6, 6, 6]] },
  { kind: "red_triple", name: "全紅豹子", value: "＋2 台再 ×2", note: "三顆都是 1 或都是 4（111、444）。全紅加上豹子：先加 2 台，這局每一筆再 ×2", addFan: 2, multiplier: 2, examples: [[1, 1, 1], [4, 4, 4]] },
];
export const MJ_DICE_NOTES: RuleRow[] = [
  { name: "看哪三顆", note: "每局開門擲的那三顆骰子，不另外擲，不看三顆的順序" },
  { name: "×2 怎麼算", note: "（底＋台數×每台）×2" },
  { name: "誰都算", note: "放槍、自摸（三家都照加、照乘）、好幾家同時胡（每一家各自算）、七搶一、八仙過海都算" },
  { name: "流局", note: "不算" },
];
/** 美國麻將（換三張）（決策 334 第二批、規則定案第 3 節；文字照小宜〈麻將-美國麻將-介面文字稿〉§1） */
export const MJ_SWAP: RuleRow[] = [
  { name: "什麼時候換", note: "每局大家補完花之後、莊家出第一張牌之前" },
  { name: "蓋 3 張", value: "限 20 秒", note: "四家各選 3 張手牌，蓋在自己面前。時間到還沒選，系統隨機選 3 張" },
  { name: "輪流拿牌", value: "每次限 10 秒", note: "從莊家開始照出牌順序，向另外三家各拿 1 張。看不到牌面，只能選第幾張；時間到隨機拿" },
  { name: "最後一家", note: "輪到莊家的上家時，每家面前剛好剩 1 張，直接拿走" },
  { name: "張數", note: "每人給 3 張、拿 3 張，手牌張數不變" },
  { name: "再換一次", value: "限 10 秒", note: "換完一次，莊家決定要不要再換。莊家要換，四家都一定要換；時間到就是不換" },
  { name: "最多幾次", value: "2 次", note: "換完第二次就開始打，沒有第三次" },
  { name: "開局大牌", note: "天胡、MIGI、開局眼牌都看全部換完之後的手牌。一拿到牌就能胡，也要先換" },
  { name: "七搶一、八仙過海", note: "補完花就湊成，馬上結束，這一局不換牌" },
  { name: "斷線或離開", note: "照時間到處理，不會卡住整桌" },
  { name: "觀戰", note: "看到的和被看的那一家一樣" },
];
export const MJ_LIGU_SWITCH: RuleRow = { name: "嚦咕嚦咕關掉", note: "7 個對子＋1 組三張一樣的牌不能胡，也不會提示聽這種牌" };

// ───────── 十三支（新開的房一律 v5 規則） ─────────

/** 顯示用的牌型名稱：程式的 CAT_NAME「同花順」是非黑桃的同花順 */
const thName = (cat: number) => (cat === CAT.STRAIGHT_FLUSH ? "同花順（不是黑桃）" : CAT_NAME[cat]);
const thRank = (cat: number) => CAT_RANK[cat] ?? cat;
const TH_DESC: Record<number, string> = {
  [CAT.FIVE_KIND]: "五張點數一樣", [CAT.LUCKY_FOUR]: "鐵支的四張剛好是彩金點數", [CAT.STRAIGHT_FLUSH]: "五張連號而且同花色",
  [CAT.SPADE_STRAIGHT_FLUSH]: "五張連號的黑桃", [CAT.FOUR_KIND]: "四張點數一樣", [CAT.LUCKY_FULL_HOUSE]: "葫蘆的三張剛好是彩金點數",
  [CAT.FULL_HOUSE]: "三張一樣＋一對", [CAT.FLUSH_TWO_PAIR]: "五張同花色，裡面有兩對（只有黑桃湊得到）",
  [CAT.FLUSH_PAIR]: "五張同花色，裡面有一對（只有黑桃湊得到）", [CAT.FLUSH]: "五張同花色", [CAT.STRAIGHT]: "五張連號",
  [CAT.LUCKY_THREE]: "三條的三張剛好是彩金點數", [CAT.THREE_KIND]: "三張點數一樣", [CAT.HIGH]: "以上都不是，比單張",
};
/** 中墩、尾墩的牌型由大到小（照 CAT_RANK，和比牌一樣） */
export const TH_RANKING: { name: string; desc?: string }[] = Object.values(CAT).slice().sort((a, b) => thRank(b) - thRank(a))
  .map((cat) => ({ name: thName(cat), desc: TH_DESC[cat] }));

/** 大牌加墩（v5 SCORING.BONUS_V5）：null＝這一墩沒有加墩（畫面顯示 —）。頭墩彩金衝三和衝三一樣，併在衝三那列（小宜稿 §待處理 4） */
export interface ThBonusRow { name: string; front: number | null; middle: number | null; back: number | null }
const v5 = SCORING.BONUS_V5;
const pos = (n: number | undefined) => (n ? n : null);
export const TH_BONUS_CATS: number[] = [CAT.THREE_KIND, CAT.LUCKY_FULL_HOUSE, CAT.FOUR_KIND, CAT.SPADE_STRAIGHT_FLUSH, CAT.STRAIGHT_FLUSH, CAT.LUCKY_FOUR, CAT.FIVE_KIND];
export const TH_BONUS: ThBonusRow[] = TH_BONUS_CATS.map((cat) => ({
  name: cat === CAT.THREE_KIND ? "三條（衝三）" : thName(cat),
  front: pos(v5.front[cat]), middle: pos(v5.middle[cat]), back: pos(v5.back[cat]),
}));
export const TH_EXTRA = {
  gun: SCORING.GUN_PENALTY,
  homeRun: SCORING.HOME_RUN_PENALTY_V4,
  luckyRowMin: SCORING.LUCKY_ROW_MIN,
  luckyPoint: SCORING.LUCKY_POINT,
};
/**
 * 鬼牌模式（老闆決策 85、86、112；〈鬼牌模式規則定案〉2026-12-10）：張數照 buildDeck／GHOST_HAND_SIZE，
 * 加墩照 BONUS_V5 的 GHOST_CAT 兩格和 SCORING.GHOST_BACK_STRAIGHT_FLUSH（tests/_game-rules.ts 核對）
 */
export const TH_GHOST = {
  ghosts: GHOST_COUNT,
  base: buildDeck().length,
  deck: buildDeck("ghost").length,
  hand: GHOST_HAND_SIZE,
  unused: GHOST_HAND_SIZE - 13,
  ghostThree: v5.front[GHOST_CAT.GHOST_THREE] ?? 0,
  ghostFiveMiddle: v5.middle[GHOST_CAT.GHOST_FIVE] ?? 0,
  ghostFiveBack: v5.back[GHOST_CAT.GHOST_FIVE] ?? 0,
  backStraightFlush: SCORING.GHOST_BACK_STRAIGHT_FLUSH,
};

// ───────── 大老二 ─────────

const SUIT_NAME: Record<string, string> = { S: "黑桃", H: "紅心", D: "方塊", C: "梅花" };
/** 點數大到小（照 RANK_VALUE） */
export const BIG2_RANKS: string[] = Object.entries(RANK_VALUE).sort((a, b) => b[1] - a[1]).map(([r]) => r);
/** 花色大到小（照 SUIT_VALUE） */
export const BIG2_SUITS: string[] = Object.entries(SUIT_VALUE).sort((a, b) => b[1] - a[1]).map(([s]) => SUIT_NAME[s]);
/** 剩 cards 張、其中 twos 張是 2 的倍數。算分程式沒有倍數和張數的常數，所以直接用 lib/big2/scoring.ts 算 */
const big2Times = (cards: number, twos = 0) => scoreBreakdown([...Array<Card>(twos).fill("2C"), ...Array<Card>(cards - twos).fill("3C")], 1).multiplier;
/** 結算：perTwo＝每留一張 2 乘多少；steps＝剩幾張以上再乘多少（一張一張試，倍數變了就是門檻） */
export const BIG2_PENALTY = {
  base: BIG2_BASE_SCORE_DEFAULT, min: BIG2_BASE_SCORE_MIN, max: BIG2_BASE_SCORE_MAX, perTwo: big2Times(1, 1),
  steps: Array.from({ length: 12 }, (_, i) => ({ at: i + 2, times: big2Times(i + 2) / big2Times(i + 1) })).filter((s) => s.times !== 1),
};
/** 扣分：剩 cards 張、其中 twos 張是 2、底分 base（正數＝扣幾分） */
export const big2Penalty = (cards: number, twos: number, base: number = BIG2_PENALTY.base) =>
  BIG2_PENALTY.steps.reduce((v, s) => (cards >= s.at ? v * s.times : v), cards * base * BIG2_PENALTY.perTwo ** twos);
/** 整場（決策 135、136、139）：局數、底分照建房畫面的選項。每局扣幾張房卡寫在資料庫函式 room_card_charge，沒有可以引用的常數，tests/_game-rules.ts 讀 SQL 核對 */
export const BIG2_MATCH = {
  hands: BIG2_TOTAL_HANDS, defaultHands: BIG2_TOTAL_HANDS_DEFAULT,
  bases: BIG2_SECTIONS.flatMap((s) => (s.kind === "custom" && s.key === "base" ? s.options : [])),
  cardsPerHand: 1,
};

// ───────── 撿紅點（小宜〈撿紅點玩法說明文字稿〉2026-12-09；數字照 lib/pickred 的規則常數） ─────────

export const PR = {
  total: TOTAL_POINTS, par: PAR, tongshaAt: TONGSHA_AT, doubleAt: DOUBLE_AT, fixedWin: FIXED_WIN, fixedLose: FIXED_LOSE,
  doubleZeroWin: DOUBLE_ZERO_WIN, redFiveWin: RED_FIVE_WIN, redFiveLose: RED_FIVE_LOSE, handsPerRound: HANDS_PER_ROUND, maxBase: MAX_BASE_SCORE,
};
const prPts = (suit: Suit, rank: number) => points(makeCard(suit, rank));
/** 牌的分數表（分數用 points() 算；tests/_game-rules.ts 核對每一列和全副合計） */
export const PR_POINTS: { name: string; value: string }[] = [
  { name: "梅花 A", value: String(prPts("C", 14)) },
  { name: "黑桃 A", value: String(prPts("S", 14)) },
  { name: "紅心 A、方塊 A", value: `各 ${prPts("H", 14)}` },
  { name: "紅色的 9、10、J、Q、K", value: `各 ${prPts("H", 9)}` },
  { name: "紅色的 2 到 8", value: "幾點就是幾分" },
  { name: "黑色的 2 到 K", value: String(prPts("S", 2)) },
];
