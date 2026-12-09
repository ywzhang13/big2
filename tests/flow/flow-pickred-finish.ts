// 撿紅點整場結束、關房出狀況時的收尾（老柯 2026-12-09，審伯 R1），走真的路由＋記憶體 PostgreSQL 跑真的 migration。
// 為了快，開場後把整場局數改成 1 局；最後一步（這局結算＝整場結束）時攔截 close_room_with_record：
//   F1 關房第一次丟錯：那一步回 200、closed=false、畫面看得到整場結束；房還在 → 下一個請求（state）重試收尾 → 410 附最終紀錄
//   F2 關房第一次回 changed（存檔後版本被別人改了）：不宣告關房成功，重讀後收尾 → 那一步回 410 附最終紀錄
//   F3 關房成功但回應遺失（RPC 做完、連線斷掉）：那一步回 closed=false；之後 state 回 410 附最終紀錄（不會重寫紀錄）
// 三種都要：房間刪掉、只有 1 筆對局紀錄＋4 筆玩家紀錄、紀錄分數＝整場累計、每人只扣 1 張（共 4 張）、pr_room_closed 只廣播 1 次；
// 關好之後其他人再送動作、按下一局也是 410（不會再動到牌局）
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { addUser, db as cardDb } from "../support/stub-roomcard-store";
import { pickredPromo } from "../../lib/roomCard/rules";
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
import { GET as stateRoute } from "../../app/api/pickred/state/route";
import type { PickredGameState } from "../../lib/pickred/db";
import type { Seat } from "../../lib/pickred/score";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const pr = await setupThirteenDb();
const cards = await cardDb();
pickredPromo.free = false; // 這支測原本的扣卡規則（限時免費開關關掉）；開關打開的情況在 flow-pickred-promo.ts
const KEYS = ["a", "b", "c", "d"];
const U = Object.fromEntries(KEYS.map((k, i) => [k, `00000000-0000-4000-8000-0000000000${(0xa1 + i).toString(16)}`]));
for (const k of KEYS) { tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false }; await addUser(U[k], `玩家${k}`); }

// 攔截關房 RPC（只攔第一次）
type Mode = "throw" | "changed" | "lost" | null;
let mode: Mode = null;
let closeCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/rpc/close_room_with_record")) return realFetch(input, init);
  closeCalls++;
  const m = mode; mode = null;
  if (m === "throw") return new Response(JSON.stringify({ message: "模擬關房失敗", code: "XX000" }), { status: 500, headers: { "content-type": "application/json" } });
  if (m === "changed") {
    const roomId = JSON.parse(String(init?.body)).p_room_id;
    await pr.query(`update pr_rooms set game_state = jsonb_set(game_state, '{stateVersion}', to_jsonb((game_state->>'stateVersion')::int + 1)) where id = $1`, [roomId]);
  }
  const res = await realFetch(input, init);
  if (m === "lost") throw new TypeError("fetch failed（模擬回應遺失）");
  return res;
};

