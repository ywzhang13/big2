// 大老二關房清觀戰資料（決策 167 B4；老柯 2026-12-15）。大老二路由、對局紀錄、觀戰 store 都走真程式碼＋記憶體 PostgreSQL（真 migration）。
//   Z1 解散：這房的觀戰申請和同意馬上清掉；同時在進行的大老二房、十三支和撿紅點房的觀戰資料不動；之後看畫面、換票都 404
//   Z2 整場打完：最後一局寬限內觀戰列先留著，聊天、互動照樣送到已同意觀戰者的觀戰頻道（同撿紅點、十三支）；房間不在，看畫面 410 附紀錄
//   Z3 閒置清除：這房的觀戰資料清掉
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") {
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1", TEST_SPECTATE_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { setupThirteenDb } = await import("../support/thirteen-pg");
const { asUser, uidOf, tokens } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const card = await import("../support/stub-roomcard-store");
const { sweepIdleRooms } = await import("../../lib/records/close");
const { spectatorChannelName } = await import("../../lib/account/access");
type Card = import("../../lib/big2/constants").Card;

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const db = await setupThirteenDb();
for (const f of ["20261030_mahjong_spectate", "20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_base_score", "20261213_big2_deal", "20261214_big2_rounds", "20261214_big2_vote", "20261215_big2_chat"])
  await db.exec(readFileSync(path.join(MIG, `${f}.sql`), "utf8"));
process.env.SUPABASE_JWT_SECRET = "flow-test-jwt-secret-big2-spectate-close-01";
const route = async (n: string) => (await import(`../../app/api/${n}/route`)) as Record<"POST" | "GET", (r: Request) => Promise<Response>>;
const [create, join, readyCheck, ready, play, cont, leaveReq, leaveVote, chat, ticket] = await Promise.all(
  ["game/create", "game/join", "game/ready-check", "game/ready", "game/play", "game/continue", "game/leave-request", "game/leave-vote", "game/chat", "realtime/ticket"].map(async (n) => (await route(n)).POST));
const view = (await route("game/spectate/view")).GET;

type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = async (r: Response): Promise<Res> => ({ status: r.status, body: await r.json() });
const hdr = (as: string): Record<string, string> => (as.startsWith("tok:") ? { authorization: `Bearer ${as}` } : asUser(as));
const post = (fn: (r: Request) => Promise<Response>, body: object, as: string) => fn(new Request("http://x", { method: "POST", headers: hdr(as), body: JSON.stringify(body) })).then(read);
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);
tokens["tok:watch"] = { id: uidOf("watch"), displayName: "watch", pictureUrl: null, isGuest: false };

interface T { roomId: string; code: string; ps: string[] }
let n = 0;
async function seated(): Promise<T> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}-${++n}`);
  for (const p of ps) await card.addUser(uidOf(p), p);
  const { code, roomId } = (await post(create, { hostId: ps[0], totalHands: 4 }, ps[0])).body;
  for (const p of ps) await post(join, { code, playerId: p, name: p }, p);
  const confirmId = (await post(readyCheck, { roomId, playerId: ps[0], proto: 2 }, ps[0])).body.confirm.id;
  for (const p of ps.slice(1)) await post(ready, { roomId, playerId: p, confirmId, proto: 2 }, p);
  return { roomId, code, ps };
}
/** 直接放一筆已同意的觀戰（申請流程在 flow-big2-spectate 測過） */
const approve = (roomId: string, target: string) => db.query(`insert into mj_spectate values ($1, $2, $3, gen_random_uuid(), 'approved', '觀戰員', null, now(), now())`, [roomId, uidOf("watch"), target]);
const rows = async (id: string) => Number((await db.query<{ n: number }>(`select count(*)::int n from mj_spectate where room_id = $1`, [id])).rows[0].n);
const exists = async (id: string) => (await db.query(`select 1 from big2_rooms where id = $1`, [id])).rows.length > 0;
const see = (t: T, target: string) => { const url = `http://x/api?roomId=${t.roomId}&target=${target}`; return view(Object.assign(new Request(url, { headers: hdr("tok:watch") }), { nextUrl: new URL(url) })).then(read); };
const tk = (t: T, target: string) => post(ticket, { game: "big2", roomId: t.roomId, as: "spectator", target }, "tok:watch");
/** 第 winner 家剩一張、輪到他自由出牌，出掉就結束這局 */
async function finishHand(t: T, winner: number) {
  const left: Card[][] = [["4C"], ["5C", "6C"], ["4D", "6D", "7C"]];
  let k = 0;
  for (let i = 0; i < 4; i++) { const h = i === winner ? ["3S"] : left[k++]; await db.query(`update big2_players set hand = $3, card_count = $4 where room_id = $1 and seat = $2`, [t.roomId, i, JSON.stringify(h), h.length]); }
  await db.query(`update big2_rooms set current_turn = $2, last_play = null, pass_count = 0 where id = $1`, [t.roomId, winner]);
  return post(play, { roomId: t.roomId, playerId: t.ps[winner], cards: ["3S"] }, t.ps[winner]);
}
// 別款進行中的房：只看房間在不在，直接建一列（同 flow-spectate-clean）
const openTh = (await db.query<{ id: string }>(`insert into th_rooms (code, status, host_id) values ('8001', 'playing', 'h') returning id`)).rows[0].id;
const openPr = (await db.query<{ id: string }>(`insert into pr_rooms (code, status, host_id) values ('8002', 'playing', 'h') returning id`)).rows[0].id;

