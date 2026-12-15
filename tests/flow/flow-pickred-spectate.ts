// 撿紅點觀戰六支 API（決策 167，阿妍規劃 B1；老柯 2026-12-15）。撿紅點路由、db 走真程式碼＋記憶體 PostgreSQL，觀戰表跑真的 SQL 函式。
// 老闆定案：觀戰者即時看同意者的手牌；同一人可以看同一桌兩家以上（每家各自同意）；切到的牌、重洗原因不給。
//   S1 擋人：沒登入、沒同意、申請中、被拒絕、被收回、遊客（就算表裡有同意）、同桌，七種人都拿不到任何一張牌
//   S2 同意看甲的人看不到乙；甲、乙都同意後兩家都能看、各自只有那一家的牌；收回甲之後乙照樣能看
//   S3 一路打完一局（每一步都讀觀戰畫面）：觀戰畫面和公開頻道、觀戰頻道、觀戰 API 的全部廣播原文，
//      找不到另外三家的牌、牌堆、切到的牌，也沒有帳號編號、重洗原因、解散投票
//   S4 申請流程和事件：只通知被申請者（座位頻道 pr_spectate_request）、人數走公開頻道 pr_spectators；錯誤碼同十三支
//   S5 還沒開局 409、整場打完 410／關房後 404
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { addUser } from "../support/stub-roomcard-store";
import { clock as spClock, db as spDb } from "../support/stub-spectate-store";
import { pickredPromo } from "../../lib/roomCard/rules";
import { seeded } from "../support/pickred-sim";
import { POST as createRoute } from "../../app/api/pickred/create/route";
import { POST as joinRoute } from "../../app/api/pickred/join/route";
import { POST as startRoute } from "../../app/api/pickred/start/route";
import { POST as confirmRoute } from "../../app/api/pickred/start-confirm/route";
import { POST as cutRoute } from "../../app/api/pickred/cut/route";
import { POST as redealRoute } from "../../app/api/pickred/redeal/route";
import { POST as playRoute } from "../../app/api/pickred/play/route";
import { POST as chooseRoute } from "../../app/api/pickred/choose/route";
import { POST as nextRoute } from "../../app/api/pickred/next-game/route";
import { POST as leaveReqRoute } from "../../app/api/pickred/leave-request/route";
import { POST as leaveVoteRoute } from "../../app/api/pickred/leave-vote/route";
import { GET as roomRoute } from "../../app/api/pickred/spectate/room/route";
import { POST as requestRoute } from "../../app/api/pickred/spectate/request/route";
import { GET as manageRoute } from "../../app/api/pickred/spectate/manage/route";
import { POST as respondRoute } from "../../app/api/pickred/spectate/respond/route";
import { POST as revokeRoute } from "../../app/api/pickred/spectate/revoke/route";
import { GET as viewRoute } from "../../app/api/pickred/spectate/view/route";
import { privateChannel, publicChannel } from "../../lib/pickred/server";
import { clock } from "../../lib/pickred/startConfirm";
import { spectatorChannelName } from "../../lib/mahjong/access";
import type { PickredGameState } from "../../lib/pickred/db";
import type { Card } from "../../lib/pickred/cards";
import type { Seat } from "../../lib/pickred/score";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
pickredPromo.free = true;
let NOW = Date.parse("2026-12-15T04:00:00Z");
clock.now = () => NOW;
const KEYS = ["a", "b", "c", "d", "watch", "w2", "guest"];
const U = Object.fromEntries(KEYS.map((k, i) => [k, `00000000-0000-4000-8000-0000000001${(0xa0 + i).toString(16)}`]));
for (const k of KEYS) { tokens[`tk-${k}`] = { id: U[k], displayName: `名${k}`, pictureUrl: null, isGuest: k === "guest" }; await addUser(U[k], k); }
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Fn = (r: Request) => Promise<Response>;
const auth = (as: string | null): Record<string, string> => (as ? { authorization: `Bearer tk-${as}` } : {});
const post = async (fn: Fn, body: object, as: string | null): Promise<Res> => {
  const r = await fn(new Request("http://x", { method: "POST", headers: auth(as), body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const get = async (fn: Fn, q: Record<string, string>, as: string | null): Promise<Res> => {
  const r = await fn(new Request(`http://x/?${new URLSearchParams(q)}`, { headers: auth(as) }));
  return { status: r.status, body: await r.json() };
};
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);
const gs = async (id: string) => (await db.query<{ g: PickredGameState }>(`select game_state g from pr_rooms where id = $1`, [id])).rows[0]?.g;
/** 牌 id（走物件，不用字串比對） */
function ids(x: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(x)) for (const v of x) ids(v, out);
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.id === "string" && typeof o.suit === "string" && typeof o.rank === "number") out.add(o.id);
    for (const v of Object.values(o)) ids(v, out);
  }
  return out;
}
const later = () => { spClock.now += 31_000; };
const rng = seeded(1215);

