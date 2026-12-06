// 麻將、十三支 Realtime 通行票（Supabase 方案 B 卡 K2b，2026-12-07）：POST /api/realtime/ticket
//   M1 麻將玩家：本人 200，topics＝[公開頻道, 自己的座位頻道]，座位頻道跟 state 回的 myChannel 一樣（開局後）、跟 join 用的名稱函式一樣（等人時）；效期 600 秒
//   M2 麻將：別人的座位 403、不在這房 403、沒登入 401、遊客玩家照樣 200
//   M3 麻將觀戰者：被同意 → 200，topics＝[公開頻道, 自己的觀戰頻道]，觀戰頻道跟聊天紀錄回的一樣；效期 180 秒
//      沒被同意 403、同意的是別位玩家 403、收回同意後 403、遊客 403、沒登入 401
//   T1 十三支玩家：等人時、開局後都是 200，座位頻道跟 join 回的 channel 一樣；別人的座位 403；遊客玩家照樣 200
//   T2 十三支觀戰者：被同意 → 200，頻道跟觀戰畫面 API 回的 channels 一樣；收回後 403；沒被同意 403
//   R1 回應只有 token、topics、expiresAt；票的 rt_topics＝topics、sub 是自己的帳號、密鑰驗得過；不含別人的座位頻道
//   R2 roomId 不是 uuid、缺 playerId／target → 400；房間不在 → 404
import { createHmac } from "node:crypto";
import { POST as ticket } from "../../app/api/realtime/ticket/route";
import { GET as mjState } from "../../app/api/mahjong/state/route";
import { GET as mjHistory } from "../../app/api/mahjong/chat/history/route";
import { POST as thCreate } from "../../app/api/thirteen/create/route";
import { POST as thJoin } from "../../app/api/thirteen/join/route";
import { POST as thStart } from "../support/thirteen-start-all";
import { GET as thView } from "../../app/api/thirteen/spectate/view/route";
import { rooms } from "../support/stub-db";
import { tokens } from "../support/stub-auth";
import { requestSpectate, respondSpectate, revokeSpectate } from "../support/stub-spectate-store";
import { setupThirteenDb } from "../support/thirteen-pg";
import { clock as thClock } from "../../lib/thirteen/flow";
import { privateChannelName, spectatorChannelName } from "../../lib/mahjong/access";
import type { MahjongGameState, Meld } from "../../lib/mahjong/gameState";
import type { Tile, TileSuit } from "../../lib/mahjong/tiles";

