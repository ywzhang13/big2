// 收益預覽頁的假資料：從 2026-11-20（房卡上線）到今天，每天一筆（台北日期）；用日期當種子，同一天每次打開都一樣。
// 週末用卡多一點；偶爾有沒資料的日子（API 回傳時會補成 0）。
import type { RevenueDay } from "@/lib/roomCard/store";
import { taipeiDate } from "@/lib/roomCard/revenue";

const START = "2026-11-20";
const DAY = 24 * 60 * 60 * 1000;
function rnd(seed: string) { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 10000) / 10000; }

export function demoRows(now: number): RevenueDay[] {
  const today = taipeiDate(now), rows: RevenueDay[] = [];
  for (let t = Date.parse(`${START}T00:00:00Z`); ; t += DAY) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day > today) break;
    if (day !== today && rnd(day + "skip") < 0.08) continue;
    const wk = new Date(t).getUTCDay(), busy = wk === 0 || wk === 5 || wk === 6 ? 1.6 : 1;
    const mahjong = Math.round((8 + rnd(day + "m") * 22) * busy), thirteen = Math.round((3 + rnd(day + "t") * 12) * busy), big2 = Math.round((2 + rnd(day + "b") * 10) * busy);
    const topup = rnd(day + "u") < 0.35 ? 0 : [10, 20, 50, 100][Math.floor(rnd(day + "v") * 4)] + Math.round(rnd(day + "w") * 30);
    rows.push({ day, topup, reclaim: rnd(day + "r") < 0.1 ? 5 : 0, mahjong, thirteen, big2, charge: mahjong + thirteen + big2 });
  }
  return rows;
}
