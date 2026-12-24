// 大廳房間列表 K4（老柯 2026-12-18，決策 266／272）：GET /api/lobby/rooms。
// 四款的開房、入座、列表路由和 db 層都是真程式碼，打進記憶體 PostgreSQL（setupThirteenDb＋大老二、麻將等人＋觀戰＋K1 migration）；登入、廣播用替身。
// 開打中的房間直接改資料庫成那個樣子（牌局狀態照各款真的欄位放，手牌放記號 HANDSECRET，用來證明列表沒帶出手牌）。
//   格式：照阿妍 大廳-探路.md 第六節，每間房只有 game／code／status／seats（4 格）／settings／progress／viewers
//   範圍：只有公開、沒結束的；私人房、整場打完的不列；麻將、大老二局與局之間（finished）算開打中；大老二開局確認（ready_check）算等人中
//   單位：麻將 settings.totalRounds＝圈、progress { round 圈, game 圈內第幾局, totalRounds }；撿紅點 settings.rounds＝輪、progress 以局算（共 輪×4 局）；
//         十三支、大老二 totalHands＝局、progress { hand, total } 局
//   不外洩：沒有手牌、帳號編號（uuid）、玩家編號、房間 id、房主編號
//   另外：排序（等人中在前、新開在前）、?game= 篩選、401／400、暫存 3 秒、一款讀不到其他照列、10 間房的回應時間和大小
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

if (process.env.TEST_MJ_REAL_DB !== "1" || process.env.TEST_BIG2_REAL_DB !== "1") { // 麻將 db、大老二 store 都走真程式碼，自己重開一個行程
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8",
    env: { ...process.env, TEST_MJ_REAL_DB: "1", TEST_BIG2_REAL_DB: "1", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { readFileSync } = await import("node:fs");
const { setupThirteenDb } = await import("../support/thirteen-pg");
const { tokens } = await import("../support/stub-auth");
const { addUser } = await import("../support/stub-roomcard-store");
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = await setupThirteenDb();
for (const f of ["20261120_mj_lobby_rename", "20261203_mj_lobby_seats", "20261030_mahjong_spectate",
  "20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_deal", "20261213_big2_base_score", "20261214_big2_rounds",
  "20261218_lobby_k1"]) await db.exec(readFileSync(path.join(SUPA, "migrations", `${f}.sql`), "utf8"));
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
const { GET: list } = await import("../../app/api/lobby/rooms/route");
const { resetLobbyRoomsCache, cachedLobbyRooms, lobbyCacheHooks } = await import("../../lib/lobby/list");

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const PIC = "https://profile.line-scdn.net/pic";
let n = 0;
async function user(pic: string | null, guest = false): Promise<string> {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  tokens[`tk-${n}`] = { id, displayName: `u${n}`, pictureUrl: pic, isGuest: guest };
  await addUser(id, `玩家${n}`, guest);
  await db.query(`insert into auth.users (id) values ($1)`, [id]);
  return `tk-${n}`;
}
const post = async (fn: (r: Request) => Promise<Response>, body: object, tk: string) => {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};
type Room = { game: string; code: string; status: string; seats: ({ name: string; avatarUrl: string | null } | null)[]; settings: Record<string, unknown> | null; progress: Record<string, number> | null; viewers: { n: number; cap: number } };
async function get(tk: string | null, query = ""): Promise<{ status: number; body: { rooms: Room[]; serverNow: number; error?: string }; text: string }> {
  const r = await list(new Request(`http://x/api/lobby/rooms${query}`, { headers: tk ? { authorization: `Bearer ${tk}` } : {} }));
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text), text };
}
const fresh = async (tk: string, query = "") => { resetLobbyRoomsCache(); return get(tk, query); };

