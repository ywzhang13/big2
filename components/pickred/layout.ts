// 撿紅點牌桌版面（小宜〈撿紅點設計稿第二版〉README §2）。純資料＋純函式，畫面和測試共用。
//   座標原點是舞台左上角，單位 px：以橫式 852×393 為基準，整個舞台再等比縮放（PrPlay 的 useStage）。
//   只做橫式（老闆決策 15，2026-12-09）：直拿手機時蓋麻將的「請把手機轉成橫向」提示。
//   座位方向（老柯 API.md §2、§11）：座位 +1＝下一家，逆時針，所以 +1 畫在自己的右手邊、+2 對家、+3 左手邊。
import type { Card, Seat } from "@/lib/pickred";

/** 只有橫式（決策 15）；參數保留，版面函式都吃這個 */
export type Orient = "land";
/** 畫面上的四個位置：b＝自己（下）、r＝右家（座位 +1）、t＝對家（+2）、l＝左家（+3） */
export type Spot = "b" | "r" | "t" | "l";
const SPOTS: Spot[] = ["b", "r", "t", "l"];
/** 這個座位在 me 的畫面上畫在哪一邊（逆時針：下 → 右 → 上 → 左） */
export const spotOf = (seat: Seat, me: Seat): Spot => SPOTS[(seat - me + 4) % 4];

type XY = [number, number];
export interface Geo {
  W: number; H: number;
  plate: Record<Spot, XY>;            // 名牌左上角（88×44）
  backs: Record<Exclude<Spot, "b">, XY>; // 他家手牌牌背左上角（20×28，每張錯開 11）
  board: [number, number, number, number]; // 中央看板 x,y,w,h
  bd: { row: number; col: number; font: number }; // 看板上下兩列高、左右兩欄寬、分數字級
  deck: [number, number];             // 牌堆一張的寬高
  flip: [number, number];             // 翻出來的牌（蓋在牌堆上、放大、金框）
  tip: XY;                            // 莊家的底牌小牌（28×39）
  sea: [number, number];              // 海底一張
  hand: { x: number; y: number; w: number; h: number; step: number };
  note: number;                       // 提示橫幅的 y（水平置中）
  chat: XY; info: XY;
  cutBig: [number, number];           // 莊家看切到的牌：放大的尺寸
  cutStrip: { w: number; h: number; pad: number }; // 切牌牌列每張、左右邊距
}

export const GEO: Record<Orient, Geo> = {
  land: {
    W: 852, H: 393,
    plate: { t: [382, 4], l: [14, 126], r: [750, 126], b: [112, 338] },
    backs: { t: [478, 12], l: [16, 176], r: [752, 176] },
    board: [362, 130, 128, 112], bd: { row: 22, col: 37, font: 18 },
    deck: [38, 53], flip: [42, 59], tip: [20, 340], sea: [44, 62],
    hand: { x: 231, y: 303, w: 60, h: 84, step: 66 },
    note: 248, chat: [796, 341], info: [50, 14],
    cutBig: [96, 134], cutStrip: { w: 44, h: 62, pad: 40 },
  },
};

/** 海底 26 個固定位置（中心 x,y、角度），依使用順序：離看板近的先用（README §2-3，小宜 .work/slots.cjs 算好的表） */
export const SEA_SLOTS: Record<Orient, readonly [number, number, number][]> = {
  land: [
    [326, 167, 3], [393, 89, 9], [463, 88, -5], [533, 172, -3], [330, 254, 3], [527, 247, 7], [323, 98, -3], [531, 95, 3],
    [264, 174, 5], [589, 171, -5], [262, 249, -10], [589, 252, 7], [585, 89, -3], [261, 91, 3], [201, 176, 6], [654, 169, 10],
    [202, 245, 3], [648, 253, -9], [653, 89, 7], [196, 92, 5], [144, 173, -5], [713, 167, 4], [708, 247, 3], [140, 255, 3],
    [715, 90, -3], [135, 91, -6],
  ],
};
export const SLOT_COUNT = 26;

/** 牌在舞台上的樣子：中心點、角度、寬高、正反面 */
export interface Pose { x: number; y: number; a: number; w: number; h: number; up: boolean }

/** 海底第 i 個位置的牌；超過 26 張時疊在第 1 個位置起、往右下錯開 14px（README §2-3） */
export function seaPose(o: Orient, i: number): Pose {
  const [w, h] = GEO[o].sea;
  if (i < SLOT_COUNT) { const [x, y, a] = SEA_SLOTS[o][i]; return { x, y, a, w, h, up: true }; }
  const k = i - SLOT_COUNT, [x, y, a] = SEA_SLOTS[o][k % SLOT_COUNT];
  return { x: x + 14, y: y + 14, a, w, h, up: true };
}

/** 自己第 i 張手牌（共 n 張，不滿 6 張時置中）；lift＝浮起來的高度 */
export function handPose(o: Orient, i: number, n: number, lift = 0): Pose {
  const g = GEO[o].hand;
  const x = g.x + ((6 - n) * g.step) / 2 + i * g.step;
  return { x: x + g.w / 2, y: g.y + g.h / 2 - lift, a: 0, w: g.w, h: g.h, up: true };
}

