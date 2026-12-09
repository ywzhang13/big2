// 十三支鬼牌模式的開房、發牌、送出、代排、亮牌（老闆 2026-12-10 決策 85、86）。路由、db 層、SQL 都是真的（PGlite 跑真 migration）。
//   H1 開房帶 mode："ghost" → settings.mode "ghost"、等人畫面的狀態 mode "ghost"；沒帶 → 設定裡沒有 mode（和之前開的房一樣）、狀態 mode "lucky"；亂帶 → 400 bad_mode
//   H2 鬼牌房開始理牌：四家各 17 張、68 張不重複、三張鬼 JK1～3 都在、rest 空；luckyCard 在狀態和開局廣播都是 null；scoreRule 照樣 v5
//   H3 指定發牌：座位 0 送鬼衝三（三張鬼在頭墩），其他三家截止時間到由系統代排 → 亮牌：鬼衝三三組各收 5、明細「鬼衝三」+15；
//      reveal.mode "ghost"、unusedCards 每家 4 張、luckyCard null、彩金分 0、四家合計 0；鬼牌在回傳裡就是 { id: "JK1", ghost: true, … }
//   H4 最後一局打完關房：410 的 record.finalHand.mode "ghost"；對局紀錄的 settings.mode "ghost"
import { setupThirteenDb, setTotalHands } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { clock, dealer } from "../../lib/thirteen/flow";
import { buildDeck, isGhost, shuffle, type Card } from "../../lib/thirteen/cards";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
let now = Date.parse("2026-12-10T12:00:00Z");
clock.now = () => now;
const realDeal = dealer.deal;
const deals: { hands: Card[][]; rest: Card[] }[] = [];
dealer.deal = (mode) => deals.shift() ?? realDeal(mode);
const PIDS = ["p0", "p1", "p2", "p3"];
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = { id: `00000000-0000-4000-8000-0000000000e${i}`, displayName: null, pictureUrl: null, isGuest: false }; });
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string) {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function state(roomId: string, as: string) {
  const r = await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${as}`, { headers: { authorization: `Bearer tk-${as}` } }));
  return { status: r.status, body: await r.json() };
}
async function newRoom(extra: object) {
  const c = await post(createRoute, { hostId: "p0", arrangeSec: 30, totalHands: 8, ...extra }, "p0");
  if (c.status !== 200) return { ...c, roomId: "", code: "" };
  for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.body.code, playerId: p, name: `玩家${i}` }, p);
  return { ...c, roomId: c.body.roomId as string, code: c.body.code as string };
}
const settingsOf = async (roomId: string) => (await db.query<{ s: Record<string, unknown> }>(`select game_state->'settings' s from th_rooms where id = $1`, [roomId])).rows[0].s;
const dbState = async (roomId: string) => (await db.query<{ p: { seat: number; hand: Card[] }[]; r: Card[] }>(`select game_state->'players' p, game_state->'rest' r from th_rooms where id = $1`, [roomId])).rows[0];

// H1
const g = await newRoom({ mode: "ghost" });
const l = await newRoom({});
const bad = await post(createRoute, { hostId: "p0", arrangeSec: 30, totalHands: 8, mode: "joker" }, "p0");
{
  const gs = await settingsOf(g.roomId), ls = await settingsOf(l.roomId);
  eq([gs.mode, gs.scoreRule, (await state(g.roomId, "p0")).body.mode, "mode" in ls, (await state(l.roomId, "p0")).body.mode, bad.status, bad.body.error],
    ["ghost", "v5", "ghost", false, "lucky", 400, "bad_mode"],
    "H1 開房帶 mode ghost → 設定記 ghost、狀態 mode ghost；沒帶 → 設定沒有 mode、狀態 lucky；亂帶 → 400 bad_mode");
}

// H2
{
  const before = sent.length;
  await post(startRoute, { roomId: g.roomId, playerId: "p0" }, "p0");
  const st = await dbState(g.roomId);
  const all = st.p.flatMap((x) => x.hand.map((c) => c.id));
  const v = (await state(g.roomId, "p1")).body;
  const ev = sent.slice(before).find((e) => e.event === "th_hand_start");
  eq([st.p.map((x) => x.hand.length), new Set(all).size, all.filter((id) => id.startsWith("JK")).sort(), st.r.length, v.luckyCard, (ev?.payload as { luckyCard?: unknown })?.luckyCard, v.scoreRule, v.me.hand.length],
    [[17, 17, 17, 17], 68, ["JK1", "JK2", "JK3"], 0, null, null, "v5", 17],
    "H2 鬼牌房開局：四家各 17 張、68 張不重複、三張鬼都在、rest 空；狀態和開局廣播的 luckyCard 都是 null；scoreRule v5");
}

// H3：指定發牌，座位 0 拿三張鬼＋能排順子、同花的牌
const seat0Ids = ["JK1", "JK2", "JK3", "H21", "D31", "C41", "H51", "D61", "H71", "H91", "HJ1", "HK1", "HA1", "C21", "C31", "D21", "D41"];
function fixedDeal() {
  const deck = buildDeck("ghost");
  const mine = seat0Ids.map((id) => deck.find((c) => c.id === id)!);
  const others = shuffle(deck.filter((c) => !seat0Ids.includes(c.id)), (() => { let x = 7; return () => ((x = (x * 16807) % 2147483647) / 2147483647); })());
  return { hands: [mine, others.slice(0, 17), others.slice(17, 34), others.slice(34, 51)], rest: [] };
}
const h3 = await newRoom({ mode: "ghost" });
{
  deals.push(fixedDeal());
  await post(startRoute, { roomId: h3.roomId, playerId: "p0" }, "p0");
  const sub = await post(submitRoute, { roomId: h3.roomId, playerId: "p0", front: ["JK1", "JK2", "JK3"], middle: ["H21", "D31", "C41", "H51", "D61"], back: ["H71", "H91", "HJ1", "HK1", "HA1"] }, "p0");
  now += 31_000; // 截止時間過了，其他三家由系統代排
  const rv = (await state(h3.roomId, "p2")).body.reveal;
  const s0 = rv.stats[0];
  const front0 = rv.arrangements[0].front as Card[];
  eq([sub.status, rv.mode, rv.autoArranged, rv.result.values[0].front.cat, rv.result.pairs.filter((p: { a: number }) => p.a === 0).map((p: { rows: { front: unknown } }) => p.rows.front),
    s0.bonuses.find((b: { name: string }) => b.name === "鬼衝三"), rv.unusedCards.map((u: Card[]) => u.length), rv.luckyCard, rv.result.luckyPoints,
    rv.result.totals.reduce((x: number, y: number) => x + y, 0), front0.map((c) => [c.id, c.ghost, isGhost(c)])],
    [200, "ghost", [1, 2, 3], 17, [{ winner: 0, bonus: 5 }, { winner: 0, bonus: 5 }, { winner: 0, bonus: 5 }],
      { name: "鬼衝三", points: 15 }, [4, 4, 4, 4], null, [0, 0, 0, 0], 0, [["JK1", true, true], ["JK2", true, true], ["JK3", true, true]]],
    "H3 座位 0 送鬼衝三、其他三家截止代排 → 鬼衝三三組各收 5、明細 +15；reveal.mode ghost、每家留 4 張、luckyCard null、彩金分 0、合計 0；鬼牌在回傳裡是 JK1～3＋ghost: true");
}

// H4
{
  const c4 = await newRoom({ mode: "ghost" });
  await setTotalHands(db, c4.roomId, 1);
  await post(startRoute, { roomId: c4.roomId, playerId: "p0" }, "p0");
  now += 31_000;
  await state(c4.roomId, "p0"); // 這次代排＋亮牌
  const gone = await state(c4.roomId, "p0");
  const rec = (await db.query<{ s: { mode?: string } }>(`select settings s from match_records where room_code = $1 order by ended_at desc limit 1`, [c4.code])).rows[0];
  eq([gone.status, gone.body.record?.finalHand?.mode, rec?.s?.mode], [410, "ghost", "ghost"], "H4 鬼牌房最後一局打完關房：410 的 finalHand.mode ghost；對局紀錄 settings.mode ghost");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
