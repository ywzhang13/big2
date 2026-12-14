// 房卡後台：收益（老柯 2026-12-08）。只有老闆帳號能用（沒登入 401、其他人和遊客 403）。只讀。
// GET → { serverNow, today, periods: { today, week, month, all }, daily: [...] }
//   periods 每一個：from（台北日期，all 是 null）、topup（充值張數）、reclaim（回收張數）、used: { mahjong, thirteen, pickred, big2, total }（用掉的張數；撿紅點限時免費期間是 0；大老二 2026-12-14 起）
//   daily：從第一筆有資料的日期到今天，每天一筆（台北日期，沒資料的日子都是 0），欄位同上加 date
//   期間照台北時間：今天 0 點、本週一、本月 1 號起，和流水帳頁籤一樣。張數都是正數；金額由前端用老闆填的單價換算。
//   老闆帳號的資料、上線時一次性的「斗內欠款轉房卡」不算。11-20 11:05～13:40 的扣卡本來就沒有紀錄。
import { fail, ok, requireOwner } from "@/lib/roomCard/admin";
import { revenue } from "@/lib/roomCard/revenue";

export async function GET(request: Request) {
  try {
    const owner = await requireOwner(request);
    if (owner instanceof Response) return owner;
    return ok(await revenue());
  } catch (err) {
    console.error("[room-card-admin] revenue", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