type G = { key: string; rooms: string; players: string; settings: object; create: (r: Request) => Promise<Response>; join: (r: Request) => Promise<Response> };
const GAMES: Record<string, G> = {
  mahjong: { key: "mahjong", rooms: "mj_rooms", players: "mj_players", settings: { totalRounds: 4, basePoints: 50, fanPoints: 20 },
    create: (await import("../../app/api/mahjong/create/route")).POST, join: (await import("../../app/api/mahjong/join/route")).POST },
  thirteen: { key: "thirteen", rooms: "th_rooms", players: "th_players", settings: { arrangeSec: 30, totalHands: 8, baseScore: 50, mode: "ghost" },
    create: (await import("../../app/api/thirteen/create/route")).POST, join: (await import("../../app/api/thirteen/join/route")).POST },
  big2: { key: "big2", rooms: "big2_rooms", players: "big2_players", settings: { totalHands: 16, baseScore: 10 },
    create: (await import("../../app/api/game/create/route")).POST, join: (await import("../../app/api/game/join/route")).POST },
  pickred: { key: "pickred", rooms: "pr_rooms", players: "pr_players", settings: { rounds: 2, baseScore: 3, double130: true },
    create: (await import("../../app/api/pickred/create/route")).POST, join: (await import("../../app/api/pickred/join/route")).POST },
};
const SECRET_PIDS: string[] = [];
/** 開一間房、坐 seated 個人（第一個是房主，有大頭照；其他沒有）；回 { id, code } */
async function room(g: G, seated: number, isPublic = true): Promise<{ id: string; code: string }> {
  const host = await user(PIC);
  const hostPid = `pid-secret-${++n}`;
  SECRET_PIDS.push(hostPid);
  const c = await post(g.create, { hostId: hostPid, ...g.settings, isPublic }, host);
  if (c.status !== 200) throw new Error(`${g.key} 開房失敗 ${JSON.stringify(c.body)}`);
  const code = c.body.code as string, id = c.body.roomId as string;
  for (let i = 0; i < seated; i++) {
    const tk = i === 0 ? host : await user(null);
    const pid = i === 0 ? hostPid : `pid-secret-${++n}`;
    if (i > 0) SECRET_PIDS.push(pid);
    const j = await post(g.join, { code, playerId: pid, name: `${g.key.slice(0, 2)}${i}` }, tk);
    if (j.status !== 200) throw new Error(`${g.key} 入座失敗 ${JSON.stringify(j.body)}`);
  }
  return { id, code };
}
const HAND = ["HANDSECRET-1", "HANDSECRET-2"];
/** 改成開打中（各款真的牌局欄位，手牌放記號） */
/** 撿紅點：cur＝進行中（或剛結算）這一局的 hand.handNo（沒給＝同 hand；null＝沒有這一局），hand＝match.handNo（結算後 recordHand 會先 +1） */
async function playing(g: G, id: string, p: { hand: number; total?: number; round?: number; game?: number; status?: string; over?: boolean; cur?: number | null; phase?: string }) {
  const pids = (await db.query<{ player_id: string; seat: number }>(`select player_id, seat from ${g.players} where room_id = $1 order by seat`, [id])).rows;
  const players = pids.map((x) => ({ id: x.player_id, seat: x.seat, hand: HAND, userId: "00000000-0000-4000-8000-00000000dead" }));
  const status = p.status ?? "playing";
  if (g.key === "mahjong")
    await db.query(`update mj_rooms set status = $2, game_state = game_state || $3::jsonb where id = $1`, [id, status, JSON.stringify({
      players: players.map((x) => ({ ...x, hand: HAND, melds: [], flowers: [] })), wall: HAND, dealerSeat: 0,
      roundInfo: { currentRound: p.round, currentGame: p.game, dealerConsecutive: 0, initialDealerSeat: 0 }, ...(p.over !== undefined ? { gameOver: p.over } : {}) })]);
  else if (g.key === "thirteen")
    await db.query(`update th_rooms set status = $2, game_state = game_state || $3::jsonb where id = $1`, [id, status, JSON.stringify({ phase: "arranging", handNo: p.hand, players, rest: HAND, playerScores: [10, -10, 0, 0] })]);
  else if (g.key === "pickred")
    await db.query(`update pr_rooms set status = $2, game_state = game_state || $3::jsonb where id = $1`, [id, status, JSON.stringify({ players,
      match: { v: 1, settings: g.settings, totalHands: p.total, handNo: p.hand, firstDealer: 0, dealer: 1, totals: [30, -30, 0, 0], history: [], finished: p.over ?? false },
      hand: p.cur === null ? null : { v: 1, handNo: p.cur ?? p.hand, dealer: 1, phase: p.phase ?? "playing", deck: HAND, hands: [HAND, HAND, HAND, HAND] } })]);
  else {
    await db.query(`update big2_rooms set status = $2, hand_no = $3, scores = '{"x":99}'::jsonb where id = $1`, [id, status, p.hand]);
    await db.query(`update big2_players set hand = $2::jsonb, card_count = 2 where room_id = $1`, [id, JSON.stringify(HAND)]);
  }
}

