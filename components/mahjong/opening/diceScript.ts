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
  src?: string; // 素材版的圖（dz-art）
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
export const DICE_NAME: Record<DiceKind, string | null> = { none: null, straight: "順子", red: "全紅", triple: "豹子", redtriple: "紅豹子" };

/** 星點數：v2 規格紅豹子 20；手機掉格就降到 12（驗收④） */
export const SPARKS: Record<DiceKind, number> = { none: 0, straight: 8, red: 0, triple: 16, redtriple: 20 };
const EMBERS: Record<DiceKind, number> = { none: 0, straight: 0, red: 10, triple: 0, redtriple: 6 };
const POP = "cubic-bezier(.2,.8,.3,1)";

const S0 = DICE_ROLL_MS + DICE_LAND_MS; // 骰型演出開始
/** 豹子類大「×2」：開始砸、開始縮回的時間 */
const stampWindow = (kind: DiceKind): [number, number] => (kind === "triple" ? [S0 + 250, S0 + 700] : [S0 + 650, S0 + 1100]);
/** 骰型膠囊彈出的時間：豹子在「×2」縮進來時彈出，紅豹子先彈、「×2」再砸下來 */
const badgeAt = (kind: DiceKind) => (kind === "redtriple" ? S0 + 250 : kind === "triple" ? S0 + 700 : S0 + 350);

/** 膠囊從透明到不透明要 150ms；「出現」以不透明度到一半那一刻為準（老闆 2026-12-24 音畫對齊：原本在透明度 0 那一刻就響） */
export const BADGE_SEEN_MS = 75;
/** 「×2」從 2.6 倍砸下來的曲線 cubic-bezier(.2,1.4,.4,1) 會衝過頭：第 56ms（180ms 的 31%）就第一次縮到 1.2 倍＝砸到桌面那一下，之後彈回。
 *  大提示對這一下（原本對 180ms 曲線結束，量起來聲音晚了 120ms） */
export const STAMP_HIT_MS = 56;
/** 擲骰的聲音（決策 344）：滾動、三顆各自停住、豹子類三顆相撞（列抖動那一下）、膠囊彈出＝小提示、「×2」砸到底＝大提示。
 *  豹子的膠囊是「×2」縮進去變成的，不另外響。at＝畫面上那件事發生的時間（播放時再扣掉音檔開頭的空白，見 openingSfx.ts） */
export type DiceSfx = "roll" | "land" | "clash" | "hintSmall" | "hintBig";
export function diceSfxCues(kind: DiceKind): { at: number; k: DiceSfx }[] {
  const cues: { at: number; k: DiceSfx }[] = [{ at: 0, k: "roll" }, ...[...DIE_STOPS].sort((a, b) => a - b).map((at) => ({ at, k: "land" as const }))];
  const deep = kind === "triple" || kind === "redtriple";
  if (deep) cues.push({ at: S0 + 120, k: "clash" });
  if (kind === "straight" || kind === "red" || kind === "redtriple") cues.push({ at: badgeAt(kind) + BADGE_SEEN_MS, k: "hintSmall" });
  if (deep) cues.push({ at: stampWindow(kind)[0] + STAMP_HIT_MS, k: "hintBig" });
  return cues.sort((a, b) => a.at - b.at);
}

/** 豹子、紅豹子的素材版（老闆 2026-12-24 給的 4 張圖，去背壓縮後放 public/mahjong-opening/；原圖只讀）：ratio＝寬÷高 */
export const DICE_ART = {
  burst: { src: "/mahjong-opening/mjo-burst.v1.webp", ratio: 812 / 450 },
  dust: { src: "/mahjong-opening/mjo-dust.v1.webp", ratio: 1185 / 697 },
  gold: { src: "/mahjong-opening/mjo-leopard-gold.v1.webp", ratio: 458 / 456 },
  red: { src: "/mahjong-opening/mjo-leopard-red.v1.webp", ratio: 496 / 474 },
} as const;
/** 這個骰型的素材版要用哪幾張圖（先載用）；順子、全紅、沒中維持程式特效，不用圖 */
export function diceArtSrcs(kind: DiceKind): string[] {
  if (kind === "triple") return [DICE_ART.burst.src, DICE_ART.dust.src, DICE_ART.gold.src];
  if (kind === "redtriple") return [DICE_ART.burst.src, DICE_ART.dust.src, DICE_ART.red.src];
  return [];
}

