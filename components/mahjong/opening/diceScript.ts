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
  text?: string; // badge、reveal 的骰型名
  src?: string; // 圖（dz-art、reveal 的「×2」金字）
  vars?: Record<string, string>; // CSS 變數（reveal 的 --k）
  frames: Kf[];
};
export type DiceScript = { total: number; dcy: number; els: DiceEl[]; dice: { key: string; frames: Kf[] }[]; cubes: { key: string; frames: Kf[] }[]; spans: { key: string; frames: Kf[] }[]; row: Kf[] };

/** 三顆骰子各自停住的時間（決策 339：一顆一顆停，最後一顆停在 DICE_ROLL_MS；所有骰型提示都在最後一顆停住之後才出現） */
export const DIE_STOPS = [700, 560, DICE_ROLL_MS] as const;

/** 一顆骰子六個面的點數（對面相加 7）：front＝最後朝自己的點數 */
export type DieFaces = { front: number; back: number; right: number; left: number; top: number; bottom: number };
export function dieFaces(v: number): DieFaces {
  const rest = [1, 2, 3].filter((a) => a !== v && a !== 7 - v); // 剩下兩組對面，各取小的那面
  const [a, b] = rest;
  return { front: v, back: 7 - v, top: a, bottom: 7 - a, right: b, left: 7 - b };
}

export const DICE_VALUES: Record<DiceKind, [number, number, number]> = { none: [2, 5, 6], straight: [5, 3, 4], red: [4, 1, 4], triple: [5, 5, 5], redtriple: [4, 4, 4] };
/** 骰型名（決策 339／340：擲骰的大膠囊、看板骰子旁邊都只寫骰型名，不寫「＋幾台」「×2」） */
export const DICE_NAME: Record<DiceKind, string | null> = { none: null, straight: "順子", red: "全紅", triple: "豹子", redtriple: "全紅豹子" }; // 決策 359：紅豹子改名全紅豹子（代號 redtriple 不動）

/** 星點數：v2 規格全紅豹子 20；手機掉格就降到 12（驗收④） */
export const SPARKS: Record<DiceKind, number> = { none: 0, straight: 8, red: 0, triple: 16, redtriple: 20 };
const EMBERS: Record<DiceKind, number> = { none: 0, straight: 0, red: 10, triple: 0, redtriple: 6 };
const POP = "cubic-bezier(.2,.8,.3,1)";

const S0 = DICE_ROLL_MS + DICE_LAND_MS; // 骰型演出開始
/** 決策 359（小宜 v2.3 第 3 節）豹子類：停住後 0.30 相撞（S0）、+0.12 骰子縮回並往左滑開、+0.25 骰型名和「×2」金字整組一起砸下（停住後 0.55 秒） */
export const SLIDE_AT = S0 + 120;
export const REVEAL_AT = S0 + 250;
/** 全紅豹子多的一拍：整組脹一下、內緣再亮、多一圈紅波紋（停住後 1.10 秒） */
export const EXTRA_BEAT_AT = S0 + 800;
/** 順子、全紅的小提示時間：原本對齊膠囊彈出（S0＋350），膠囊拿掉後（老闆 12-24 骰型名不上舞台）聲音排程不動 */
const BADGE_AT = S0 + 350;

/** 膠囊從透明到不透明要 150ms；「出現」以不透明度到一半那一刻為準（老闆 2026-12-24 音畫對齊：原本在透明度 0 那一刻就響） */
export const BADGE_SEEN_MS = 75;
/** 整組從 2.4 倍砸下來的曲線 cubic-bezier(.2,1.4,.4,1) 會衝過頭：第 56ms（180ms 的 31%）就第一次觸底，之後彈回。
 *  大提示對這一下（原本對 180ms 曲線結束，量起來聲音晚了 120ms） */
export const STAMP_HIT_MS = 56;
/** 擲骰的聲音（決策 344）：滾動、三顆各自停住、豹子類三顆相撞、順子／全紅膠囊彈出＝小提示、豹子類整組砸到底＝大提示。
 *  決策 359：豹子類的骰型名和「×2」同一下出現，只響大提示（全紅豹子不再排小提示）。at＝畫面上那件事發生的時間（播放時再扣掉音檔開頭的空白，見 openingSfx.ts） */