/** 四人開房、開場（a 房主） */
async function openRoom(start = true) {
  const c = (await post(createRoute, { hostId: "pa", rounds: 1, baseScore: 1 }, "a")).body as { roomId: string; code: string };
  for (const k of ["a", "b", "c", "d"]) await post(joinRoute, { code: c.code, playerId: `p${k}`, name: k }, k);
  if (start) {
    await post(startRoute, { roomId: c.roomId, playerId: "pa" }, "a");
    const cid = (await gs(c.roomId))!.startConfirm?.id;
    for (const k of ["b", "c", "d"]) await post(confirmRoute, { roomId: c.roomId, playerId: `p${k}`, confirmId: cid }, k);
  }
  return c;
}
const seatOf = async (R: string, pid: string) => (await gs(R))!.players.find((p) => p.id === pid)!.seat;
const keyOf = async (R: string, seat: Seat) => (await gs(R))!.players.find((p) => p.seat === seat)!.id.slice(1);
const pendingId = async (R: string, k: string) => (await get(manageRoute, { roomId: R, playerId: `p${k}` }, k)).body.pending[0]?.requestId as string;
async function grant(R: string, k: string, as: string) {
  later();
  await post(requestRoute, { roomId: R, targetPlayerId: `p${k}` }, as);
  return post(respondRoute, { roomId: R, playerId: `p${k}`, requestId: await pendingId(R, k), approve: true }, k);
}
const see = async (R: string, k: string, as: string | null) => { later(); return get(viewRoute, { roomId: R, target: `p${k}` }, as); };
/** 這一刻：看 k 的觀戰者不該拿到的牌（另外三家的手牌、牌堆、還沒翻的切到的牌、整副牌） */
async function secrets(R: string, k: string): Promise<Set<string>> {
  const h = (await gs(R))!.hand!, t = await seatOf(R, `p${k}`);
  const open = new Set([...h.sea, ...h.captured.flat()].map((c) => c.id));
  const all: Card[] = [...h.hands.filter((_, i) => i !== t).flat(), ...h.pile, ...h.deck, ...(h.cutCard && !h.cutRevealed ? [h.cutCard] : [])];
  return new Set(all.map((c) => c.id).filter((id) => !open.has(id)));
}
/** 做一步合法動作（同 flow-pickred-2b） */
async function step(R: string) {
  const h = (await gs(R))!.hand!;
  let seat: Seat, fn: Fn, body: Record<string, unknown>;
  if (h.phase === "cut") { seat = h.dealer; fn = cutRoute; body = { batchId: h.batchId, index: Math.floor(rng() * 52) }; }
  else if (h.phase === "redeal") { seat = ([0, 1, 2, 3] as Seat[]).find((p) => h.redeal!.eligible[p] && !h.redeal!.continued.includes(p))!; fn = redealRoute; body = { batchId: h.batchId, choice: rng() < 0.3 ? "redeal" : "continue" }; }
  else if (h.phase === "play") { seat = h.current; fn = playRoute; body = { cardId: h.hands[seat][Math.floor(rng() * h.hands[seat].length)].id }; }
  else { seat = h.current; fn = chooseRoute; body = { targetId: h.pending!.options[0] }; }
  const k = await keyOf(R, seat);
  const r = await post(fn, { roomId: R, playerId: `p${k}`, ...body }, k);
  if (r.status !== 200) throw new Error(`step ${r.status} ${JSON.stringify(r.body)}`);
}

// ---------- S5 還沒開局 ----------
{
  const w = await openRoom(false);
  eq([code(await post(requestRoute, { roomId: w.roomId, targetPlayerId: "pb" }, "watch")), code(await see(w.roomId, "b", "watch")), code(await get(roomRoute, { code: w.code }, "watch"))],
    Array(3).fill("409 not_started"), "S5 還沒開局：申請、看畫面、查房都 409 not_started");
  await db.query(`delete from pr_rooms where id = $1`, [w.roomId]);
}

