// 房卡後台「收益」（老柯 2026-12-08），走真的路由；房卡帳是記憶體 PostgreSQL 跑真的 migration（含 20261208_room_card_revenue.sql，用 service_role 呼叫）。
//   R1 權限：沒登入 401、一般玩家和遊客 403；被擋的請求不回任何資料
//   R2 今天／本週／本月／全部照台北時間：週日 23:59:59 不算本週、週一 00:00（UTC 還是週日）算本週；月初 00:00 算本月；
//      台北 07:59:59（UTC 前一天）算台北的那一天；扣卡分麻將、十三支、合計
//   R3 排除上線時的「斗內欠款轉房卡」（充值、回收都不算）和老闆帳號的資料
//   R4 每天一筆：從第一筆的日期補到今天，沒資料的日子是 0；加起來等於「全部」
//   R5 跨台北午夜：23:59:59.999 時今天還是前一天、隔天 00:00 的帳不算進來；過了午夜今天換日
//   R6 資料庫函式只有 service_role 能執行：anon、authenticated（前端拿得到的角色）直接呼叫被拒；service_role 可以
import { tokens } from "../support/stub-auth";
import { addUser, chargeHand, clock as cardClock, db as cardDb, reclaim, topup } from "../support/stub-roomcard-store";
import { GET as revenueRoute } from "../../app/api/admin/cards/revenue/route";
import { OWNER_USER_ID } from "../../lib/mahjong/zimoFx/rules";
import { DONATE_DEBT_ACTOR } from "../../lib/roomCard/rules";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const cards = await cardDb();
const U: Record<string, string> = { a: "00000000-0000-4000-8000-0000000000a1", b: "00000000-0000-4000-8000-0000000000b2", c: "00000000-0000-4000-8000-0000000000c3",
  boss: OWNER_USER_ID, guest: "00000000-0000-4000-8000-0000000000f6" };
for (const [k, id] of Object.entries(U)) { tokens[`tk-${k}`] = { id, displayName: k, pictureUrl: null, isGuest: k === "guest" }; await addUser(id, `玩家${k}`, k === "guest"); }
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function get(as: string | null): Promise<Res> {
  const r = await revenueRoute(new Request("http://x/", { headers: as ? { authorization: `Bearer tk-${as}` } : {} }));
  return { status: r.status, body: await r.json() };
}
let op = 0;
const opId = () => `00000000-0000-4000-9000-${String(++op).padStart(12, "0")}`;
const T = (s: string) => Date.parse(s + "+08:00");
const at = (s: string) => { cardClock.now = T(s); };

// 資料（台北時間）：2026-11-30 是週一、12-01 是月初
at("2026-11-20T12:00:00"); await topup(U.boss, U.a, 100, opId());                    // 很久以前（只算全部）
at("2026-11-29T23:59:59"); await topup(U.boss, U.b, 10, opId());                     // 週日最後一秒：上週、上個月
at("2026-11-30T00:00:00"); await topup(U.boss, U.c, 20, opId());                     // 週一 00:00（UTC 還是 11-29）：本週、上個月
at("2026-11-30T23:59:59"); await chargeHand("mahjong", "room-1", "1234", 1, [U.a, U.b]);           // 麻將 2 張
at("2026-12-01T00:00:00"); await chargeHand("thirteen", "room-2", "5678", 1, [U.a, U.b, U.c]);     // 月初 00:00：十三支 3 張
at("2026-12-01T07:59:59"); await reclaim(U.boss, U.a, 4, opId());                    // UTC 11-30 23:59:59，台北 12-01
at("2026-12-02T00:00:00"); await chargeHand("mahjong", "room-1", "1234", 2, [U.a, U.b, U.c]);      // 今天 00:00：麻將 3 張
at("2026-12-02T09:00:00");
await topup(DONATE_DEBT_ACTOR, U.a, 5, opId());                                       // 斗內欠款轉房卡（不算）
await reclaim(DONATE_DEBT_ACTOR, U.b, 7, opId());
await cards.query(`insert into room_card_ledger (user_id, kind, delta, balance_after, actor, created_at) values ($1, 'topup', 9, 9, 'test', $2)`, [U.boss, new Date(T("2026-12-02T09:30:00")).toISOString()]);
await cards.query(`insert into room_card_ledger (user_id, kind, delta, balance_after, actor, game, room_id, room_code, hand_no, created_at) values ($1, 'charge', -1, 8, 'system', 'mahjong', 'room-9', '9999', 1, $2)`, [U.boss, new Date(T("2026-12-02T09:40:00")).toISOString()]);
const used = (m: number, t: number) => ({ mahjong: m, thirteen: t, pickred: 0, big2: 0, total: m + t }); // 撿紅點（2026-12-09）、大老二（2026-12-14）這份資料都沒有，固定 0
const tot = (topupN: number, reclaimN: number, m: number, t: number) => ({ topup: topupN, reclaim: reclaimN, used: used(m, t) });
/** 拿掉 from，只比張數 */
const strip = ({ topup, reclaim, used: u }: { topup: number; reclaim: number; used: object }) => ({ topup, reclaim, used: u });