const SECRET = "flow-test-jwt-secret-mj-th-0123456789";
process.env.SUPABASE_JWT_SECRET = SECRET;
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const eq = (a: unknown, e: unknown, m: string) => {
  const c = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${c ? "✅" : "❌"} ${m}${c ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
};
const auth = (tok?: string): Record<string, string> => (tok ? { authorization: `Bearer ${tok}` } : {});
type Res = { status: number; body: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(fn: (r: Request) => Promise<Response>, url: string, init: { body?: unknown; tok?: string } = {}): Promise<Res> {
  const r = await fn(new Request(`http://x${url}`, init.body === undefined ? { headers: auth(init.tok) }
    : { method: "POST", headers: { "content-type": "application/json", ...auth(init.tok) }, body: JSON.stringify(init.body) }));
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const ask = (body: unknown, tok?: string) => call(ticket, "/api/realtime/ticket", { body, tok });
const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());
const verify = (t: string) => { const [h, p, s] = t.split("."); return createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") === s; };
/** 票的共同檢查：回應三個欄位、rt_topics＝topics、sub、效期、密鑰 */
function checkTicket(r: Res, topics: string[], sub: string, ttl: number, label: string) {
  eq(r.status, 200, `${label} → 200`);
  if (r.status !== 200) return;
  const c = claims(r.body.token);
  eq(r.body.topics, topics, `${label} topics 對`);
  eq([Object.keys(r.body).sort(), c.rt_topics, c.sub, c.role, c.exp - c.iat, r.body.expiresAt === c.exp * 1000, verify(r.body.token)],
    [["expiresAt", "token", "topics"], topics, sub, "authenticated", ttl, true, true], `${label} 票的 rt_topics、sub、效期 ${ttl} 秒、密鑰都對，回應只有三個欄位`);
}

// ─── 麻將 ───
const SPEC = "uid-spec-aaaa", SPEC2 = "uid-spec-bbbb", GUEST_SPEC = "uid-guest-cccc";
tokens.spec = { id: SPEC, displayName: "觀戰甲", pictureUrl: null, isGuest: false };
tokens.spec2 = { id: SPEC2, displayName: "觀戰乙", pictureUrl: null, isGuest: false };
tokens.gspec = { id: GUEST_SPEC, displayName: null, pictureUrl: null, isGuest: true };
tokens.gp1 = { id: "u:p1", displayName: null, pictureUrl: null, isGuest: true }; // 遊客玩家：坐在 p1（stub-db 幫座位綁的帳號是 u:p1）
tokens.outsider = { id: "uid-outsider", displayName: null, pictureUrl: null, isGuest: false };

const MJ = "11111111-1111-4111-8111-111111111111", MJW = "22222222-2222-4222-8222-222222222222", NOROOM = "99999999-9999-4999-8999-999999999999";
let nextId = 1000;
const tile = (k: string): Tile => ({ id: nextId++, suit: k[0] as TileSuit, rank: parseInt(k.slice(1), 10), display: k });
const tiles = (s: string) => s.split(" ").filter(Boolean).map(tile);
{
  const HANDS = ["m1 m2 m3 m4 m5 m6 m7 m8 p1 p2 p3 p4 p5 p6 p7 p8", "s1 s1 s2 s3 s4 s5 s6 s7 s8 s9 z1 z1 z2", "p9 p9 p9 z2 z2 z3 z3 z3 z4 z4 z4 z5 z5", "s9 s9 s9 z7 z7 z7 m1 m1 m1 p1 p1 p1 s2"];
  const s = {
    roomCode: "1234", status: "playing",
    players: [0, 1, 2, 3].map((seat) => ({ id: "p" + seat, name: "P" + seat, seat, hand: tiles(HANDS[seat]), revealed: [] as Meld[], flowers: [] as Tile[], discards: [], isDealer: seat === 0 })),
    wall: tiles(Array(40).fill("p5").join(" ")), currentTurn: 0, lastDiscard: null, dealerSeat: 0, doorSeat: 0,
    prevalentWind: 1, turnCount: 8, hasDrawn: true, isFirstRound: false, isAfterKong: false, stateVersion: 2,
    roomSettings: { totalRounds: 1, basePoints: 100, fanPoints: 20 },
    roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: 0, initialDealerSeat: 0 }, playerScores: [0, 0, 0, 0],
  } as unknown as MahjongGameState;
  rooms[MJ] = { id: MJ, code: "1234", game_state: s, status: "playing" };
  rooms[MJW] = { id: MJW, code: "5678", game_state: { roomSettings: {} } as unknown as MahjongGameState, status: "waiting" };
}

// M1
{
  const st = await call(mjState, `/api/mahjong/state?roomId=${MJ}&playerId=p0`, { tok: "as:p0" });
  const myChannel = st.body?.gameState?.myChannel as string;
  ok(typeof myChannel === "string" && myChannel.startsWith("mj-1234-p-"), "準備：麻將 state 回本人座位頻道");
  checkTicket(await ask({ game: "mahjong", roomId: MJ, playerId: "p0" }, "as:p0"), ["mj-1234", myChannel], "u:p0", 600, "M1 麻將玩家（開局後）");
  checkTicket(await ask({ game: "mahjong", roomId: MJW, playerId: "p2" }, "as:p2"), ["mj-5678", privateChannelName("5678", "p2")], "u:p2", 600,
    "M1 麻將玩家（等人時，座位頻道跟 join 同一支名稱函式）");
}
// M2
{
  eq((await ask({ game: "mahjong", roomId: MJ, playerId: "p1" }, "as:p0")).status, 403, "M2 麻將：拿別人的座位 → 403");
  eq((await ask({ game: "mahjong", roomId: MJ, playerId: "p0" }, "outsider")).status, 403, "M2 麻將：不在這房的人 → 403");
  eq((await ask({ game: "mahjong", roomId: MJ, playerId: "p0" })).status, 401, "M2 麻將：沒登入 → 401");
  checkTicket(await ask({ game: "mahjong", roomId: MJ, playerId: "p1" }, "gp1"), ["mj-1234", privateChannelName("1234", "p1")], "u:p1", 600, "M2 麻將：遊客玩家");
}
// M3
{
  const r = await requestSpectate(MJ, SPEC, "p0", "觀戰甲", null);
  if (!r.ok) throw new Error("申請觀戰失敗");
  await respondSpectate(MJ, "p0", r.requestId, true);
  const hist = await call(mjHistory, `/api/mahjong/chat/history?roomId=${MJ}`, { tok: "spec" });
  eq(hist.body?.spectatorChannel, spectatorChannelName("1234", MJ, SPEC), "準備：聊天紀錄回觀戰者自己的觀戰頻道");
  checkTicket(await ask({ game: "mahjong", roomId: MJ, as: "spectator", target: "p0" }, "spec"), ["mj-1234", hist.body?.spectatorChannel], SPEC, 180, "M3 麻將：被同意的觀戰者");
  eq((await ask({ game: "mahjong", roomId: MJ, as: "spectator", target: "p1" }, "spec")).status, 403, "M3 麻將：同意的是 p0，要看 p1 → 403");
  eq((await ask({ game: "mahjong", roomId: MJ, as: "spectator", target: "p0" }, "spec2")).status, 403, "M3 麻將：沒被同意的觀戰者 → 403");
  eq((await ask({ game: "mahjong", roomId: MJ, as: "spectator", target: "p0" }, "gspec")).status, 403, "M3 麻將：遊客觀戰 → 403");
  eq((await ask({ game: "mahjong", roomId: MJ, as: "spectator", target: "p0" })).status, 401, "M3 麻將：觀戰沒登入 → 401");
  await revokeSpectate(MJ, "p0", r.requestId);
  const after = await ask({ game: "mahjong", roomId: MJ, as: "spectator", target: "p0" }, "spec");
  eq([after.status, after.body && "token" in after.body], [403, false], "M3 麻將：收回同意後再要票 → 403、沒有票");
}

// ─── 十三支 ───
await setupThirteenDb();
thClock.now = () => Date.parse("2026-12-07T12:00:00Z");
const PIDS = ["p0", "p1", "p2", "p3"];
const uid = (i: number) => `00000000-0000-4000-8000-0000000000a${i}`;
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = { id: uid(i), displayName: `玩家${i}`, pictureUrl: null, isGuest: false }; });
tokens["tk-g"] = { id: "00000000-0000-4000-8000-0000000000b9", displayName: null, pictureUrl: null, isGuest: true };
const TW = "00000000-0000-4000-8000-0000000000c1", TW2 = "00000000-0000-4000-8000-0000000000c2";
tokens["tk-w"] = { id: TW, displayName: "觀戰丙", pictureUrl: null, isGuest: false };
tokens["tk-w2"] = { id: TW2, displayName: "觀戰丁", pictureUrl: null, isGuest: false };

