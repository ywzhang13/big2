// 撿紅點牌桌版面（小宜〈撿紅點設計稿第二版〉README §2）。純資料＋純函式，畫面和測試共用。
//   座標原點是舞台左上角，單位 px：以橫式 844×390 為基準（和十三支、大老二同一個，決策 141），整個舞台再等比縮放、置中（desk.tsx 的 useStage）。
//   桌布鋪滿整個螢幕；圖上左右各 47 是 iPhone 的安全區，東西都排在 x 47～797 裡面。
//   只做橫式（老闆決策 15，2026-12-09）：直拿手機時蓋麻將的「請把手機轉成橫向」提示。
//   座位方向（老柯 API.md §2、§11）：座位 +1＝下一家，逆時針，所以 +1 畫在自己的右手邊、+2 對家、+3 左手邊。
import type { Card, Seat } from "@/lib/pickred";
import { BACK_ROT, NO_FILL, STAGE_H, STAGE_W, type Fill } from "@/components/gameTable/layout";

/** 手機怎麼橫拿：沒有瀏海那一側要往外移多少（決策 150；只有橫式，決策 15），版面函式都吃這個。LAND＝沒有瀏海、電腦 */
export type Orient = Fill;
export const LAND: Orient = NO_FILL;
/** 最外緣的基準 x：左家名牌左緣、右家名牌右緣 */
export const EDGE = { l: 50, r: 794 };
/** 中間那組（看板、海底、手牌、對家、提示、吃牌特效）跟著移一半，離兩邊名牌才一樣寬 */
export const midShift = (o: Orient) => (o.er - o.el) / 2;
/** 畫面上的四個位置：b＝自己（下）、r＝右家（座位 +1）、t＝對家（+2）、l＝左家（+3） */
export type Spot = "b" | "r" | "t" | "l";
const SPOTS: Spot[] = ["b", "r", "t", "l"];
/** 這個座位在 me 的畫面上畫在哪一邊（逆時針：下 → 右 → 上 → 左） */
export const spotOf = (seat: Seat, me: Seat): Spot => SPOTS[(seat - me + 4) % 4];

type XY = [number, number];
export interface Geo {
  W: number; H: number;
  plate: Record<Spot, XY>;            // 名牌左上角（88×44）
  backs: Record<Exclude<Spot, "b">, XY>; // 他家第一張牌背的中心（見 BACK、backPose）
  board: [number, number, number, number]; // 中央看板 x,y,w,h
  bd: { row: number; col: number; font: number }; // 看板上下兩列高、左右兩欄寬、分數字級
  deck: [number, number];             // 牌堆一張的寬高
  tip: XY;                            // 莊家的底牌小牌（28×39）
  sea: [number, number];              // 海底一張
  hand: { x: number; y: number; w: number; h: number; step: number };
  note: number;                       // 提示橫幅的 y（水平置中）
  chat: XY; info: XY;
  cutBig: [number, number];           // 莊家看切到的牌：放大的尺寸
  cutStrip: { w: number; h: number; pad: number }; // 切牌牌列每張、左右邊距
}

const BASE: Geo = {
  W: STAGE_W, H: STAGE_H,
  plate: { t: [378, 4], l: [50, 121], r: [706, 121], b: [131, 325] },
  backs: { t: [487, 26], l: [94, 186], r: [750, 186] },
  board: [358, 120, 128, 112], bd: { row: 22, col: 37, font: 18 },
  deck: [38, 53], tip: [53, 328], sea: [44, 62],
  hand: { x: 227, y: 285, w: 60, h: 84, step: 66 },
  note: 238, chat: [745, 317], info: [97, 15],
  cutBig: [96, 134], cutStrip: { w: 44, h: 62, pad: 53 },
};
/** 這個拿法的版面：左邊那組往左 el、右邊那組往右 er、中間那組移 midShift；切牌、重洗、切到的牌是蓋全桌的，照舊置中 */
export function geo(o: Orient): Geo {
  const m = midShift(o), g = BASE, at = ([x, y]: XY, dx: number): XY => [x + dx, y];
  return {
    ...g,
    plate: { t: at(g.plate.t, m), l: at(g.plate.l, -o.el), r: at(g.plate.r, o.er), b: at(g.plate.b, -o.el) },
    backs: { t: at(g.backs.t, m), l: at(g.backs.l, -o.el), r: at(g.backs.r, o.er) },
    board: [g.board[0] + m, g.board[1], g.board[2], g.board[3]],
    tip: at(g.tip, -o.el), info: at(g.info, -o.el), chat: at(g.chat, o.er),
    hand: { ...g.hand, x: g.hand.x + m },
  };
}