export type DiceSfx = "roll" | "land" | "clash" | "hintSmall" | "hintBig";
export function diceSfxCues(kind: DiceKind): { at: number; k: DiceSfx }[] {
  const cues: { at: number; k: DiceSfx }[] = [{ at: 0, k: "roll" }, ...[...DIE_STOPS].sort((a, b) => a - b).map((at) => ({ at, k: "land" as const }))];
  const deep = kind === "triple" || kind === "redtriple";
  if (deep) cues.push({ at: S0 + 120, k: "clash" });
  if (kind === "straight" || kind === "red") cues.push({ at: BADGE_AT + BADGE_SEEN_MS, k: "hintSmall" });
  if (deep) cues.push({ at: REVEAL_AT + STAMP_HIT_MS, k: "hintBig" });
  return cues.sort((a, b) => a.at - b.at);
}

/** 豹子、全紅豹子用的圖（老闆 2026-12-24 給的圖，去背壓縮後放 public/mahjong-fx/opening/（長期快取）；原圖只讀）：ratio＝寬÷高。
 *  決策 359：豹頭拿掉，主角換成「×2」金字；老闆 12-24 換成深咖啡粗描邊那張（v2，去黑底後等比放進同一個 560×424 框，大小、位置不變） */
export const DICE_ART = {
  burst: { src: "/mahjong-fx/opening/mjo-burst.v1.webp", ratio: 812 / 450 },
  dust: { src: "/mahjong-fx/opening/mjo-dust.v1.webp", ratio: 1185 / 697 },
  x2: { src: "/mahjong-fx/opening/mjo-x2-gold.v2.webp", ratio: 560 / 424 },
} as const;
/** 這個骰型要先載的圖；順子、全紅、沒中是程式特效，不用圖 */
export function diceArtSrcs(kind: DiceKind): string[] {
  return kind === "triple" || kind === "redtriple" ? [DICE_ART.burst.src, DICE_ART.dust.src, DICE_ART.x2.src] : [];
}

/** 決策 359（v2.3 第 4 節）豹子類揭曉的排法：骰子（左）｜「×2」金字（右），合起來置中。骰型名不上舞台（老闆 12-24：中央看板有就好）。
 *  k＝縮放；G＝「×2」的寬；slide＝骰子列往左滑多少；gx＝「×2」中心的 x（縮放原點在它的左邊中點） */
export function revealLayout(kind: DiceKind, W: number, H: number) {
  const base = Math.min(1.3, Math.max(0.85, Math.min(W / 470, H / 167)));
  const k = kind === "redtriple" ? base * 1.12 : base;
  const G = 111 * k;
  return { k, G, slide: -(30 + G) / 2, gx: W / 2 + 85, x2h: 84 * k };
}

