// 大老二觀戰六支 API（決策 167，阿妍規劃 B3；老柯 2026-12-15）。大老二路由、store 走真程式碼＋記憶體 PostgreSQL，觀戰表跑真的 SQL 函式。
// 老闆定案（同撿紅點）：觀戰者即時看同意者的手牌；同一人可以看同一桌兩家以上（每家各自同意）。
//   V5 還沒開局（等人、開局確認中）409
//   V4 申請流程和事件：只通知被申請者（座位頻道 big2_spectate_request）、人數走公開頻道 big2_spectators；同桌 403 own_table
//   V1 擋人：沒登入、沒同意、申請中、被拒絕、被收回、遊客（就算表裡有同意）、同桌，七種人都拿不到任何一張牌
//   V2 同意看甲的人看不到乙；甲、乙都同意後兩家都能看、各自只有那一家的牌；收回甲之後乙照樣能看
//   V3 照規則一張一張打完一局，每一步讀三個觀戰畫面：逐張比對沒有另外三家手上的牌，沒有帳號編號、解散投票、開局確認、入座憑證；
//      結算時才有四家剩牌（和 /api/game/state 一樣）
//   V6 發下一局那一刻：發牌寫入前後、讀完房間（還是結束）讀手牌前剛好發牌，觀戰者都拿不到任何人的新手牌；
//      四家剩牌只在這局有贏家時才給，和 /api/game/state 同一個判斷、同一刻結果一樣
//   V7 沒綁帳號的舊座位：查房看不到、申請 400 bad_target、不能同意（403 not_your_seat）、看他 403；整桌都是舊座位也不報錯
//   V8 整場打完 410 room_ended；關房後 404
// B4（決策 167）：
//   V3 另外逐張比對觀戰者收得到的廣播（公開頻道 big2-<房號>＋觀戰頻道）：沒有任何一家還握在手上的牌（結束時 game_over 亮牌是原本的規則）、
//      沒有帳號編號、入座憑證；解散投票照決策 173 可以出現
//   V9 通行票：被同意的觀戰者拿到「公開頻道＋自己的觀戰頻道」（3 分鐘）；沒登入、沒同意、申請中、被拒、遊客、同桌換不到；收回後下一次換票就被擋
//   V10 讀狀態多一個每家觀戰人數；聊天、互動同時送已同意觀戰者的觀戰頻道，收回後下一則就不送；
//       觀戰者送聊天、互動、出牌、Pass、下一局、發起解散、投票全部被拒，也沒有送出任何廣播
//   V11 聊天紀錄：已同意的觀戰者讀得到這房的紀錄（照撿紅點 bbcf1e1），玩家讀的結果不變；沒登入 401，沒同意、被拒、被收回、申請中、遊客、別房 403；
//       同意的兩家都收回後下一次就被擋
//   關房清觀戰資料在 flow-big2-spectate-close.ts（要真的對局紀錄 store）
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") {
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}
const { setupThirteenDb } = await import("../support/thirteen-pg");
const { asUser, uidOf, tokens } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const card = await import("../support/stub-roomcard-store");
const { clock: spClock, db: spDb } = await import("../support/stub-spectate-store");
const { compareCards } = await import("../../lib/big2/card");
const { detectCombo } = await import("../../lib/big2/combo");
const { beats } = await import("../../lib/big2/compare");
const { big2SeatChannel } = await import("../../lib/big2/social");
const { spectatorChannelName } = await import("../../lib/account/access");
type Card = import("../../lib/big2/constants").Card;

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const db = await setupThirteenDb();
for (const f of ["20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_base_score", "20261213_big2_deal", "20261214_big2_rounds", "20261214_big2_vote", "20261215_big2_chat"])
  await db.exec(readFileSync(path.join(MIG, `${f}.sql`), "utf8"));

// 發牌寫入（big2_deal）前後插一個動作；beforeHands：下一次讀四家手牌之前插一個動作（只一次）。同 flow-big2-finished-hands
let probe: (() => Promise<void>) | null = null, beforeHands: (() => Promise<void>) | null = null;
const dbFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (beforeHands && /big2_players\?select=.*hand/.test(url)) { const f = beforeHands; beforeHands = null; await f(); }
  const p = url.includes("/rpc/big2_deal") ? probe : null;
  const once = async () => { if (!p) return; probe = null; try { await p(); } finally { probe = p; } };
  await once();
  const r = await dbFetch(input, init);
  await once();
  return r;
}) as typeof fetch;

