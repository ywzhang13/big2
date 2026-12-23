// 開局動畫某一個時間點（t 毫秒）畫面該長怎樣（純函式，動畫元件每一格呼叫；測試也直接驗）
import {
  DEAL_EXTRA_MS, DEAL_FLY_MS, DEAL_ROUNDS, FLOWER_EXTRA_ROUND_MS, FLOWER_HOLD_MS, FLOWER_LIFT_MS, FLOWER_MARK_MS, FLOWER_ROUND_MS,
  SORT_COVER_MS, SORT_TILE_FLIP_MS, SORT_TILE_STAGGER_MS, grabStartMs, openingTimeline, type OpeningTimeline,
} from "@/lib/mahjong/openingTimeline";
import type { Tile } from "@/lib/mahjong/tiles";
import type { DealTrace, FlowerSwap } from "./dealTrace";

export type Phase = "deal" | "flower" | "cover" | "hold" | "open" | "done";

/** 飛行中的一疊：to＝座位，slot0＝落在第幾個位置起（自己的手牌用），n＝幾張，p＝0..1 */
export type FlyStack = { key: string; to: number; slot0: number; n: number; p: number };
/** 我的手牌某一格 */
export type SlotView = {
  tile: Tile;
  hidden: boolean; // 還沒抓到（或補花時花飛出去、這格空著）
  back: boolean; // 顯示牌背
  flip: number; // 翻牌：0＝平的，1＝側立（rotateY 90°）
  lift: number; // 往上抬幾 px
  glow: boolean; // 花：金框外光＋「補花」
  mark: boolean; // 剛補進來（接在最右邊）：金框
};
/** 補花：花從 slot 飛到我的花牌膠囊（p 0..1） */
export type FlowerFly = { key: string; slot: number; tile: Tile; p: number };

export type DealFrame = {
  phase: Phase;
  shown: number[]; // 每家已經抓到幾張（別家牌背條顯示幾張）
  wall: number; // 中央看板剩餘張數
  plateFlowers: Tile[][]; // 名牌旁花牌膠囊顯示的花
  stacks: FlyStack[];
  slots: SlotView[]; // 我的手牌（0..15＋莊家 16＝摸牌格）
  flowerFly: FlowerFly[];
  pill: boolean; // 別家補花膠囊（整段補花期間）
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const bySeat = <T,>(f: (seat: number) => T) => [0, 1, 2, 3].map(f);

/** 補花：自己這一家每一段（第一輪、第二輪以後併成一段）要換的位置；第二段的最後結果取每個位置最後補到的那張 */
function mergedRounds(rounds: FlowerSwap[][]): FlowerSwap[][] {
  if (rounds.length <= 1) return rounds;
  const later = new Map<number, FlowerSwap>();
  for (const r of rounds.slice(1)) for (const sw of r) {
    const prev = later.get(sw.slot);
    later.set(sw.slot, prev ? { ...prev, repl: sw.repl } : sw);
  }
  return [rounds[0], [...later.values()]];
}

/** 規格的 cubic-bezier(.2,.8,.3,1)：給 0..1 的時間比例，回傳位置比例（抓牌一疊飛過去用；原本在 MjDealAnim，聲音也要算所以搬來） */
export function easeOut(p: number): number {
  const [x1, y1, x2, y2] = [0.2, 0.8, 0.3, 1];
  const bx = (s: number) => 3 * x1 * s * (1 - s) ** 2 + 3 * x2 * s * s * (1 - s) + s ** 3;
  const by = (s: number) => 3 * y1 * s * (1 - s) ** 2 + 3 * y2 * s * s * (1 - s) + s ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (bx(mid) < p) lo = mid; else hi = mid; }
  return by((lo + hi) / 2);
}
/** 一疊牌「落地」：走完 97% 的路（ease-out 最後一段幾乎不動，畫面上已經停了；原本等到 100% 才響，聽起來晚） */
export const LAND_K = 0.97;
const landP = (() => { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (easeOut(m) < LAND_K) lo = m; else hi = m; } return hi; })();

