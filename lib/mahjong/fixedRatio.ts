// 麻將電腦版固定比例（老闆決策 80：照 2K 螢幕瀏覽器 300% 的樣子＝手機橫拿版面整塊放大；試用版 proto/mj-fixed-ratio 0f2eae6 看過 OK）
//   電腦（滑鼠或觸控板、沒有觸控）：整頁當成「虛擬視窗」w×h 排，再用 html 的 zoom 整塊放大
//     倍率＝視窗高÷424、寬＝視窗寬÷倍率（寬螢幕不留側邊）；比 16:9 窄時寬固定 754、倍率用寬算，高最多 500，再多就上下補背景
//   這支只放純函式（算大小、在虛擬視窗下判斷 media query、改寫 vw／vh），套用在 components/mahjong/MjFixedRatio.tsx

export const FR_H = 424; // 老闆截圖：2K 螢幕 300% → 1273÷3
export const FR_MIN_W = 754; // 16:9（424×16/9）
export const FR_MAX_H = 500; // 再高就不是手機橫拿版面（(orientation: landscape) and (max-height: 500px)）

/** s＝倍率；w×h＝虛擬視窗（zoom 後的 CSS px）；oy＝虛擬視窗離上緣多遠（zoom 後的 CSS px，比 16:9 窄很多時上下置中） */
export interface FrStage { s: number; w: number; h: number; oy: number }

export function frStage(vw: number, vh: number): FrStage {
  let s = vh / FR_H, w = vw / s, h = FR_H;
  if (w < FR_MIN_W) { s = vw / FR_MIN_W; w = FR_MIN_W; h = Math.min(vh / s, FR_MAX_H); }
  return { s, w, h, oy: (vh / s - h) / 2 };
}

const REM = 16;
const px = (n: string, unit = "px") => Number(n) * (unit === "px" ? 1 : REM);
const cmp = (a: number, op: string, b: number) => op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : op === ">=" ? a >= b : a === b;
const FLIP: Record<string, string> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=", "=": "=" };
const SIZE = /\b(width|height|aspect-ratio|orientation)\b/;

/** 單一條件（括號裡）在虛擬視窗下成不成立；不是大小相關的條件回 null（交給瀏覽器判斷） */
export function sizeFeature(f: string, w: number, h: number): boolean | null {
  const t = f.trim().toLowerCase();
  if (!SIZE.test(t) || /device-/.test(t)) return null;
  const dim = (d: string) => (d === "width" ? w : h);
  let m = /^(min-|max-)?(width|height)\s*:\s*(-?[\d.]+)(px|rem|em)?$/.exec(t);
  if (m) { const v = px(m[3], m[4]), x = dim(m[2]); return m[1] === "min-" ? x >= v : m[1] === "max-" ? x <= v : x === v; }
  m = /^orientation\s*:\s*(landscape|portrait)$/.exec(t);
  if (m) return m[1] === "landscape" ? w > h : h >= w;
  m = /^(min-|max-)?aspect-ratio\s*:\s*([\d.]+)\s*\/\s*([\d.]+)$/.exec(t);
  if (m) { const v = Number(m[2]) / Number(m[3]), x = w / h; return m[1] === "min-" ? x >= v : m[1] === "max-" ? x <= v : x === v; }
  m = /^(width|height)\s*(<=|>=|<|>|=)\s*([\d.]+)(px|rem|em)?$/.exec(t);
  if (m) return cmp(dim(m[1]), m[2], px(m[3], m[4]));
  m = /^([\d.]+)(px|rem|em)?\s*(<=|>=|<|>|=)\s*(width|height)$/.exec(t);
  if (m) return cmp(dim(m[4]), FLIP[m[3]], px(m[1], m[2]));
  m = /^([\d.]+)(px|rem|em)?\s*(<=|<|>=|>)\s*(width|height)\s*(<=|<|>=|>)\s*([\d.]+)(px|rem|em)?$/.exec(t);
  if (m) { const x = dim(m[4]); return cmp(x, FLIP[m[3]], px(m[1], m[2])) && cmp(x, m[5], px(m[6], m[7])); }
  return null;
}

/**
 * 整條 media query（可有逗號、not、and、or、括號分組）在虛擬視窗下成不成立。
 * 完全沒有大小相關的條件回 null（不用改寫）；大小以外的條件（hover、pointer、prefers-reduced-motion…）交給 real 判斷。
 */