const m = await openRoom();
const R = m.roomId;

// ---------- S4 ----------
{
  later(); sent.length = 0;
  const look = await get(roomRoute, { code: m.code }, "watch");
  const own = [await get(roomRoute, { code: m.code }, "b"), await post(requestRoute, { roomId: R, targetPlayerId: "pc" }, "b")];
  const rq = await post(requestRoute, { roomId: R, targetPlayerId: "pb" }, "watch");
  const evs = sent.splice(0);
  const notMine = await get(manageRoute, { roomId: R, playerId: "pb" }, "c");
  const id = await pendingId(R, "b");
  const yes = await post(respondRoute, { roomId: R, playerId: "pb", requestId: id, approve: true }, "b");
  const counts = sent.splice(0);
  eq([look.status, look.body.players.map((p: { playerId: string; status: string }) => `${p.playerId}:${p.status}`).sort(), own.map(code), rq.body.status, code(notMine), yes.body,
    evs.map((e) => [e.event, e.channel === privateChannel(R, m.code, "pb", U.b), "spectatorId" in e.payload]), counts.map((e) => [e.event, e.channel === publicChannel(m.code), e.payload.counts])],
    [200, ["pa:available", "pb:available", "pc:available", "pd:available"], ["403 own_table", "403 own_table"], "pending", "403 not_your_seat", { status: "approved" },
      [["pr_spectate_request", true, false]], [["pr_spectators", true, { pa: 0, pb: 1, pc: 0, pd: 0 }]]],
    "S4 查房看得到四位；同桌查房、申請都 403 own_table；申請只通知被申請者（座位頻道，不帶帳號）；別人不能看他的申請；同意後公開頻道送人數");
}

// ---------- S1、S2 ----------
{
  const peek = async (as: string | null, k = "b") => { const r = await see(R, k, as); return [code(r), ids(r.body).size]; };
  // w2：申請中 → 被拒絕
  later(); await post(requestRoute, { roomId: R, targetPlayerId: "pb" }, "w2");
  const pending = code(await see(R, "b", "w2"));
  await post(respondRoute, { roomId: R, playerId: "pb", requestId: await pendingId(R, "b"), approve: false }, "b");
  await (await spDb()).query(`insert into mj_spectate values ($1, $2, 'pb', gen_random_uuid(), 'approved', '遊客', null, now(), now())`, [R, U.guest]);
  const blocked = [["沒登入", await peek(null)], ["沒同意（看 c）", await peek("watch", "c")], ["申請中", [pending, 0]], ["被拒絕", await peek("w2")],
    ["遊客", await peek("guest")], ["同桌", await peek("c")]];
  const b1 = await see(R, "b", "watch");
  const bSeat = await seatOf(R, "pb"), cSeat = await seatOf(R, "pc");
  const h = (await gs(R))!.hand!;
  const onlyB = (r: Res, seat: Seat) => { const got = ids(r.body.hand?.hand); return got.size === h.hands[seat].length && h.hands[seat].every((c) => got.has(c.id)) && r.body.hand.me === seat; };
  await grant(R, "c", "watch");
  const c1 = await see(R, "c", "watch"), b2 = await see(R, "b", "watch");
  await post(revokeRoute, { roomId: R, playerId: "pb" }, "b");
  const b3 = await see(R, "b", "watch"), c2 = await see(R, "c", "watch");
  blocked.push(["被收回", [code(b3), 0]]);
  eq(blocked, [["沒登入", ["401 not_logged_in", 0]], ["沒同意（看 c）", ["403 not_approved", 0]], ["申請中", ["403 not_approved", 0]], ["被拒絕", ["403 not_approved", 0]],
    ["遊客", ["403 guest_not_allowed", 0]], ["同桌", ["403 not_approved", 0]], ["被收回", ["403 not_approved", 0]]], "S1 七種人都拿不到任何一張牌（遊客就算表裡有同意也一樣）");
  eq([onlyB(b1, bSeat), onlyB(c1, cSeat), onlyB(b2, bSeat), onlyB(c2, cSeat), b1.body.target, c1.body.spectatorCounts],
    [true, true, true, true, { playerId: "pb", name: "b", seat: bSeat }, { pa: 0, pb: 2, pc: 1, pd: 0 }],
    "S2 同意看 b 的人只看得到 b 的手牌；c 也同意後兩家都能切換看、各自只有那一家；收回 b 後 c 照樣能看（b 的人數含 S1 硬塞的那筆遊客同意）");
}