/** 抓牌、理牌的聲音（老闆 2026-12-24：聲音要對到畫面）。at＝從抓牌開始算的毫秒，對到畫面上那件事：
 *  tile＝每一疊落地（17 疊）、翻開整排落定；flip＝理牌蓋下去，第一張、中間、最後一張蓋平各一下（原本三下擠在開始蓋的 70ms 內） */
export type DealSfx = "tile" | "flip";
export function dealSfxCues(trace: DealTrace): { at: number; k: DealSfx }[] {
  const tl = timelineOf(trace);
  const cues: { at: number; k: DealSfx }[] = [];
  for (let r = 0; r < DEAL_ROUNDS; r++) for (let k = 0; k < 4; k++) cues.push({ at: Math.ceil(grabStartMs(r, k) + DEAL_FLY_MS * landP), k: "tile" });
  cues.push({ at: Math.ceil(tl.extraStart + DEAL_EXTRA_MS * landP), k: "tile" });
  const n = Math.max(...trace.hands.map((h) => h.length)); // 莊家 17 張那一排最長
  const flat = (start: number, i: number) => start + i * SORT_TILE_STAGGER_MS + SORT_TILE_FLIP_MS; // 第 i 張翻完、平躺
  for (const i of [0, Math.floor((n - 1) / 2), n - 1]) cues.push({ at: flat(tl.coverStart, i), k: "flip" });
  cues.push({ at: flat(tl.openStart, n - 1), k: "tile" });
  return cues.sort((a, b) => a.at - b.at);
}

export function maxFlowerRounds(trace: DealTrace): number {
  return Math.max(...trace.flowerRounds.map((r) => r.length));
}

export function timelineOf(trace: DealTrace): OpeningTimeline {
  return openingTimeline(maxFlowerRounds(trace));
}

/** 第 i 段補花的時間窗：[開始, 長度] */
function flowerWindow(tl: OpeningTimeline, i: number): [number, number] {
  return i === 0 ? [tl.flowerStart, FLOWER_ROUND_MS] : [tl.flowerStart + FLOWER_ROUND_MS, FLOWER_EXTRA_ROUND_MS];
}

/** 翻牌波浪：第 i 張在 t 時是第幾段（0 還沒翻、0..1 前半（舊面轉到側立）、1..2 後半（新面轉回來）、2 翻完） */
function wave(t: number, start: number, i: number): number {
  const x = (t - start - i * SORT_TILE_STAGGER_MS) / SORT_TILE_FLIP_MS;
  return Math.min(2, Math.max(0, x * 2));
}