process.env.SUPABASE_JWT_SECRET = "flow-test-jwt-secret-big2-spectate-0123456";
const route = async (n: string) => (await import(`../../app/api/${n}/route`)) as Record<"POST" | "GET", (r: Request) => Promise<Response>>;
const [create, join, readyCheck, ready, play, pass, cont, leaveReq, leaveVote] = await Promise.all(
  ["create", "join", "ready-check", "ready", "play", "pass", "continue", "leave-request", "leave-vote"].map(async (n) => (await route(`game/${n}`)).POST));
const stateGet = (await route("game/state")).GET;
const [chat, effect, ticket] = await Promise.all(["game/chat", "game/effect", "realtime/ticket"].map(async (n) => (await route(n)).POST));
const history = (await route("game/chat/history")).GET;
const sp = { room: (await route("game/spectate/room")).GET, request: (await route("game/spectate/request")).POST, manage: (await route("game/spectate/manage")).GET,
  respond: (await route("game/spectate/respond")).POST, revoke: (await route("game/spectate/revoke")).POST, view: (await route("game/spectate/view")).GET };

type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = async (r: Response): Promise<Res> => ({ status: r.status, body: await r.json() });
/** as＝誰登入（玩家 id 或觀戰者名字；"tok:…"＝tokens 裡的人；null＝沒登入） */
const hdr = (as: string | null): Record<string, string> => (as === null ? {} : as.startsWith("tok:") ? { authorization: `Bearer ${as}` } : asUser(as));
const post = (fn: (r: Request) => Promise<Response>, body: object, as: string | null) => fn(new Request("http://x", { method: "POST", headers: hdr(as), body: JSON.stringify(body) })).then(read);
const get = (fn: (r: Request) => Promise<Response>, q: Record<string, string>, as: string | null) => {
  const url = `http://x/api?${new URLSearchParams(q)}`;
  return fn(Object.assign(new Request(url, { headers: hdr(as) }), { nextUrl: new URL(url) })).then(read);
};
const code = (r: Res) => (r.status === 200 ? 200 : `${r.status} ${r.body.error}`);
const sortC = (h: Card[]) => [...h].sort(compareCards);
tokens["tok:guest"] = { id: uidOf("guest"), displayName: "遊客", pictureUrl: null, isGuest: true };
const WATCHERS = ["watch", "w2", "w3"];
for (const w of WATCHERS) tokens[`tok:${w}`] = { id: uidOf(w), displayName: w, pictureUrl: null, isGuest: false };
const W = (w: string) => `tok:${w}`;

