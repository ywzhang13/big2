// 麻將打牌、摸牌、吃碰 API 的分段計時（老柯 2026-12-16，決策 228 K0；阿妍〈麻將即時更新量測〉第七節）。
// 只量時間、只寫一行 log，不改遊戲邏輯、回應內容和廣播順序。
//   ・路由把會花時間的函式包成 timed("段名", fn)：讀房間 load、驗座位 auth、等特效時間 pace、存檔 save、廣播 bcast、關房 close
//   ・POST 用 withTiming("api", fn) 包起來：同一個請求裡（含衝突重試、等完特效後重做）的同一段時間會加總
//   ・ms＝JSON 解析之後的處理時間（不含解析 body，也不是完整 API 耗時；body 不是合法 JSON 時不寫紀錄）；logic＝ms 扣掉上面各段，也就是規則計算、自摸特效查詢等其他時間
// 每個請求結束寫一行：mjt {"api":"discard","st":200,"ms":123,"load":40,...,"n":{"load":1,"bcast":1}}
// 只在 Vercel（VERCEL=1）或 MJ_TIMING_LOG=1 時寫，測試和本機預設不寫。統計腳本：.tmp/mj-perf-2026-12-16/mj-timing-stats.py
import { AsyncLocalStorage } from "node:async_hooks";

export type MjTimingSeg = "load" | "auth" | "pace" | "save" | "bcast" | "close";
const SEGS: MjTimingSeg[] = ["load", "auth", "pace", "save", "bcast", "close"];

export interface MjTiming {
  api: string;
  ms: Record<MjTimingSeg, number>;
  n: Record<MjTimingSeg, number>;
}

const store = new AsyncLocalStorage<MjTiming>();
const now = () => performance.now();
const enabled = () => process.env.VERCEL === "1" || process.env.MJ_TIMING_LOG === "1";

/** 包一個非同步函式：在 withTiming 裡呼叫時，把花的時間加到 seg；不在裡面（或拋錯）照樣原樣呼叫、原樣回傳或拋出 */
export function timed<A extends unknown[], R>(seg: MjTimingSeg, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args: A) => {
    const t = store.getStore();
    if (!t) return fn(...args);
    const s = now();
    const done = () => { t.ms[seg] += now() - s; t.n[seg] += 1; };
    return fn(...args).then((r) => { done(); return r; }, (e) => { done(); throw e; });
  };
}

/** 一行計時紀錄（純函式，測試用） */
export function timingLine(t: MjTiming, status: number | "throw", totalMs: number): string {
  const r = (x: number) => Math.round(x);
  const parts = SEGS.reduce((sum, k) => sum + t.ms[k], 0);
  const n = Object.fromEntries(SEGS.filter((k) => t.n[k] > 0).map((k) => [k, t.n[k]]));
  return "mjt " + JSON.stringify({ api: t.api, st: status, ms: r(totalMs), ...Object.fromEntries(SEGS.map((k) => [k, r(t.ms[k])])), logic: r(Math.max(0, totalMs - parts)), n });
}

/** 量一個請求；回傳值、拋出的錯誤都原樣交回 */
export async function withTiming(api: string, fn: () => Promise<Response>, log: (line: string) => void = console.log): Promise<Response> {
  if (!enabled()) return fn();
  const t: MjTiming = { api, ms: { load: 0, auth: 0, pace: 0, save: 0, bcast: 0, close: 0 }, n: { load: 0, auth: 0, pace: 0, save: 0, bcast: 0, close: 0 } };
  const s = now();
  let status: number | "throw" = "throw";
  try {
    const res = await store.run(t, fn);
    status = res.status;
    return res;
  } finally {
    try { log(timingLine(t, status, now() - s)); } catch { /* 計時紀錄寫不出去不影響請求 */ }
  }
}
