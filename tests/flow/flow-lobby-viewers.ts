// 玩家讀狀態帶觀戰區（決策 288，老柯 2026-12-18）：四款（含麻將）已入座玩家，等人中、開打中讀自己的狀態就有 viewers，
// 格式和觀戰查房同一份 { n, cap, list:[{ name, avatarUrl }] }（不用等下一次廣播；重新整理、晚於同意才進房都對）。
//   V1 等人中：A 看兩家（算 1）、B、C 各看一家 → n=3、list 3 筆（先同意的在前）；等回應、拒絕、收回不算；沒有帳號編號；原有欄位照舊
//   V2 開打中：同上（十三支、大老二、撿紅點在最上層；麻將在 gameState.viewers）
//   V3 同桌的人查觀戰 room API 照樣 403 own_table（等人中、開打中都是）
//   V4 反證：沒驗過是座位本人的讀法拿不到——麻將等人中不帶 playerId／別人的 token、麻將開打中不帶 playerId（公開畫面）、大老二沒帳號座位沒帶入座憑證
//   V5 觀戰紀錄查失敗：不擋讀狀態（200，只是沒有 viewers），有記錯誤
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
const auth = (tk: string | null): Record<string, string> => (tk ? { authorization: `Bearer ${tk}` } : {});
async function post(fn: Fn, body: object, tk: string): Promise<Res> {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", ...auth(tk) }, body: JSON.stringify(body) }));
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text), text };
}
async function get(fn: Fn, q: Record<string, string>, tk: string | null): Promise<Res> {
  const url = `http://x/?${new URLSearchParams(q)}`;
  const r = await fn(Object.assign(new Request(url, { headers: auth(tk) }), { nextUrl: new URL(url) })); // 大老二讀 nextUrl
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text), text };
}
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);

