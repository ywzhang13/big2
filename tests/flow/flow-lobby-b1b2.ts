// 觀戰改在房間畫面申請（決策 283 方案 A）後端 B1＋B2（老柯 2026-12-18）
//   B1 等人中也能查房：四款 room 路由等人中回 200、status "waiting"、座位（含 K3 頭像）、設定摘要（和大廳列表同一份）；
//      同桌 403 own_table；私人房有房號也查得到；大老二開局確認中算等人中；canRequest 照實際狀態（B3 起 true）；沒有帳號編號
//   B2 觀戰區 viewers { n, cap, list:[{ name, avatarUrl }] }：查房（等人中、開打中）都帶；同意／收回後 <遊戲>_spectators 廣播也帶（四款）
//      算法同 K5：只算已同意的不同觀戰者（同一人看兩家算 1，等回應、拒絕、收回不算）
// 四款的開房、入座、觀戰路由和 db 層都是真程式碼，打進記憶體 PostgreSQL（同 flow-lobby-rooms：setupThirteenDb＋麻將、大老二、觀戰、K1 migration）；
// 觀戰 store 也走真程式碼（TEST_SPECTATE_REAL_DB），登入、廣播用替身。開打中直接改資料庫成那個樣子（同 flow-lobby-rooms）。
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
const { GET: list } = await import("../../app/api/lobby/rooms/route");
const { resetLobbyRoomsCache } = await import("../../lib/lobby/list");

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