// ---------- S3 ----------
{
  await grant(R, "b", "watch"); await grant(R, "d", "w2");
  const bad: string[] = [];
  const spect = [spectatorChannelName(m.code, R, U.watch), spectatorChannelName(m.code, R, U.w2)];
  const visible = () => sent.filter((e) => e.channel === publicChannel(m.code) || spect.includes(e.channel ?? "") || e.event.startsWith("pr_spectat"));
  const check = async (when: string) => {
    for (const [k, as] of [["b", "watch"], ["c", "watch"], ["d", "w2"]] as const) {
      const r = await see(R, k, as);
      if (r.status !== 200) { bad.push(`${when} 看 ${k}：${code(r)}`); continue; }
      const hidden = await secrets(R, k);
      const leak = [...ids(r.body)].filter((x) => hidden.has(x));
      const text = JSON.stringify(r.body);
      if (leak.length || /leave|allBlank|fourKind|dealerFour|userId/.test(text) || Object.values(U).some((u) => text.includes(u)) || r.body.hand?.cutCard !== null)
        bad.push(`${when} 看 ${k}：外洩 ${leak.join()} ${text.slice(0, 200)}`);
    }
    const all = visible(), seen = ids(all.map((e) => e.payload)), text = JSON.stringify(all);
    for (const k of ["a", "b", "c", "d"]) { const hidden = await secrets(R, k); const t = await seatOf(R, `p${k}`); for (const c of (await gs(R))!.hand!.hands[t]) if (hidden.has(c.id) && seen.has(c.id)) bad.push(`${when} 廣播有 ${k} 的手牌 ${c.id}`); }
    if (Object.values(U).some((u) => text.includes(u))) bad.push(`${when} 廣播有帳號編號`);
  };
  let steps = 0; const phases = new Set<string>();
  sent.length = 0;
  await check("開局");
  for (; steps < 400 && (await gs(R))!.hand!.phase !== "settled"; steps++) {
    phases.add((await gs(R))!.hand!.phase);
    if (steps === 6) { NOW += 1000; await post(leaveReqRoute, { roomId: R, playerId: "pa" }, "a"); await check("解散投票中"); await post(leaveVoteRoute, { roomId: R, playerId: "pb", approve: false }, "b"); }
    await step(R);
    await check(`第 ${steps + 1} 步`);
  }
  const fin = await see(R, "b", "watch");
  eq([bad.slice(0, 5), bad.length, (await gs(R))!.hand!.phase, phases.has("cut") && phases.has("play"), fin.body.hand?.result !== null, steps > 20],
    [[], 0, "settled", true, true, true], `S3 一路打完一局（${steps} 步、經過 ${[...phases].join("／")}，每一步都讀三個觀戰畫面）：觀戰畫面和看得到的廣播原文都沒有別家的牌、牌堆、切到的牌、帳號編號、重洗原因、解散投票；結算看得到`);
  eq(ids((await see(R, "b", "watch")).body).size > 0, true, "S3 局間還能看（結算後）");
}

// ---------- S5 打完、關房 ----------
{
  for (const k of ["a", "b", "c", "d"]) await post(nextRoute, { roomId: R, playerId: `p${k}` }, k);
  // 一輪＝4 局，直接標成打完，看 410
  await db.query(`update pr_rooms set game_state = jsonb_set(game_state, '{match,finished}', 'true') where id = $1`, [R]);
  const ended = [code(await see(R, "b", "watch")), code(await post(requestRoute, { roomId: R, targetPlayerId: "pa" }, "w2"))];
  await db.query(`delete from pr_rooms where id = $1`, [R]);
  eq([ended, code(await see(R, "b", "watch")), code(await get(manageRoute, { roomId: R, playerId: "pb" }, "b"))], [["410 room_ended", "410 room_ended"], "404 room_not_found", "404 room_not_found"],
    "S5 整場打完還沒關房：410 room_ended；關房後 404");
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