type G = { key: string; players: string; settings: object; create: Fn; join: Fn; room: Fn; state: Fn };
const GAMES: Record<string, G> = {
  mahjong: { key: "mahjong", players: "mj_players", settings: { totalRounds: 4, basePoints: 50, fanPoints: 20 },
    create: (await import("../../app/api/mahjong/create/route")).POST, join: (await import("../../app/api/mahjong/join/route")).POST,
    room: (await import("../../app/api/mahjong/spectate/room/route")).GET, state: (await import("../../app/api/mahjong/state/route")).GET },
  thirteen: { key: "thirteen", players: "th_players", settings: { arrangeSec: 30, totalHands: 8, baseScore: 50, mode: "ghost" },
    create: (await import("../../app/api/thirteen/create/route")).POST, join: (await import("../../app/api/thirteen/join/route")).POST,
    room: (await import("../../app/api/thirteen/spectate/room/route")).GET, state: (await import("../../app/api/thirteen/state/route")).GET },
  big2: { key: "big2", players: "big2_players", settings: { totalHands: 16, baseScore: 10 },
    create: (await import("../../app/api/game/create/route")).POST, join: (await import("../../app/api/game/join/route")).POST,
    room: (await import("../../app/api/game/spectate/room/route")).GET, state: (await import("../../app/api/game/state/route")).GET as unknown as Fn },
  pickred: { key: "pickred", players: "pr_players", settings: { rounds: 2, baseScore: 3, double130: true },
    create: (await import("../../app/api/pickred/create/route")).POST, join: (await import("../../app/api/pickred/join/route")).POST,
    room: (await import("../../app/api/pickred/spectate/room/route")).GET, state: (await import("../../app/api/pickred/state/route")).GET },
};
type Room = { id: string; code: string; tks: string[]; pids: string[] };
async function room(g: G, seated: number): Promise<Room> {
  const tks: string[] = [], pids: string[] = [];
  for (let i = 0; i < seated; i++) { tks.push(await user(`${g.key.slice(0, 2)}${i}`, i === 0 ? PIC : null)); pids.push(`pid-${g.key}-${++n}`); }
  const c = await post(g.create, { hostId: pids[0], ...g.settings, isPublic: true }, tks[0]);
  if (c.status !== 200) throw new Error(`${g.key} 開房失敗 ${c.text}`);
  const r = { id: c.body.roomId as string, code: c.body.code as string, tks, pids };
  for (let i = 0; i < seated; i++) {
    const j = await post(g.join, { code: r.code, playerId: pids[i], name: `${g.key.slice(0, 2)}${i}` }, tks[i]);
    if (j.status !== 200) throw new Error(`${g.key} 入座失敗 ${j.text}`);
  }
  return r;
}
const { createMatch, startHand } = await import("../../lib/pickred/match");
type PrSettings = Parameters<typeof createMatch>[0];
/** 改成開打中（同 flow-lobby-b1b2；撿紅點改用真的牌局） */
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
  { // 撿紅點讀狀態要真的牌局（玩家畫面會算手牌），用牌局模組開一局
    const settings = (await db.query<{ s: PrSettings }>(`select game_state->'settings' s from pr_rooms where id = $1`, [id])).rows[0].s;
    const match = createMatch(settings, 0);
    await db.query(`update pr_rooms set status = 'playing', game_state = game_state || $2::jsonb where id = $1`, [id, JSON.stringify({ players, match, hand: startHand(match) })]);
  }
  else await db.query(`update big2_rooms set status = 'playing', hand_no = 1 where id = $1`, [id]);
}
let tick = 0;
async function spectate(roomId: string, who: string, target: string, status: string, name: string, avatar: string | null) {
  await db.query(`insert into mj_spectate (room_id, spectator_id, target_player_id, request_id, status, spectator_name, spectator_avatar, requested_at)
    values ($1, $2, $3, gen_random_uuid(), $4, $5, $6, now() - make_interval(secs => $7))`, [roomId, who, target, status, name, avatar, 1000 - ++tick]);
}
/** A 看兩家（算 1）、B、C 各看一家 → 3 位；D 等回應、E 被拒、F 被收回都不算 */
async function threeViewers(r: Room) {
  const [t0, t1] = r.pids;
  await spectate(r.id, "sp-a", t0, "approved", "阿A", "https://x/a.png");
  await spectate(r.id, "sp-a", t1, "approved", "阿A", "https://x/a.png");
  await spectate(r.id, "sp-b", t1, "approved", "阿B", null);
  await spectate(r.id, "sp-c", t0, "approved", "阿C", "https://x/c.png");
  await spectate(r.id, "sp-d", t0, "pending", "阿D", null);
  await spectate(r.id, "sp-e", t1, "rejected", "阿E", null);
  await spectate(r.id, "sp-f", t0, "revoked", "阿F", null);
}
const THREE = { n: 3, cap: 10, list: [{ name: "阿A", avatarUrl: "https://x/a.png" }, { name: "阿B", avatarUrl: null }, { name: "阿C", avatarUrl: "https://x/c.png" }] };
const noIds = (text: string) => UIDS.every((id) => !text.includes(id)) && !/"userId"|"user_id"|"spectatorId"|"spectator_id"|sp-[a-f]/.test(text);
const keys = (o: object | null | undefined) => Object.keys(o ?? {}).filter((k) => k !== "viewers").sort().join(",");
// 原有欄位（改動前的回應欄位，不含 viewers）
const WKEYS: Record<string, string> = {
  mahjong: "code,gameState,hostId,lastStartConfirm,lobbyPlayers,roomId,roomSettings,startConfirm,status",
  thirteen: "baseScore,code,hostId,lastStartConfirm,mode,seats,settings,startConfirm,status",
  big2: "baseScore,currentTurn,handNo,hostId,lastPlay,lastStartConfirm,leaveVote,myHand,mySeat,passCount,players,readyPlayers,roomCode,roomId,roundStarter,scores,startConfirm,status,sv,totalHands",
  pickred: "code,hostId,lastStartConfirm,seats,settings,startConfirm,status",
};

const errs: string[] = [];
console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
const W: Record<string, Room> = {}, P: Record<string, Room> = {};
for (const g of Object.values(GAMES)) {
  W[g.key] = await room(g, 2); P[g.key] = await room(g, 4); await playing(g, P[g.key].id);
  await threeViewers(W[g.key]); await threeViewers(P[g.key]);
}
/** 座位本人（1 號位）讀自己的狀態 */
const mine = (g: G, r: Room) => get(g.state, { roomId: r.id, playerId: r.pids[1] }, r.tks[1]);
const viewersIn = (g: G, body: Record<string, unknown>) => (g.key === "mahjong" && body.gameState ? (body.gameState as { viewers?: unknown }).viewers : body.viewers);

for (const g of Object.values(GAMES)) {
  // ── V1 等人中 ──
  const w = await mine(g, W[g.key]);
  eq([code(w), w.body.status, w.body.viewers, keys(w.body), noIds(w.text)], [200, "waiting", THREE, WKEYS[g.key], true],
    `V1 ${g.key} 等人中讀自己狀態：viewers n=3、list 3 筆（先同意的在前；A 看兩家算 1，等回應、拒絕、收回不算）；原有欄位照舊；沒有帳號編號`);
  // ── V2 開打中 ──
  const p = await mine(g, P[g.key]);
  eq([code(p), viewersIn(g, p.body), noIds(p.text)], [200, THREE, true],
    `V2 ${g.key} 開打中讀自己狀態：${g.key === "mahjong" ? "gameState.viewers" : "viewers"} n=3、list 3 筆；沒有帳號編號`);
  // ── V3 同桌查觀戰 room API 照樣 403 ──
  const rw = await get(g.room, { code: W[g.key].code }, W[g.key].tks[1]), rp = await get(g.room, { code: P[g.key].code }, P[g.key].tks[1]);
  eq([code(rw), code(rp)], ["403 own_table", "403 own_table"], `V3 ${g.key} 同桌的人查觀戰 room API：等人中、開打中都照樣 403 own_table`);
}