export const boardCenter = (o: Orient): XY => { const [x, y, w, h] = GEO[o].board; return [x + w / 2, y + h / 2]; };
/** 牌堆最上面那張 */
export function pilePose(o: Orient): Pose { const [x, y] = boardCenter(o), [w, h] = GEO[o].deck; return { x, y, a: 0, w, h, up: false }; }
/** 翻開的牌：在牌堆原地放大 */
export function flipPose(o: Orient): Pose { const [x, y] = boardCenter(o), [w, h] = GEO[o].flip; return { x, y, a: 0, w, h, up: true }; }
/** 他家手牌牌背那一疊的中心（出牌從這裡飛出） */
export function backsPose(o: Orient, s: Exclude<Spot, "b">): Pose {
  const [x, y] = GEO[o].backs[s];
  return { x: x + 16, y: y + 14, a: 0, w: 20, h: 28, up: false };
}
/** 吃到的牌收到那家的名牌（縮成 40%）；得分區小牌子拿掉了（決策 20） */
export function capPose(o: Orient, s: Spot): Pose {
  const [x, y] = GEO[o].plate[s], [w, h] = GEO[o].sea;
  return { x: x + 44, y: y + 22, a: 0, w: w * 0.4, h: h * 0.4, up: true };
}
/** 莊家的底牌小牌 */
export function tipPose(o: Orient): Pose { const [x, y] = GEO[o].tip; return { x: x + 14, y: y + 19.5, a: 0, w: 28, h: 39, up: true }; }

/** 牌轉了角度之後的外框（軸對齊） */
export function rotatedBox(p: Pose): { x0: number; y0: number; x1: number; y1: number } {
  const t = (Math.abs(p.a) * Math.PI) / 180;
  const w = p.w * Math.cos(t) + p.h * Math.sin(t), h = p.h * Math.cos(t) + p.w * Math.sin(t);
  return { x0: p.x - w / 2, y0: p.y - h / 2, x1: p.x + w / 2, y1: p.y + h / 2 };
}

/** 海底：位置陣列（null＝空位）。牌被吃走那格空出來、其他牌不動；新牌放「順序最前面的空位」（README §2-3 第二版） */
export type SeaSlots = (Card | null)[];
export function seaPut(slots: SeaSlots, card: Card): { slots: SeaSlots; index: number } {
  const out = [...slots];
  let i = out.indexOf(null);
  if (i < 0) { i = out.length; out.push(card); } else out[i] = card;
  return { slots: out, index: i };
}
export function seaTake(slots: SeaSlots, id: string): SeaSlots {
  const out = slots.map((c) => (c && c.id === id ? null : c));
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}
/** 照引擎給的海底（順序不一定一樣）對齊到目前的位置：還在的牌留在原位，不在的拿掉，新的放進空位 */
export function seaSync(slots: SeaSlots, sea: readonly Card[]): SeaSlots {
  const ids = new Set(sea.map((c) => c.id));
  let out: SeaSlots = slots.map((c) => (c && ids.has(c.id) ? c : null));
  const have = new Set(out.filter(Boolean).map((c) => c!.id));
  for (const c of sea) if (!have.has(c.id)) out = seaPut(out, c).slots;
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}

/** 每回合動畫秒數（毫秒）。老闆決策 17（2026-12-09）整體放慢、參考十三支（亮牌一墩 1.5 秒、翻面 0.25 秒）：
 *  出牌飛行 ×2（0.22 → 0.44）、落到要吃的牌上停 0.5 秒再收；翻牌先翻開（0.45）停 0.5 秒，再飛到可以吃的牌（0.44）一樣停 0.5 秒再收。
 *  收進名牌 0.36；沒吃到：飛到海底空位 0.44。電腦想 0.8 秒才出牌。 */
export const TIMING = { play: 440, hold: 500, collect: 360, flip: 450, flipHold: 500, flipFly: 440, toSea: 440, pop: 300, bot: 800, botChoose: 900 } as const;
/** 一個回合（出牌吃＋翻牌吃，最長的情況）從出牌到收完 */
export const ROUND_MAX_MS = TIMING.play + TIMING.hold + TIMING.collect + TIMING.flip + TIMING.flipHold + TIMING.flipFly + TIMING.hold + TIMING.collect;

/** 點 (x,y) 在不在這張轉了角度的牌裡（多 pad 的寬容範圍，手指比較好對準） */
export function hitPose(p: Pose, x: number, y: number, pad = 6): boolean {
  const t = (-p.a * Math.PI) / 180, dx = x - p.x, dy = y - p.y;
  const lx = dx * Math.cos(t) - dy * Math.sin(t), ly = dx * Math.sin(t) + dy * Math.cos(t);
  return Math.abs(lx) <= p.w / 2 + pad && Math.abs(ly) <= p.h / 2 + pad;
}
/** 拖曳放開的位置在哪裡：可以吃的那張海底牌、桌面（手牌列上面）、還是放回手牌列 */
export function dropTarget(o: Orient, sea: readonly (Card | null)[], cands: readonly string[], x: number, y: number): { kind: "sea"; id: string } | { kind: "table" } | { kind: "hand" } {
  for (let i = sea.length - 1; i >= 0; i--) {
    const c = sea[i];
    if (c && cands.includes(c.id) && hitPose(seaPose(o, i), x, y)) return { kind: "sea", id: c.id };
  }
  return y < GEO[o].hand.y - 8 ? { kind: "table" } : { kind: "hand" };
}