/** 海底 26 個固定位置（中心 x,y、角度），依使用順序：離看板近的先用（小宜〈統一方案規格〉9-3；角度最多 ±6°） */
export const SEA_SLOTS: readonly [number, number, number][] = [
    [328, 158, 2], [387, 84, 5], [457, 83, -3], [516, 160, -2], [328, 236, 2], [516, 230, 4], [328, 88, -2], [516, 89, 2],
    [275, 162, 3], [569, 160, -3], [275, 231, -6], [569, 234, 4], [569, 84, -2], [275, 86, 2], [222, 164, 4], [622, 158, 6],
    [222, 228, 2], [622, 235, -5], [622, 84, 4], [222, 87, 3], [169, 161, -3], [675, 156, 2], [675, 230, 2], [169, 237, 2],
    [675, 85, -2], [169, 86, -4],
];
export const SLOT_COUNT = 26;

/** 牌在舞台上的樣子：中心點、角度、寬高、正反面 */
export interface Pose { x: number; y: number; a: number; w: number; h: number; up: boolean }

/** 海底第 i 個位置的牌；超過 26 張時疊在第 1 個位置起、往右下錯開 14px（README §2-3） */
export function seaPose(o: Orient, i: number): Pose {
  const [w, h] = BASE.sea, m = midShift(o);
  if (i < SLOT_COUNT) { const [x, y, a] = SEA_SLOTS[i]; return { x: x + m, y, a, w, h, up: true }; }
  const k = i - SLOT_COUNT, [x, y, a] = SEA_SLOTS[k % SLOT_COUNT];
  return { x: x + m + 14, y: y + 14, a, w, h, up: true };
}

/** 自己第 i 張手牌（共 n 張，不滿 6 張時置中）；lift＝浮起來的高度 */
export function handPose(o: Orient, i: number, n: number, lift = 0): Pose {
  const g = geo(o).hand;
  const x = g.x + ((6 - n) * g.step) / 2 + i * g.step;
  return { x: x + g.w / 2, y: g.y + g.h / 2 - lift, a: 0, w: g.w, h: g.h, up: true };
}

export const boardCenter = (o: Orient): XY => { const [x, y, w, h] = geo(o).board; return [x + w / 2, y + h / 2]; };
/** 牌堆最上面那張 */
export function pilePose(o: Orient): Pose { const [x, y] = boardCenter(o), [w, h] = geo(o).deck; return { x, y, a: 0, w, h, up: false }; }
/** 翻開的牌：在牌堆原地放大 */
/** 翻出來的牌：就在牌堆最上面那張的位置、一樣大（決策 49：原地翻上來，不是浮上來） */
export function flipPose(o: Orient): Pose { const [x, y] = boardCenter(o), [w, h] = geo(o).deck; return { x, y, a: 0, w, h, up: true }; }
/** 他家牌背（決策 142）：30×42、每張錯開 14；朝各自方向，轉向和大老二、十三支同一份（左 90°、右 −90°、對家 180°） */
export const BACK = { w: 30, h: 42, step: 14 };
/** 他家第 i 張牌背：對家往右排、左右家往下排；張數變少時從最後一張拿掉。發牌飛到這裡、出牌從這裡飛出 */
export function backPose(o: Orient, s: Exclude<Spot, "b">, i: number): Pose {
  const [x, y] = geo(o).backs[s], d = i * BACK.step;
  return { x: s === "t" ? x + d : x, y: s === "t" ? y : y + d, a: BACK_ROT[s], w: BACK.w, h: BACK.h, up: false };
}
/** 吃到的牌收到那家的名牌（縮成 40%）；得分區小牌子拿掉了（決策 20） */
export function capPose(o: Orient, s: Spot): Pose {
  const [x, y] = geo(o).plate[s], [w, h] = geo(o).sea;
  return { x: x + 44, y: y + 22, a: 0, w: w * 0.4, h: h * 0.4, up: true };
}
/** 莊家的底牌小牌 */
export function tipPose(o: Orient): Pose { const [x, y] = geo(o).tip; return { x: x + 14, y: y + 19.5, a: 0, w: 28, h: 39, up: true }; }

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
export const TIMING = { play: 440, hold: 400, collect: 360, flip: 450, flipHold: 500, flipFly: 440, toSea: 440, pop: 300, bot: 800, botChoose: 900 } as const;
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
  return y < geo(o).hand.y - 8 ? { kind: "table" } : { kind: "hand" };
}