export function evalMedia(text: string, w: number, h: number, real: (leaf: string) => boolean): boolean | null {
  if (!SIZE.test(text)) return null;
  let sized = false;
  const toks: string[] = [];
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "(" || c === ")" || c === ",") { toks.push(c); i++; continue; }
    const m = /^[^\s(),]+/.exec(text.slice(i))!;
    toks.push(m[0].toLowerCase()); i += m[0].length;
  }
  // 括號裡沒有別的括號＝一個條件
  let p = 0;
  const leaf = (): boolean => {
    let depth = 0, s = "";
    for (; p < toks.length; p++) {
      const t = toks[p];
      if (t === "(") { if (depth++ > 0) s += "("; continue; }
      if (t === ")") { if (--depth === 0) { p++; break; } s += ")"; continue; }
      s += (s && !/[(:]$/.test(s) && t !== ":" ? " " : "") + t;
    }
    const v = sizeFeature(s, w, h);
    if (v !== null) { sized = true; return v; }
    return real(`(${s})`);
  };
  const isGroup = () => { // "(" 後面接 "(" 或 "not"＝分組
    const n = toks[p + 1];
    return n === "(" || n === "not";
  };
  const term = (): boolean => {
    if (toks[p] === "not") { p++; return !term(); }
    if (toks[p] === "(") {
      if (isGroup()) { p++; const v = cond(); if (toks[p] === ")") p++; return v; }
      return leaf();
    }
    const t = toks[p++]; // 媒體類型
    return t === "all" || t === "screen";
  };
  const cond = (): boolean => {
    let v = term();
    while (p < toks.length && (toks[p] === "and" || toks[p] === "or")) {
      const op = toks[p++]; const r = term();
      v = op === "and" ? v && r : v || r;
    }
    return v;
  };
  const query = (): boolean => {
    let neg = false;
    if (toks[p] === "only") p++;
    else if (toks[p] === "not" && toks[p + 1] !== "(") { neg = true; p++; }
    const v = cond();
    return neg ? !v : v;
  };
  let any = false;
  while (p < toks.length) {
    if (query()) any = true;
    while (p < toks.length && toks[p] !== ",") p++; // 解析不了的尾巴略過
    if (toks[p] === ",") p++;
  }
  return sized ? any : null;
}

const VU = /(?<![\w.-])(-?(?:\d+\.?\d*|\.\d+))((?:d|s|l)?)(vw|vh|vmin|vmax)\b/g;
/** 把 vw／vh／vmin／vmax（含 dvh、svh…）改成讀變數；沒設變數時退回原單位，所以改寫過的規則在別頁、手機上算出來和原本一樣 */
export function rewriteViewportUnits(v: string): string | null {
  if (!/\dv(w|h|min|max)\b|\d[dsl]v(w|h|min|max)\b/.test(v) || /--mj-fr-/.test(v)) return null;
  const out = v.replace(VU, (_, n: string, pre: string, u: string) => `calc(${n} * var(--mj-fr-${u}, 1${pre}${u}))`);
  return out === v ? null : out;
}

/** 字串裡有沒有視窗單位（快篩用，真的改寫交給 rewriteViewportUnits） */
export function hasViewportUnits(v: string): boolean {
  return /\d[dsl]?v(w|h|min|max)\b/.test(v);
}

/** Element.animate 的關鍵影格（陣列或「屬性：值陣列」兩種寫法）裡的視窗單位都改讀變數；沒東西要改就回原物件 */
export function rewriteKeyframes<K extends Keyframe[] | PropertyIndexedKeyframes | null | undefined>(kf: K): K {
  if (!kf) return kf;
  let changed = false;
  const fixVal = (v: unknown): unknown => {
    if (typeof v === "string") { const nv = rewriteViewportUnits(v); if (nv) { changed = true; return nv; } return v; }
    if (Array.isArray(v)) return v.map(fixVal);
    return v;
  };
  const fixObj = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "offset" || k === "easing" || k === "composite" ? v : fixVal(v)]));
  const out = Array.isArray(kf) ? kf.map((f) => fixObj(f)) : fixObj(kf);
  return (changed ? out : kf) as K;
}