interface T { roomId: string; code: string; ps: string[] }
let n = 0;
async function seated(): Promise<T> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}-${++n}`);
  for (const p of ps) await card.addUser(uidOf(p), p);
  const { code, roomId } = (await post(create, { hostId: ps[0], totalHands: 4 }, ps[0])).body;
  for (const p of ps) { const j = await post(join, { code, playerId: p, name: p }, p); if (j.status !== 200) throw new Error(JSON.stringify(j)); }
  return { roomId, code, ps };
}
async function start(t: T) {
  const confirmId = (await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], proto: 2 }, t.ps[0])).body.confirm.id;
  for (const p of t.ps.slice(1)) await post(ready, { roomId: t.roomId, playerId: p, confirmId, proto: 2 }, p);
}
const roomRow = async (id: string) => (await db.query<{ status: string; current_turn: number; last_play: { cards: Card[] } | null }>(`select status, current_turn, last_play from big2_rooms where id = $1`, [id])).rows[0];
const dbHands = async (id: string): Promise<Record<string, Card[]>> => Object.fromEntries((await db.query<{ player_id: string; hand: Card[] }>(
  `select player_id, hand from big2_players where room_id = $1 order by seat`, [id])).rows.map((r) => [r.player_id, r.hand]));
const later = () => { spClock.now += 31_000; };
const pendingId = async (t: T, p: string) => (await get(sp.manage, { roomId: t.roomId, playerId: p }, p)).body.pending[0]?.requestId as string;
async function grant(t: T, p: string, w: string) {
  later();
  await post(sp.request, { roomId: t.roomId, targetPlayerId: p }, W(w));
  return post(sp.respond, { roomId: t.roomId, playerId: p, requestId: await pendingId(t, p), approve: true }, p);
}
const see = async (t: T, p: string, as: string | null) => { later(); return get(sp.view, { roomId: t.roomId, target: p }, as); };
const state = (t: T, p: string) => get(stateGet, { roomId: t.roomId, playerId: p }, p);
/** 出現在回應裡的牌（只認字串完全是牌的值） */
function cardsIn(x: unknown, all: Set<string>, out = new Set<string>()): Set<string> {
  if (typeof x === "string") { if (all.has(x)) out.add(x); }
  else if (Array.isArray(x)) for (const v of x) cardsIn(v, all, out);
  else if (x && typeof x === "object") for (const v of Object.values(x)) cardsIn(v, all, out);
  return out;
}
/** 一步合法動作：自由出牌出最小單張，跟牌出最小能壓過的單張，壓不過就過（同 flow-big2-full-game） */
async function step(t: T): Promise<boolean> {
  const rm = await roomRow(t.roomId);
  const p = t.ps[rm.current_turn];
  const hand = sortC((await dbHands(t.roomId))[p]);
  const last = rm.last_play ? detectCombo(rm.last_play.cards) : null;
  const c = last ? hand.find((x) => { const cb = detectCombo([x]); return cb && beats(last, cb); }) : hand[0];
  const r = c ? await post(play, { roomId: t.roomId, playerId: p, cards: [c] }, p) : await post(pass, { roomId: t.roomId, playerId: p }, p);
  if (r.status !== 200) throw new Error(`step ${p} ${c} ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.gameOver === true;
}
async function playOut(t: T) { for (let i = 0; i < 400; i++) if (await step(t)) return; throw new Error("打不完"); }

// ═══ V5 還沒開局 ═══
const t = await seated();
{
  const tries = async () => [code(await post(sp.request, { roomId: t.roomId, targetPlayerId: t.ps[1] }, W("watch"))), code(await see(t, t.ps[1], W("watch"))), code(await get(sp.room, { code: t.code }, W("watch")))];
  const waiting = await tries();
  await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], proto: 2 }, t.ps[0]);
  const confirming = await tries();
  eq([waiting, confirming], [["409 not_started", "409 not_started", 200], ["409 not_started", "409 not_started", 200]], "V5 等人、開局確認中：申請、看畫面 409 not_started；查房 200（決策 283 等人中也能查房，內容見 flow-lobby-b1b2）");
  await post((await route("game/ready-cancel")).POST, { roomId: t.roomId, playerId: t.ps[0] }, t.ps[0]);
  await start(t);
}
const [A, B, C, D] = t.ps;

// ═══ V4 申請流程 ═══
{
  later(); sent.length = 0;
  const look = await get(sp.room, { code: t.code }, W("watch"));
  const own = [await get(sp.room, { code: t.code }, B), await post(sp.request, { roomId: t.roomId, targetPlayerId: C }, B)];
  const rq = await post(sp.request, { roomId: t.roomId, targetPlayerId: B }, W("watch"));
  const evs = sent.splice(0);
  const notMine = await get(sp.manage, { roomId: t.roomId, playerId: B }, C);
  const yes = await post(sp.respond, { roomId: t.roomId, playerId: B, requestId: await pendingId(t, B), approve: true }, B);
  const counts = sent.splice(0);
  eq([look.status, look.body.players.map((p: { playerId: string; status: string }) => `${p.playerId}:${p.status}`), own.map(code), rq.body.status, code(notMine), yes.body,
    evs.map((e) => [e.event, e.channel === big2SeatChannel(t.roomId, t.code, B, uidOf(B)), "spectatorId" in e.payload]),
    counts.map((e) => [e.event, e.channel === `big2-${t.code}`, e.payload.counts])],
    [200, t.ps.map((p) => `${p}:available`), ["403 own_table", "403 own_table"], "pending", "403 not_your_seat", { status: "approved" },
      [["big2_spectate_request", true, false]], [["big2_spectators", true, { [A]: 0, [B]: 1, [C]: 0, [D]: 0 }]]],
    "V4 查房看得到四位；同桌查房、申請都 403 own_table；申請只通知被申請者（他的座位頻道，不帶帳號）；別人不能看他的申請；同意後公開頻道送人數");
}

