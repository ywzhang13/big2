// 遊戲大廳 K2、K3（老柯 2026-12-18，決策 266／271）：四款開房的 isPublic、入座寫頭像。
// 四款的開房、入座路由和 db 層都是真程式碼，打進記憶體 PostgreSQL（setupThirteenDb＋大老二、麻將等人＋觀戰＋K1 migration）；登入、廣播用替身。
//   K2：isPublic 沒帶＝公開、true／false 照存、其他型別 400 bad_is_public；麻將遊客房帶 true 也存 false；寫 is_public 失敗 → 照常開房、留在私人
//   K3：坐下寫 avatar_url（LINE https 大頭照）、沒大頭照／遊客存 null、重新坐下更新；寫頭像失敗 → 照常坐下
//   大老二的頭像本來就在入座的資料庫函式 big2_seat_join 裡一起寫（同一個交易，沒有「另外寫一筆」），照現有做法不改，這裡只驗結果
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
  "20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_deal", "20261214_big2_rounds",
  "20261218_lobby_k1"]) await db.exec(readFileSync(path.join(SUPA, "migrations", `${f}.sql`), "utf8"));
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const PIC = "https://profile.line-scdn.net/abc";
let n = 0;
/** 新帳號：pic＝大頭照（null＝沒有）；回 token */
async function user(pic: string | null, guest = false): Promise<string> {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  tokens[`tk-${n}`] = { id, displayName: `u${n}`, pictureUrl: pic, isGuest: guest };
  await addUser(id, `玩家${n}`, guest);
  await db.query(`insert into auth.users (id) values ($1)`, [id]);
  return `tk-${n}`;
}
const call = async (fn: (r: Request) => Promise<Response>, body: object, tk: string) => {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};

type Game = { key: string; rooms: string; players: string | null; create: (r: Request) => Promise<Response>; join: (r: Request) => Promise<Response>; settings: object };
const GAMES: Game[] = [
  { key: "mahjong", rooms: "mj_rooms", players: "mj_players", settings: { totalRounds: 1 },
    create: (await import("../../app/api/mahjong/create/route")).POST, join: (await import("../../app/api/mahjong/join/route")).POST },
  { key: "thirteen", rooms: "th_rooms", players: "th_players", settings: { arrangeSec: 30, totalHands: 8 },
    create: (await import("../../app/api/thirteen/create/route")).POST, join: (await import("../../app/api/thirteen/join/route")).POST },
  { key: "pickred", rooms: "pr_rooms", players: "pr_players", settings: { rounds: 1, baseScore: 1 },
    create: (await import("../../app/api/pickred/create/route")).POST, join: (await import("../../app/api/pickred/join/route")).POST },
  { key: "big2", rooms: "big2_rooms", players: null, settings: {},
    create: (await import("../../app/api/game/create/route")).POST, join: (await import("../../app/api/game/join/route")).POST },
];
const isPublicOf = async (g: Game, id: unknown) => (await db.query<{ p: boolean }>(`select is_public p from ${g.rooms} where id = $1`, [id])).rows[0]?.p;
const avatarOf = async (g: Game, roomId: unknown, pid: string) =>
  (await db.query<{ a: string | null }>(`select avatar_url a from ${g.players ?? "big2_players"} where room_id = $1 and player_id = $2`, [roomId, pid])).rows[0]?.a;
/** 讓某張表某欄位的 update 一律失敗（模擬寫入失敗，例如欄位權限、連線問題） */
async function breakColumn(table: string, col: string, on: boolean) {
  if (on) await db.exec(`create or replace function k2k3_boom() returns trigger language plpgsql as $$ begin raise exception 'k2k3 boom'; end $$;
    create trigger k2k3_boom before update of ${col} on ${table} for each row execute function k2k3_boom();`);
  else await db.exec(`drop trigger k2k3_boom on ${table};`);
}

const errs: string[] = [];
const origErr = console.error;
console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };

