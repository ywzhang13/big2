// 撿紅點觀戰牌桌（PrWatchRoom）的兩個判斷，拆成純函式給測試直接用（審伯 B8 R1、R2）
//   ・結算累計：這一局之前各局的輸贏加總（只看局號，不看「現在最新的 view 走到哪」：動畫落後或 view 落後都一樣）
//   ・關房後自動進總結算：牌桌閒下來（沒在播、沒有排隊的事件）、離關房已經 3 秒、手上沒有「最後一局」的結算

type Final = { final: readonly number[] };

/** 第 handNo 局開始前的四家累計：已知各局（自己記下的＋伺服器 match.history）裡局號比它小的加總；同一局兩邊都有只算一次 */
export function totalsBefore(handNo: number, results: Readonly<Record<number, Final>>, history: readonly ({ handNo: number } & Final)[]): number[] {
  const byHand = new Map<number, readonly number[]>();
  for (const h of history) byHand.set(h.handNo, h.final);
  for (const [n, r] of Object.entries(results)) byHand.set(Number(n), r.final);
  const t = [0, 0, 0, 0];
  for (const [n, f] of byHand) if (n < handNo) for (let s = 0; s < 4; s++) t[s] += f[s] ?? 0;
  return t.map((x) => (x === 0 ? 0 : x)); // 不要 -0
}

/** 整場打完（不是解散）之後要不要自動進總結算：
 *  閒下來、離關房至少 waitMs、而且畫面上沒有最後一局的結算（有的話等觀戰者按「看整場結算」）。殘留前面某局的結算不算 */
export function autoFinal(o: { closedAt: number | null; now: number; idle: boolean; resHand: number | null; totalHands: number; waitMs?: number }): boolean {
  if (o.closedAt === null || !o.idle) return false;
  if (o.resHand !== null && o.resHand >= o.totalHands) return false;
  return o.now - o.closedAt >= (o.waitMs ?? 3000);
}