// ═══ V1、V2 ═══
{
  const nCards = (r: Res) => (r.body.targetHand?.length ?? 0) + Object.keys(r.body.finishedHands ?? {}).length;
  const peek = async (as: string | null, p = B) => { const r = await see(t, p, as); return [code(r), nCards(r)]; };
  later(); await post(sp.request, { roomId: t.roomId, targetPlayerId: B }, W("w2"));
  const pending = await peek(W("w2"));
  await post(sp.respond, { roomId: t.roomId, playerId: B, requestId: await pendingId(t, B), approve: false }, B);
  await (await spDb()).query(`insert into mj_spectate values ($1, $2, $3, gen_random_uuid(), 'approved', '遊客', null, now(), now())`, [t.roomId, uidOf("guest"), B]);
  const blocked = [["沒登入", await peek(null)], ["沒同意（看 c）", await peek(W("watch"), C)], ["申請中", pending], ["被拒絕", await peek(W("w2"))],
    ["遊客", await peek("tok:guest")], ["同桌", await peek(C)]];
  const h = await dbHands(t.roomId);
  const only = (r: Res, p: string) => r.status === 200 && JSON.stringify(sortC(r.body.targetHand)) === JSON.stringify(sortC(h[p])) && r.body.target.playerId === p && r.body.finishedHands === undefined;
  const b1 = await see(t, B, W("watch"));
  await grant(t, C, "watch");
  const c1 = await see(t, C, W("watch")), b2 = await see(t, B, W("watch"));
  await post(sp.revoke, { roomId: t.roomId, playerId: B }, B);
  const b3 = await see(t, B, W("watch")), c2 = await see(t, C, W("watch"));
  blocked.push(["被收回", [code(b3), nCards(b3)]]);
  eq(blocked, [["沒登入", ["401 not_logged_in", 0]], ["沒同意（看 c）", ["403 not_approved", 0]], ["申請中", ["403 not_approved", 0]], ["被拒絕", ["403 not_approved", 0]],
    ["遊客", ["403 guest_not_allowed", 0]], ["同桌", ["403 not_approved", 0]], ["被收回", ["403 not_approved", 0]]], "V1 七種人都拿不到任何一張牌（遊客就算表裡有同意也一樣）");
  eq([only(b1, B), only(c1, C), only(b2, B), only(c2, C), b1.body.target.seat, c1.body.spectatorCounts],
    [true, true, true, true, 1, { [A]: 0, [B]: 2, [C]: 1, [D]: 0 }],
    "V2 同意看 b 的人只看得到 b 的手牌；c 也同意後兩家都能切換看、各自只有那一家；收回 b 後 c 照樣能看（b 的人數含 V1 硬塞的那筆遊客同意）");
}

