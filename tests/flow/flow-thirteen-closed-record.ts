// 十三支關房後（410）回的紀錄帶局數和底分（決策 160，老柯 2026-12-15）。
// 解散後才重新整理的玩家、觀戰者手上沒有牌局畫面，總結算的「幾局・底分」只能靠伺服器給。
//   C1 打完 2 局、第 3 局理牌中投票解散：玩家和觀戰兩條路都回 handsPlayed 2、底分照這間房
//   C2 整場正常打完：局數、底分正確，玩家和觀戰一樣
//   C3 舊紀錄（沒有底分、沒有局數）：照常回 410，兩欄是 null，不編數字
//   C4 原本的欄位都在、格式不變，只多這兩欄；沒有帳號 id、玩家 id
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { GET as viewRoute } from "../../app/api/thirteen/spectate/view/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { POST as nextRoute } from "../../app/api/thirteen/next-game/route";
import { POST as leaveReqRoute } from "../../app/api/thirteen/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/thirteen/leave-vote/route";
import { requestSpectate, respondSpectate } from "../support/stub-spectate-store";
import { clock } from "../../lib/thirteen/flow";
import { autoArrange } from "../../lib/thirteen/arrange";
import type { Card } from "../../lib/thirteen/cards";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
let NOW = Date.parse("2026-12-15T12:00:00Z");
clock.now = () => NOW;
const PIDS = ["p0", "p1", "p2", "p3"];
const uid = (i: number) => `00000000-0000-4000-8000-00000000160${i}`;
[...PIDS, "watch"].forEach((p, i) => { tokens[`tk-${p}`] = { id: uid(i), displayName: null, pictureUrl: null, isGuest: false }; });
const read = async (r: Response) => ({ status: r.status, body: await r.json() });
const post = async (fn: (r: Request) => Promise<Response>, body: object, as: string) =>
  read(await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) })));
const state = async (roomId: string, as: string) => read(await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${as}`, { headers: { authorization: `Bearer tk-${as}` } })));
const view = async (roomId: string) => { NOW += 5_000; return read(await viewRoute(new Request(`http://x/?roomId=${roomId}&target=p1`, { headers: { authorization: "Bearer tk-watch" } }))); };

/** 開房、四家入座、開局，並讓觀戰者看 p1 */
async function started(baseScore: number): Promise<string> {
  const c = (await post(createRoute, { hostId: "p0", arrangeSec: 30, totalHands: 8, baseScore }, "p0")).body as { roomId: string; code: string };
  for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.code, playerId: p, name: `玩家${i}` }, p);
  await post(startRoute, { roomId: c.roomId, playerId: "p0" }, "p0");
  const rq = await requestSpectate(c.roomId, uid(4), "p1", "觀戰員", null);
  if (rq.ok) await respondSpectate(c.roomId, "p1", rq.requestId, true);
  return c.roomId;
}
async function playHand(roomId: string) {
  for (const p of PIDS) {
    const v = (await state(roomId, p)).body;
    const a = autoArrange(v.me.hand as Card[], { lucky: v.luckyCard?.rank ?? null });
    await post(submitRoute, { roomId, playerId: p, front: a.front.map((x) => x.id), middle: a.middle.map((x) => x.id), back: a.back.map((x) => x.id) }, p);
  }
  if ((await state(roomId, "p0")).status === 200) for (const p of PIDS) await post(nextRoute, { roomId, playerId: p }, p);
}
const brief = (r: { status: number; body: { record?: { endReason: string; handsPlayed: unknown; baseScore: unknown } } }) => [r.status, r.body.record?.endReason, r.body.record?.handsPlayed, r.body.record?.baseScore];

// C1、C4
{
  const roomId = await started(50);
  await playHand(roomId); await playHand(roomId);
  const live = (await state(roomId, "p0")).body, watching = await view(roomId);
  await post(leaveReqRoute, { roomId, playerId: "p0" }, "p0");
  for (const p of PIDS.slice(1)) await post(leaveVoteRoute, { roomId, playerId: p, approve: true }, p);
  const me = await state(roomId, "p0"), sp = await view(roomId);
  eq([live.phase, live.handNo, watching.status], ["arranging", 3, 200], "C1 解散前：第 3 局理牌中，觀戰者看得到畫面");
  eq([brief(me), brief(sp)], [[410, "dissolved", 2, 50], [410, "dissolved", 2, 50]], "C1 打完 2 局、第 3 局中途解散：玩家重新整理和觀戰者都拿到局數 2、底分 50");

  const rec = me.body.record;
  eq([Object.keys(rec), Object.keys(rec.players[0]), rec.players.map((p: { totalScore: number }) => p.totalScore)],
    [["game", "roomCode", "endReason", "endedAt", "players", "finalHand", "stats", "handsPlayed", "baseScore"], ["seat", "playerName", "totalScore"], live.playerScores],
    "C4 原本的欄位都在、順序不變，只在最後多 handsPlayed、baseScore；四家總分＝解散前的累計");
  const text = JSON.stringify([me.body, sp.body]);
  eq([...PIDS.map((_, i) => uid(i)), uid(4), ...PIDS.map((p) => `"${p}"`)].filter((x) => text.includes(x)), [], "C4 玩家和觀戰的回應都沒有帳號 id、玩家 id");

  // C3：改成舊紀錄的樣子
  await db.query(`update match_records set settings = settings - 'baseScore', hands_played = null where room_id = $1`, [roomId]);
  eq([brief(await state(roomId, "p0")), brief(await view(roomId))], [[410, "dissolved", null, null], [410, "dissolved", null, null]], "C3 舊紀錄沒有底分、局數：照常回 410，兩欄是 null，不編數字");
  await db.query(`update match_records set settings = '{}' where room_id = $1`, [roomId]);
  eq(brief(await state(roomId, "p0")), [410, "dissolved", null, null], "C3 設定是空的也不報錯");
}
// C2
{
  const roomId = await started(200);
  for (let i = 0; i < 8; i++) await playHand(roomId);
  eq([brief(await state(roomId, "p2")), brief(await view(roomId))], [[410, "completed", 8, 200], [410, "completed", 8, 200]], "C2 8 局正常打完：玩家和觀戰都拿到局數 8、底分 200");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