const created = await call(thCreate, "/", { body: { hostId: "p0", arrangeSec: 120, totalHands: 8 }, tok: "tk-p0" });
const TH = created.body.roomId as string, TCODE = created.body.code as string;
const chans: Record<string, string> = {};
for (const p of PIDS) chans[p] = (await call(thJoin, "/", { body: { code: TCODE, playerId: p, name: p }, tok: `tk-${p}` })).body.channel;
ok(PIDS.every((p) => chans[p]?.startsWith(`th-${TCODE}-p-`)), "準備：十三支四家入座，join 回座位頻道");

// T1
{
  checkTicket(await ask({ game: "thirteen", roomId: TH, playerId: "p1" }, "tk-p1"), [`th-${TCODE}`, chans.p1], uid(1), 600, "T1 十三支玩家（等人時，跟 join 的 channel 一樣）");
  eq((await ask({ game: "thirteen", roomId: TH, playerId: "p2" }, "tk-p1")).status, 403, "T1 十三支：拿別人的座位 → 403");
  eq((await ask({ game: "thirteen", roomId: TH, playerId: "p1" })).status, 401, "T1 十三支：沒登入 → 401");
  const st = await call(thStart, "/", { body: { roomId: TH, playerId: "p0" }, tok: "tk-p0" });
  eq(st.status, 200, "準備：十三支開局");
  const rejoin = await call(thJoin, "/", { body: { code: TCODE, playerId: "p3", name: "p3" }, tok: "tk-p3" });
  checkTicket(await ask({ game: "thirteen", roomId: TH, playerId: "p3" }, "tk-p3"), [`th-${TCODE}`, rejoin.body.channel], uid(3), 600, "T1 十三支玩家（開局後，跟重新加入回的 channel 一樣）");
  eq(rejoin.body.channel, chans.p3, "T1 開局前後座位頻道沒變");
  eq((await ask({ game: "thirteen", roomId: TH, playerId: "p3" }, "tk-p0")).status, 403, "T1 十三支：開局後拿別人的座位 → 403");

  // 遊客玩家：另開一房讓遊客入座
  const g = await call(thCreate, "/", { body: { hostId: "p0", arrangeSec: 120, totalHands: 8 }, tok: "tk-p0" });
  await call(thJoin, "/", { body: { code: g.body.code, playerId: "p0", name: "p0" }, tok: "tk-p0" });
  const gj = await call(thJoin, "/", { body: { code: g.body.code, playerId: "gx", name: "遊客" }, tok: "tk-g" });
  eq(gj.status, 200, "準備：遊客入座十三支");
  checkTicket(await ask({ game: "thirteen", roomId: g.body.roomId, playerId: "gx" }, "tk-g"), [`th-${g.body.code}`, gj.body.channel], tokens["tk-g"].id, 600, "T1 十三支：遊客玩家");
}
// T2
{
  const r = await requestSpectate(TH, TW, "p2", "觀戰丙", null);
  if (!r.ok) throw new Error("申請觀戰失敗");
  await respondSpectate(TH, "p2", r.requestId, true);
  const v = await call(thView, `/?roomId=${TH}&target=p2`, { tok: "tk-w" });
  eq(v.status, 200, "準備：觀戰畫面 API 讀得到");
  checkTicket(await ask({ game: "thirteen", roomId: TH, as: "spectator", target: "p2" }, "tk-w"), [v.body.channels.public, v.body.channels.spectator], TW, 180,
    "T2 十三支：被同意的觀戰者（頻道跟觀戰畫面 API 回的一樣）");
  eq((await ask({ game: "thirteen", roomId: TH, as: "spectator", target: "p2" }, "tk-w2")).status, 403, "T2 十三支：沒被同意的觀戰者 → 403");
  await revokeSpectate(TH, "p2", r.requestId);
  eq((await ask({ game: "thirteen", roomId: TH, as: "spectator", target: "p2" }, "tk-w")).status, 403, "T2 十三支：收回同意後再要票 → 403");
}

