// 撿紅點限時免費開關（老柯 2026-12-09，老闆決策 71、72），走真的路由；撿紅點和房卡帳都是記憶體 PostgreSQL 跑真的 migration。
//   F1 開關預設是開的（PICKRED_FREE_PROMO＝true，伺服器讀的值也是 true）
//   F2 開關開著：四個帳號餘額都是 0，照樣開房、入座、開局；整場 4 局打完，一張都不扣（帳上沒有扣卡紀錄、餘額還是 0）；收益頁撿紅點 0 張
//   F3 開關關掉（改回 false）：跟原本一樣，整場 4 局每人每局 1 張共 16 張、每人 -4；收益頁撿紅點 16 張、總數含這 16 張
//   F4 收益頁畫面（RevenueView 吃真的 API 回傳）：開關開著撿紅點顯示 0、關掉打完一場顯示 16；麻將、十三支照舊
//   F5 全部流水帳畫面（LedgerAll 的 Row 吃真的 API 回傳）：撿紅點扣卡列顯示「撿紅點 房 <房號> 第 N 局」，併成一場時「N 局」
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { addUser, db as cardDb } from "../support/stub-roomcard-store";
import { PICKRED_FREE_PROMO, pickredPromo } from "../../lib/roomCard/rules";
import { accounts } from "../support/stub-roomcard-store";
import { GET as revenueRoute } from "../../app/api/admin/cards/revenue/route";
import { GET as ledgerAllRoute } from "../../app/api/admin/cards/ledger/all/route";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RevenueView } from "../../components/roomCard/RevenueTab";
import { Row } from "../../components/roomCard/LedgerAll";
import { OWNER_USER_ID } from "../../lib/mahjong/zimoFx/rules";
import { seeded } from "../support/pickred-sim";
import { POST as createRoute } from "../../app/api/pickred/create/route";
import { POST as joinRoute } from "../../app/api/pickred/join/route";
import { POST as startRoute } from "../../app/api/pickred/start/route";
import { POST as confirmRoute } from "../../app/api/pickred/start-confirm/route";
import { POST as cutRoute } from "../../app/api/pickred/cut/route";
import { POST as redealRoute } from "../../app/api/pickred/redeal/route";
import { POST as playRoute } from "../../app/api/pickred/play/route";
import { POST as chooseRoute } from "../../app/api/pickred/choose/route";
import { POST as nextRoute } from "../../app/api/pickred/next-game/route";
import { clock } from "../../lib/pickred/startConfirm";
import type { HandState } from "../../lib/pickred/hand";
import type { PickredGameState } from "../../lib/pickred/db";
import type { Seat } from "../../lib/pickred/score";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const pr = await setupThirteenDb();
const cards = await cardDb();
const NOW = Date.parse("2026-12-09T04:00:00Z");
clock.now = () => NOW;
const KEYS = ["a", "b", "c", "d", "e"];
const U = Object.fromEntries(KEYS.map((k, i) => [k, `00000000-0000-4000-8000-0000000000${(0xa1 + i).toString(16)}`]));
for (const k of KEYS) { tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false }; await addUser(U[k], `玩家${k}`); }
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function get(fn: (r: Request) => Promise<Response>, qs: string, as: string): Promise<Res> {
  const r = await fn(new Request(`http://x/?${qs}`, { headers: { authorization: `Bearer tk-${as}` } }));
  return { status: r.status, body: await r.json() };
}
const gs = async (roomId: string) => (await pr.query<{ g: PickredGameState }>(`select game_state g from pr_rooms where id = $1`, [roomId])).rows[0]?.g;
const rng = seeded(912);

type Room = Awaited<ReturnType<typeof openRoom>>;
/** 四人（a 房主、b、c、d）開房、開場；回傳房間和工具 */
async function openRoom(tag: string) {
  const c = (await post(createRoute, { hostId: `h-${tag}`, rounds: 1, baseScore: 2 }, "a")).body as { roomId: string; code: string };
  const keys = ["a", "b", "c", "d"];
  const pids = keys.map((k, i) => (i === 0 ? `h-${tag}` : `${tag}-${k}`));
  const joins: Res[] = [];
  for (const [i, k] of keys.entries()) joins.push(await post(joinRoute, { code: c.code, playerId: pids[i], name: `玩家${k}` }, k));
  await post(startRoute, { roomId: c.roomId, playerId: pids[0] }, "a");
  const cid = (await gs(c.roomId))!.startConfirm?.id;
  for (const i of [1, 2, 3]) await post(confirmRoute, { roomId: c.roomId, playerId: pids[i], confirmId: cid }, keys[i]);
  const R = c.roomId;
  const who = async (seat: Seat) => { const p = (await gs(R))!.players.find((x) => x.seat === seat)!; return { pid: p.id, key: keys[pids.indexOf(p.id)], userId: p.userId, seat }; };
  const all = async () => Promise.all(([0, 1, 2, 3] as Seat[]).map(who));
  /** 做一步合法動作 */
  const step = async (choice: "continue" | "redeal" = "continue") => {
    const h = (await gs(R))!.hand!;
    let seat: Seat, fn, body: Record<string, unknown>;
    if (h.phase === "cut") { seat = h.dealer; fn = cutRoute; body = { batchId: h.batchId, index: Math.floor(rng() * 52) }; }
    else if (h.phase === "redeal") { seat = ([0, 1, 2, 3] as Seat[]).find((p) => h.redeal!.eligible[p] && !h.redeal!.continued.includes(p))!; fn = redealRoute; body = { batchId: h.batchId, choice }; }
    else if (h.phase === "play") { seat = h.current; fn = playRoute; body = { cardId: h.hands[seat][Math.floor(rng() * h.hands[seat].length)].id }; }
    else if (h.phase === "choose") { seat = h.current; fn = chooseRoute; body = { targetId: h.pending!.options[0] }; }
    else throw new Error(`step：${h.phase}`);
    const w = await who(seat);
    const res = await post(fn, { roomId: R, playerId: w.pid, ...body }, w.key);
    if (res.status !== 200) throw new Error(`step 被擋 ${res.status} ${JSON.stringify(res.body)}`);
    return { res, w, fn, body };
  };
  const until = async (ok: (h: HandState) => boolean) => { for (let g = 0; g < 300; g++) { const h = (await gs(R))!.hand!; if (ok(h)) return; await step(); } throw new Error("until：步數超過上限"); };
  return { ...c, R, keys, pids, joins, who, all, step, until };
}
const allNext = async (r: Room) => { for (const w of await r.all()) await post(nextRoute, { roomId: r.R, playerId: w.pid }, w.key); };