type G = { key: string; prefix: string; rooms: string; players: string; settings: object; create: Fn; join: Fn; room: Fn; request: Fn; respond: Fn; revoke: Fn; manage: Fn };
const sp = async (dir: string) => ({
  room: (await import(`../../app/api/${dir}/spectate/room/route`)).GET as Fn, request: (await import(`../../app/api/${dir}/spectate/request/route`)).POST as Fn,
  respond: (await import(`../../app/api/${dir}/spectate/respond/route`)).POST as Fn, revoke: (await import(`../../app/api/${dir}/spectate/revoke/route`)).POST as Fn,
  manage: (await import(`../../app/api/${dir}/spectate/manage/route`)).GET as Fn,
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
/** 觀戰紀錄直接寫進資料庫（mj_spectate 四款共用）；requested_at 依序遞增 */
let tick = 0;
async function spectate(roomId: string, who: string, target: string, status: string, name: string, avatar: string | null) {
  await db.query(`insert into mj_spectate (room_id, spectator_id, target_player_id, request_id, status, spectator_name, spectator_avatar, requested_at)
    values ($1, $2, $3, gen_random_uuid(), $4, $5, $6, now() - make_interval(secs => $7))`, [roomId, who, target, status, name, avatar, 1000 - ++tick]);
}
const noIds = (text: string) => UIDS.every((id) => !text.includes(id)) && !/"userId"|"user_id"|"spectatorId"|"spectator_id"/.test(text);

const errs: string[] = [];
console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
const viewer = await user("觀眾", PIC);

// ── 房間：四款各一間等人中（公開，2 人）、一間開打中（4 人）；麻將另開一間私人等人中；大老二另開一間開局確認中 ──
const W: Record<string, Room> = {}, P: Record<string, Room> = {};
for (const g of Object.values(GAMES)) { W[g.key] = await room(g, 2); P[g.key] = await room(g, 4); await playing(g, P[g.key].id); }
const privMj = await room(GAMES.mahjong, 1, false);
const rcB2 = await room(GAMES.big2, 4); await db.query(`update big2_rooms set status = 'ready_check' where id = $1`, [rcB2.id]);
resetLobbyRoomsCache();
const lobby = (await get(list, {}, viewer)).body.rooms as { game: string; code: string; settings: object }[];

// ---------- B1 等人中查房 ----------
const KEYS = "code,handInRound,hostSeat,players,roomId,round,roundUnit,serverNow,settings,status,totalRounds,viewers";
const PKEYS = "avatarUrl,canRequest,cooldownUntil,expiresAt,name,playerId,seat,status,viewerCount";
for (const g of Object.values(GAMES)) {
  const r = await get(g.room, { code: W[g.key].code }, viewer);
  const ps = (r.body.players ?? []) as { name: string; avatarUrl: string | null; seat: number; playerId: string; status: string; canRequest: boolean; viewerCount: number; [k: string]: unknown }[];
  eq([r.status, Object.keys(r.body).sort().join(","), r.body.status, r.body.roomId, r.body.code, ps.map((p) => Object.keys(p).sort().join(",")).every((k) => k === PKEYS),
    ps.map((p) => [p.seat, p.name, p.avatarUrl, p.playerId === W[g.key].pids[p.seat], p.status, p.canRequest, p.viewerCount]), r.body.viewers, noIds(r.text)],
  [200, KEYS, "waiting", W[g.key].id, W[g.key].code, true,
    [[0, `${g.key.slice(0, 2)}0`, PIC, true, "available", true, 0], [1, `${g.key.slice(0, 2)}1`, null, true, "available", true, 0]], { n: 0, cap: 10, list: [] }, true],
  `B1 ${g.key} 等人中查房：200 status waiting；座位照座位號（名字、K3 頭像、玩家編號）；canRequest true（B3 起等人中可以申請）；viewers 0/10；沒有帳號編號`);
  eq(r.body.settings, lobby.find((x) => x.game === g.key && x.code === W[g.key].code)?.settings ?? "列表沒有這間",
    `B1 ${g.key} 等人中查房的設定摘要和大廳列表同一份：${JSON.stringify(r.body.settings)}`);
  eq(code(await get(g.room, { code: W[g.key].code }, W[g.key].tks[1])), "403 own_table", `B1 ${g.key} 等人中：同桌的人查房 403 own_table`);
}
{
  const pr = await get(GAMES.mahjong.room, { code: privMj.code }, viewer);
  const rc = await get(GAMES.big2.room, { code: rcB2.code }, viewer);
  eq([code(pr), pr.body.status, pr.body.players?.length, code(rc), rc.body.status, rc.body.players?.length], [200, "waiting", 1, 200, "waiting", 4],
    "B1 私人房有房號也查得到（列表才分公開私人）；大老二開局確認中算等人中");
}

// ---------- B2 觀戰區：查房 ----------
// 開打中每款：A 看兩家（算 1）、B、C 各看一家 → 3 位；D 等回應、E 被拒、F 被收回都不算
for (const g of Object.values(GAMES)) {
  const r = P[g.key], [t0, t1, t2] = r.pids;
  await spectate(r.id, "sp-a", t0, "approved", "阿A", "https://x/a.png");
  await spectate(r.id, "sp-a", t1, "approved", "阿A", "https://x/a.png");
  await spectate(r.id, "sp-b", t1, "approved", "阿B", null);
  await spectate(r.id, "sp-c", t2, "approved", "阿C", "https://x/c.png");
  await spectate(r.id, "sp-d", t0, "pending", "阿D", null);
  await spectate(r.id, "sp-e", t1, "rejected", "阿E", null);
  await spectate(r.id, "sp-f", t2, "revoked", "阿F", null);
  const look = await get(g.room, { code: r.code }, viewer);
  eq([code(look), look.body.status, look.body.viewers, look.body.players?.map((p: { viewerCount: number }) => p.viewerCount), noIds(look.text)],
    [200, "playing", { n: 3, cap: 10, list: [{ name: "阿A", avatarUrl: "https://x/a.png" }, { name: "阿B", avatarUrl: null }, { name: "阿C", avatarUrl: "https://x/c.png" }] }, [1, 2, 1, 0], true],
    `B2 ${g.key} 開打中查房：viewers n=3、cap=10、list 3 位（名字、頭像，先同意的在前）；A 看兩家只算 1，等回應、拒絕、收回不算；各家人數照舊；沒有帳號編號`);
}
{
  await spectate(W.thirteen.id, "sp-a", W.thirteen.pids[0], "approved", "阿A", null);
  const w = await get(GAMES.thirteen.room, { code: W.thirteen.code }, viewer);
  eq([w.body.status, w.body.viewers], ["waiting", { n: 1, cap: 10, list: [{ name: "阿A", avatarUrl: null }] }], "B2 等人中查房也帶觀戰區（同一套算法）");
}

// ---------- B2 觀戰區：同意、收回的廣播（四款） ----------
for (const g of Object.values(GAMES)) {
  const r = P[g.key], seat = 3, owner = r.tks[seat], target = r.pids[seat];
  const rq = await post(g.request, { roomId: r.id, targetPlayerId: target }, viewer);
  const requestId = (await get(g.manage, { roomId: r.id, playerId: target }, owner)).body.pending?.[0]?.requestId;
  sent.length = 0;
  const ok = await post(g.respond, { roomId: r.id, playerId: target, requestId, approve: true }, owner);
  const ev1 = sent.find((e) => e.event === `${g.prefix}_spectators`);
  sent.length = 0;
  const rv = await post(g.revoke, { roomId: r.id, playerId: target, requestId }, owner);
  const ev2 = sent.find((e) => e.event === `${g.prefix}_spectators`);
  const names = (ev: typeof ev1) => (ev?.payload.viewers as { list: { name: string }[] } | undefined)?.list.map((x) => x.name);
  eq([code(rq), code(ok), (ev1?.payload.viewers as { n: number })?.n, names(ev1), code(rv), (ev2?.payload.viewers as { n: number })?.n, names(ev2), noIds(JSON.stringify([ev1, ev2]))],
    [200, 200, 4, ["阿A", "阿B", "阿C", "觀眾"], 200, 3, ["阿A", "阿B", "阿C"], true],
    `B2 ${g.key} 同意後 ${g.prefix}_spectators 廣播帶 viewers（4 位、新同意的在最後）；收回後再廣播一次回到 3 位；廣播沒有帳號編號`);
}

eq(errs.filter((e) => !e.startsWith("[lobby]")), [], "過程中沒有伺服器錯誤紀錄");
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