// ═══ Z1 解散 ═══
const keep = await seated();
{
  const z = await seated();
  for (const r of [keep.roomId, openTh, openPr]) await approve(r, "p1");
  await approve(z.roomId, z.ps[1]); await approve(z.roomId, z.ps[2]);
  const before = [await rows(z.roomId), code(await see(z, z.ps[1])), code(await tk(z, z.ps[1]))];
  await post(leaveReq, { roomId: z.roomId, playerId: z.ps[0] }, z.ps[0]);
  let v!: Res; for (const p of z.ps.slice(1)) v = await post(leaveVote, { roomId: z.roomId, playerId: p, approve: true }, p);
  eq([before, v.body.result, await exists(z.roomId), await rows(z.roomId), await Promise.all([keep.roomId, openTh, openPr].map(rows)), code(await see(z, z.ps[1])), code(await tk(z, z.ps[1]))],
    [[2, 200, 200], "granted", false, 0, [1, 1, 1], "404 room_not_found", "404 room_not_found"],
    "Z1 解散關房：這房的觀戰申請和同意馬上清掉，看畫面、換票都 404；同時進行中的大老二房、十三支和撿紅點房的觀戰資料不動");
}

// ═══ Z2 整場打完：寬限內留著 ═══
{
  const t = await seated();
  await approve(t.roomId, t.ps[1]);
  await db.query(`update big2_rooms set hand_no = total_hands where id = $1`, [t.roomId]); // 直接當成最後一局
  const end = await finishHand(t, 0);
  sent.length = 0;
  const said = await post(chat, { roomId: t.roomId, playerId: t.ps[0], text: "打得好" }, t.ps[0]);
  const toWatch = sent.filter((e) => e.channel === spectatorChannelName(t.code, t.roomId, uidOf("watch"))).map((e) => e.event);
  const gone = await see(t, t.ps[1]);
  eq([end.status, await exists(t.roomId), await rows(t.roomId), said.status, toWatch, gone.status, !!gone.body.record, await rows(keep.roomId)],
    [200, false, 1, 200, ["mj_chat"], 410, true, 1],
    "Z2 整場打完關房：最後一局寬限內觀戰列先留著，聊天照樣送到已同意觀戰者的觀戰頻道；房間不在，看畫面 410 附紀錄；別房不動");
}

// ═══ Z3 閒置清除 ═══
{
  const idle = await seated();
  await approve(idle.roomId, idle.ps[1]);
  const now = Date.now();
  await db.query(`alter table big2_rooms disable trigger user`); await db.query(`update big2_rooms set updated_at = now() - interval '3 days' where id = $1`, [idle.roomId]); await db.query(`alter table big2_rooms enable trigger user`);
  await db.query(`alter table big2_rooms disable trigger user`); await db.query(`update big2_rooms set updated_at = now() where id = $1`, [keep.roomId]); await db.query(`alter table big2_rooms enable trigger user`);
  // 假 PostgREST 不支援 or 篩選：換成同樣意思的「很久沒更新」（同 flow-big2-social S6）
  const direct = globalThis.fetch;
  globalThis.fetch = ((i: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(i));
    if (u.searchParams.has("or")) { u.searchParams.delete("or"); u.searchParams.set("updated_at", `lt.${new Date(now - 86_400_000).toISOString()}`); }
    return direct(u, init);
  }) as typeof fetch;
  const swept = await sweepIdleRooms(now);
  globalThis.fetch = direct;
  eq([swept.big2, await exists(idle.roomId), await rows(idle.roomId), await exists(keep.roomId), await rows(keep.roomId)], [1, false, 0, true, 1], "Z3 閒置清除：這房的觀戰資料清掉；還開著的大老二房不動");
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