const errs: string[] = [];
const origErr = console.error;
console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
const viewer = await user(PIC);

// ── 等人中、開打中、私人、結束 ──
const W: Record<string, { id: string; code: string }> = {}, P: Record<string, { id: string; code: string }> = {}, X: Record<string, { id: string; code: string }> = {};
for (const g of Object.values(GAMES)) {
  X[g.key] = await room(g, 1, false); // 私人
  P[g.key] = await room(g, 4);        // 開打中
  W[g.key] = await room(g, 2);        // 等人中（最後開，排在最前）
}
await playing(GAMES.mahjong, P.mahjong.id, { hand: 0, round: 2, game: 3 });
await playing(GAMES.thirteen, P.thirteen.id, { hand: 5 });
await playing(GAMES.big2, P.big2.id, { hand: 7 });
await playing(GAMES.pickred, P.pickred.id, { hand: 6, total: 8 });
// 私人房也改成開打中（證明不是只靠 status 擋）
await playing(GAMES.thirteen, X.thirteen.id, { hand: 2 });
// 結束：麻將 gameOver、撿紅點 match.finished、大老二最後一局打完、十三支 finished
const endMj = await room(GAMES.mahjong, 4); await playing(GAMES.mahjong, endMj.id, { hand: 0, round: 4, game: 4, status: "finished", over: true });
const endPr = await room(GAMES.pickred, 4); await playing(GAMES.pickred, endPr.id, { hand: 9, total: 8, over: true });
const endB2 = await room(GAMES.big2, 4); await playing(GAMES.big2, endB2.id, { hand: 16, status: "finished" });
const endTh = await room(GAMES.thirteen, 4); await playing(GAMES.thirteen, endTh.id, { hand: 8, status: "finished" });
// 局與局之間：麻將 finished（gameOver false）、大老二 finished（還沒打滿）＝開打中；大老二開局確認中＝等人中
const midMj = await room(GAMES.mahjong, 4); await playing(GAMES.mahjong, midMj.id, { hand: 0, round: 1, game: 2, status: "finished", over: false });
const midB2 = await room(GAMES.big2, 4); await playing(GAMES.big2, midB2.id, { hand: 3, status: "finished" });
const rcB2 = await room(GAMES.big2, 4); await db.query(`update big2_rooms set status = 'ready_check' where id = $1`, [rcB2.id]);
// 觀戰：P.thirteen 兩位同意中（其中一位看兩家只算一次）＋一位等回應、一位拒絕
await db.query(`insert into mj_spectate (room_id, spectator_id, target_player_id, request_id, status, spectator_name, requested_at) values
  ($1, 'sp-a', 't1', gen_random_uuid(), 'approved', 'A', now()), ($1, 'sp-a', 't2', gen_random_uuid(), 'approved', 'A', now()),
  ($1, 'sp-b', 't1', gen_random_uuid(), 'approved', 'B', now()), ($1, 'sp-c', 't1', gen_random_uuid(), 'pending', 'C', now()),
  ($1, 'sp-d', 't2', gen_random_uuid(), 'rejected', 'D', now())`, [P.thirteen.id]);

const all = await fresh(viewer);
const byCode = new Map(all.body.rooms.map((r) => [`${r.game}:${r.code}`, r]));
const find = (g: string, r: { code: string }) => byCode.get(`${g}:${r.code}`);
eq(all.status, 200, "200，登入的人看得到列表");
eq(Object.keys(all.body).sort(), ["rooms", "serverNow"], "最外層只有 rooms、serverNow");
eq(typeof all.body.serverNow, "number", "serverNow 是數字（毫秒）");

// 範圍
eq(Object.values(X).map((r) => Object.keys(GAMES).some((g) => find(g, r))), [false, false, false, false], "四款私人房都不在列表（含開打中的私人房）");
eq([find("mahjong", endMj), find("pickred", endPr), find("big2", endB2), find("thirteen", endTh)].map(Boolean), [false, false, false, false],
  "整場結束的不列：麻將 gameOver、撿紅點 match.finished、大老二最後一局打完、十三支 finished");