const users = ["a", "b", "c", "d"].map((k) => U[k]);
tokens["tk-boss"] = { id: OWNER_USER_ID, displayName: "boss", pictureUrl: null, isGuest: false };
const balances = async () => { const m = await accounts(users); return users.map((u) => m.get(u)?.balance ?? 0); }; // 沒有帳戶列＝餘額 0
const ledgerKinds = async (roomId: string) => (await cards.query<{ kind: string; n: number }>(`select kind, count(*)::int n from room_card_ledger where room_id = $1 group by kind`, [roomId])).rows.map((x) => [x.kind, x.n]);
/** 收益頁畫面：用 API 回傳渲染 RevenueView（預設「今天」；stub 的時鐘固定在同一天，今天＝全部） */
const revenueHtml = async () => renderToStaticMarkup(createElement(RevenueView, { data: (await get(revenueRoute, "", "boss")).body }));
const attr = (html: string, name: string) => html.match(new RegExp(`${name}="(\\d+)"`))?.[1] ?? null;
const pickredUsed = async () => { const r = await get(revenueRoute, "", "boss"); return [r.status, r.body.periods?.all?.used?.pickred, r.body.periods?.all?.used?.total]; };
const playToEnd = async (r: Room) => {
  for (let g = 0; g < 2000; g++) {
    const s = await gs(r.R);
    if (!s) return;
    if (s.hand?.phase === "settled") await allNext(r); else await r.step();
  }
  throw new Error("playToEnd：步數超過上限");
};
const record = async (roomId: string) => (await pr.query<{ end_reason: string; hands_played: number }>(`select end_reason, hands_played from match_records where room_id = $1`, [roomId])).rows.map((x) => [x.end_reason, x.hands_played]);

eq([PICKRED_FREE_PROMO, pickredPromo.free], [true, true], "F1 限時免費開關預設開著（PICKRED_FREE_PROMO＝true）");

// F2 開關開著
{
  const before = await balances();
  const r = await openRoom("f2");
  const opened = [r.joins.map((j) => j.status), (await gs(r.R))!.hand?.handNo];
  await playToEnd(r);
  const h2 = await revenueHtml();
  eq([attr(h2, "data-rv-used-pr"), attr(h2, "data-rv-used-mj"), attr(h2, "data-rv-used-th"), h2.includes("撿紅點 <em")], ["0", "0", "0", true],
    "F4 收益頁畫面（開關開著）：扣卡分項有撿紅點、顯示 0，麻將、十三支照舊在");
  eq([before, opened, await record(r.R), await ledgerKinds(r.R), await balances(), await pickredUsed()],
    [[0, 0, 0, 0], [[200, 200, 200, 200], 1], [["completed", 4]], [], [0, 0, 0, 0], [200, 0, 0]],
    "F2 限時免費：四家餘額 0 照樣開房、入座、開局；整場 4 局打完一張都不扣（沒有扣卡紀錄、餘額還是 0）；收益 API 撿紅點 0 張");
}

// F3 開關關掉
{
  pickredPromo.free = false;
  const r = await openRoom("f3");
  await playToEnd(r);
  eq([await record(r.R), await ledgerKinds(r.R), await balances(), await pickredUsed()],
    [[["completed", 4]], [["charge", 16]], [-4, -4, -4, -4], [200, 16, 16]],
    "F3 開關改回 false：跟原本一樣整場扣 16 張（每人每局 1 張、每人 -4）；收益 API 撿紅點 16 張、總數含這 16 張");
  const h3 = await revenueHtml();
  eq([attr(h3, "data-rv-used-pr"), attr(h3, "data-rv-used"), h3.includes("撿紅點 <em")], ["16", "16", true], "F4 收益頁畫面（開關關掉打完一場）：撿紅點顯示 16、扣卡合計 16");
  const led = await get(ledgerAllRoute, "kind=charge&period=all&limit=100", "boss");
  const mine = (led.body.entries as { roomCode: string; game: string; handNo: number }[]).filter((e) => e.roomCode === r.code);
  const one = renderToStaticMarkup(createElement(Row, { e: mine[0] as never }));
  const grouped = renderToStaticMarkup(createElement(Row, { e: mine[0] as never, group: { count: 4, cards: -4, open: false, toggle: () => {} } }));
  eq([led.status, mine.length, mine[0]?.game, one.includes(`撿紅點 房 ${r.code} 第 ${mine[0]?.handNo} 局`), grouped.includes(`撿紅點 房 ${r.code}<small>4 局</small>`)],
    [200, 16, "pickred", true, true], "F5 全部流水帳畫面：撿紅點扣卡列顯示「撿紅點 房 <房號> 第 N 局」，併成一場時「4 局」");
}

console.log(results.join("\n"));
if (results.some((x) => x.startsWith("❌"))) process.exit(1);