// R1
{
  at("2026-12-02T10:00:00");
  const out = [await get(null), await get("a"), await get("guest")].map((r) => `${r.status}:${r.body.error}:${"periods" in r.body}`);
  eq(out, ["401:not_logged_in:false", "403:forbidden:false", "403:forbidden:false"], "R1 沒登入 401、一般玩家和遊客 403，都不回資料");
}
// R2、R3、R4（現在＝12-02 週三 10:00）
{
  at("2026-12-02T10:00:00");
  const r = await get("boss"), p = r.body.periods;
  eq([r.status, r.body.today, r.body.serverNow, p.today.from, p.week.from, p.month.from, p.all.from], [200, "2026-12-02", T("2026-12-02T10:00:00"), "2026-12-02", "2026-11-30", "2026-12-01", null],
    "R2 期間起點照台北時間：今天 12-02、本週一 11-30、本月 12-01、全部沒有起點");
  eq([p.today, p.week, p.month, p.all].map(strip), [tot(0, 0, 3, 0), tot(20, 4, 5, 3), tot(0, 4, 3, 3), tot(130, 4, 5, 3)],
    "R2、R3 今天麻將 3；本週（含週一 00:00 的充值 20、不含週日 23:59:59 的 10）；本月（含月初 00:00 的十三支 3、07:59:59 的回收 4）；全部充值 130；斗內欠款轉房卡和老闆帳號都不算");
  const d = r.body.daily;
  const nonZero = d.filter((x: { topup: number; reclaim: number; used: { total: number } }) => x.topup || x.reclaim || x.used.total)
    .map((x: { date: string; topup: number; reclaim: number; used: object }) => [x.date, x.topup, x.reclaim, x.used]);
  eq([d.length, d[0].date, d.at(-1).date, d[1].date, d[1].topup, d[1].used.total], [13, "2026-11-20", "2026-12-02", "2026-11-21", 0, 0], "R4 每天一筆：11-20 到今天 12-02 共 13 天，沒資料的日子是 0");
  eq(nonZero, [["2026-11-20", 100, 0, used(0, 0)], ["2026-11-29", 10, 0, used(0, 0)], ["2026-11-30", 20, 0, used(2, 0)], ["2026-12-01", 0, 4, used(0, 3)], ["2026-12-02", 0, 0, used(3, 0)]],
    "R4 每天的數字照台北日期分（週一 00:00、台北 07:59:59 都算在台北那一天）");
  const sum = d.reduce((s: { topup: number; reclaim: number; m: number; t: number }, x: { topup: number; reclaim: number; used: { mahjong: number; thirteen: number } }) =>
    ({ topup: s.topup + x.topup, reclaim: s.reclaim + x.reclaim, m: s.m + x.used.mahjong, t: s.t + x.used.thirteen }), { topup: 0, reclaim: 0, m: 0, t: 0 });
  eq(tot(sum.topup, sum.reclaim, sum.m, sum.t), tot(130, 4, 5, 3), "R4 每天加起來等於全部");
}
// R5 跨台北午夜
{
  cardClock.now = T("2026-12-02T00:00:00") - 1; // 12-01 23:59:59.999
  const before = (await get("boss")).body;
  cardClock.now = T("2026-12-02T00:00:00");
  const after = (await get("boss")).body;
  eq([before.today, strip(before.periods.today), before.periods.month.from, before.daily.at(-1).date, strip(before.periods.all)],
    ["2026-12-01", tot(0, 4, 0, 3), "2026-12-01", "2026-12-01", tot(130, 4, 2, 3)], "R5 午夜前 1 毫秒：今天還是 12-01，12-02 00:00 的扣卡不算進來");
  eq([after.today, strip(after.periods.today), after.daily.at(-1).date], ["2026-12-02", tot(0, 0, 3, 0), "2026-12-02"], "R5 過了午夜：今天換成 12-02");
}

// R6
{
  const as = async (role: string) => {
    try { await cards.transaction(async (tx) => { await tx.exec(`set local role ${role}`); await tx.query("select public.room_card_revenue_daily(null, null)"); }); return "ok"; }
    catch (e) { return /permission denied/.test(String(e)) ? "denied" : String(e); }
  };
  const priv = async (role: string) => (await cards.query<{ p: boolean }>(`select has_function_privilege($1, 'public.room_card_revenue_daily(uuid, text)', 'execute') p`, [role])).rows[0].p;
  eq([await as("anon"), await as("authenticated"), await as("service_role"), await priv("anon"), await priv("authenticated"), await priv("service_role")],
    ["denied", "denied", "ok", false, false, true], "R6 anon、authenticated 直接呼叫資料庫函式被拒、也沒有執行權限（不只靠表的權限擋）；service_role 可以");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
