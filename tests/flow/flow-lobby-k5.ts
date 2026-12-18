// 大廳 K5 觀戰上限（決策 266／278，老柯 2026-12-18）：每桌最多 10 位「不同的」已同意觀戰者，四款一起
//   C1 純函式：人數只算 approved 的不同人；已經在看這桌的人不受上限擋；資料庫回傳看不懂一律當 gone（不當成功）
//   C2 麻將：10 位可進；第 11 位申請 409 spectate_full（錯誤回應只有 error）；早就在等的第 11 筆按同意 409 spectate_full、申請維持 pending
//   C3 同一人被兩家同意只算 1 位：滿 10 時已在看的人還能申請別家、同意後仍是 10；收回一位就空出名額
//   C4 並發：12 筆申請同時按同意，只成 10、另 2 筆 409 spectate_full；資料庫裡不同的已同意觀戰者剛好 10
//   C5 共用處理（十三支／大老二／撿紅點同一份 lib/spectate/routes.ts，這裡用十三支跑）：同樣第 11 位申請 409、早就在等的按同意 409
//   C6 程式碼檢查：四款的「同意」路由都走 respondSpectate，app／lib 沒有任何地方再叫舊的 mj_spectate_respond（沒上限那支）
//   （真 PostgreSQL 多連線並發只成 10，K1 已用 tests/_sql-lobby-k1.ts＋realpg 驗過；PGlite 是單一連線）
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { POST as mjRequest } from "../../app/api/mahjong/spectate/request/route";
import { POST as mjRespond } from "../../app/api/mahjong/spectate/respond/route";
import { POST as mjRevoke } from "../../app/api/mahjong/spectate/revoke/route";
import { GET as mjManage } from "../../app/api/mahjong/spectate/manage/route";
import { setupThirteenDb } from "../support/thirteen-pg";
import { rooms } from "../support/stub-db";
import { tokens } from "../support/stub-auth";
import { clock, db as spDb } from "../support/stub-spectate-store";
import { POST as thCreate } from "../../app/api/thirteen/create/route";
import { POST as thJoin } from "../../app/api/thirteen/join/route";
import { POST as thStart } from "../support/thirteen-start-all";
import { POST as thRequest } from "../../app/api/thirteen/spectate/request/route";
import { POST as thRespond } from "../../app/api/thirteen/spectate/respond/route";
import { GET as thManage } from "../../app/api/thirteen/spectate/manage/route";
import { SPECTATE_CAP, spectateFull, toRespondResult, viewerTotal } from "../../lib/lobby/spectateCap";
import type { SpectateRow } from "../../lib/spectate/rules";
import type { MahjongGameState } from "../../lib/mahjong/gameState";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Fn = (r: Request) => Promise<Response>;
const auth = (tok: string): Record<string, string> => ({ authorization: `Bearer ${tok}` });
const post = async (fn: Fn, body: object, tok: string): Promise<Res> => {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", ...auth(tok) }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const get = async (fn: Fn, q: Record<string, string>, tok: string): Promise<Res> => {
  const r = await fn(new Request(`http://x/?${new URLSearchParams(q)}`, { headers: auth(tok) }));
  return { status: r.status, body: await r.json() };
};
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);
/** 資料庫裡這桌不同的已同意觀戰者 */
const approvedIn = async (roomId: string) =>
  (await (await spDb()).query<{ n: number }>(`select count(distinct spectator_id)::int n from public.mj_spectate where room_id = $1 and status = 'approved'`, [roomId])).rows[0].n;