// ── V2 開打中原有欄位照舊（各款開打中回應原有的頂層欄位都還在） ──
{
  const th = await mine(GAMES.thirteen, P.thirteen), pr = await mine(GAMES.pickred, P.pickred), b2 = await mine(GAMES.big2, P.big2), mj = await mine(GAMES.mahjong, P.mahjong);
  eq([["status", "code", "sv", "spectatorCounts"].every((k) => k in th.body), ["status", "code", "sv", "spectatorCounts", "me", "players", "match"].every((k) => k in pr.body),
    keys(b2.body).split(",").includes("spectatorCounts"), keys(mj.body), ["myChannel", "spectatorCounts"].every((k) => k in mj.body.gameState)],
    [true, true, true, "code,gameState,hostId,roomId,status", true], "V2 開打中原有欄位照舊（spectatorCounts 等都還在；麻將頂層沒多欄位，viewers 在 gameState 裡）");
}

// ── V4 反證：沒驗過是座位本人的讀法拿不到 ──
{
  const outsider = await user("路人", null);
  const mjNoPid = await get(GAMES.mahjong.state, { roomId: W.mahjong.id }, W.mahjong.tks[1]);
  const mjOther = await get(GAMES.mahjong.state, { roomId: W.mahjong.id, playerId: W.mahjong.pids[1] }, outsider);
  const mjAnon = await get(GAMES.mahjong.state, { roomId: W.mahjong.id, playerId: W.mahjong.pids[1] }, null);
  const mjPub = await get(GAMES.mahjong.state, { roomId: P.mahjong.id }, null);
  eq([[code(mjNoPid), "viewers" in mjNoPid.body], [code(mjOther), "viewers" in mjOther.body], [code(mjAnon), "viewers" in mjAnon.body],
    [code(mjPub), "viewers" in (mjPub.body.gameState ?? {}), "viewers" in mjPub.body], keys(mjOther.body)],
    [[200, false], [200, false], [200, false], [200, false, false], WKEYS.mahjong],
    "V4 麻將等人中這支不驗身分：不帶 playerId、別人的 token、沒登入都照常 200 但沒有 viewers；開打中公開畫面（不帶 playerId）也沒有");
  // 大老二沒帳號的舊座位：沒帶入座憑證 → 照常回牌桌狀態，但沒有 viewers（同 myHand 空的）
  await db.query(`update big2_players set user_id = null where room_id = $1 and player_id = $2`, [P.big2.id, P.big2.pids[2]]);
  const b2 = await get(GAMES.big2.state, { roomId: P.big2.id, playerId: P.big2.pids[2] }, null);
  eq([code(b2), "viewers" in b2.body, b2.body.myHand], [200, false, []], "V4 大老二沒帳號座位、沒帶入座憑證：200 但沒有 viewers（觀戰者名字只給座位本人）");
  // 不在桌上的人：照舊擋
  const th = await get(GAMES.thirteen.state, { roomId: W.thirteen.id }, outsider), pr = await get(GAMES.pickred.state, { roomId: W.pickred.id, playerId: W.pickred.pids[1] }, outsider);
  eq([code(th), code(pr)], ["403 not_allowed", "403 not_your_seat"], "V4 不在桌上的人讀十三支、撿紅點狀態照舊 403");
}

// ── V5 觀戰紀錄查失敗：不擋讀狀態 ──
{
  errs.length = 0;
  await db.exec(`alter table mj_spectate rename to mj_spectate_off`);
  const got = [];
  for (const g of Object.values(GAMES)) { const r = await mine(g, W[g.key]); got.push([code(r), "viewers" in r.body]); }
  await db.exec(`alter table mj_spectate_off rename to mj_spectate`);
  eq([got, errs.filter((e) => e.startsWith("[spectate-viewers]")).length], [[[200, false], [200, false], [200, false], [200, false]], 4],
    "V5 觀戰紀錄查失敗：四款等人中讀狀態照常 200（只是沒有 viewers），每次都記錯誤");
  errs.length = 0;
}

eq(errs.filter((e) => !e.startsWith("[lobby]")), [], "過程中沒有其他伺服器錯誤紀錄");
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
