// 麻將開局動畫的時間表（決策 334／336，小宜規格 v1 第 3 節、v2 第 2、5 節）：擲骰 → 抓牌 → 補花 → 理牌 → 換三張。
// 前端動畫和之後伺服器的開局等待時間都要讀這一份（比照 pace.ts 的 FLOWER_FX_MS），數字只改這裡。
// 擲骰接在抓牌前面（diceMs 之後才開始抓牌）；換三張接在理牌後面（end 之後），常數在檔案最後。

/** 抓牌：4 輪，每輪 0.4 秒；每輪照「莊家 → 下家 → 對家 → 上家」各差 0.1 秒出發，每疊飛 0.22 秒 */
export const DEAL_ROUNDS = 4;
export const DEAL_ROUND_MS = 400;
export const DEAL_SEAT_GAP_MS = 100;
export const DEAL_FLY_MS = 220;
/** 莊家第 17 張：抓完 4 輪才飛，飛 0.2 秒 */
export const DEAL_EXTRA_MS = 200;
/** 抓牌整段（4 輪＋第 17 張）＝1.8 秒 */
export const DEAL_MS = DEAL_ROUNDS * DEAL_ROUND_MS + DEAL_EXTRA_MS;

/** 補花第一輪 0.9 秒：抬起 0.2 → 停 0.4 → 飛進花牌膠囊 0.3（同時補進來的牌從中央飛回原位） */
export const FLOWER_LIFT_MS = 200;
export const FLOWER_HOLD_MS = 400;
export const FLOWER_OUT_MS = 300;
export const FLOWER_ROUND_MS = FLOWER_LIFT_MS + FLOWER_HOLD_MS + FLOWER_OUT_MS;
/** 補到又是花：多一輪 0.6 秒；第三輪以後和第二輪併在一起播，不再加時間 */
export const FLOWER_EXTRA_ROUND_MS = 600;
/** 補進來那張的金框亮多久 */
export const FLOWER_MARK_MS = 300;

/** 理牌：整排蓋起來 0.25 → 停 0.15 → 翻開（已排好）0.3。每張翻 0.12 秒、相鄰差 8ms，由左到右像波浪 */
export const SORT_COVER_MS = 250;
export const SORT_HOLD_MS = 150;
export const SORT_OPEN_MS = 300;
export const SORT_TILE_FLIP_MS = 120;
export const SORT_TILE_STAGGER_MS = 8;

/** 第 round 輪（0..3）、照莊家起算第 k 家（0＝莊家…3＝上家）的那一疊什麼時候出發 */
export const grabStartMs = (round: number, k: number) => round * DEAL_ROUND_MS + k * DEAL_SEAT_GAP_MS;

/** 補花要幾毫秒：沒人有花＝0；最多一輪＝0.9；兩輪以上＝1.5 */
export function flowerPhaseMs(maxRounds: number): number {
  if (maxRounds <= 0) return 0;
  return FLOWER_ROUND_MS + (maxRounds > 1 ? FLOWER_EXTRA_ROUND_MS : 0);
}

export type OpeningTimeline = {
  dealStart: number;
  extraStart: number; // 第 17 張出發
  dealEnd: number;
  flowerStart: number;
  flowerEnd: number;
  coverStart: number;
  openStart: number;
  end: number;
};

/** 整段時間點（毫秒，0＝抓牌開始；startMs 留給之後接在擲骰後面） */
export function openingTimeline(maxFlowerRounds: number, startMs = 0): OpeningTimeline {
  const dealStart = startMs;
  const extraStart = dealStart + DEAL_ROUNDS * DEAL_ROUND_MS;
  const dealEnd = dealStart + DEAL_MS;
  const flowerStart = dealEnd;
  const flowerEnd = flowerStart + flowerPhaseMs(maxFlowerRounds);
  const coverStart = flowerEnd;
  const openStart = coverStart + SORT_COVER_MS + SORT_HOLD_MS;
  const end = openStart + SORT_OPEN_MS;
  return { dealStart, extraStart, dealEnd, flowerStart, flowerEnd, coverStart, openStart, end };
}

// ---------------------------------------------------------------- 擲骰（小宜規格 v2 第 2-1 節）
export type DiceKind = "none" | "straight" | "red" | "triple" | "redtriple";
/** 滾動 0.9 → 停住 0.3 → 骰型演出（看骰型）→ 收回 0.35 */
export const DICE_ROLL_MS = 900;
export const DICE_LAND_MS = 300;
export const DICE_BACK_MS = 350;
export const DICE_SHOW_MS: Record<DiceKind, number> = { none: 0, straight: 1100, red: 1100, triple: 1600, redtriple: 1900 };
/** 擲骰整段：沒中 1.55、順子／全紅 2.65、豹子 3.15、紅豹子 3.45 秒 */
export const diceMs = (kind: DiceKind) => DICE_ROLL_MS + DICE_LAND_MS + DICE_SHOW_MS[kind] + DICE_BACK_MS;

// ---------------------------------------------------------------- 換三張（小宜規格 v2 第 5 節）
export const SWAP_PICK_LIMIT_MS = 20000; // 選三張
export const SWAP_TAKE_LIMIT_MS = 10000; // 一個人拿三張合計
export const SWAP_DECIDE_LIMIT_MS = 10000; // 莊家決定要不要再換
export const SWAP_PLACE_MS = 350; // 蓋牌：三張滑到面前（相差 60ms）
export const SWAP_PLACE_STAGGER_MS = 60;
/** 拿到的一張：飛到手牌最右邊 0.3 → 亮框停 0.6 → 滑進排好的位置 0.3 → 金框淡掉 0.4 */
export const SWAP_FLY_MS = 300;
export const SWAP_STOP_MS = 600;
export const SWAP_SLIDE_MS = 300;
export const SWAP_MARK_FADE_MS = 400;
/** 最後一家：每疊剩一張，三張相差 0.1 秒自動飛過來 */
export const SWAP_LAST_STAGGER_MS = 100;
/** 閃字「再換一次」「開打」 */
export const SWAP_FLASH_MS = 800;