const tr = (x: number, y: number, s = 1, r = 0) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s}) rotate(${r}deg)`;

/**
 * W、H：舞台大小；back：骰子收回時要飛到哪（中央看板骰子格中心，舞台座標）；reduced＝減少動態（拿掉星點、火星、爆光、金粉）
 * 決策 359：豹子類只剩一版（爆光、金粉、「×2」金字），不再分素材版、程式版
 */
export function diceScript(kind: DiceKind, W: number, H: number, back: { x: number; y: number }, reduced: boolean): DiceScript {
  const total = diceMs(kind);
  const s0 = DICE_ROLL_MS + DICE_LAND_MS; // 骰型演出開始
  const end = total - DICE_BACK_MS; // 收回開始
  const deep = kind === "triple" || kind === "redtriple", red = kind === "red" || kind === "redtriple";
  // 骰子列垂直置中（豹子類的「×2」和它同一條中線）；骰型名不上舞台，順子、全紅也不用再往上讓膠囊
  const cx = W / 2, cy = H / 2, hit = kind !== "none", dcy = cy;
  const R = Math.min(H * 0.62, 118); // 粒子最遠飛多遠
  const lay = revealLayout(kind, W, H);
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
    redtriple: [[s0, 0], [s0 + 120, 1], [s0 + 500, 0.7], [EXTRA_BEAT_AT, 0.7], [EXTRA_BEAT_AT + 100, 1], [EXTRA_BEAT_AT + 200, 0.7], [s0 + DICE_SHOW_MS.redtriple, 0.45]],
  };
  if (edge[kind].length) els.push({ key: "edge", cls: "dz-edge", x: 0, y: 0, frames: [{ at: 0, opacity: 0 }, ...edge[kind].map(([at, opacity]) => ({ at, opacity })), { at: total, opacity: 0 }] });

  // 爆光、金粉（豹子類）：三顆相撞那一下（s0）才出現；爆光放舞台正中（骰子和「×2」之間），把左右兩塊連成一個畫面。全紅豹子調成紅金色
  if (deep && !reduced) {
    const bw = W * 1.15, dw = W * 1.05, tint = kind === "redtriple" ? " r" : "";
    els.push({ key: "art-burst", cls: `dz-art burst${tint}`, x: cx, y: cy, w: bw, h: bw / DICE_ART.burst.ratio, src: DICE_ART.burst.src,
      frames: [{ at: 0, opacity: 0, transform: "scale(.25)" }, { at: s0, opacity: 0, transform: "scale(.25)", easing: POP }, { at: s0 + 140, opacity: 1, transform: "scale(1.05)" },
        { at: s0 + 500, opacity: 0.7, transform: "scale(1)" }, { at: end, opacity: 0.45, transform: "scale(1.03)" }, { at: total, opacity: 0, transform: "scale(1.03)" }] });
    els.push({ key: "art-dust", cls: `dz-art dust${tint}`, x: cx, y: cy, w: dw, h: dw / DICE_ART.dust.ratio, src: DICE_ART.dust.src,
      frames: [{ at: 0, opacity: 0, transform: "scale(.6)" }, { at: s0, opacity: 0, transform: "scale(.6)", easing: POP }, { at: s0 + 220, opacity: 1, transform: "scale(1)" },
        { at: end, opacity: 0.25, transform: "scale(1.22)" }, { at: total, opacity: 0, transform: "scale(1.25)" }] });
  }

  // 落地波紋
  const rings = kind === "none" ? [DICE_ROLL_MS] : kind === "straight" ? [s0] : kind === "redtriple" ? [s0, s0 + 120, EXTRA_BEAT_AT] : [s0, s0 + 120];
  rings.forEach((at, i) => els.push({ key: `ring${i}`, cls: "dz-ring", x: cx, y: dcy, w: 2 * R * 1.15, h: 2 * R * 1.15,
    frames: [{ at: 0, opacity: 0, transform: "scale(.2)" }, { at, opacity: 1, transform: "scale(.2)" }, { at: at + 300, opacity: 0, transform: "scale(1)" }, { at: total, opacity: 0, transform: "scale(1)" }] }));

  // 順子：金光從左掃到右，停在骰子底下當底線
  if (kind === "straight") els.push({ key: "streak", cls: "dz-streak", x: cx, y: dcy + 27, w: 190, h: 4,
    frames: [{ at: 0, opacity: 0, transform: "scaleX(0)" }, { at: s0 + 150, opacity: 1, transform: "scaleX(0)" }, { at: s0 + 450, opacity: 1, transform: "scaleX(1)" },
      { at: s0 + 600, opacity: 0.55, transform: "scaleX(1)" }, { at: end, opacity: 0.55, transform: "scaleX(1)" }, { at: total, opacity: 0, transform: "scaleX(1)" }] });

  // 星點：從骰子四周散開
  const nSp = reduced || deep ? 0 : SPARKS[kind]; // 豹子類用金粉取代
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

  // 決策 359：「×2」金字（reveal）；骰型名不上舞台，只出現在中央看板。
  // 停住後 0.55 秒從 2.4 倍砸到 1 倍（縮放原點在左邊中點，只往右、上下脹，不會掃過骰子）；全紅豹子多一拍 1 → 1.08 → 1；收回時 0.2 秒縮到 0.4 倍淡掉。
  // 減少動態：不砸，0.2 秒淡入
  if (deep) {
    const x2s = (sc: number, o: number, at: number, easing?: string): Kf => ({ at, opacity: o, transform: `scale(${sc})`, ...(easing ? { easing } : {}) });
    const f: Kf[] = reduced
      ? [x2s(1, 0, 0), x2s(1, 0, REVEAL_AT), x2s(1, 1, REVEAL_AT + 200)]
      : [x2s(2.4, 0, 0), x2s(2.4, 0, REVEAL_AT, "cubic-bezier(.2,1.4,.4,1)"), x2s(1, 1, REVEAL_AT + 180)];
    if (kind === "redtriple" && !reduced) f.push(x2s(1, 1, EXTRA_BEAT_AT), x2s(1.08, 1, EXTRA_BEAT_AT + 100), x2s(1, 1, EXTRA_BEAT_AT + 200));
    f.push(x2s(1, 1, end), x2s(0.4, 0, end + 200), x2s(0.4, 0, total));
    els.push({ key: "reveal", cls: `dz-reveal ${kind}`, x: lay.gx, y: cy, src: DICE_ART.x2.src, vars: { "--k": lay.k.toFixed(3) }, frames: f });
  }

  // 骰子底下的色光（順子金、全紅紅、豹子類更亮）：原本掛在骰子列的 class 上、一開始就看得到，改成獨立一層，停住後才亮
  // 決策 359：豹子類的色光跟著骰子往左滑
  const [slA, slB] = reduced ? [REVEAL_AT, REVEAL_AT + 200] : [SLIDE_AT, REVEAL_AT];
  if (hit) els.push({ key: "rowglow", cls: `dz-rowglow ${kind}`, x: cx, y: dcy, w: 200, h: 84,
    frames: deep
      ? [{ at: 0, opacity: 0, transform: tr(0, 0) }, { at: s0, opacity: 0, transform: tr(0, 0) }, { at: s0 + 150, opacity: 1 }, { at: slA, transform: tr(0, 0) }, { at: slB, transform: tr(lay.slide, 0) },
        { at: end, opacity: 1, transform: tr(lay.slide, 0) }, { at: total, opacity: 0, transform: tr(lay.slide, 0) }]
      : [{ at: 0, opacity: 0 }, { at: s0, opacity: 0 }, { at: s0 + 150, opacity: 1 }, { at: end, opacity: 1 }, { at: total, opacity: 0 }] });

  // 三顆骰子：各自從金框中心彈起、落在一列（位置），一顆一顆停
  const gap = 52; // 44＋間距 8
  const dice = [0, 1, 2].map((i) => {
    const sx = -(i - 1) * gap, sy = cy - dcy, T = DIE_STOPS[i], k = (p: number) => Math.round(T * p);
    return { key: `d${i}`, frames: [
      { at: 0, transform: tr(sx, sy, 0.7) }, { at: k(0.33), transform: tr(sx * 0.6, sy - 46, 0.95) }, { at: k(0.61), transform: tr(sx * 0.25, 0, 1) },
      { at: k(0.8), transform: tr(sx * 0.1, -14, 1) }, { at: T, transform: tr(0, 0, 1) }, { at: total, transform: tr(0, 0, 1) }] as Kf[] };
  });
  // 立體翻滾：六面骰繞 X／Y 軸翻，翻到停住那一刻才轉正、點數朝自己（減少動態：不翻，停住才露點數，見 MjDiceRoll 的蓋面）
  // 起始角度都是 90 的倍數＋各顆不同，翻的路上會輪流露出不同的面；最後留一點 Z 軸歪斜比較像真的骰子
  const tilt = [-7, 5, 9];
  const cubes = reduced ? [] : [0, 1, 2].map((i) => {
    const T = DIE_STOPS[i], ax = -(630 + 90 * i), ay = 450 + 180 * (i % 2) - 90 * i, az = 90 * (i - 1);
    const rot = (p: number, extraX = 0) => `rotateX(${(ax * (1 - p) + extraX).toFixed(1)}deg) rotateY(${(ay * (1 - p)).toFixed(1)}deg) rotateZ(${(az * (1 - p) + tilt[i] * p).toFixed(1)}deg)`;
    const last = i === 2 && (kind === "triple" || kind === "redtriple"); // 豹子類最後一顆在邊上晃一下才倒下（揭曉）
    const f: Kf[] = [{ at: 0, transform: rot(0) }, { at: Math.round(T * 0.33), transform: rot(0.42) }, { at: Math.round(T * 0.61), transform: rot(0.74) },
      { at: Math.round(T * 0.8), transform: rot(last ? 0.9 : 0.93) }];
    if (last) f.push({ at: T - 110, transform: rot(1, 34) }, { at: T - 45, transform: rot(1, 22) });
    f.push({ at: T, transform: rot(1) }, { at: total, transform: rot(1) });
    return { key: `c${i}`, frames: f };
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
  // 整列：全紅脹一下。豹子類（決策 359）：相撞放大 1.14 → 縮回同時往左滑開 → 整組砸下時被震得左右抖兩下（±3）；全程不變淡。
  // 減少動態：不放大、不抖，停在正中，到揭曉那一刻才 0.2 秒移過去（不能一開始就停在偏左＝提前暗示有中）。最後縮到 25% 飛進中央看板
  const row: Kf[] = [{ at: 0, transform: tr(0, 0), opacity: 1 }];
  if (kind === "red") row.push({ at: s0, transform: tr(0, 0) }, { at: s0 + 100, transform: tr(0, 0, 1.1) }, { at: s0 + 200, transform: tr(0, 0) });
  const sx = deep ? lay.slide : 0;
  if (deep && reduced) row.push({ at: REVEAL_AT, transform: tr(0, 0) }, { at: REVEAL_AT + 200, transform: tr(sx, 0) });
  if (deep && !reduced) row.push({ at: s0, transform: tr(0, 0) }, { at: SLIDE_AT, transform: tr(0, 0, 1.14) }, { at: REVEAL_AT, transform: tr(sx, 0) },
    { at: REVEAL_AT + 25, transform: tr(sx + 3, 0) }, { at: REVEAL_AT + 50, transform: tr(sx - 3, 0) }, { at: REVEAL_AT + 75, transform: tr(sx + 3, 0) }, { at: REVEAL_AT + 100, transform: tr(sx, 0) });
  row.push({ at: end, transform: tr(sx, 0), opacity: 1 }, { at: total - 60, transform: tr(back.x - cx, back.y - dcy, 0.25), opacity: 1 }, { at: total, transform: tr(back.x - cx, back.y - dcy, 0.25), opacity: 0 });

  // 決策 339：「0 秒透明 → 某時間點出現」中間不能是漸變（原本會從第 0 秒開始慢慢浮出來，骰子還在滾就看得到淺淺的波紋、星點）
  for (const e of els) {
    const [f0, f1] = e.frames;
    if (f0 && f1 && f0.at === 0 && f0.opacity === 0 && (f1.opacity ?? 0) > 0 && f1.at > 1) e.frames.splice(1, 0, { ...f0, at: f1.at - 1, easing: undefined });
  }
  return { total, dcy, els, dice, cubes, spans, row };
}

/** 骰子是哪一種骰型（照規則定案：順子 123/234/345/456、全紅只有 1 和 4、豹子三顆一樣、111／444 是全紅豹子） */
export function diceKindOf(d: readonly number[]): DiceKind {
  const s = [...d].sort((a, b) => a - b);
  if (s[0] === s[2]) return s[0] === 1 || s[0] === 4 ? "redtriple" : "triple";
  if (s.every((v) => v === 1 || v === 4)) return "red";
  if (s[1] === s[0] + 1 && s[2] === s[1] + 1) return "straight";
  return "none";
}