// R1：不含別人的座位頻道
{
  const r = await ask({ game: "thirteen", roomId: TH, playerId: "p0" }, "tk-p0");
  const others = [chans.p1, chans.p2, chans.p3];
  eq(others.filter((c) => JSON.stringify(r.body).includes(c) || JSON.stringify(claims(r.body.token)).includes(c)), [], "R1 票和回應都不含別人的座位頻道");
  const m = await ask({ game: "mahjong", roomId: MJ, playerId: "p0" }, "as:p0");
  eq(["p1", "p2", "p3"].map((p) => privateChannelName("1234", p)).filter((c) => JSON.stringify(claims(m.body.token)).includes(c)), [], "R1 麻將票不含別人的座位頻道");
}
// R2
{
  eq((await ask({ game: "mahjong", roomId: "R", playerId: "p0" }, "as:p0")).status, 400, "R2 roomId 不是 uuid → 400");
  eq((await ask({ game: "thirteen", roomId: TH }, "tk-p0")).status, 400, "R2 玩家缺 playerId → 400");
  eq((await ask({ game: "thirteen", roomId: TH, as: "spectator" }, "tk-w")).status, 400, "R2 觀戰缺 target → 400");
  eq((await ask({ game: "mahjong", roomId: NOROOM, playerId: "p0" }, "as:p0")).status, 404, "R2 麻將房間不在 → 404");
  eq((await ask({ game: "thirteen", roomId: NOROOM, playerId: "p0" }, "tk-p0")).status, 404, "R2 十三支房間不在 → 404");
}

console.log(results.join("\n"));
