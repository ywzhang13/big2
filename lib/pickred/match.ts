// 撿紅點整場：建房設定、輪莊、累計戰績（規格 1、2、3.1、11；老闆決策 2026-12-08）。純函式。
//   - 輪數 1～4，每輪 4 局（每家各當莊一次）；底分 1～100 的正整數；130 加倍預設關。
//   - 首局莊家隨機；每局結算後莊家往下一家（座位 +1，跟出牌方向一樣）；重洗不算局、不換莊。

import { secureRandomInt } from "../thirteen/cards";
import { newHand, nextSeat, type HandState } from "./hand";
import type { Seat } from "./score";

export interface PrSettings { rounds: 1 | 2 | 3 | 4; baseScore: number; double130: boolean }
export const DEFAULT_SETTINGS: PrSettings = { rounds: 1, baseScore: 1, double130: false };
export const MAX_BASE_SCORE = 100;
export const HANDS_PER_ROUND = 4;

export interface MatchState {
  v: 1;
  settings: PrSettings;
  totalHands: number;     // rounds × 4
  handNo: number;         // 下一局（或進行中這局）是第幾局，1 起算；打完全部會是 totalHands + 1
  firstDealer: Seat;
  dealer: Seat;           // 這一局的莊家
  totals: number[];       // 四家累計點數（已乘底分）
  history: { handNo: number; dealer: Seat; final: number[] }[];
  finished: boolean;
}

/** 驗證建房設定（網路送來、還沒檢查過的內容）。130 加倍沒給就是關 */
export function validateSettings(input: unknown): { ok: true; settings: PrSettings } | { ok: false; error: "bad_rounds" | "bad_base_score" | "bad_double130" | "bad_input" } {
  if (!input || typeof input !== "object") return { ok: false, error: "bad_input" };
  const i = input as { rounds?: unknown; baseScore?: unknown; double130?: unknown };
  if (i.rounds !== 1 && i.rounds !== 2 && i.rounds !== 3 && i.rounds !== 4) return { ok: false, error: "bad_rounds" };
  if (!Number.isInteger(i.baseScore) || (i.baseScore as number) < 1 || (i.baseScore as number) > MAX_BASE_SCORE) return { ok: false, error: "bad_base_score" };
  if (i.double130 !== undefined && typeof i.double130 !== "boolean") return { ok: false, error: "bad_double130" };
  return { ok: true, settings: { rounds: i.rounds, baseScore: i.baseScore as number, double130: i.double130 ?? false } };
}

/** 開場：首局莊家隨機（正式流程用密碼學安全亂數；firstDealer 只給測試指定） */
export function createMatch(settings: PrSettings, firstDealer?: Seat): MatchState {
  const d = firstDealer ?? (secureRandomInt(4) as Seat);
  return { v: 1, settings, totalHands: settings.rounds * HANDS_PER_ROUND, handNo: 1, firstDealer: d, dealer: d, totals: [0, 0, 0, 0], history: [], finished: false };
}

/** 開這一局（洗好牌、等莊家切） */
export function startHand(m: MatchState, rng?: () => number): HandState {
  if (m.finished) throw new Error("startHand：整場已經結束");
  return newHand({ handNo: m.handNo, dealer: m.dealer, baseScore: m.settings.baseScore, double130: m.settings.double130, rng });
}

/** 一局結算完，記進整場、換莊；打滿局數就 finished。只收 settled 的局（異常局不記） */
export function recordHand(m: MatchState, h: HandState): MatchState {
  if (m.finished) throw new Error("recordHand：整場已經結束");
  if (h.phase !== "settled" || !h.result) throw new Error("recordHand：這局還沒正常結算");
  if (h.handNo !== m.handNo || h.dealer !== m.dealer) throw new Error("recordHand：局號或莊家對不上");
  const totals = m.totals.map((t, i) => t + h.result!.final[i]);
  const history = [...m.history, { handNo: m.handNo, dealer: m.dealer, final: [...h.result.final] }];
  const handNo = m.handNo + 1;
  return { ...m, totals, history, handNo, dealer: nextSeat(m.dealer), finished: handNo > m.totalHands };
}
