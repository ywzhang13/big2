// 大老二等人階段的固定順序交錯（老柯 2026-12-03，審伯房主踢人必修）：規則和情境見 tests/support/lobby-race.ts，三款跑同一份。
// 大老二路由和 lib/big2/*Store.ts 都是真程式碼，打進記憶體 PostgreSQL 跑真 migration。
// 審伯重現的情況＝T1／T2：離開、踢人「先改房間、再刪座位」，兩步之間開得了局，接著座位被刪、留下三人牌局。換回 61d96e6 會變紅。
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import type { Res, Room } from "../support/lobby-race";

if (process.env.TEST_BIG2_REAL_DB !== "1") { // 大老二 store 要走真程式碼，自己重開一個行程（同 flow-big2-full-game）
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { PGlite } = await import("@electric-sql/pglite");
const { readFileSync } = await import("node:fs");
const { installPostgrest } = await import("../support/thirteen-postgrest");
const { SUPABASE_SETUP } = await import("../support/pg-mj");
const { runLobbyRace } = await import("../support/lobby-race");
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = new PGlite();
await db.exec(SUPABASE_SETUP);
for (const f of ["schema.sql", "mahjong-schema.sql", "migrations/20261016_match_records.sql", "migrations/20261017_mahjong_login.sql", "migrations/20261019_mahjong_rls_enforce.sql",
  "migrations/20261120_big2_start_confirm.sql", "migrations/20261127_big2_rls_enforce.sql", "migrations/20261202_big2_room_kick.sql", "migrations/20261213_big2_deal.sql"]) await db.exec(readFileSync(path.join(SUPA, f), "utf8"));
const BASE = "http://big2-race.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
installPostgrest(db, BASE, { anonKey: "test-anon-key" });
const { POST: create } = await import("../../app/api/game/create/route");
const { POST: join } = await import("../../app/api/game/join/route");
const { POST: leave } = await import("../../app/api/game/leave/route");
const { POST: kick } = await import("../../app/api/game/kick/route");
const { POST: readyCheck } = await import("../../app/api/game/ready-check/route");
const { POST: ready } = await import("../../app/api/game/ready/route");

const post = async (fn: (r: Request) => Promise<Response>, body: object): Promise<Res> => {
  const r = await fn(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const keys: Record<string, string> = {}; // 前端 localStorage 裡的入座憑證
const results = await runLobbyRace({
  create: async (h) => (await post(create, { hostId: h })).body as Room,
  join: async (r, p) => {
    const x = await post(join, { code: r.code, playerId: p, name: `N${p}` });
    if (x.body.seatKey) keys[r.roomId + p] = x.body.seatKey;
    return x;
  },
  leave: (r, p) => post(leave, { roomId: r.roomId, playerId: p, seatKey: keys[r.roomId + p] }),
  kick: (r, by, t) => post(kick, { roomId: r.roomId, playerId: by, seatKey: keys[r.roomId + by], targetPlayerId: t }),
  begin: (r, p) => post(readyCheck, { roomId: r.roomId, playerId: p, seatKey: keys[r.roomId + p], proto: 2 }),
  agree: (r, p, confirmId) => post(ready, { roomId: r.roomId, playerId: p, confirmId, proto: 2 }),
  snap: async (id) => {
    const room = (await db.query<{ status: string; host_id: string; start_confirm: { id: string; seatIds: string[]; readyIds: string[] } | null; kicked_ids: string[] }>(
      `select status, host_id, start_confirm, kicked_ids from big2_rooms where id = $1`, [id])).rows[0];
    if (!room) return null;
    const ps = (await db.query<{ player_id: string; hand: string[] }>(`select player_id, hand from big2_players where room_id = $1 order by seat`, [id])).rows;
    const full = new Set(ps.flatMap((p) => p.hand)).size === 52; // 四家合起來剛好一副牌
    return { status: room.status, host: room.host_id, seats: ps.map((p) => p.player_id), confirm: room.start_confirm, kicked: room.kicked_ids,
      game: room.status === "playing" ? (full ? ps.filter((p) => p.hand.length === 13).map((p) => p.player_id) : []) : null };
  },
}, BASE);
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