// ═══ V3 打完一局 ═══
let h1: Record<string, Card[]> = {};
{
  await grant(t, B, "watch"); await grant(t, D, "w2");
  const ALL = new Set(Object.values(await dbHands(t.roomId)).flat());
  const UIDS = [...t.ps, ...WATCHERS, "guest"].map(uidOf);
  const bad: string[] = [];
  const specCh = [spectatorChannelName(t.code, t.roomId, uidOf("watch")), spectatorChannelName(t.code, t.roomId, uidOf("w2"))];
  sent.length = 0;
  let seenN = 0;
  const check = async (when: string) => {
    const hands = await dbHands(t.roomId);
    // 觀戰者收得到的廣播：大老二公開頻道（stub 記成沒有 channel）、big2-<房號>、自己的觀戰頻道
    const fresh = sent.slice(seenN).filter((e) => e.channel === undefined || e.channel === `big2-${t.code}` || specCh.includes(e.channel));
    seenN = sent.length;
    const held = new Set(Object.values(hands).flat());
    const fText = JSON.stringify(fresh);
    const fLeak = [...cardsIn(fresh.filter((e) => e.event !== "game_over"), ALL)].filter((c) => held.has(c));
    if (fLeak.length || UIDS.some((u) => fText.includes(u)) || /seatKey|seat_key/i.test(fText)) bad.push(`${when} 廣播外洩 ${fLeak.join()} ${fText.slice(0, 160)}`);
    const status = (await roomRow(t.roomId)).status;
    for (const [p, as] of [[B, "watch"], [C, "watch"], [D, "w2"]] as const) {
      const r = await see(t, p, W(as));
      if (r.status !== 200) { bad.push(`${when} 看 ${p}：${code(r)}`); continue; }
      const text = JSON.stringify(r.body);
      const shown = cardsIn(r.body, ALL);
      const hidden = status === "finished" ? new Set<string>() : new Set(t.ps.filter((q) => q !== p).flatMap((q) => hands[q]));
      const leak = [...shown].filter((c) => hidden.has(c));
      const own = JSON.stringify(sortC(r.body.targetHand)) === JSON.stringify(sortC(hands[p]));
      if (leak.length || !own || UIDS.some((u) => text.includes(u)) || /leave|startConfirm|myHand|seatKey|mySeat|approve/i.test(text) || (status === "playing") !== (r.body.finishedHands === undefined))
        bad.push(`${when} 看 ${p}：外洩 ${leak.join()} 自己的牌對=${own} ${text.slice(0, 160)}`);
    }
  };
  let steps = 0;
  await check("開局");
  for (let over = false; !over && steps < 400; steps++) {
    if (steps === 6) { await post(leaveReq, { roomId: t.roomId, playerId: A }, A); await check("解散投票中"); await post(leaveVote, { roomId: t.roomId, playerId: B, approve: false }, B); }
    over = await step(t);
    await check(`第 ${steps + 1} 步`);
  }
  h1 = await dbHands(t.roomId);
  const fin = await see(t, B, W("watch")), st = await state(t, A);
  eq([bad.slice(0, 5), bad.length, (await roomRow(t.roomId)).status, steps > 13, fin.body.finishedHands, st.body.finishedHands, fin.body.targetHand],
    [[], 0, "finished", true, h1, h1, h1[B]],
    `V3 照規則打完一局（${steps} 步，每一步讀三個觀戰畫面）：出牌中逐張比對沒有另外三家手上的牌，沒有帳號、解散投票、開局確認、入座憑證；結算時四家剩牌和 /api/game/state 一樣；觀戰者收得到的廣播沒有任何一家手上的牌、帳號、入座憑證（解散投票照決策 173 可以有）`);
}

// ═══ V6 發下一局那一刻 ═══
{
  for (const p of t.ps.slice(0, 3)) await post(cont, { roomId: t.roomId, playerId: p }, p);
  const waitNext = await see(t, B, W("watch"));
  const seen: unknown[] = [];
  const snap = async () => {
    const v = await see(t, B, W("watch")), s = await state(t, A);
    const tag = (x: unknown) => (x === undefined ? "沒有" : JSON.stringify(x) === JSON.stringify(h1) ? "上一局" : "外流");
    seen.push([v.body.status, tag(v.body.finishedHands), JSON.stringify(v.body.targetHand) === JSON.stringify(h1[B]) ? "上一局" : v.body.targetHand.length === 0 ? "沒有" : "新手牌", tag(s.body.finishedHands)]);
  };
  probe = snap;
  const last = await post(cont, { roomId: t.roomId, playerId: D }, D);
  probe = null;
  const h2 = await dbHands(t.roomId);
  const now = await see(t, B, W("watch"));
  eq([waitNext.body.finishedHands, last.status, seen, JSON.stringify(sortC(now.body.targetHand)) === JSON.stringify(sortC(h2[B])), now.body.finishedHands],
    [h1, 200, [["finished", "上一局", "上一局", "上一局"], ["playing", "沒有", "新手牌", "沒有"]], true, undefined],
    "V6 發牌寫入前：觀戰者和讀狀態都還是上一局的剩牌；寫入後已經是出牌中，只看得到被看那位的新手牌、沒有四家剩牌");

  await playOut(t);
  const h2end = await dbHands(t.roomId);
  for (const p of t.ps.slice(0, 3)) await post(cont, { roomId: t.roomId, playerId: p }, p);
  beforeHands = async () => { await post(cont, { roomId: t.roomId, playerId: D }, D); };
  const torn = await see(t, B, W("watch"));
  const h3 = await dbHands(t.roomId);
  // 新手牌：52 張全部發出去了，所以回應裡除了上一局最後一手（lastPlay，公開過的）不能出現任何一張牌
  const { lastPlay, ...rest } = torn.body;
  eq([torn.status, torn.body.status, "finishedHands" in torn.body, torn.body.targetHand, cardsIn(rest, new Set(Object.values(h3).flat())).size, (await roomRow(t.roomId)).status,
    (lastPlay?.cards ?? []).every((c: Card) => Object.values(h2end).every((h) => !h.includes(c)))],
    [200, "finished", false, [], 0, "playing", true],
    "V6 觀戰者讀完房間（還是結束）、讀手牌之前剛好發了下一局：沒有四家剩牌、被看那位也是空的，任何人的新手牌一張都沒有（判斷同 /api/game/state 的 H4）");
}

