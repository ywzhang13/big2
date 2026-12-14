// 房卡後台「收益」（老柯 2026-12-08）：今天／本週／本月／全部的充值、回收、扣卡張數，和每天一筆的趨勢序列。只讀。
// 金額不在這裡算：沒有金流、充值不記售價，單價由前端讓老闆自己填（老闆 2026-12-08 選固定單價換算）。
// 期間照台北時間（periodStart：今天 0 點、週一、1 號），和流水帳頁籤一樣；資料庫已經照台北日期加總好，這裡只挑日期加起來。
// 排除：老闆帳號（不扣卡）、上線時一次性的「斗內欠款轉房卡」。
import { OWNER_USER_ID } from "@/lib/mahjong/zimoFx/rules";
import { DONATE_DEBT_ACTOR, periodStart, type FeedPeriod } from "./rules";
import { nowMs, revenueDaily, type RevenueDay } from "@/lib/roomCard/store";

const TPE_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** epoch 毫秒 → 台北日期 YYYY-MM-DD */
export const taipeiDate = (ms: number) => new Date(ms + TPE_OFFSET_MS).toISOString().slice(0, 10);

export interface RevenueTotals { topup: number; reclaim: number; used: { mahjong: number; thirteen: number; pickred: number; big2: number; total: number } }
export interface RevenueDayOut extends RevenueTotals { date: string }
export interface Revenue {
  serverNow: number;
  today: string;
  periods: Record<FeedPeriod, RevenueTotals & { from: string | null }>;
  daily: RevenueDayOut[];
}

const totals = (rows: RevenueDay[]): RevenueTotals => {
  const t = { topup: 0, reclaim: 0, used: { mahjong: 0, thirteen: 0, pickred: 0, big2: 0, total: 0 } };
  for (const r of rows) { t.topup += r.topup; t.reclaim += r.reclaim; t.used.mahjong += r.mahjong; t.used.thirteen += r.thirteen; t.used.pickred += r.pickred ?? 0; t.used.big2 += r.big2 ?? 0; t.used.total += r.charge; }
  return t;
};

/** 每日加總 → 四個期間＋每天一筆（從第一筆有資料的日期補到今天，沒資料的日子都是 0，畫趨勢圖不用自己補） */
export function summarize(rows: RevenueDay[], now: number): Revenue {
  const today = taipeiDate(now);
  const periods = {} as Revenue["periods"];
  for (const p of ["today", "week", "month", "all"] as const) {
    const start = periodStart(p, now), from = start === null ? null : taipeiDate(start);
    periods[p] = { from, ...totals(rows.filter((r) => (from === null || r.day >= from) && r.day <= today)) };
  }
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const daily: RevenueDayOut[] = [];
  if (rows.length) {
    for (let t = Date.parse(`${rows[0].day}T00:00:00Z`); ; t += DAY_MS) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (date > today) break;
      const r = byDay.get(date);
      daily.push({ date, ...totals(r ? [r] : []) });
    }
  }
  return { serverNow: now, today, periods, daily };
}

export async function revenue(): Promise<Revenue> {
  const now = nowMs();
  return summarize(await revenueDaily({ skip: OWNER_USER_ID, skipActor: DONATE_DEBT_ACTOR }), now);
}