// 觀戰者 w1…w14（帳號 id 用 uuid，十三支的資料庫欄位要 uuid）
const W = Array.from({ length: 14 }, (_, i) => `w${i + 1}`);
W.forEach((w, i) => { tokens[w] = { id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`, displayName: w, pictureUrl: null, isGuest: false }; });
const SEATS = ["p0", "p1", "p2", "p3"];
SEATS.forEach((p, i) => { tokens[`tk-${p}`] = { id: `00000000-0000-4000-8000-0000000000b${i}`, displayName: p, pictureUrl: null, isGuest: false }; }); // 十三支座位本人
const seatOf = (i: number) => SEATS[i % 4];

// ---------- C1 純函式 ----------
{
  const row = (spectatorId: string, status: SpectateRow["status"], targetPlayerId = "p0"): SpectateRow =>
    ({ spectatorId, targetPlayerId, requestId: "r", status, name: "", avatarUrl: null, requestedAt: 0 });
  const ten = Array.from({ length: 10 }, (_, i) => row(`s${i}`, "approved", seatOf(i)));
  const noise = [row("s0", "approved", "p1"), row("x", "pending"), row("y", "rejected"), row("z", "revoked")];
  eq([SPECTATE_CAP, viewerTotal([...ten, ...noise]), spectateFull([...ten, ...noise], "new"), spectateFull(ten, "s3"), spectateFull(ten.slice(1), "new"), spectateFull([...ten.slice(1), row("x", "pending")], "x")],
    [10, 10, true, false, false, false],
    "C1 人數只算已同意的不同人（同一人兩家、pending／rejected／revoked 不算）；滿 10 擋新人、不擋已在看的人；9 位不擋");
  eq([{ ok: true }, { ok: false, reason: "full" }, { ok: false, reason: "gone" }, null, true, { ok: "true" }, {}].map(toRespondResult),
    ["ok", "full", "gone", "gone", "gone", "gone", "gone"], "C1 資料庫回傳：只有 {ok:true} 算成功，full 照實回，其他一律 gone");
}

// ---------- 麻將 ----------
function mjRoom(id: string, code: string) {
  rooms[id] = {
    id, code, status: "playing",
    game_state: {
      roomCode: code, status: "playing", stateVersion: 1, currentTurn: 0,
      players: SEATS.map((pid, seat) => ({ id: pid, name: pid.toUpperCase(), seat, hand: [], revealed: [], flowers: [], discards: [], isDealer: seat === 0 })),
      roomSettings: { totalRounds: 1 }, playerScores: [0, 0, 0, 0],
    } as unknown as MahjongGameState,
  };
}
const mjPending = async (roomId: string, seat: string, tok: string) => {
  const m = await get(mjManage, { roomId, playerId: seat }, "as:" + seat);
  return (m.body.pending as { requestId: string; name: string }[]).find((x) => x.name === tok)?.requestId ?? "";
};
async function mjAsk(roomId: string, i: number) { return post(mjRequest, { roomId, targetPlayerId: seatOf(i) }, W[i]); }
async function mjApprove(roomId: string, i: number, seat = seatOf(i)) {
  return post(mjRespond, { roomId, playerId: seat, requestId: await mjPending(roomId, seat, W[i]), approve: true }, "as:" + seat);
}

// ---------- C2 ----------
{
  mjRoom("K5A", "5501");
  // w11 先申請（還沒滿），之後才把前 10 位同意
  const early = await mjAsk("K5A", 10);
  const asks: (number | string)[] = [], oks: (number | string)[] = [];
  for (let i = 0; i < 10; i++) asks.push(code(await mjAsk("K5A", i)));
  for (let i = 0; i < 10; i++) oks.push(code(await mjApprove("K5A", i)));
  eq([code(early), asks, oks, await approvedIn("K5A")], [200, Array(10).fill(200), Array(10).fill(200), 10], "C2 麻將：10 位申請、同意都成功，這桌 10 位");
  const r11 = await mjAsk("K5A", 11);
  eq([code(r11), Object.keys(r11.body)], ["409 spectate_full", ["error"]], "C2 第 11 位（w12）申請：409 spectate_full，錯誤回應只有 error");
  const late = await mjApprove("K5A", 10);
  const still = await mjPending("K5A", seatOf(10), W[10]);
  eq([code(late), Object.keys(late.body), still !== "", await approvedIn("K5A")], ["409 spectate_full", ["error"], true, 10],
    "C2 早就在等的 w11 按同意：409 spectate_full，申請維持 pending，仍是 10 位");
}

// ---------- C3 同一人不重複算、收回空出名額 ----------
{
  // w1 已在看 p0，滿 10 時申請 p1：不擋，同意後仍 10 位
  clock.now += 31_000;
  const again = await post(mjRequest, { roomId: "K5A", targetPlayerId: "p1" }, W[0]);
  const ok = await mjApprove("K5A", 0, "p1");
  eq([code(again), code(ok), await approvedIn("K5A")], [200, 200, 10], "C3 已在看的人滿 10 時申請、被同意另一家：都成功，同一人只算 1 位，仍 10 位");
  // 第 11 位還是進不來
  clock.now += 31_000;
  eq(code(await mjAsk("K5A", 11)), "409 spectate_full", "C3 同一人多看一家之後，新的人照樣 409");
  // p1 收回 w2（只看 p1）→ 9 位，w12 可以申請、被同意
  const rv = await post(mjRevoke, { roomId: "K5A", playerId: "p1", requestId: (await get(mjManage, { roomId: "K5A", playerId: "p1" }, "as:p1")).body.approved.find((x: { name: string }) => x.name === W[1]).requestId }, "as:p1");
  const n9 = await approvedIn("K5A");
  const r12 = await mjAsk("K5A", 11);
  const a12 = await mjApprove("K5A", 11);
  eq([rv.status, n9, code(r12), code(a12), await approvedIn("K5A")], [200, 9, 200, 200, 10], "C3 收回一位 → 9 位；新的人可以申請、被同意，回到 10 位");
}

// ---------- C4 並發 12 筆同時同意 ----------
{
  mjRoom("K5C", "5502");
  for (let i = 0; i < 12; i++) await mjAsk("K5C", i);
  const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => mjPending("K5C", seatOf(i), W[i])));
  const res = await Promise.all(ids.map((requestId, i) => post(mjRespond, { roomId: "K5C", playerId: seatOf(i), requestId, approve: true }, "as:" + seatOf(i))));
  const tally = res.map(code).reduce<Record<string, number>>((a, c) => ({ ...a, [c]: (a[c] ?? 0) + 1 }), {});
  eq([ids.every(Boolean), tally, await approvedIn("K5C")], [true, { 200: 10, "409 spectate_full": 2 }, 10], "C4 並發：12 筆同時按同意，只成 10、另 2 筆 409 spectate_full；資料庫剛好 10 位");
}

// ---------- C5 共用處理（十三支） ----------
{
  await setupThirteenDb();
  const c = (await post(thCreate, { hostId: "p0", arrangeSec: 60, totalHands: 8 }, "tk-p0")).body as { roomId: string; code: string };
  for (const p of SEATS) await post(thJoin, { code: c.code, playerId: p, name: p }, "tk-" + p);
  await post(thStart, { roomId: c.roomId, playerId: "p0" }, "tk-p0");
  const R = c.roomId;
  const pend = async (seat: string, w: string) =>
    ((await get(thManage, { roomId: R, playerId: seat }, "tk-" + seat)).body.pending as { requestId: string; name: string }[]).find((x) => x.name === w)?.requestId ?? "";
  const early = await post(thRequest, { roomId: R, targetPlayerId: seatOf(10) }, W[10]);
  for (let i = 0; i < 10; i++) await post(thRequest, { roomId: R, targetPlayerId: seatOf(i) }, W[i]);
  const oks: (number | string)[] = [];
  for (let i = 0; i < 10; i++) oks.push(code(await post(thRespond, { roomId: R, playerId: seatOf(i), requestId: await pend(seatOf(i), W[i]), approve: true }, "tk-" + seatOf(i))));
  const r11 = await post(thRequest, { roomId: R, targetPlayerId: "p0" }, W[11]);
  const late = await post(thRespond, { roomId: R, playerId: seatOf(10), requestId: await pend(seatOf(10), W[10]), approve: true }, "tk-" + seatOf(10));
  eq([code(early), oks, code(r11), Object.keys(r11.body), code(late), (await pend(seatOf(10), W[10])) !== "", await approvedIn(R)],
    [200, Array(10).fill(200), "409 spectate_full", ["error"], "409 spectate_full", true, 10],
    "C5 共用處理（十三支）：10 位同意成功；第 11 位申請 409 spectate_full；早就在等的按同意 409、維持 pending；資料庫 10 位");
}

// ---------- C6 程式碼檢查 ----------
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p); } };
  walk(path.join(root, "app")); walk(path.join(root, "lib"));
  const rel = (p: string) => path.relative(root, p);
  const oldCalls = files.filter((p) => /["'`]mj_spectate_respond["'`]/.test(readFileSync(p, "utf8"))).map(rel);
  const capped = files.filter((p) => /rpc\(\s*["'`]mj_spectate_respond_capped["'`]/.test(readFileSync(p, "utf8"))).map(rel);
  const respondRoutes = ["mahjong", "thirteen", "game", "pickred"].map((g) => {
    const s = readFileSync(path.join(root, `app/api/${g}/spectate/respond/route.ts`), "utf8");
    return g === "mahjong" ? /respondSpectate\(/.test(s) : /Spectate\.respond;?\s*$/m.test(s);
  });
  const shared = ["thirteen", "big2", "pickred"].map((g) => /spectateRoutes\(/.test(readFileSync(path.join(root, `lib/spectate/${g}.ts`), "utf8")));
  const sharedRespond = /respondSpectate\(roomId, playerId, requestId, approve\)/.test(readFileSync(path.join(root, "lib/spectate/routes.ts"), "utf8"));
  eq([oldCalls, capped, respondRoutes, shared, sharedRespond], [[], ["lib/spectate/store.ts"], [true, true, true, true], [true, true, true], true],
    "C6 app／lib 沒有地方叫舊的 mj_spectate_respond；只有 store 叫有上限那支；四款同意路由：麻將直接呼叫 respondSpectate，十三支／大老二／撿紅點走共用處理的 respondSpectate");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
