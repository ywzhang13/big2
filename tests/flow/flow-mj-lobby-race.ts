// 麻將等人階段的固定順序交錯（老柯 2026-12-03，審伯房主踢人必修①）：規則和情境見 tests/support/lobby-race.ts，三款跑同一份。
// 麻將路由和 lib/mahjong/db.ts 都是真程式碼，打進記憶體 PostgreSQL 跑真 migration（回放、特效、房卡等其他資料照舊用替身）。
// 待確認①＝T9：踢人先刪座位、後寫被踢名單，被踢的人能不能趁空檔坐回來。換回 61d96e6 會變紅。
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import type { Res, Room } from "../support/lobby-race";

if (process.env.TEST_MJ_REAL_DB !== "1") { // 麻將 db 要走真程式碼，自己重開一個行程
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_MJ_REAL_DB: "1", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { PGlite } = await import("@electric-sql/pglite");
const { readFileSync } = await import("node:fs");
const { installPostgrest } = await import("../support/thirteen-postgrest");
const { SUPABASE_SETUP } = await import("../support/pg-mj");
const { runLobbyRace } = await import("../support/lobby-race");
const { tokens } = await import("../support/stub-auth");
const { addUser } = await import("../support/stub-roomcard-store");
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = new PGlite();
await db.exec(SUPABASE_SETUP);
for (const f of ["schema.sql", "mahjong-schema.sql", "migrations/20261016_match_records.sql", "migrations/20261017_mahjong_login.sql", "migrations/20261019_mahjong_rls_enforce.sql",
  "migrations/20261120_mj_lobby_rename.sql", "migrations/20261203_mj_lobby_seats.sql"]) await db.exec(readFileSync(path.join(SUPA, f), "utf8"));
const BASE = "http://mj-race.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
installPostgrest(db, BASE);
const { POST: create } = await import("../../app/api/mahjong/create/route");
const { POST: join } = await import("../../app/api/mahjong/join/route");
const { POST: leave } = await import("../../app/api/mahjong/leave/route");
const { POST: kick } = await import("../../app/api/mahjong/kick/route");
const { POST: start } = await import("../../app/api/mahjong/start/route");
const { POST: confirm } = await import("../../app/api/mahjong/start-confirm/route");

const P = ["a", "b", "c", "d", "e", "w", "x", "y", "z"];
const U = Object.fromEntries(P.map((k, i) => [k, `00000000-0000-4000-8000-0000000003${(0xa1 + i).toString(16)}`]));
for (const k of P) {
  tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false };
  await addUser(U[k], `玩家${k}`);
  await db.query(`insert into auth.users (id) values ($1)`, [U[k]]);
}
const post = async (fn: (r: Request) => Promise<Response>, body: object, as: string): Promise<Res> => {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const results = await runLobbyRace({
  create: async (h) => (await post(create, { hostId: h, totalRounds: 1, basePoints: 100, fanPoints: 20 }, h)).body as Room,
  join: (r, p) => post(join, { code: r.code, playerId: p, name: `玩家${p}` }, p),
  leave: (r, p) => post(leave, { roomId: r.roomId }, p),
  kick: (r, by, t) => post(kick, { roomId: r.roomId, targetPlayerId: t }, by),
  begin: (r, p) => post(start, { roomId: r.roomId, playerId: p }, p),
  agree: (r, p, confirmId) => post(confirm, { roomId: r.roomId, playerId: p, confirmId }, p),
  snap: async (id) => {
    const room = (await db.query<{ status: string; host_id: string; gs: any }>(`select status, host_id, game_state gs from mj_rooms where id = $1`, [id])).rows[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!room) return null;
    const seats = (await db.query<{ player_id: string }>(`select player_id from mj_players where room_id = $1 order by seat`, [id])).rows.map((x) => x.player_id);
    return { status: room.status, host: room.host_id, seats, confirm: room.gs?.startConfirm ?? null,
      kicked: P.filter((p) => (room.gs?.kickedUserIds ?? []).includes(U[p])), game: room.status === "waiting" ? null : room.gs.players.map((p: { id: string }) => p.id) };
  },
}, BASE);
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
