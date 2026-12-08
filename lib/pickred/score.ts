// 撿紅點的本局結算（規格第 7～9 節＋老闆決策 2026-12-08）。純函式。
//
// 順序：通殺 > 拚零分（含雙零分）> 一般結算＋130 加倍；雙紅五獨立追加；最後乘底分；四家合計必為 0。

export type Seat = 0 | 1 | 2 | 3;
export const SEATS: Seat[] = [0, 1, 2, 3];

export const TOTAL_POINTS = 280;
export const PAR = 70;               // 每人結算基準
export const TONGSHA_AT = 250;       // 通殺門檻（原始得分 ≥ 250）
export const DOUBLE_AT = 130;        // 130 加倍門檻（原始得分 ≥ 130）
export const FIXED_WIN = 210;        // 通殺、單一零分贏家
export const FIXED_LOSE = 70;        // 通殺、單一零分、雙零分的輸家（每家）
export const DOUBLE_ZERO_WIN = 70;   // 雙零分兩位贏家（各）
export const RED_FIVE_WIN = 60;      // 雙紅五取得者
export const RED_FIVE_LOSE = 20;     // 雙紅五其他三家（各）

export type MainKind = "tongsha" | "zero" | "doubleZero" | "normal";

/** 結算畫面只列有觸發的項目（老闆決策 9） */
export type ResultItem =
  | { key: "tongsha"; seat: Seat }
  | { key: "zero"; seat: Seat }
  | { key: "doubleZero"; seats: Seat[] }
  | { key: "double130" }
  | { key: "redFive"; seat: Seat };

export interface HandResult {
  raw: number[];          // 四家原始得分（吃到的牌面分數），合計 280
  kind: MainKind;
  main: number[];         // 主結算（底分 1，不含雙紅五）
  doubled: boolean;       // 有沒有套 130 加倍（只有 normal 可能是 true）
  redFive: Seat | null;   // 這局雙紅五的取得者
  bonus: number[];        // 雙紅五追加（底分 1）；沒觸發就是四個 0
  final: number[];        // (main + bonus) × 底分；合計 0
  baseScore: number;
  items: ResultItem[];
}

export interface ScoreOptions { baseScore: number; double130: boolean }

const z = (n: number) => (n === 0 ? 0 : n); // 不要出現 -0

/** 原始得分總和不是 280 就丟錯（規格第 9 節步驟 1；呼叫端要當成異常局處理，不結算） */
export function settleHand(raw: readonly number[], redFive: Seat | null, opts: ScoreOptions): HandResult {
  if (raw.length !== 4 || raw.some((n) => !Number.isInteger(n) || n < 0)) throw new Error("settleHand：原始得分格式不對");
  const sum = raw.reduce((a, b) => a + b, 0);
  if (sum !== TOTAL_POINTS) throw new Error(`settleHand：原始得分總和是 ${sum}，不是 ${TOTAL_POINTS}`);
  const items: ResultItem[] = [];
  let kind: MainKind = "normal";
  let doubled = false;
  let main: number[];

  const top = SEATS.find((s) => raw[s] >= TONGSHA_AT);
  const zeros = SEATS.filter((s) => raw[s] === 0);
  if (top !== undefined) {
    kind = "tongsha";
    main = SEATS.map((s) => (s === top ? FIXED_WIN : -FIXED_LOSE));
    items.push({ key: "tongsha", seat: top });
  } else if (zeros.length === 1) {
    kind = "zero";
    main = SEATS.map((s) => (s === zeros[0] ? FIXED_WIN : -FIXED_LOSE));
    items.push({ key: "zero", seat: zeros[0] });
  } else if (zeros.length === 2) {
    kind = "doubleZero";
    main = SEATS.map((s) => (zeros.includes(s) ? DOUBLE_ZERO_WIN : -FIXED_LOSE));
    items.push({ key: "doubleZero", seats: zeros });
  } else {
    // 三家零分時剩下那家一定是 280，上面已經走通殺；四家零分不可能
    main = SEATS.map((s) => raw[s] - PAR);
    if (opts.double130 && raw.some((n) => n >= DOUBLE_AT)) {
      doubled = true;
      main = main.map((n) => n * 2);
      items.push({ key: "double130" });
    }
  }

  const bonus = SEATS.map(() => 0);
  if (redFive !== null) {
    for (const s of SEATS) bonus[s] = s === redFive ? RED_FIVE_WIN : -RED_FIVE_LOSE;
    items.push({ key: "redFive", seat: redFive });
  }
  const final = SEATS.map((s) => z((main[s] + bonus[s]) * opts.baseScore));
  if (final.reduce((a, b) => a + b, 0) !== 0) throw new Error("settleHand：最終結算總和不是 0");
  return { raw: [...raw], kind, main: main.map(z), doubled, redFive, bonus, final, baseScore: opts.baseScore, items };
}