for (const g of GAMES) {
  const host = await user(PIC);
  // K2：沒帶／true／false
  const cases: [string, object, boolean][] = [["沒帶", {}, true], ["true", { isPublic: true }, true], ["false", { isPublic: false }, false]];
  for (const [label, extra, want] of cases) {
    const r = await call(g.create, { hostId: `h${++n}`, ...g.settings, ...extra }, host);
    eq([r.status, await isPublicOf(g, r.body.roomId)], [200, want], `K2 ${g.key} isPublic ${label} → 200，is_public=${want}`);
  }
  // 其他型別 → 400，不建房
  {
    const before = (await db.query<{ c: number }>(`select count(*)::int c from ${g.rooms}`)).rows[0].c;
    const r = await call(g.create, { hostId: `h${++n}`, ...g.settings, isPublic: "yes" }, host);
    const after = (await db.query<{ c: number }>(`select count(*)::int c from ${g.rooms}`)).rows[0].c;
    eq([r.status, r.body.error, after - before], [400, "bad_is_public", 0], `K2 ${g.key} isPublic="yes" → 400 bad_is_public，沒建房`);
  }
  // 寫 is_public 失敗 → 照常開房、留在私人
  {
    await breakColumn(g.rooms, "is_public", true);
    const e0 = errs.length;
    const r = await call(g.create, { hostId: `h${++n}`, ...g.settings, isPublic: true }, host);
    await breakColumn(g.rooms, "is_public", false);
    eq([r.status, typeof r.body.roomId, await isPublicOf(g, r.body.roomId), errs.slice(e0).some((x) => x.includes("設成公開失敗"))],
      [200, "string", false, true], `K2 ${g.key} 寫 is_public 失敗：照常開房（200）、留在私人、有記錯誤`);
  }

  // K3：有大頭照的人坐下 → 寫入；沒大頭照 → null；重新坐下 → 更新
  const room = await call(g.create, { hostId: "p1", ...g.settings }, host);
  const code = room.body.code as string, roomId = room.body.roomId;
  const j1 = await call(g.join, { code, playerId: "p1", name: "甲" }, host);
  eq([j1.status, await avatarOf(g, roomId, "p1")], [200, PIC], `K3 ${g.key} 有 LINE 大頭照的人坐下 → avatar_url 寫入`);
  const noPic = await user(null);
  const j2 = await call(g.join, { code, playerId: "p2", name: "乙" }, noPic);
  eq([j2.status, await avatarOf(g, roomId, "p2")], [200, null], `K3 ${g.key} 沒大頭照 → avatar_url null`);
  const badPic = await user("http://not-https/x.png");
  const j3 = await call(g.join, { code, playerId: "p3", name: "丙" }, badPic);
  eq([j3.status, await avatarOf(g, roomId, "p3")], [200, null], `K3 ${g.key} 大頭照不是 https → avatar_url null`);
  tokens[noPic].pictureUrl = `${PIC}-new`;
  const j2b = await call(g.join, { code, playerId: "p2", name: "乙" }, noPic);
  eq([j2b.status, j2b.body.rejoined, await avatarOf(g, roomId, "p2")], [200, true, `${PIC}-new`], `K3 ${g.key} 重新坐下 → avatar_url 更新`);
  if (g.players) {
    // 寫頭像失敗 → 照常坐下（新座位、重新坐下都一樣）
    await breakColumn(g.players, "avatar_url", true);
    const e0 = errs.length;
    const late = await user(PIC);
    const j4 = await call(g.join, { code, playerId: "p4", name: "丁" }, late);
    const j1b = await call(g.join, { code, playerId: "p1", name: "甲" }, host);
    await breakColumn(g.players, "avatar_url", false);
    const seated = (await db.query<{ c: number }>(`select count(*)::int c from ${g.players} where room_id = $1 and player_id = 'p4'`, [roomId])).rows[0].c;
    eq([j4.status, typeof j4.body.seat, seated, await avatarOf(g, roomId, "p4"), j1b.status, j1b.body.rejoined, errs.slice(e0).filter((x) => x.includes("寫頭像失敗")).length],
      [200, "number", 1, null, 200, true, 2], `K3 ${g.key} 寫頭像失敗：照常坐下（新座位、重新坐下都 200）、頭像留空、有記錯誤`);
  }
}

// 麻將遊客房：帶 true 也存 false；遊客坐下 avatar_url null
{
  const g = GAMES[0];
  const guest = await user(PIC, true);
  const r = await call(g.create, { hostId: "g1", ...g.settings, isPublic: true }, guest);
  eq([r.status, await isPublicOf(g, r.body.roomId)], [200, false], "K2 mahjong 遊客房帶 isPublic=true → 存 false");
  const r2 = await call(g.create, { hostId: "g2", ...g.settings }, guest);
  eq([r2.status, await isPublicOf(g, r2.body.roomId)], [200, false], "K2 mahjong 遊客房沒帶 isPublic → 存 false");
  const j = await call(g.join, { code: r.body.code as string, playerId: "g1", name: "遊客" }, guest);
  eq([j.status, await avatarOf(g, r.body.roomId, "g1")], [200, null], "K3 mahjong 遊客坐下 → avatar_url null");
}

console.error = origErr;
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
