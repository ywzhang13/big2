// 觀戰方案 A 後端 B3（決策 283／285，老柯 2026-12-18）：等人中也能申請、同意；離開或被踢收回對他的同意。四款（含麻將）。
//   T1 等人中：觀戰者申請已入座的玩家 → 座位本人在管理清單看到、同意 → viewers.n +1、<遊戲>_spectators 廣播帶 viewers；查房該家 approved
//      開打後同一份同意照樣有效：看畫面 200、拿得到該家（不必重新申請）
//   T2 同桌玩家等人中申請自己這桌 403 own_table；不是座位本人不能同意（403 not_your_seat）；看畫面等人中照舊 409 not_started
//   T3 上限：等人中已有 10 位不同觀戰者 → 第 11 位申請 409 spectate_full；早就在等的第 11 筆按同意也 409 spectate_full
//   T4 被踢：收回所有觀戰者對他的同意並廣播 viewers（只看他的觀戰者不再佔名額：10 → 9，第 11 位就能進）；
//      自己離開：同樣收回；同一位觀戰者還在看別家的照樣算 1 位
//   T5 競態（審伯 B3 R1）：同意「通過座位檢查後、寫進資料庫前」暫停，這時他自己離開／被房主踢、收回跑完，再讓同意寫進去
//      → 同意回 403 not_your_seat、資料庫沒有對離座者有效的同意；只看他的人不佔名額，還在看別家的人照樣 1 位
//      （暫停點：攔 supabase-js 呼叫 mj_spectate_respond_capped 的那個請求，四款都走這個資料庫函式）
// 測試環境同 flow-lobby-b1b2（四款真程式碼＋記憶體 PostgreSQL＋K1；觀戰 store 真程式碼）。
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

if (process.env.TEST_MJ_REAL_DB !== "1" || process.env.TEST_BIG2_REAL_DB !== "1" || process.env.TEST_SPECTATE_REAL_DB !== "1") {
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8",
    env: { ...process.env, TEST_MJ_REAL_DB: "1", TEST_BIG2_REAL_DB: "1", TEST_SPECTATE_REAL_DB: "1", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { readFileSync } = await import("node:fs");
const { setupThirteenDb } = await import("../support/thirteen-pg");
const { tokens } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const { addUser } = await import("../support/stub-roomcard-store");
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = await setupThirteenDb();
for (const f of ["20261120_mj_lobby_rename", "20261203_mj_lobby_seats", "20261030_mahjong_spectate",
  "20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_deal", "20261213_big2_base_score", "20261214_big2_rounds",
  "20261218_lobby_k1"]) await db.exec(readFileSync(path.join(SUPA, "migrations", `${f}.sql`), "utf8"));
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
type Fn = (r: Request) => Promise<Response>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: any; text: string };
const PIC = "https://profile.line-scdn.net/pic";
let n = 0;
const UIDS: string[] = [];
async function user(name: string, pic: string | null): Promise<string> {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  UIDS.push(id);
  tokens[`tk-${n}`] = { id, displayName: name, pictureUrl: pic, isGuest: false };
  await addUser(id, name, false);
  await db.query(`insert into auth.users (id) values ($1)`, [id]);
  return `tk-${n}`;
}
const auth = (tk: string): Record<string, string> => ({ authorization: `Bearer ${tk}` });
async function post(fn: Fn, body: object, tk: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", ...auth(tk) }, body: JSON.stringify(body) }));
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text), text };
}
async function get(fn: Fn, q: Record<string, string>, tk: string): Promise<Res> {
  const r = await fn(new Request(`http://x/?${new URLSearchParams(q)}`, { headers: auth(tk) }));
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text), text };
}
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);

