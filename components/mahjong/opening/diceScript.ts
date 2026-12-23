// 擲骰舞台的「劇本」（決策 336，小宜規格 v2 第 2 節）：每個零件放在哪、什麼時間點長怎樣。
// 純資料：MjDiceRoll 照這份畫元素，再用 Web Animations（瀏覽器的動畫引擎，不是每格 JS）播；測試直接驗這份。
// 只動 transform／opacity。座標以舞台（金框往內 2px）左上為原點。
import { DICE_BACK_MS, DICE_LAND_MS, DICE_ROLL_MS, DICE_SHOW_MS, diceMs, type DiceKind } from "@/lib/mahjong/openingTimeline";

export type Kf = { at: number; opacity?: number; transform?: string; easing?: string };
export type DiceEl = {
  key: string;
  cls: string;
  x: number; // 中心點（舞台座標；veil／edge 這種鋪滿的不用）
  y: number;
  w?: number;
  h?: number;
  text?: string; // stamp、badge 的字
  frames: Kf[];
};
export type DiceScript = { total: number; dcy: number; els: DiceEl[]; dice: { key: string; frames: Kf[] }[]; spans: { key: string; frames: Kf[] }[]; row: Kf[] };

export const DICE_VALUES: Record<DiceKind, [number, number, number]> = { none: [2, 5, 6], straight: [5, 3, 4], red: [4, 1, 4], triple: [5, 5, 5], redtriple: [4, 4, 4] };
export const BADGE: Record<DiceKind, [string, string] | null> = { none: null, straight: ["順子", "＋1 台"], red: ["全紅", "＋2 台"], triple: ["豹子", "×2"], redtriple: ["紅豹子", "＋2 台 ×2"] };
export const TAG: Record<DiceKind, [string, string] | null> = { none: null, straight: ["＋1台", ""], red: ["＋2台", ""], triple: ["", "×2"], redtriple: ["＋2台", "×2"] };

/** 星點數：v2 規格紅豹子 20；手機掉格就降到 12（驗收④） */
export const SPARKS: Record<DiceKind, number> = { none: 0, straight: 8, red: 0, triple: 16, redtriple: 20 };
const EMBERS: Record<DiceKind, number> = { none: 0, straight: 0, red: 10, triple: 0, redtriple: 6 };
const POP = "cubic-bezier(.2,.8,.3,1)";

