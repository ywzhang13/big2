// 觀戰查房補房間畫面欄位（決策 287，老柯 2026-12-18）：四款（含麻將）查房回應，等人中、開打中都帶
//   hostSeat（房主座位，照房間的 host_id 找座位表，不是固定 0）、settings（和大廳列表同一份）、
//   round／totalRounds／roundUnit（"hand"＝局；麻將 "wind"＝圈）、handInRound（麻將圈內第幾局，其他 null）；等人中 round 系列 null
//   R1 等人中：四款 hostSeat 正確（房主換到 1 號位也對）、round 系列 null、settings 同列表
//   R2 開打中第 3 局：十三支、大老二、撿紅點 round=3、totalRounds 正確；麻將第 2 圈第 3 局 round=2、totalRounds=4（圈）、handInRound=3；settings 同列表
//   R3 回應裡沒有帳號編號；原有欄位照舊
//   R4 麻將開打中（決策 289）：開局隨機排座位，房主坐牌局 0／1／2／3 號位各一次，hostSeat 照牌局座位、和 players 對得上
//   R5 開打中房主換人：麻將照新房主的牌局座位；其他三款照座位表
// 測試環境同 flow-lobby-b1b2。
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

/** 改成開打中，進度在第 3 局（麻將：第 2 圈第 3 局） */
async function playingAt3(g: G, id: string) {
  const seats = (await db.query<{ player_id: string; seat: number; name: string; user_id: string }>(`select player_id, seat, name, user_id from ${g.players} where room_id = $1 order by seat`, [id])).rows;
  const players = seats.map((x) => ({ id: x.player_id, seat: x.seat, name: x.name, hand: [], userId: x.user_id }));
  if (g.key === "mahjong")
    await db.query(`update mj_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ status: "playing",
      players: players.map((x) => ({ ...x, revealed: [], flowers: [], discards: [] })), wall: [], dealerSeat: 0,
      roundInfo: { currentRound: 2, currentGame: 3, dealerConsecutive: 0, initialDealerSeat: 0 } })]);
  else if (g.key === "thirteen")
    await db.query(`update th_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ phase: "arranging", handNo: 3, players, rest: [], playerScores: [0, 0, 0, 0] })]);
  else if (g.key === "pickred")
    await db.query(`update pr_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ players,
      match: { v: 1, settings: g.settings, totalHands: 8, handNo: 3, firstDealer: 0, dealer: 2, totals: [0, 0, 0, 0], history: [], finished: false },
      hand: { v: 1, handNo: 3, dealer: 2, phase: "playing", deck: [], hands: [[], [], [], []] } })]);
  else await db.query(`update big2_rooms set status = 'playing', hand_no = 3 where id = $1`, [id]);
}

const noIds = (text: string) => UIDS.every((id) => !text.includes(id)) && !/"userId"|"user_id"|"spectatorId"|"spectator_id"/.test(text);
// 讀房間摘要失敗會退回 null 欄位、只記錄：這裡收下所有錯誤紀錄，最後確認一筆都沒有（不讓退回 null 掩蓋問題）
const errs: string[] = [];
console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
const viewer = await user("觀眾", PIC);
const W: Record<string, Room> = {}, P: Record<string, Room> = {};
for (const g of Object.values(GAMES)) { W[g.key] = await room(g, 2); P[g.key] = await room(g, 4); await playingAt3(g, P[g.key].id); }
resetLobbyRoomsCache();
const lobby = (await get(list, {}, viewer)).body.rooms as { game: string; code: string; settings: object }[];
const listSettings = (g: G, r: Room) => lobby.find((x) => x.game === g.key && x.code === r.code)?.settings ?? "列表沒有這間";
const pick = (b: Record<string, unknown>) => [b.hostSeat, b.round, b.totalRounds, b.roundUnit, b.handInRound];
const UNIT: Record<string, string> = { mahjong: "wind", thirteen: "hand", big2: "hand", pickred: "hand" };

for (const g of Object.values(GAMES)) {
  // ── R1 等人中 ──
  const w0 = await get(g.room, { code: W[g.key].code }, viewer);
  await db.query(`update ${g.rooms} set host_id = $2 where id = $1`, [W[g.key].id, W[g.key].pids[1]]); // 房主換成 1 號位那位
  const w1 = await get(g.room, { code: W[g.key].code }, viewer);
  eq([code(w0), w0.body.status, pick(w0.body), pick(w1.body), w0.body.settings, noIds(w0.text)],
    [200, "waiting", [0, null, null, UNIT[g.key], null], [1, null, null, UNIT[g.key], null], listSettings(g, W[g.key]), true],
    `R1 ${g.key} 等人中：hostSeat 照房主找座位（0；房主換人後 1）、round 系列 null、roundUnit ${UNIT[g.key]}、settings 和列表同一份、沒有帳號編號`);
  // ── R2 開打中第 3 局 ──
  const p = await get(g.room, { code: P[g.key].code }, viewer);
  const want = g.key === "mahjong" ? [0, 2, 4, "wind", 3] : [0, 3, g.key === "big2" ? 16 : 8, "hand", null];
  eq([code(p), p.body.status, pick(p.body), p.body.settings, p.body.players?.length, p.body.viewers?.cap, noIds(p.text)],
    [200, "playing", want, listSettings(g, P[g.key]), 4, 10, true],
    g.key === "mahjong" ? "R2 mahjong 開打中第 2 圈第 3 局：round=2、totalRounds=4（圈）、handInRound=3、hostSeat 0；settings 和列表同一份；原有欄位照舊、沒有帳號編號"
      : `R2 ${g.key} 開打中第 3 局：round=3、totalRounds=${want[2]}、hostSeat 0；settings 和列表同一份；原有欄位照舊、沒有帳號編號`);
}

// ── R4 麻將開打中：開局隨機排座位，牌局座位和入座順序（mj_players.seat）不同；hostSeat 要照牌局座位（決策 289） ──
// PERM[k][牌局座位] = 入座順序；房主（入座 0 號）排在牌局 k 號位，其他三家也打亂（不是單純照入座順序）
const PERM = [[0, 3, 1, 2], [2, 0, 3, 1], [3, 1, 0, 2], [1, 2, 3, 0]];
for (let k = 0; k < 4; k++) {
  const r = await room(GAMES.mahjong, 4);
  const seats = (await db.query<{ player_id: string; name: string; user_id: string }>(`select player_id, name, user_id from mj_players where room_id = $1 order by seat`, [r.id])).rows;
  const players = PERM[k].map((j, gs) => ({ id: seats[j].player_id, seat: gs, name: seats[j].name, hand: [], userId: seats[j].user_id, revealed: [], flowers: [], discards: [] }));
  await db.query(`update mj_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [r.id, JSON.stringify({ status: "playing", players, wall: [], dealerSeat: 0,
    roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: 0, initialDealerSeat: 0 } })]);
  const seatOf = (b: { players?: { playerId: string; seat: number }[] }, pid: string) => b.players?.find((p) => p.playerId === pid)?.seat;
  const a = await get(GAMES.mahjong.room, { code: r.code }, viewer);
  eq([code(a), a.body.hostSeat, seatOf(a.body, r.pids[0])], [200, k, k], `R4 mahjong 開打中房主坐牌局 ${k} 號位（入座是 0 號）：hostSeat=${k}，和 players 裡房主的 seat 一致`);
  // ── R5 開打中房主換人：換成入座 1 號那位，hostSeat 照他的牌局座位 ──
  await db.query(`update mj_rooms set host_id = $2 where id = $1`, [r.id, r.pids[1]]);
  const b = await get(GAMES.mahjong.room, { code: r.code }, viewer);
  const want = PERM[k].indexOf(1);
  eq([code(b), b.body.hostSeat, seatOf(b.body, r.pids[1])], [200, want, want], `R5 mahjong 開打中房主換成入座 1 號（牌局 ${want} 號位）：hostSeat=${want}`);
}
// ── R5 其他三款開打中房主換人：hostSeat 跟著換（三款開局不換座位，照座位表） ──
for (const g of [GAMES.thirteen, GAMES.big2, GAMES.pickred]) {
  await db.query(`update ${g.rooms} set host_id = $2 where id = $1`, [P[g.key].id, P[g.key].pids[2]]);
  const p = await get(g.room, { code: P[g.key].code }, viewer);
  eq([code(p), p.body.hostSeat], [200, 2], `R5 ${g.key} 開打中房主換成 2 號位：hostSeat=2`);
}

eq(errs.filter((e) => !e.startsWith("[lobby]")), [], "過程中沒有伺服器錯誤紀錄（房間摘要都有讀到，不是退回 null）");
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