type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function state(roomId: string, as: string, pid: string): Promise<Res> {
  const r = await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${pid}`, { headers: { authorization: `Bearer tk-${as}` } }));
  return { status: r.status, body: await r.json() };
}
const gs = async (roomId: string) => (await pr.query<{ g: PickredGameState }>(`select game_state g from pr_rooms where id = $1`, [roomId])).rows[0]?.g;
const charges = async (roomId: string) => Number((await cards.query<{ n: number }>(`select count(*)::int n from room_card_ledger where kind = 'charge' and room_id = $1`, [roomId])).rows[0].n);
const rng = seeded(1209);

/** 開一間 1 局就結束的房（開場後把局數改成 1） */
async function openRoom(tag: string) {
  const c = (await post(createRoute, { hostId: `h-${tag}`, rounds: 1, baseScore: 3 }, "a")).body as { roomId: string; code: string };
  const pids = KEYS.map((k, i) => (i === 0 ? `h-${tag}` : `${tag}-${k}`));
  for (const [i, k] of KEYS.entries()) await post(joinRoute, { code: c.code, playerId: pids[i], name: `玩家${k}` }, k);
  await post(startRoute, { roomId: c.roomId, playerId: pids[0] }, "a");
  const cid = (await gs(c.roomId))!.startConfirm?.id;
  for (const i of [1, 2, 3]) await post(confirmRoute, { roomId: c.roomId, playerId: pids[i], confirmId: cid }, KEYS[i]);
  await pr.query(`update pr_rooms set game_state = jsonb_set(game_state, '{match,totalHands}', '1') where id = $1`, [c.roomId]);
  const who = (g: PickredGameState, seat: Seat) => { const p = g.players.find((x) => x.seat === seat)!; return { pid: p.id, key: KEYS[pids.indexOf(p.id)] }; };
  /** 下一步要送的請求（不送） */
  const nextStep = async () => {
    const g = (await gs(c.roomId))!; const h = g.hand!;
    if (h.phase === "cut") return { ...who(g, h.dealer), fn: cutRoute, body: { batchId: h.batchId, index: Math.floor(rng() * 52) } };
    if (h.phase === "redeal") {
      const seat = ([0, 1, 2, 3] as Seat[]).find((p) => h.redeal!.eligible[p] && !h.redeal!.continued.includes(p))!;
      return { ...who(g, seat), fn: redealRoute, body: { batchId: h.batchId, choice: "continue" } };
    }
    if (h.phase === "play") return { ...who(g, h.current), fn: playRoute, body: { cardId: h.hands[h.current][0].id } };
    if (h.phase === "choose") return { ...who(g, h.current), fn: chooseRoute, body: { targetId: h.pending!.options[0] } };
    throw new Error(`openRoom：${h.phase}`);
  };
  return { ...c, pids, nextStep };
}

/** 先設好攔截方式，一路打到整場結束：回傳觸發關房的那一步（請求和回應） */
async function playToEnd(r: Awaited<ReturnType<typeof openRoom>>, m: Mode) {
  mode = m;
  for (let guard = 0; guard < 300; guard++) {
    const step = await r.nextStep();
    const res = await post(step.fn, { roomId: r.roomId, playerId: step.pid, ...step.body }, step.key);
    if (res.status === 410 || res.body.view?.match?.finished || res.body.closed) return { res, step };
    if (res.status !== 200) throw new Error(`playToEnd：被擋 ${res.status} ${JSON.stringify(res.body)}`);
  }
  throw new Error("playToEnd：步數超過上限");
}

/** 關好之後的共同檢查 */
async function finalChecks(r: { roomId: string; code: string; pids: string[] }, totalsBefore: () => number[]) {
  const rec = (await pr.query<{ id: string; game: string }>(`select id, game from match_records where room_id = $1`, [r.roomId])).rows;
  const ps = rec.length ? (await pr.query<{ seat: number; s: number }>(`select seat, total_score s from match_record_players where match_id = $1 order by seat`, [rec[0].id])).rows : [];
  const room = (await pr.query(`select 1 from pr_rooms where id = $1`, [r.roomId])).rows.length;
  const closedEv = sent.filter((e) => e.event === "pr_room_closed" && e.channel === `pr-${r.code}`).length;
  const late = await post(nextRoute, { roomId: r.roomId, playerId: r.pids[1] }, "b");
  return [room, rec.map((x) => x.game), ps.length, ps.map((p) => p.s), totalsBefore(), await charges(r.roomId), closedEv, late.status, late.body.error];
}
const expected = (totals: number[]) => [0, ["pickred"], 4, totals, totals, 4, 1, 410, "ended"];

// F1 第一次丟錯
{
  const r = await openRoom("f1");
  const { res } = await playToEnd(r, "throw");
  const still = await gs(r.roomId);
  const totals = res.body.view?.match?.totals as number[];
  const st = await state(r.roomId, "c", r.pids[2]);
  eq([res.status, res.body.closed, res.body.view?.match?.finished, !!still, st.status, st.body.error, st.body.record?.players?.map((p: { totalScore: number }) => p.totalScore)],
    [200, false, true, true, 410, "ended", totals], "F1 關房第一次丟錯：那一步 200、closed=false、畫面看到整場結束、房還在；下一次 state 重試收尾 → 410 附最終紀錄");
  eq(await finalChecks(r, () => totals), expected(totals), "F1 收尾後：房刪掉、1 筆紀錄＋4 筆玩家、分數＝整場累計、扣卡 4 張、pr_room_closed 1 次；之後按下一局 410");
}

// F2 第一次回 changed
{
  const r = await openRoom("f2");
  const before = closeCalls;
  const { res } = await playToEnd(r, "changed");
  const totals = (res.body.record?.players ?? []).map((p: { totalScore: number }) => p.totalScore);
  eq([res.status, res.body.error, res.body.closed, closeCalls - before, totals.length], [410, "ended", undefined, 2, 4],
    "F2 關房第一次回 changed：不宣告成功（沒有 closed=true），重讀後再關一次 → 那一步直接回 410 附最終紀錄");
  eq(await finalChecks(r, () => totals), expected(totals), "F2 收尾後：房刪掉、1 筆紀錄＋4 筆玩家、分數對、扣卡 4 張、pr_room_closed 1 次；之後按下一局 410");
}

// F3 關房成功但回應遺失
{
  const r = await openRoom("f3");
  const before = closeCalls;
  const { res, step } = await playToEnd(r, "lost");
  const totals = res.body.view?.match?.totals as number[];
  const st = await state(r.roomId, "d", r.pids[3]);
  const again = await post(step.fn, { roomId: r.roomId, playerId: step.pid, ...step.body }, step.key);
  eq([res.status, res.body.closed, st.status, st.body.record?.players?.map((p: { totalScore: number }) => p.totalScore), again.status, closeCalls - before],
    [200, false, 410, totals, 410, 1], "F3 關房成功但回應遺失：那一步 closed=false；之後 state 和重送同一步都是 410 附最終紀錄（不會再呼叫關房、不會重寫）");
  // 關房成功但回應遺失：pr_room_closed 那次沒送出（finishMatch 丟錯了），前端靠 state／動作的 410 拿最終結果
  const fc = await finalChecks(r, () => totals);
  eq([...fc.slice(0, 6), fc[7], fc[8]], [...expected(totals).slice(0, 6), 410, "ended"],
    "F3 收尾後：房刪掉、1 筆紀錄＋4 筆玩家、分數對、扣卡 4 張；之後按下一局 410");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