// ═══ V7 沒綁帳號的舊座位 ═══
{
  const u = await seated();
  await start(u);
  const [, ub, uc, ud] = u.ps;
  await db.query(`update big2_players set user_id = null where room_id = $1 and player_id = $2`, [u.roomId, ud]);
  later();
  const look = await get(sp.room, { code: u.code }, W("w3"));
  const rq = await post(sp.request, { roomId: u.roomId, targetPlayerId: ud }, W("w3"));
  const own = [code(await get(sp.manage, { roomId: u.roomId, playerId: ud }, ud)), code(await post(sp.respond, { roomId: u.roomId, playerId: ud, requestId: "00000000-0000-4000-8000-000000000000", approve: true }, ud)),
    code(await post(sp.revoke, { roomId: u.roomId, playerId: ud }, ud))];
  const v = await see(u, ud, W("w3"));
  const ok = await grant(u, ub, "w3");
  const vb = await see(u, ub, W("w3"));
  await db.query(`update big2_players set user_id = null where room_id = $1`, [u.roomId]);
  later();
  const allOld = [code(await get(sp.room, { code: u.code }, W("w2"))), (await get(sp.room, { code: u.code }, W("w2"))).body.players?.length, code(await post(sp.request, { roomId: u.roomId, targetPlayerId: uc }, W("w2"))), code(await see(u, ub, W("w3")))];
  eq([look.body.players.map((p: { playerId: string }) => p.playerId), code(rq), own, code(v), ok.status, vb.status, allOld],
    [[u.ps[0], ub, uc], "400 bad_target", ["403 not_your_seat", "403 not_your_seat", "403 not_your_seat"], "403 not_approved", 200, 200, [200, 0, "400 bad_target", "403 not_approved"]],
    "V7 沒綁帳號的舊座位：查房看不到、申請 400 bad_target、不能管理／同意／收回（403）、看他 403；同桌其他人照常；整桌都是舊座位也只是沒人能看，不報錯");
}

