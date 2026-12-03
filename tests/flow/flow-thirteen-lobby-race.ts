// 十三支等人階段的固定順序交錯（老柯 2026-12-03，審伯房主踢人必修③）：規則和情境見 tests/support/lobby-race.ts，三款跑同一份。
// 真路由＋記憶體 PostgreSQL 跑真 migration。十三支原本就在資料庫函式裡鎖房間一次做完（th_lobby_join／leave／kick），這支是證明它沒有同類空檔。
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { addUser } from "../support/stub-roomcard-store";
import { runLobbyRace, type Res, type Room } from "../support/lobby-race";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as leaveRoute } from "../../app/api/thirteen/leave/route";
import { POST as kickRoute } from "../../app/api/thirteen/kick/route";
import { POST as startRoute } from "../../app/api/thirteen/start/route";
import { POST as confirmRoute } from "../../app/api/thirteen/start-confirm/route";

const db = await setupThirteenDb();
const P = ["a", "b", "c", "d", "e", "w", "x", "y", "z"];
const U = Object.fromEntries(P.map((k, i) => [k, `00000000-0000-4000-8000-0000000002${(0xa1 + i).toString(16)}`]));
for (const k of P) { tokens[`tk-${k}`] = { id: U[k], displayName: k, pictureUrl: null, isGuest: false }; await addUser(U[k], `玩家${k}`); }
const post = async (fn: (r: Request) => Promise<Response>, body: object, as: string): Promise<Res> => {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer tk-${as}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const results = await runLobbyRace({
  create: async (h) => (await post(createRoute, { hostId: h, arrangeSec: 30, totalHands: 8 }, h)).body as Room,
  join: (r, p) => post(joinRoute, { code: r.code, playerId: p, name: `玩家${p}` }, p),
  leave: (r, p) => post(leaveRoute, { roomId: r.roomId }, p),
  kick: (r, by, t) => post(kickRoute, { roomId: r.roomId, targetPlayerId: t }, by),
  begin: (r, p) => post(startRoute, { roomId: r.roomId, playerId: p }, p),
  agree: (r, p, confirmId) => post(confirmRoute, { roomId: r.roomId, playerId: p, confirmId }, p),
  snap: async (id) => {
    const room = (await db.query<{ status: string; host_id: string; gs: any }>(`select status, host_id, game_state gs from th_rooms where id = $1`, [id])).rows[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!room) return null;
    const seats = (await db.query<{ player_id: string }>(`select player_id from th_players where room_id = $1 order by seat`, [id])).rows.map((x) => x.player_id);
    return { status: room.status, host: room.host_id, seats, confirm: room.gs?.startConfirm ?? null,
      kicked: P.filter((p) => (room.gs?.kickedUserIds ?? []).includes(U[p])), game: room.status === "waiting" ? null : room.gs.players.filter((p: { hand: unknown[] }) => p.hand.length >= 13).map((p: { id: string }) => p.id) };
  },
}, "http://thirteen-flow.test");
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