const tr = (x: number, y: number, s = 1, r = 0) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s}) rotate(${r}deg)`;

/**
 * W、H：舞台大小；back：骰子收回時要飛到哪（中央看板骰子格中心，舞台座標）；reduced＝減少動態（拿掉星點、火星、光芒）
 */
export function diceScript(kind: DiceKind, W: number, H: number, back: { x: number; y: number }, reduced: boolean): DiceScript {
  const total = diceMs(kind);
  const s0 = DICE_ROLL_MS + DICE_LAND_MS; // 骰型演出開始
  const end = total - DICE_BACK_MS; // 收回開始
  const cx = W / 2, cy = H / 2, hit = kind !== "none", dcy = cy - (hit ? 18 : 0);
  const deep = kind === "triple" || kind === "redtriple", red = kind === "red" || kind === "redtriple";
  const R = Math.min(H * 0.62, 118); // 粒子最遠飛多遠
  const rayD = Math.min(W * 0.8, H * 2.3);
  const els: DiceEl[] = [];
  const hide = (a: number, b: number): Kf[] => [{ at: a, opacity: 1 }, { at: b, opacity: 0 }];

  // 壓暗：一般 .38；豹子類再疊一層（合起來約 .6）
  els.push({ key: "veil", cls: "dz-veil", x: 0, y: 0, frames: [{ at: 0, opacity: 0 }, { at: 120, opacity: 1 }, ...hide(end, total)] });
  if (deep) els.push({ key: "veil2", cls: "dz-veil deep2", x: 0, y: 0, frames: [{ at: 0, opacity: 0 }, { at: s0, opacity: 0 }, { at: s0 + 150, opacity: 1 }, ...hide(end, total)] });

  // 金框內緣發亮
  const edge: Record<DiceKind, [number, number][]> = {
    none: [],
    straight: [[s0 + 150, 0], [s0 + 300, 0.25]],
    red: [[s0, 0], [s0 + 100, 0.9], [s0 + 900, 0.4]],
    triple: [[s0, 0], [s0 + 120, 1], [s0 + 500, 0.7], [s0 + DICE_SHOW_MS.triple, 0.4]],
    redtriple: [[s0, 0], [s0 + 120, 1], [s0 + 500, 0.7], [s0 + 800, 0.9], [s0 + DICE_SHOW_MS.redtriple, 0.45]],
  };
  if (edge[kind].length) els.push({ key: "edge", cls: "dz-edge", x: 0, y: 0, frames: [{ at: 0, opacity: 0 }, ...edge[kind].map(([at, opacity]) => ({ at, opacity })), { at: total, opacity: 0 }] });

  // 光芒（豹子類）：兩層反方向轉
  if (deep && !reduced) {
    for (const [k, sz, dir, op] of [["rays", rayD, 1, 1], ["rays-b", rayD * 0.72, -1.4, 0.8]] as const) {
      const f = (a: number, o: number, s: number, r: number): Kf => ({ at: a, opacity: o * op, transform: `scale(${s}) rotate(${(r * dir).toFixed(1)}deg)` });
      els.push({ key: k, cls: k === "rays" ? "dz-rays" : "dz-rays b", x: cx, y: dcy, w: sz, h: sz,
        frames: [f(0, 0, 0.7, 0), f(s0, 0, 0.7, 0), f(s0 + 120, 0.55, 0.7, 8), f(s0 + 500, 1, 1, 20), f(end, 0.7, 1, 34), f(total, 0, 1, 40)] });
    }
  }

  // 落地波紋
  const rings = kind === "none" ? [DICE_ROLL_MS] : kind === "straight" ? [s0] : [s0, s0 + 120];
  rings.forEach((at, i) => els.push({ key: `ring${i}`, cls: "dz-ring", x: cx, y: dcy, w: 2 * R * 1.15, h: 2 * R * 1.15,
    frames: [{ at: 0, opacity: 0, transform: "scale(.2)" }, { at, opacity: 1, transform: "scale(.2)" }, { at: at + 300, opacity: 0, transform: "scale(1)" }, { at: total, opacity: 0, transform: "scale(1)" }] }));

  // 順子：金光從左掃到右，停在骰子底下當底線
  if (kind === "straight") els.push({ key: "streak", cls: "dz-streak", x: cx, y: dcy + 27, w: 190, h: 4,
    frames: [{ at: 0, opacity: 0, transform: "scaleX(0)" }, { at: s0 + 150, opacity: 1, transform: "scaleX(0)" }, { at: s0 + 450, opacity: 1, transform: "scaleX(1)" },
      { at: s0 + 600, opacity: 0.55, transform: "scaleX(1)" }, { at: end, opacity: 0.55, transform: "scaleX(1)" }, { at: total, opacity: 0, transform: "scaleX(1)" }] });

  // 星點：從骰子四周散開
  const nSp = reduced ? 0 : SPARKS[kind];
  const [spA, spB] = kind === "straight" ? [s0 + 150, s0 + 1000] : [s0, end];
  for (let i = 0; i < nSp; i++) {
    const ang = (i / nSp) * Math.PI * 2 + (i % 2 ? 0.21 : -0.13), far = R * (0.55 + ((i * 37) % 45) / 100);
    const dx = Math.cos(ang) * far * 1.5, dy = Math.sin(ang) * far * 0.78, sz = [12, 7, 16, 9, 13][i % 5];
    els.push({ key: `sp${i}`, cls: `dz-spark ${i % 3 === 0 ? "dot" : "star"}${red && i % 2 ? " r" : ""}`, x: cx, y: dcy, w: sz, h: sz,
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0, 1.1, i * 40) }, { at: spA, opacity: 1, transform: tr(0, 0, 1.1, i * 40), easing: POP },
        { at: spB, opacity: 0.1, transform: tr(dx, dy, 0.6, i * 40 + 90) }, { at: total, opacity: 0, transform: tr(dx, dy, 0.6, i * 40 + 90) }] });
  }

  // 火星：從骰子底下往上飄
  const nEm = reduced ? 0 : EMBERS[kind];
  for (let i = 0; i < nEm; i++) {
    const x = cx + ((i + 0.5) / nEm - 0.5) * 210 + (i % 2 ? 7 : -7), rise = 46 + ((i * 29) % 30), sz = [6, 4, 8, 5][i % 4];
    const [a, b] = kind === "red" ? [s0 + (i % 3) * 60, s0 + 900] : [s0 + (i % 3) * 60, end];
    els.push({ key: `em${i}`, cls: `dz-ember${i % 3 === 0 ? " g" : ""}`, x, y: dcy + 24, w: sz, h: sz,
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0) }, { at: a, opacity: 1, transform: tr(0, 0) }, { at: b, opacity: 0.12, transform: tr(0, -rise) }, { at: total, opacity: 0, transform: tr(0, -rise) }] });
  }

  // 大「×2」（豹子類）：從 2.6 倍砸到 1.2 倍、停住，再縮進膠囊
  if (deep) {
    const [stS, stE] = kind === "triple" ? [s0 + 250, s0 + 700] : [s0 + 650, s0 + 1100];
    const bdy = cy + 34 - dcy;
    els.push({ key: "stamp-ghost", cls: `dz-stamp ghost ${kind}`, x: cx, y: dcy, text: "×2",
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0, 2.04) }, { at: stS + 180, opacity: 0, transform: tr(0, 0, 2.04) }, { at: stS + 200, opacity: 0.22, transform: tr(0, 0, 2.04) },
        { at: stE, opacity: 0.22, transform: tr(0, 0, 2.04) }, { at: stE + 100, opacity: 0, transform: tr(0, 0, 2.04) }, { at: total, opacity: 0, transform: tr(0, 0, 2.04) }] });
    els.push({ key: "stamp", cls: `dz-stamp ${kind}`, x: cx, y: dcy, text: "×2",
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0, 2.6) }, { at: stS, opacity: 0, transform: tr(0, 0, 2.6), easing: "cubic-bezier(.2,1.4,.4,1)" },
        { at: stS + 180, opacity: 1, transform: tr(0, 0, 1.2) }, { at: stE, opacity: 1, transform: tr(0, 0, 1.2) }, { at: stE + 200, opacity: 0, transform: tr(0, bdy, 0.4) }, { at: total, opacity: 0, transform: tr(0, bdy, 0.4) }] });
  }

  // 膠囊：彈出（.5 → 1.12 → 1）；紅豹子先「紅豹子 ＋2 台」，×2 縮進來後換成完整的
  const b = BADGE[kind];
  const pop = (p: number, peak = 1.12, until = end): Kf[] => [{ at: 0, opacity: 0, transform: "scale(.5)" }, { at: p, opacity: 0, transform: "scale(.5)" },
    { at: p + 150, opacity: 1, transform: `scale(${peak})` }, { at: p + 250, opacity: 1, transform: "scale(1)" }, { at: until, opacity: 1, transform: "scale(1)" },
    { at: until + (until === end ? 150 : 60), opacity: 0, transform: "scale(1)" }, { at: total, opacity: 0, transform: "scale(1)" }];
  if (b && kind === "redtriple") {
    els.push({ key: "badge-half", cls: "dz-badge v2 redtriple half", x: cx, y: cy + 34, text: `${b[0]}|＋2 台`, frames: pop(s0 + 250, 1.15, s0 + 1100) });
    els.push({ key: "badge", cls: "dz-badge v2 redtriple", x: cx, y: cy + 34, text: `${b[0]}|${b[1]}`, frames: pop(s0 + 1100 - 100, 1.08) });
  } else if (b) {
    els.push({ key: "badge", cls: `dz-badge v2 ${kind}`, x: cx, y: cy + 34, text: `${b[0]}|${b[1]}`, frames: pop(kind === "triple" ? s0 + 700 : s0 + 350) });
  }

  // 三顆骰子：滾動（各自從金框中心彈起、轉、落在一列）
  const gap = 52; // 44＋間距 8
  const dice = [0, 1, 2].map((i) => {
    const sx = -(i - 1) * gap, sy = cy - dcy, r = [720, 1080, 900][i];
    return { key: `d${i}`, frames: [
      { at: 0, transform: tr(sx, sy, 0.7, 0) }, { at: 300, transform: tr(sx * 0.6, sy - 46, 0.95, r * 0.4) }, { at: 550, transform: tr(sx * 0.25, 0, 1, r * 0.7) },
      { at: 720, transform: tr(sx * 0.1, -14, 1, r * 0.9) }, { at: DICE_ROLL_MS, transform: tr(0, 0, 1, r) }, { at: total, transform: tr(0, 0, 1, r) }] as Kf[] };
  });
  // 每顆的小動作：順子照點數小到大輪流跳；豹子類往中間撞在一起（間距 8→0）
  const vals = DICE_VALUES[kind], rank = [0, 1, 2].sort((a, c) => vals[a] - vals[c]);
  const spans = [0, 1, 2].map((i) => {
    if (kind === "straight") {
      const a = s0 + rank.indexOf(i) * 80;
      return { key: `s${i}`, frames: [{ at: 0, transform: "translateY(0px)" }, { at: a, transform: "translateY(0px)" }, { at: a + 100, transform: "translateY(-12px)" }, { at: a + 200, transform: "translateY(0px)" }, { at: total, transform: "translateY(0px)" }] };
    }
    if (deep) return { key: `s${i}`, frames: [{ at: 0, transform: "translateX(0px)" }, { at: s0, transform: "translateX(0px)" }, { at: s0 + 120, transform: `translateX(${(1 - i) * 8}px)` }, { at: total, transform: `translateX(${(1 - i) * 8}px)` }] };
    return { key: `s${i}`, frames: [] };
  });
  // 整列：全紅脹一下；豹子類放大 1.14、左右震兩下、蓋章時淡到 40%；最後縮到 25% 飛進中央看板
  const row: Kf[] = [{ at: 0, transform: tr(0, 0), opacity: 1 }];
  if (kind === "red") row.push({ at: s0, transform: tr(0, 0) }, { at: s0 + 100, transform: tr(0, 0, 1.1) }, { at: s0 + 200, transform: tr(0, 0) });
  if (deep) {
    const [stS, stE] = kind === "triple" ? [s0 + 250, s0 + 700] : [s0 + 650, s0 + 1100];
    row.push({ at: s0, transform: tr(0, 0) }, { at: s0 + 120, transform: tr(0, 0, 1.14) }, { at: s0 + 150, transform: tr(3, 0, 1.14) }, { at: s0 + 190, transform: tr(-3, 0, 1.14) },
      { at: s0 + 230, transform: tr(3, 0, 1.14) }, { at: s0 + 260, transform: tr(0, 0, 1.14) }, { at: s0 + 300, transform: tr(0, 0) });
    row.push({ at: stS, opacity: 1 }, { at: stS + 80, opacity: 0.4 }, { at: stE, opacity: 0.4 }, { at: stE + 150, opacity: 1 });
  }
  row.push({ at: end, transform: tr(0, 0), opacity: 1 }, { at: total - 60, transform: tr(back.x - cx, back.y - dcy, 0.25), opacity: 1 }, { at: total, transform: tr(back.x - cx, back.y - dcy, 0.25), opacity: 0 });

  return { total, dcy, els, dice, spans, row };
}

/** 骰子是哪一種骰型（照規則定案：順子 123/234/345/456、全紅只有 1 和 4、豹子三顆一樣、111／444 是紅豹子） */
export function diceKindOf(d: readonly number[]): DiceKind {
  const s = [...d].sort((a, b) => a - b);
  if (s[0] === s[2]) return s[0] === 1 || s[0] === 4 ? "redtriple" : "triple";
  if (s.every((v) => v === 1 || v === 4)) return "red";
  if (s[1] === s[0] + 1 && s[2] === s[1] + 1) return "straight";
  return "none";
}