// ═══ V9 通行票（B4） ═══
{
  const tk = async (target: string, as: string | null) => post(ticket, { game: "big2", roomId: t.roomId, as: "spectator", target }, as);
  const okT = async (target: string, as: string) => { const r = await tk(target, as); return r.status === 200 ? [r.body.topics, Math.abs((r.body.expiresAt - Date.now()) / 1000 - 180) <= 2 ? 180 : r.body.expiresAt] : code(r); }; // 票用真時鐘：效期容許 2 秒誤差
  const mine = [`big2-${t.code}`, spectatorChannelName(t.code, t.roomId, uidOf("watch"))];
  later(); await post(sp.request, { roomId: t.roomId, targetPlayerId: A }, W("w3"));
  const got = [await okT(B, W("watch")), await okT(C, W("watch"))];
  const no = [["沒登入", code(await tk(B, null))], ["沒同意（watch 看 a）", code(await tk(A, W("watch")))], ["申請中", code(await tk(A, W("w3")))],
    ["被拒絕", code(await tk(B, W("w2")))], ["遊客（表裡有同意）", code(await tk(B, "tok:guest"))], ["同桌", code(await tk(B, C))], ["房號格式不對", code(await post(ticket, { game: "big2", roomId: "R-1", as: "spectator", target: B }, W("watch")))]];
  await (await spDb()).query(`insert into mj_spectate values ($1, $2, $3, gen_random_uuid(), 'approved', '遊客', null, now(), now()) on conflict do nothing`, [t.roomId, uidOf("guest"), B]);
  const guest = code(await tk(B, "tok:guest"));
  await post(sp.revoke, { roomId: t.roomId, playerId: B }, B);
  const afterRevoke = [code(await tk(B, W("watch"))), (await tk(C, W("watch"))).status];
  const player = await post(ticket, { game: "big2", roomId: t.roomId, playerId: A }, A);
  eq([got, no, guest, afterRevoke, player.status, player.body.topics?.length],
    [[[mine, 180], [mine, 180]], [["沒登入", "401 not_logged_in"], ["沒同意（watch 看 a）", "403 forbidden"], ["申請中", "403 forbidden"], ["被拒絕", "403 forbidden"], ["遊客（表裡有同意）", "403 forbidden"], ["同桌", "403 forbidden"], ["房號格式不對", "400 bad_request"]],
      "403 forbidden", ["403 forbidden", 200], 200, 2],
    "V9 通行票：被同意的觀戰者只拿到公開頻道 big2-<房號>＋自己的觀戰頻道（3 分鐘）；沒登入、沒同意、申請中、被拒、遊客（就算表裡有同意）、同桌都換不到；b 收回後下一次換票就被擋，c 的照樣換得到；玩家的票照舊");
  await grant(t, B, "watch");
}

// ═══ V10 讀狀態人數、聊天互動轉送、觀戰者送出一律拒絕（B4） ═══
{
  const st = await state(t, A);
  const chW = spectatorChannelName(t.code, t.roomId, uidOf("watch")), chW2 = spectatorChannelName(t.code, t.roomId, uidOf("w2"));
  sent.length = 0;
  const c1 = await post(chat, { roomId: t.roomId, playerId: A, text: "你好" }, A);
  const f1 = await post(effect, { roomId: t.roomId, playerId: A, effect: "heart", to: B }, A);
  const ev1 = sent.splice(0);
  const toSpec = (evs: typeof sent, ch: string) => evs.filter((e) => e.channel === ch).map((e) => e.event);
  const specText = JSON.stringify(ev1.filter((e) => e.channel === chW || e.channel === chW2));
  await post(sp.revoke, { roomId: t.roomId, playerId: D }, D); // w2 只看 d：收回後下一則就收不到
  await db.exec(`delete from mj_chat_rate`);
  await post(chat, { roomId: t.roomId, playerId: B, text: "再一則" }, B);
  const ev2 = sent.splice(0);
  const rm = await roomRow(t.roomId);
  const hc = (await dbHands(t.roomId))[C][0];
  const tries = [
    ["聊天", code(await post(chat, { roomId: t.roomId, text: "我是觀戰者" }, W("watch")))],
    ["聊天冒用座位", code(await post(chat, { roomId: t.roomId, playerId: C, text: "冒用" }, W("watch")))],
    ["互動", code(await post(effect, { roomId: t.roomId, effect: "egg", to: A }, W("watch")))],
    ["出牌", (await post(play, { roomId: t.roomId, playerId: t.ps[rm.current_turn], cards: [hc] }, W("watch"))).status],
    ["Pass", (await post(pass, { roomId: t.roomId, playerId: t.ps[rm.current_turn] }, W("watch"))).status],
    ["下一局", (await post(cont, { roomId: t.roomId, playerId: C }, W("watch"))).status],
    ["發起解散", (await post(leaveReq, { roomId: t.roomId, playerId: C }, W("watch"))).status],
    ["投票", (await post(leaveVote, { roomId: t.roomId, playerId: C, approve: true }, W("watch"))).status],
  ];
  const UIDS = [...t.ps, ...WATCHERS, "guest"].map(uidOf);
  eq([st.status, st.body.spectatorCounts, c1.status, f1.status, toSpec(ev1, chW), toSpec(ev1, chW2), cardsIn(JSON.parse(specText), new Set(Object.values(await dbHands(t.roomId)).flat())).size, UIDS.some((u) => specText.includes(u)),
    toSpec(ev2, chW), toSpec(ev2, chW2), tries, sent.length, (await roomRow(t.roomId)).current_turn === rm.current_turn],
    [200, { [A]: 0, [B]: 1, [C]: 1, [D]: 1 }, 200, 200, ["mj_chat", "mj_effect"], ["mj_chat", "mj_effect"], 0, false, ["mj_chat"], [],
      [["聊天", "403 not_in_room"], ["聊天冒用座位", "403 not_in_room"], ["互動", "403 not_in_room"], ["出牌", 403], ["Pass", 403], ["下一局", 403], ["發起解散", 403], ["投票", 403]], 0, true],
    "V10 讀狀態帶每家觀戰人數；聊天、互動同時送已同意觀戰者的觀戰頻道（沒有牌、沒有帳號）；d 收回後 w2 下一則就收不到；觀戰者送聊天、互動、出牌、Pass、下一局、發起解散、投票全部被拒、什麼都沒廣播、牌局沒動");
}