const tr = (x: number, y: number, s = 1, r = 0) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s}) rotate(${r}deg)`;

/**
 * W、H：舞台大小；back：骰子收回時要飛到哪（中央看板骰子格中心，舞台座標）；reduced＝減少動態（拿掉星點、火星、光芒）
 * art＝豹子、紅豹子用素材版（爆光、金粉、豹頭取代程式畫的光芒和星點；時間、「×2」、膠囊都不變）
 */
export function diceScript(kind: DiceKind, W: number, H: number, back: { x: number; y: number }, reduced: boolean, art = false): DiceScript {
  const total = diceMs(kind);
  const s0 = DICE_ROLL_MS + DICE_LAND_MS; // 骰型演出開始
  const end = total - DICE_BACK_MS; // 收回開始
  const cx = W / 2, cy = H / 2, hit = kind !== "none", dcy = cy - (hit ? 18 : 0);
  const deep = kind === "triple" || kind === "redtriple", red = kind === "red" || kind === "redtriple";
  const useArt = art && deep;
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

  // 素材版（豹子類）：骰子全部停住（s0）才出現。爆光炸開、金粉往外散、豹頭從下面衝出來（衝過頭 1.08 再回到 1）；
  // 「×2」砸到底後豹頭淡掉，同時後面那一張（在骰子後面）留 34%＝退到後面變淡。只動 transform／opacity，不轉整張圖。
  // 豹頭以舞台高度的 90% 為準、中心放舞台正中，最大 1.08 倍也不會被金框切到臉
  if (useArt) {
    const [stS] = stampWindow(kind);
    const back2 = stS + 180; // 「×2」砸到底
    const lp = kind === "redtriple" ? DICE_ART.red : DICE_ART.gold, lh = Math.min(H * 0.9, W * 0.5), lw = lh * lp.ratio;
    const bw = W * 1.15, dw = W * 1.05, tint = kind === "redtriple" ? " r" : "";
    if (!reduced) {
      els.push({ key: "art-burst", cls: `dz-art burst${tint}`, x: cx, y: dcy, w: bw, h: bw / DICE_ART.burst.ratio, src: DICE_ART.burst.src,
        frames: [{ at: 0, opacity: 0, transform: "scale(.25)" }, { at: s0, opacity: 0, transform: "scale(.25)", easing: POP }, { at: s0 + 140, opacity: 1, transform: "scale(1.05)" },
          { at: s0 + 500, opacity: 0.7, transform: "scale(1)" }, { at: end, opacity: 0.45, transform: "scale(1.03)" }, { at: total, opacity: 0, transform: "scale(1.03)" }] });
      els.push({ key: "art-dust", cls: `dz-art dust${tint}`, x: cx, y: cy, w: dw, h: dw / DICE_ART.dust.ratio, src: DICE_ART.dust.src,
        frames: [{ at: 0, opacity: 0, transform: "scale(.6)" }, { at: s0, opacity: 0, transform: "scale(.6)", easing: POP }, { at: s0 + 220, opacity: 1, transform: "scale(1)" },
          { at: end, opacity: 0.25, transform: "scale(1.22)" }, { at: total, opacity: 0, transform: "scale(1.25)" }] });
    }
    els.push({ key: "art-lp-back", cls: "dz-art lp back", x: cx, y: cy, w: lw, h: lh, src: lp.src,
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0, 0.94) }, { at: back2, opacity: 0, transform: tr(0, 0, 0.94) }, { at: back2 + 220, opacity: 0.34, transform: tr(0, 0, 0.94) },
        { at: end, opacity: 0.34, transform: tr(0, 0, 0.94) }, { at: total, opacity: 0, transform: tr(0, 0, 0.94) }] });
  }

  // 光芒（豹子類）：兩層反方向轉（素材版用爆光取代）
  if (deep && !reduced && !useArt) {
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
  const nSp = reduced || useArt ? 0 : SPARKS[kind]; // 素材版用金粉取代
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

  // 素材版豹頭（前面那一張，蓋在骰子上）：衝出來 → 停住 → 「×2」砸到底後淡掉（後面那一張接手）；排在「×2」前面，「×2」砸下來時在它上面
  if (useArt) {
    const back2 = stampWindow(kind)[0] + 180;
    const lp = kind === "redtriple" ? DICE_ART.red : DICE_ART.gold, lh = Math.min(H * 0.9, W * 0.5), lw = lh * lp.ratio, from = H * 0.12;
    els.push({ key: "art-lp", cls: "dz-art lp", x: cx, y: cy, w: lw, h: lh, src: lp.src,
      frames: reduced
        ? [{ at: 0, opacity: 0, transform: tr(0, 0) }, { at: s0, opacity: 0, transform: tr(0, 0) }, { at: s0 + 200, opacity: 1, transform: tr(0, 0) },
          { at: back2, opacity: 1, transform: tr(0, 0) }, { at: back2 + 220, opacity: 0, transform: tr(0, 0) }, { at: total, opacity: 0, transform: tr(0, 0) }]
        : [{ at: 0, opacity: 0, transform: tr(0, from, 0.3) }, { at: s0, opacity: 0, transform: tr(0, from, 0.3) }, { at: s0 + 60, opacity: 1, transform: tr(0, from * 0.5, 0.6) },
          { at: s0 + 170, opacity: 1, transform: tr(0, -2, 1.08) }, { at: s0 + 280, opacity: 1, transform: tr(0, 0, 1) },
          { at: back2, opacity: 1, transform: tr(0, 0, 1) }, { at: back2 + 220, opacity: 0, transform: tr(0, 0, 0.94) }, { at: total, opacity: 0, transform: tr(0, 0, 0.94) }] });
  }

  // 大「×2」（豹子類）：從 2.6 倍砸到 1.2 倍、停住，再縮進膠囊
  if (deep) {
    const [stS, stE] = stampWindow(kind);
    const bdy = cy + 34 - dcy;
    els.push({ key: "stamp-ghost", cls: `dz-stamp ghost ${kind}`, x: cx, y: dcy, text: "×2",
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0, 2.04) }, { at: stS + 180, opacity: 0, transform: tr(0, 0, 2.04) }, { at: stS + 200, opacity: 0.22, transform: tr(0, 0, 2.04) },
        { at: stE, opacity: 0.22, transform: tr(0, 0, 2.04) }, { at: stE + 100, opacity: 0, transform: tr(0, 0, 2.04) }, { at: total, opacity: 0, transform: tr(0, 0, 2.04) }] });
    els.push({ key: "stamp", cls: `dz-stamp ${kind}`, x: cx, y: dcy, text: "×2",
      frames: [{ at: 0, opacity: 0, transform: tr(0, 0, 2.6) }, { at: stS, opacity: 0, transform: tr(0, 0, 2.6), easing: "cubic-bezier(.2,1.4,.4,1)" },
        { at: stS + 180, opacity: 1, transform: tr(0, 0, 1.2) }, { at: stE, opacity: 1, transform: tr(0, 0, 1.2) }, { at: stE + 200, opacity: 0, transform: tr(0, bdy, 0.4) }, { at: total, opacity: 0, transform: tr(0, bdy, 0.4) }] });
  }

  // 膠囊：彈出（.5 → 1.12 → 1），只寫骰型名；豹子在「×2」縮進來時彈出，紅豹子先彈、「×2」再砸下來
  const name = DICE_NAME[kind];
  const pop = (p: number, peak = 1.12, until = end): Kf[] => [{ at: 0, opacity: 0, transform: "scale(.5)" }, { at: p, opacity: 0, transform: "scale(.5)" },
    { at: p + 150, opacity: 1, transform: `scale(${peak})` }, { at: p + 250, opacity: 1, transform: "scale(1)" }, { at: until, opacity: 1, transform: "scale(1)" },
    { at: until + (until === end ? 150 : 60), opacity: 0, transform: "scale(1)" }, { at: total, opacity: 0, transform: "scale(1)" }];
  if (name) els.push({ key: "badge", cls: `dz-badge v2 ${kind}`, x: cx, y: cy + 34, text: name,
    frames: pop(badgeAt(kind), kind === "redtriple" ? 1.15 : 1.12) });

  // 骰子底下的色光（順子金、全紅紅、豹子類更亮）：原本掛在骰子列的 class 上、一開始就看得到，改成獨立一層，停住後才亮
  if (hit) els.push({ key: "rowglow", cls: `dz-rowglow ${kind}`, x: cx, y: dcy, w: 200, h: 84,
    frames: [{ at: 0, opacity: 0 }, { at: s0, opacity: 0 }, { at: s0 + 150, opacity: 1 }, { at: end, opacity: 1 }, { at: total, opacity: 0 }] });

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

  // 決策 339：「0 秒透明 → 某時間點出現」中間不能是漸變（原本會從第 0 秒開始慢慢浮出來，骰子還在滾就看得到淺淺的波紋、星點）
  for (const e of els) {
    const [f0, f1] = e.frames;
    if (f0 && f1 && f0.at === 0 && f0.opacity === 0 && (f1.opacity ?? 0) > 0 && f1.at > 1) e.frames.splice(1, 0, { ...f0, at: f1.at - 1, easing: undefined });
  }
  return { total, dcy, els, dice, cubes, spans, row };
}

/** 骰子是哪一種骰型（照規則定案：順子 123/234/345/456、全紅只有 1 和 4、豹子三顆一樣、111／444 是紅豹子） */
export function diceKindOf(d: readonly number[]): DiceKind {
  const s = [...d].sort((a, b) => a - b);
  if (s[0] === s[2]) return s[0] === 1 || s[0] === 4 ? "redtriple" : "triple";
  if (s.every((v) => v === 1 || v === 4)) return "red";
  if (s[1] === s[0] + 1 && s[2] === s[1] + 1) return "straight";
  return "none";
}