eq([find("mahjong", midMj)?.status, find("big2", midB2)?.status, find("big2", rcB2)?.status], ["playing", "playing", "waiting"],
  "麻將、大老二局與局之間算開打中；大老二開局確認中算等人中");
eq(all.body.rooms.length, 11, "公開、沒結束的共 11 間（四款等人中 4＋開打中 4＋局間 2＋確認中 1）");

// 格式
const KEYS = ["code", "game", "progress", "seats", "settings", "status", "viewers"];
eq(all.body.rooms.every((r) => JSON.stringify(Object.keys(r).sort()) === JSON.stringify(KEYS)), true, `每間房只有 ${KEYS.join("／")}`);
eq(all.body.rooms.every((r) => r.seats.length === 4 && r.seats.every((s) => s === null || JSON.stringify(Object.keys(s).sort()) === '["avatarUrl","name"]')), true,
  "seats 固定 4 格，每格是 { name, avatarUrl } 或 null");
eq(all.body.rooms.every((r) => r.viewers.cap === 10), true, "viewers.cap 都是 10");

// 等人中：四款
for (const g of Object.keys(GAMES)) {
  const r = find(g, W[g]);
  eq([r?.status, r?.progress, r?.seats.map((s) => s && [s.name, s.avatarUrl])], ["waiting", null, [[`${g.slice(0, 2)}0`, PIC], [`${g.slice(0, 2)}1`, null], null, null]],
    `${g} 等人中：progress null、前兩格有人（房主有頭像、第二位 null）、後兩格空位`);
}
// 設定、單位
eq(find("mahjong", W.mahjong)?.settings, { totalRounds: 4, basePoints: 50, fanPoints: 20 }, "麻將 settings { totalRounds 圈, basePoints, fanPoints }");
eq(find("thirteen", W.thirteen)?.settings, { baseScore: 50, mode: "ghost", totalHands: 8 }, "十三支 settings { baseScore, mode, totalHands 局 }");
eq(find("big2", W.big2)?.settings, { baseScore: 10, totalHands: 16 }, "大老二 settings { baseScore, totalHands 局 }");
eq(find("pickred", W.pickred)?.settings, { rounds: 2, baseScore: 3, double130: true }, "撿紅點 settings { rounds 輪, baseScore, double130 }");
// 開打中：四款
eq([find("mahjong", P.mahjong)?.status, find("mahjong", P.mahjong)?.progress], ["playing", { round: 2, game: 3, totalRounds: 4 }], "麻將開打中：progress { round: 第 2 圈, game: 圈內第 3 局, totalRounds: 4 圈 }");
eq([find("thirteen", P.thirteen)?.status, find("thirteen", P.thirteen)?.progress], ["playing", { hand: 5, total: 8 }], "十三支開打中：progress 第 5 局／共 8 局");
eq([find("big2", P.big2)?.status, find("big2", P.big2)?.progress], ["playing", { hand: 7, total: 16 }], "大老二開打中：progress 第 7 局／共 16 局");
eq([find("pickred", P.pickred)?.status, find("pickred", P.pickred)?.progress], ["playing", { hand: 6, total: 8 }], "撿紅點開打中：progress 第 6 局／共 8 局（2 輪 × 4 局）");
eq(Object.keys(GAMES).map((g) => find(g, P[g])?.seats.filter(Boolean).length), [4, 4, 4, 4], "四款開打中：4 格都有人");
// 決策 290：麻將開局隨機排座位，開打中列表要照牌局座位（和觀戰查房 players[].seat 一致），不是入座順序
{
  const r = await room(GAMES.mahjong, 4);
  const seated = (await db.query<{ player_id: string; name: string }>(`select player_id, name from mj_players where room_id = $1 order by seat`, [r.id])).rows;
  const PERM = [2, 0, 3, 1]; // 牌局座位 i ← 入座第 PERM[i] 位（每一位都換了位置）
  await db.query(`update mj_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [r.id, JSON.stringify({ status: "playing",
    players: PERM.map((j, i) => ({ id: seated[j].player_id, seat: i, name: seated[j].name, hand: HAND, melds: [], flowers: [], revealed: [], discards: [], userId: null })),
    wall: HAND, dealerSeat: 0, roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: 0, initialDealerSeat: 0 } })]);
  const { GET: spRoom } = await import("../../app/api/mahjong/spectate/room/route");
  const sp = await spRoom(new Request(`http://x/?code=${r.code}`, { headers: { authorization: `Bearer ${viewer}` } }));
  const spBody = await sp.json() as { players?: { name: string; seat: number }[] };
  const bySeat = [...(spBody.players ?? [])].sort((a, b) => a.seat - b.seat).map((p) => p.name);
  const listed = (await fresh(viewer, "?game=mahjong")).body.rooms.find((x) => x.code === r.code)?.seats.map((s) => s?.name ?? null);
  eq([sp.status, listed, bySeat], [200, PERM.map((j) => seated[j].name), PERM.map((j) => seated[j].name)],
    "決策 290 麻將開打中（入座順序和牌局座位不同）：列表座位照牌局座位排，和觀戰查房 players[].seat 一致");
  await db.query(`update mj_rooms set is_public = false where id = $1`, [r.id]); // 不影響後面的間數
}
eq(["thirteen", "big2", "pickred"].map((g) => find(g, P[g])?.seats.map((s) => s?.name)), ["thirteen", "big2", "pickred"].map((g) => [0, 1, 2, 3].map((i) => `${g.slice(0, 2)}${i}`)),
  "決策 290 其他三款開打中照座位表的 seat 排（不變）");
// 撿紅點局號（審伯 R1）：結算時 recordHand 先把 match.handNo +1，列表要以 hand.handNo 為準
{
  const pr = P.pickred, seq: unknown[] = [];
  for (const st of [{ hand: 1, cur: 1 }, { hand: 2, cur: 1, phase: "settled" }, { hand: 2, cur: 2 }, { hand: 3, cur: null }]) {
    await playing(GAMES.pickred, pr.id, { total: 8, ...st });
    seq.push((await fresh(viewer, "?game=pickred")).body.rooms.find((r) => r.code === pr.code)?.progress);
  }
  eq(seq, [{ hand: 1, total: 8 }, { hand: 1, total: 8 }, { hand: 2, total: 8 }, { hand: 3, total: 8 }],
    "R1 撿紅點局號：第 1 局進行中＝1、第 1 局結算等下一局＝1（match 已經 +1）、第 2 局開始＝2；沒有這一局才退回 match.handNo");
  await playing(GAMES.pickred, pr.id, { total: 8, hand: 9, cur: null });
  eq((await fresh(viewer, "?game=pickred")).body.rooms.find((r) => r.code === pr.code)?.progress, { hand: 8, total: 8 }, "R1 退回 match.handNo 時不超過總局數");
  await playing(GAMES.pickred, pr.id, { hand: 6, total: 8 });
}
eq([find("mahjong", midMj)?.progress, find("big2", midB2)?.progress], [{ round: 1, game: 2, totalRounds: 4 }, { hand: 3, total: 16 }], "局與局之間照樣給進度");
// 觀戰人數
eq([find("thirteen", P.thirteen)?.viewers, find("big2", P.big2)?.viewers], [{ n: 2, cap: 10 }, { n: 0, cap: 10 }], "觀戰人數＝同意中的不同觀戰者（看兩家算一次，等回應、拒絕不算）");

// 不外洩
{
  const t = all.text;
  const uuids = t.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
  eq([t.includes("HANDSECRET"), uuids, SECRET_PIDS.filter((p) => t.includes(p)), /sp-[a-d]/.test(t), /"(id|roomId|userId|user_id|player_id|playerId|host_id|hostId|hands|cards|wall|scores|totals|line|sub)"/.test(t)],
    [false, [], [], false, false], "回應裡沒有手牌、帳號編號／房間 id（uuid）、玩家編號、觀戰者編號、分數欄位");
  const lineIds = (await db.query<{ id: string }>(`select id::text from auth.users`)).rows.map((x) => x.id);
  eq(lineIds.filter((x) => t.includes(x)).length, 0, "回應裡沒有任何帳號 id");
}

// 排序：等人中在前，同狀態新開的在前
{
  const st = all.body.rooms.map((r) => r.status);
  eq(st.lastIndexOf("waiting") < st.indexOf("playing"), true, "等人中全部排在開打中前面");
  const waiting = all.body.rooms.filter((r) => r.status === "waiting").map((r) => `${r.game}:${r.code}`);
  eq(waiting, [`big2:${rcB2.code}`, `pickred:${W.pickred.code}`, `big2:${W.big2.code}`, `thirteen:${W.thirteen.code}`, `mahjong:${W.mahjong.code}`], "等人中依開房時間新到舊");
}

// 篩選、登入
eq((await fresh(viewer, "?game=pickred")).body.rooms.map((r) => r.game), ["pickred", "pickred"], "?game=pickred 只回撿紅點");
eq([(await get(viewer, "?game=poker")).status, (await get(viewer, "?game=poker")).body.error], [400, "bad_game"], "?game=其他 → 400 bad_game");
eq((await get(null)).status, 401, "沒登入 → 401");
eq((await get(await user(null, true))).status, 200, "遊客也看得到列表");

// 暫存 3 秒
{
  resetLobbyRoomsCache();
  const a = await get(viewer);
  await db.query(`update th_rooms set is_public = false where id = $1`, [W.thirteen.id]);
  const b = await get(viewer);
  const real = lobbyCacheHooks.now;
  lobbyCacheHooks.now = () => real() + 3001;
  const c = (await cachedLobbyRooms()).length;
  lobbyCacheHooks.now = real;
  eq([a.body.rooms.length, b.body.rooms.length, c], [11, 11, 10], "3 秒內同一台回暫存的結果，過了 3 秒重查（改成私人的房間消失）");
  await db.query(`update th_rooms set is_public = true where id = $1`, [W.thirteen.id]);
}
// 一款讀不到 → 其他照列、有記錯誤
{
  await db.exec(`alter table pr_rooms rename column is_public to is_public_x`);
  const e0 = errs.length;
  const r = await fresh(viewer);
  await db.exec(`alter table pr_rooms rename column is_public_x to is_public`);
  eq([r.status, r.body.rooms.some((x) => x.game === "pickred"), r.body.rooms.length, errs.slice(e0).some((x) => x.includes("pickred 讀取失敗"))], [200, false, 9, true],
    "撿紅點讀不到：200、其他三款照列、有記錯誤");
}
// 座位讀不到（審伯 R2）：一款 → 只略過那款；四款 → 500、不暫存，恢復後下一個請求立刻重查
{
  await db.exec(`alter table pr_players rename column avatar_url to avatar_x`);
  const e0 = errs.length;
  const one = await fresh(viewer);
  await db.exec(`alter table pr_players rename column avatar_x to avatar_url`);
  eq([one.status, one.body.rooms.some((x) => x.game === "pickred"), one.body.rooms.length, errs.slice(e0).some((x) => x.includes("pickred 座位讀取失敗"))], [200, false, 9, true],
    "R2 撿紅點座位讀不到：200、只略過撿紅點、有記錯誤");
  const PL = ["mj_players", "th_players", "big2_players", "pr_players"];
  for (const t of PL) await db.exec(`alter table ${t} rename column avatar_url to avatar_x`);
  const none = await fresh(viewer);
  for (const t of PL) await db.exec(`alter table ${t} rename column avatar_x to avatar_url`);
  const back = await get(viewer); // 不清暫存：失敗沒被暫存才會重查
  eq([none.status, none.body.error, back.status, back.body.rooms?.length], [500, "server_error", 200, 11], "R2 四款座位都讀不到：500、不暫存；恢復後下一個請求立刻重查到 11 間");
}
// 暫存的時機（審伯 R3）：查詢進行中不論多久都共用一次；完成後才開始算 3 秒；失敗後立刻可以重查
{
  const real = { ...lobbyCacheHooks };
  let t = 1_000_000, calls = 0;
  // 每次查詢都記下來；settle 一次結束所有還沒完成的（壞掉時多開的查詢也會結束，測試印出 ❌ 而不是卡住）
  let pend: { ok: (v: never[]) => void; ng: (e: Error) => void }[] = [];
  const settle = { ok: (v: never[]) => { pend.forEach((x) => x.ok(v)); pend = []; }, ng: (e: Error) => { pend.forEach((x) => x.ng(e)); pend = []; } };
  lobbyCacheHooks.now = () => t;
  lobbyCacheHooks.load = () => { calls++; return new Promise<never[]>((ok, ng) => { pend.push({ ok, ng }); }); };
  resetLobbyRoomsCache();
  const p1 = cachedLobbyRooms();
  t += 5000; // 查詢跑了 5 秒還沒完成
  const p2 = cachedLobbyRooms();
  const shared = [calls, p1 === p2];
  settle.ok([]); await p1;
  t += 2999; cachedLobbyRooms(); const within = calls;
  t += 2; const p3 = cachedLobbyRooms(); const after = calls;
  settle.ok([]); await p3;
  eq([...shared, within, after], [1, true, 1, 2], "R3 進行中的查詢跨過 3 秒仍只查一次；完成後 2999ms 用暫存、3001ms 重查");
  t += 10_000;
  const p4 = cachedLobbyRooms();
  settle.ng(new Error("boom"));
  const failed = await p4.then(() => "ok", () => "rejected");
  const again = cachedLobbyRooms(); // 同一時間點：失敗沒暫存，馬上重查
  eq([failed, calls, cachedLobbyRooms() === again], ["rejected", 4, true], "R3 查詢失敗：不暫存，下一個請求馬上重查（重查進行中又共用）");
  settle.ok([]); await again;
  Object.assign(lobbyCacheHooks, real);
  resetLobbyRoomsCache();
}

// R-334 麻將開房玩法：大廳列表的 settings 帶出 diceRule、liguLigu、americanMahjong（有設才帶；美國麻將 2026-12-24 起帶）；沒設的房間和原本一樣只有三欄
{
  const g = GAMES.mahjong;
  const mk = async (extra: object) => {
    const host = await user(PIC);
    const c = await post(g.create, { hostId: `pid-secret-${++n}`, ...g.settings, isPublic: true, ...extra }, host);
    return c.body.code as string;
  };
  const a = await mk({ diceRule: true, liguLigu: false, americanMahjong: true });
  const b = await mk({ liguLigu: true, americanMahjong: false });
  const c = await mk({});
  const rooms = (await fresh(viewer)).body.rooms;
  const st = (code: string) => rooms.find((r) => r.code === code)?.settings;
  eq([st(a), st(b), st(c)], [
    { totalRounds: 4, basePoints: 50, fanPoints: 20, diceRule: true, liguLigu: false, americanMahjong: true },
    { totalRounds: 4, basePoints: 50, fanPoints: 20, liguLigu: true, americanMahjong: false },
    { totalRounds: 4, basePoints: 50, fanPoints: 20 },
  ], "R-334 骰規開＋嚦咕關＋美國麻將開 → 三個都帶；嚦咕開＋美國麻將關 → 帶 liguLigu、americanMahjong:false；沒設 → 和原本一樣三欄");
}

// 10 間房的回應時間和大小（4 人滿座、都有頭像；一半開打中）
{
  for (const t of ["mj_rooms", "th_rooms", "big2_rooms", "pr_rooms"]) await db.exec(`update ${t} set is_public = false`);
  const plan: [string, boolean][] = [["mahjong", true], ["mahjong", false], ["mahjong", true], ["thirteen", false], ["thirteen", true], ["thirteen", false], ["big2", true], ["big2", false], ["pickred", true], ["pickred", false]];
  for (const [g, play] of plan) {
    const r = await room(GAMES[g], 4);
    await db.query(`update ${GAMES[g].players} set avatar_url = $2 where room_id = $1`, [r.id, `${PIC}/0hVeryLongLineProfileImageIdentifier1234567890abcdefghijklmnopqrstuvwxyz`]);
    if (play) await playing(GAMES[g], r.id, { hand: 2, total: 8, round: 1, game: 2 });
  }
  const cold: number[] = [], warm: number[] = [];
  let bytes = 0, count = 0;
  for (let i = 0; i < 5; i++) {
    resetLobbyRoomsCache();
    let t = performance.now(); const r = await get(viewer); cold.push(performance.now() - t);
    t = performance.now(); await get(viewer); warm.push(performance.now() - t);
    bytes = Buffer.byteLength(r.text); count = r.body.rooms.length;
  }
  const med = (a: number[]) => a.sort((x, y) => x - y)[2].toFixed(1);
  eq(count, 10, "量測用：剛好 10 間公開房");
  results.push(`ℹ️ 10 間房（滿座、都有頭像）：回應 ${bytes} bytes；沒暫存中位數 ${med(cold)} ms、有暫存 ${med(warm)} ms（本機記憶體 PostgreSQL，不含網路）`);
}

console.error = origErr;
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