type G = { key: string; prefix: string; rooms: string; players: string; settings: object; create: Fn; join: Fn; room: Fn; request: Fn; respond: Fn; revoke: Fn; manage: Fn; view: Fn; kick: Fn; leave: Fn };
const sp = async (dir: string) => ({
  room: (await import(`../../app/api/${dir}/spectate/room/route`)).GET as Fn, request: (await import(`../../app/api/${dir}/spectate/request/route`)).POST as Fn,
  respond: (await import(`../../app/api/${dir}/spectate/respond/route`)).POST as Fn, revoke: (await import(`../../app/api/${dir}/spectate/revoke/route`)).POST as Fn,
  manage: (await import(`../../app/api/${dir}/spectate/manage/route`)).GET as Fn, view: (await import(`../../app/api/${dir}/spectate/view/route`)).GET as Fn,
  kick: (await import(`../../app/api/${dir}/kick/route`)).POST as Fn, leave: (await import(`../../app/api/${dir}/leave/route`)).POST as Fn,
});
const GAMES: Record<string, G> = {
  mahjong: { key: "mahjong", prefix: "mj", rooms: "mj_rooms", players: "mj_players", settings: { totalRounds: 4, basePoints: 50, fanPoints: 20 },
    create: (await import("../../app/api/mahjong/create/route")).POST, join: (await import("../../app/api/mahjong/join/route")).POST, ...(await sp("mahjong")) },
  thirteen: { key: "thirteen", prefix: "th", rooms: "th_rooms", players: "th_players", settings: { arrangeSec: 30, totalHands: 8, baseScore: 50, mode: "ghost" },
    create: (await import("../../app/api/thirteen/create/route")).POST, join: (await import("../../app/api/thirteen/join/route")).POST, ...(await sp("thirteen")) },
  big2: { key: "big2", prefix: "big2", rooms: "big2_rooms", players: "big2_players", settings: { totalHands: 16, baseScore: 10 },
    create: (await import("../../app/api/game/create/route")).POST, join: (await import("../../app/api/game/join/route")).POST, ...(await sp("game")) },
  pickred: { key: "pickred", prefix: "pr", rooms: "pr_rooms", players: "pr_players", settings: { rounds: 2, baseScore: 3, double130: true },
    create: (await import("../../app/api/pickred/create/route")).POST, join: (await import("../../app/api/pickred/join/route")).POST, ...(await sp("pickred")) },
};
type Room = { id: string; code: string; tks: string[]; pids: string[] };
/** 開一間房、坐 seated 個人（第一個是房主，有大頭照；其他沒有） */
async function room(g: G, seated: number, isPublic = true): Promise<Room> {
  const tks: string[] = [], pids: string[] = [];
  for (let i = 0; i < seated; i++) { tks.push(await user(`${g.key.slice(0, 2)}${i}`, i === 0 ? PIC : null)); pids.push(`pid-${g.key}-${++n}`); }
  const c = await post(g.create, { hostId: pids[0], ...g.settings, isPublic }, tks[0]);
  if (c.status !== 200) throw new Error(`${g.key} 開房失敗 ${c.text}`);
  const r = { id: c.body.roomId as string, code: c.body.code as string, tks, pids };
  for (let i = 0; i < seated; i++) {
    const j = await post(g.join, { code: r.code, playerId: pids[i], name: `${g.key.slice(0, 2)}${i}` }, tks[i]);
    if (j.status !== 200) throw new Error(`${g.key} 入座失敗 ${j.text}`);
  }
  return r;
}
/** 改成開打中（各款真的牌局欄位；牌局座位綁座位表的帳號，座位本人才能同意／收回） */
async function playing(g: G, id: string) {
  const seats = (await db.query<{ player_id: string; seat: number; name: string; user_id: string }>(`select player_id, seat, name, user_id from ${g.players} where room_id = $1 order by seat`, [id])).rows;
  const players = seats.map((x) => ({ id: x.player_id, seat: x.seat, name: x.name, hand: [], userId: x.user_id }));
  if (g.key === "mahjong")
    await db.query(`update mj_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ status: "playing",
      players: players.map((x) => ({ ...x, revealed: [], flowers: [], discards: [] })), wall: [], dealerSeat: 0,
      roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: 0, initialDealerSeat: 0 } })]);
  else if (g.key === "thirteen")
    await db.query(`update th_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ phase: "arranging", handNo: 1, players, rest: [], playerScores: [0, 0, 0, 0] })]);
  else if (g.key === "pickred")
    await db.query(`update pr_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ players,
      match: { v: 1, settings: g.settings, totalHands: 8, handNo: 1, firstDealer: 0, dealer: 0, totals: [0, 0, 0, 0], history: [], finished: false },
      hand: { v: 1, handNo: 1, dealer: 0, phase: "playing", deck: [], hands: [[], [], [], []] } })]);
  else await db.query(`update big2_rooms set status = 'playing', hand_no = 1 where id = $1`, [id]);
}


// T5 用：攔下一次呼叫 mj_spectate_respond_capped 的請求（座位檢查已經通過、還沒寫入），等測試放行才送出
let gate: { hit: () => void; wait: Promise<void> } | null = null;
const baseFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (gate && url.includes("/rpc/mj_spectate_respond_capped")) { const g = gate; gate = null; g.hit(); await g.wait; }
  return baseFetch(input, init);
}) as typeof fetch;
const errs: string[] = [];
console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
const V: string[] = [];
for (let i = 0; i < 12; i++) V.push(await user(`觀${i}`, i % 2 ? null : `https://x/v${i}.png`)); // 觀戰者 V[0]…V[11]
const pendingOf = async (g: G, r: Room, seat: number, tk: string) =>
  ((await get(g.manage, { roomId: r.id, playerId: r.pids[seat] }, r.tks[seat])).body.pending as { requestId: string; name: string }[] | undefined)
    ?.find((x) => x.name === tokens[tk].displayName)?.requestId ?? "";
async function grant(g: G, r: Room, seat: number, tk: string) {
  const rq = await post(g.request, { roomId: r.id, targetPlayerId: r.pids[seat] }, tk);
  const ok = await post(g.respond, { roomId: r.id, playerId: r.pids[seat], requestId: await pendingOf(g, r, seat, tk), approve: true }, r.tks[seat]);
  return [code(rq), code(ok)];
}
const vn = async (g: G, r: Room) => (await get(g.room, { code: r.code }, V[11])).body.viewers?.n;
const lastViewers = (g: G) => [...sent].reverse().find((e) => e.event === `${g.prefix}_spectators`)?.payload.viewers as { n: number; list: { name: string }[] } | undefined;
/** 開打中：同一份座位、同一批玩家編號（各款真的牌局欄位；手牌放兩張記號牌，給看畫面用） */
async function start(g: G, r: Room) {
  const seats = (await db.query<{ player_id: string; seat: number; name: string; user_id: string }>(`select player_id, seat, name, user_id from ${g.players} where room_id = $1 order by seat`, [r.id])).rows;
  const players = seats.map((x) => ({ id: x.player_id, seat: x.seat, name: x.name, userId: x.user_id }));
  if (g.key === "mahjong")
    await db.query(`update mj_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [r.id, JSON.stringify({ status: "playing", currentTurn: 0, stateVersion: 5,
      players: players.map((x) => ({ ...x, hand: [{ id: 900 + x.seat, suit: "m", rank: 1, display: "m1" }], revealed: [], flowers: [], discards: [], isDealer: x.seat === 0 })), wall: [], dealerSeat: 0,
      roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: 0, initialDealerSeat: 0 }, playerScores: [0, 0, 0, 0] })]);
  else if (g.key === "pickred")
    await db.query(`update pr_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [r.id, JSON.stringify({ players,
      match: { v: 1, settings: g.settings, totalHands: 8, handNo: 1, firstDealer: 0, dealer: 0, totals: [0, 0, 0, 0], history: [], finished: false },
      hand: { v: 1, handNo: 1, dealer: 0, batchId: "b1", phase: "play", current: 0, turn: 1, deck: [], pile: [], sea: [], captured: [[], [], [], []], pending: null, result: null,
        hands: [0, 1, 2, 3].map((i) => [{ id: `c${i}`, suit: "S", rank: 1 }]) } })]);
  else await playing(g, r.id);
}

for (const g of Object.values(GAMES)) {
  // ── T1／T2：等人中申請、同意；開打後照樣有效 ──
  const r = await room(g, 4); // 四人坐滿、還沒開局＝等人中
  const own = await post(g.request, { roomId: r.id, targetPlayerId: r.pids[0] }, r.tks[1]);
  const viewWaiting = await get(g.view, { roomId: r.id, target: r.pids[1] }, V[0]);
  sent.length = 0;
  const rq = await post(g.request, { roomId: r.id, targetPlayerId: r.pids[1] }, V[0]);
  const reqEv = sent.find((e) => e.event === `${g.prefix}_spectate_request`);
  const reqId = await pendingOf(g, r, 1, V[0]);
  const notOwner = await post(g.respond, { roomId: r.id, playerId: r.pids[1], requestId: reqId, approve: true }, r.tks[2]);
  const before = await vn(g, r);
  sent.length = 0;
  const ok = await post(g.respond, { roomId: r.id, playerId: r.pids[1], requestId: reqId, approve: true }, r.tks[1]);
  const ev = lastViewers(g);
  const look = await get(g.room, { code: r.code }, V[0]);
  eq([code(own), code(viewWaiting), code(rq), Boolean(reqEv), reqId !== "", code(notOwner), before, code(ok), ev?.n, ev?.list.map((x) => x.name), look.body.status, look.body.viewers?.n,
    look.body.players?.find((p: { playerId: string }) => p.playerId === r.pids[1])?.status],
    ["403 own_table", "409 not_started", 200, true, true, "403 not_your_seat", 0, 200, 1, ["觀0"], "waiting", 1, "approved"],
    `T1／T2 ${g.key} 等人中：同桌申請 403、看畫面 409；觀戰者申請 200（通知被申請者）、座位本人在管理清單看到；別人不能同意；同意後 viewers 0→1 並廣播；查房該家 approved`);
  await start(g, r);
  const v = await get(g.view, { roomId: r.id, target: r.pids[1] }, V[0]);
  const again = await post(g.request, { roomId: r.id, targetPlayerId: r.pids[1] }, V[0]);
  eq([code(v), v.body.target?.playerId === r.pids[1], code(again), await vn(g, r)], [200, true, "409 already_approved", 1],
    `T1 ${g.key} 開打後：等人中給的同意照樣有效，看畫面 200（不必重新申請，再申請 409 already_approved）；觀戰區仍 1 位`);

  // ── T3／T4：上限、被踢、自己離開 ──
  const w = await room(g, 4);
  // V[0] 看 p1、p2；V[1]…V[8] 看 p1；V[9] 只看 p3 → 10 位
  const steps: (string | number)[][] = [await grant(g, w, 1, V[0]), await grant(g, w, 2, V[0])];
  for (let i = 1; i <= 8; i++) steps.push(await grant(g, w, 1, V[i]));
  const early = await post(g.request, { roomId: w.id, targetPlayerId: w.pids[2] }, V[11]); // 第 10 位同意之前就先申請（之後按同意才發現滿了）
  steps.push(await grant(g, w, 3, V[9]));
  const full = await post(g.request, { roomId: w.id, targetPlayerId: w.pids[1] }, V[10]);
  const lateOk = await post(g.respond, { roomId: w.id, playerId: w.pids[2], requestId: await pendingOf(g, w, 2, V[11]), approve: true }, w.tks[2]);
  eq([steps.every((s) => s[0] === 200 && s[1] === 200), await vn(g, w), code(early), code(full), Object.keys(full.body), code(lateOk)],
    [true, 10, 200, "409 spectate_full", ["error"], "409 spectate_full"],
    `T3 ${g.key} 等人中 10 位不同觀戰者（同一位看兩家算 1）：第 11 位申請 409 spectate_full；早就在等的按同意也 409 spectate_full`);
  // 房主踢 p3：V[9] 只看他 → 不再佔名額
  sent.length = 0;
  const kickBody = g.key === "big2" ? { roomId: w.id, playerId: w.pids[0], targetPlayerId: w.pids[3] } : { roomId: w.id, targetPlayerId: w.pids[3] };
  const kicked = await post(g.kick, kickBody, w.tks[0]);
  const kev = lastViewers(g);
  const afterKick = await vn(g, w);
  const revokedP3 = (await db.query<{ n: number }>(`select count(*)::int n from mj_spectate where room_id = $1 and target_player_id = $2 and status = 'approved'`, [w.id, w.pids[3]])).rows[0].n;
  const in11 = await grant(g, w, 1, V[10]);
  eq([code(kicked), kev?.n, kev?.list.some((x) => x.name === "觀9"), afterKick, revokedP3, in11, await vn(g, w)], [200, 9, false, 9, 0, [200, 200], 10],
    `T4 ${g.key} 房主踢人：收回所有觀戰者對他的同意並廣播 viewers（10→9、名單沒有只看他的觀9）；空出的名額第 11 位就能申請、被同意`);
  // p2 自己離開：V[0] 還在看 p1 → 照樣算 1 位，人數不變
  sent.length = 0;
  const leaveBody = g.key === "big2" ? { roomId: w.id, playerId: w.pids[2] } : { roomId: w.id };
  const left = await post(g.leave, leaveBody, w.tks[2]);
  const lev = lastViewers(g);
  const revokedP2 = (await db.query<{ n: number }>(`select count(*)::int n from mj_spectate where room_id = $1 and target_player_id = $2 and status = 'approved'`, [w.id, w.pids[2]])).rows[0].n;
  eq([code(left), lev?.n, lev?.list.some((x) => x.name === "觀0"), revokedP2, await vn(g, w)], [200, 10, true, 0, 10],
    `T4 ${g.key} 自己離開：收回對他的同意並廣播；同一位觀戰者還在看別家的照樣算 1 位（仍 10 位）`);
}

// ---------- T5 競態 ----------
/** 同意 seat 對 tk 的申請：寫入前暫停，先跑 depart（離開／被踢＋收回），再放行同意 */
async function raceRespond(g: G, r: Room, seat: number, tk: string, depart: () => Promise<Res>): Promise<[string | number, string | number]> {
  const requestId = await pendingOf(g, r, seat, tk);
  let hit!: () => void, release!: () => void;
  const hitP = new Promise<void>((res) => { hit = res; });
  gate = { hit, wait: new Promise<void>((res) => { release = res; }) };
  const resp = post(g.respond, { roomId: r.id, playerId: r.pids[seat], requestId, approve: true }, r.tks[seat]);
  await hitP;
  const left = await depart();
  release();
  return [code(left), code(await resp)];
}
const approvedFor = async (r: Room, seat: number) =>
  (await db.query<{ n: number }>(`select count(*)::int n from mj_spectate where room_id = $1 and target_player_id = $2 and status = 'approved'`, [r.id, r.pids[seat]])).rows[0].n;
for (const g of Object.values(GAMES)) {
  const r = await room(g, 4);
  const base = await grant(g, r, 1, V[0]);                              // V0 看 p1（照常）
  await post(g.request, { roomId: r.id, targetPlayerId: r.pids[2] }, V[0]); // V0 申請 p2
  await post(g.request, { roomId: r.id, targetPlayerId: r.pids[3] }, V[1]); // V1 申請 p3（只看他）
  const leaveBody = g.key === "big2" ? { roomId: r.id, playerId: r.pids[2] } : { roomId: r.id };
  const selfLeave = await raceRespond(g, r, 2, V[0], () => post(g.leave, leaveBody, r.tks[2]));
  const kickBody = g.key === "big2" ? { roomId: r.id, playerId: r.pids[0], targetPlayerId: r.pids[3] } : { roomId: r.id, targetPlayerId: r.pids[3] };
  const kicked = await raceRespond(g, r, 3, V[1], () => post(g.kick, kickBody, r.tks[0]));
  const look = await get(g.room, { code: r.code }, V[11]);
  eq([base, selfLeave, kicked, await approvedFor(r, 2), await approvedFor(r, 3), look.body.viewers?.n, look.body.viewers?.list.map((x: { name: string }) => x.name)],
    [[200, 200], [200, "403 not_your_seat"], [200, "403 not_your_seat"], 0, 0, 1, ["觀0"]],
    `T5 ${g.key} 同意通過檢查後暫停、自己離開／被踢收回跑完再寫入：同意 403、離座者沒有有效同意；只看被踢者的觀1 不佔名額，觀0 還在看 p1 照樣 1 位`);
}

eq(errs.filter((e) => !e.startsWith("[lobby]")), [], "過程中沒有伺服器錯誤紀錄");
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