export function dealFrame(trace: DealTrace, mySeat: number, t: number): DealFrame {
  const tl = timelineOf(trace);
  const dealer = trace.dealerSeat;
  const order = [0, 1, 2, 3].map((k) => (dealer + k) % 4); // 莊家 → 下家 → 對家 → 上家

  // ---- 抓牌
  const shown = [0, 0, 0, 0];
  const stacks: FlyStack[] = [];
  for (let r = 0; r < DEAL_ROUNDS; r++) {
    order.forEach((seat, k) => {
      const p = (t - grabStartMs(r, k)) / DEAL_FLY_MS;
      if (p >= 1) shown[seat] += 4;
      else if (p >= 0) stacks.push({ key: `g${r}-${seat}`, to: seat, slot0: r * 4, n: 4, p });
    });
  }
  const pe = (t - tl.extraStart) / DEAL_EXTRA_MS;
  if (pe >= 1) shown[dealer] += 1;
  else if (pe >= 0) stacks.push({ key: "extra", to: dealer, slot0: 16, n: 1, p: pe });

  // ---- 補花（自己逐張演；別家只有膠囊）：花抬起、亮框、飛進名牌旁的花牌膠囊；飛完那一格收掉，
  //      補的牌接在手牌最右邊（決策 344：和正式站一樣，不從中央飛回原位），理牌時再一起排好。用牌的 id 追蹤，不用固定格位
  const mine = mergedRounds(trace.flowerRounds[mySeat]);
  let cur = [...trace.raw[mySeat]];
  const marks = new Map<number, number>(); // 補進來那張牌的 id → 補進來的時間（金框亮 FLOWER_MARK_MS）
  const lifts = new Map<number, { lift: number; glow: boolean }>(); // 花的 id
  const outs: { tile: Tile; p: number }[] = [];
  const myPlate: Tile[] = [];
  mine.forEach((round, i) => {
    const [ws, len] = flowerWindow(tl, i);
    const k = len / FLOWER_ROUND_MS; // 第二段照第一段的比例縮短
    const liftEnd = ws + FLOWER_LIFT_MS * k, outStart = liftEnd + FLOWER_HOLD_MS * k, end = ws + len;
    if (t >= end) {
      const fl = new Set(round.map((sw) => sw.flower.id));
      cur = [...cur.filter((x) => !fl.has(x.id)), ...round.map((sw) => sw.repl)];
      for (const sw of round) marks.set(sw.repl.id, end);
    } else if (t >= outStart) {
      for (const sw of round) outs.push({ tile: sw.flower, p: clamp01((t - outStart) / (end - outStart)) });
    } else if (t >= ws) {
      for (const sw of round) lifts.set(sw.flower.id, { lift: 14 * clamp01((t - ws) / (liftEnd - ws)), glow: true });
    }
  });
  const empty = new Set(outs.map((o) => o.tile.id)); // 花飛出去時那一格空著
  const flowerFly: FlowerFly[] = outs.map((o) => ({ key: `o${o.tile.id}`, slot: cur.findIndex((x) => x.id === o.tile.id), tile: o.tile, p: o.p }));
  // 名牌旁的花：自己＝每段飛完才加進去；別家＝整段補花結束才加（期間由膠囊演）
  trace.flowerRounds[mySeat].forEach((round, i) => {
    const [ws, len] = flowerWindow(tl, Math.min(i, 1));
    if (t >= ws + len) myPlate.push(...round.map((s) => s.flower));
  });
  const plateFlowers = bySeat((seat) => (seat === mySeat ? myPlate : t >= tl.flowerEnd ? trace.flowers[seat] : []));

  // ---- 剩餘張數：抓到的張數＋已補進來的張數
  const replaced = bySeat((seat) => (seat === mySeat ? myPlate.length : t >= tl.flowerEnd ? trace.flowers[seat].length : 0));
  const wall = 144 - shown.reduce((a, b) => a + b, 0) - replaced.reduce((a, b) => a + b, 0);

  // ---- 我的手牌每一格
  const isDealer = mySeat === dealer;
  const final = trace.hands[mySeat];
  const sorted = isDealer ? [...final.filter((x) => x.id !== trace.drawnTileId), final.find((x) => x.id === trace.drawnTileId)!] : final;
  const n = isDealer ? 17 : 16;
  const slots: SlotView[] = Array.from({ length: n }, (_, i) => {
    const landed = i < shown[mySeat];
    const lf = lifts.get(cur[i].id);
    const markAt = marks.get(cur[i].id);
    const base: SlotView = { tile: cur[i], hidden: !landed || empty.has(cur[i].id), back: false, flip: 0, lift: lf?.lift ?? 0, glow: !!lf?.glow,
      mark: markAt != null && t < markAt + FLOWER_MARK_MS && t < tl.coverStart };
    if (t < tl.coverStart) return base;
    // 理牌：蓋（舊面 → 牌背）、停（全部牌背、切齊不錯開）、開（牌背 → 排好的牌）
    const c = wave(t, tl.coverStart, i), o = wave(t, tl.openStart, i);
    if (o > 0) return { ...base, tile: sorted[i], back: o < 1, flip: o < 1 ? o : 2 - o, lift: 0, glow: false, mark: false };
    return { ...base, back: c >= 1, flip: c < 1 ? c : 2 - c, lift: 0, glow: false, mark: false };
  });

  const phase: Phase = t >= tl.end ? "done" : t >= tl.openStart ? "open" : t >= tl.coverStart + SORT_COVER_MS ? "hold"
    : t >= tl.coverStart ? "cover" : t >= tl.flowerStart ? "flower" : "deal";
  return { phase, shown, wall, plateFlowers, stacks, slots, flowerFly, pill: t >= tl.flowerStart && t < tl.flowerEnd };
}