// ═══ V11 聊天紀錄：已同意的觀戰者讀得到 ═══
{
  // 這時：watch 看 b、c；w2 被拒 b、看 d 被收回；w3 在這桌只申請過 a，在 V7 那桌有同意（別房）；遊客表裡有同意 b
  const hist = (as: string | null) => get(history, { roomId: t.roomId }, as);
  const texts = (r: Res) => (r.body.messages ?? []).map((x: { text: string }) => x.text);
  const pa = await hist(A);
  const w = await hist(W("watch"));
  const no = [["沒登入", code(await hist(null))], ["被拒、被收回（w2）", code(await hist(W("w2")))], ["申請中、別房有同意（w3）", code(await hist(W("w3")))],
    ["遊客（表裡有同意）", code(await hist("tok:guest"))]];
  await post(sp.revoke, { roomId: t.roomId, playerId: B }, B);
  const oneLeft = code(await hist(W("watch")));
  await post(sp.revoke, { roomId: t.roomId, playerId: C }, C);
  const allRevoked = code(await hist(W("watch")));
  eq([pa.status, Object.keys(pa.body), pa.body.role, texts(pa).slice(-2), w.status, Object.keys(w.body), w.body.role, texts(w), w.body.spectatorChannel === spectatorChannelName(t.code, t.roomId, uidOf("watch")),
    no, oneLeft, allRevoked],
    [200, ["roomId", "limit", "role", "messages"], "player", ["你好", "再一則"], 200, ["roomId", "limit", "role", "messages", "spectatorChannel"], "spectator", texts(pa), true,
      [["沒登入", "401 not_logged_in"], ["被拒、被收回（w2）", "403 not_allowed"], ["申請中、別房有同意（w3）", "403 not_allowed"], ["遊客（表裡有同意）", "403 not_allowed"]], 200, "403 not_allowed"],
    "V11 聊天紀錄：玩家照舊（同樣欄位、role player）；已同意的觀戰者讀得到同一份紀錄和自己的觀戰頻道；沒登入 401，被拒、被收回、申請中、別房、遊客 403；收回一家還看另一家照樣讀得到，兩家都收回後下一次就被擋");
  await grant(t, B, "watch");
}

// ═══ V8 整場打完、關房 ═══
{
  await db.query(`update big2_rooms set status = 'finished', hand_no = total_hands where id = $1`, [t.roomId]);
  const ended = [code(await see(t, B, W("watch"))), code(await post(sp.request, { roomId: t.roomId, targetPlayerId: A }, W("w3"))), code(await get(sp.room, { code: t.code }, W("w3")))];
  await db.query(`delete from big2_players where room_id = $1`, [t.roomId]);
  await db.query(`delete from big2_rooms where id = $1`, [t.roomId]);
  eq([ended, code(await see(t, B, W("watch"))), code(await get(sp.manage, { roomId: t.roomId, playerId: B }, B))], [Array(3).fill("410 room_ended"), "404 room_not_found", "404 room_not_found"],
    "V8 整場打完還沒關房：410 room_ended；關房後 404");
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
