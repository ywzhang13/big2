// 大老二聊天和互動（決策 167，老柯 2026-12-15）：規則同撿紅點。全部跑真程式碼＋記憶體 PostgreSQL（含 20261215_big2_chat.sql）。
//   S1 等人、開局確認中、出牌中、局間都能送文字、快捷句、六種互動；重新整理讀得到紀錄
//   S2 只有同桌四人的座位頻道收得到，公開頻道沒有；頻道名稱就是每個人通行票上的第二個
//   S3 擋下：沒登入、訪客、不在這桌、冒用別人座位、內容不對；同樣的請求打撿紅點，狀態和錯誤碼一模一樣
//   S4 發太快、連發、特效冷卻（輕 3.5 秒、重 5 秒，決策 325、329）、重組保護 5 秒：429 附還要等多久；大老二、撿紅點各驗一次
//   S5 整場最後一局剛打完 3 秒內：照樣能送（不存紀錄、冷卻連著算）；過了 404；外人 403
//   S6 關房清聊天：打完、解散、最後一人離開、閒置清除；還開著的房不受影響，別款的聊天也不會清掉大老二的；清除失敗不影響關房
//   S7 沒綁帳號的舊房：送聊天 403 not_in_room、票上只有公開頻道，照常打牌；新舊座位混坐也不報錯
//   S8 被請出的人：不能送、不能讀，之後的聊天不會送到他的頻道
//   S9 抽共用後十三支、撿紅點的座位頻道名稱沒變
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
const { asUser, uidOf } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const card = await import("../support/stub-roomcard-store");
const fx = await import("../support/stub-effects-store");
const { tokens } = await import("../support/stub-auth");
const { sweepIdleRooms } = await import("../../lib/records/close");
const { legacyCreate, legacyJoin } = await import("../support/big2-legacy");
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
const route = async (n: string) => (await import(`../../app/api/${n}/route`)) as Record<"POST" | "GET", (r: Request) => Promise<Response>>;
const [create, join, readyCheck, ready, play, cont, request, voteRoute] = await Promise.all(["create", "join", "ready-check", "ready", "play", "continue", "leave-request", "leave-vote"].map(async (n) => (await route(`game/${n}`)).POST));
const stateGet = (await route("game/state")).GET;
const [chat, effect, kick, leave, ticket, prCreate, prJoin, prChat, prEffect] = await Promise.all(["game/chat", "game/effect", "game/kick", "game/leave", "realtime/ticket", "pickred/create", "pickred/join", "pickred/chat", "pickred/effect"].map(async (n) => (await route(n)).POST));
const history = (await route("game/chat/history")).GET, prHistory = (await route("pickred/chat/history")).GET;

type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = async (r: Response): Promise<Res> => ({ status: r.status, body: await r.json() });
/** as＝用誰的帳號登入（沒給＝body 裡那個玩家本人，null＝沒登入） */
const headersOf = (body: object, as?: string | null) => (as === null ? {} : as?.startsWith("tok:") ? { authorization: `Bearer ${as}` } : asUser(as ?? body));
const post = (fn: (r: Request) => Promise<Response>, body: object, as?: string | null) => fn(new Request("http://x", { method: "POST", headers: headersOf(body, as), body: JSON.stringify(body) })).then(read);
const get = (fn: (r: Request) => Promise<Response>, q: string, as: string | null) => {
  const url = `http://x/api?${q}`;
  return fn(Object.assign(new Request(url, { headers: headersOf({}, as) }), { nextUrl: new URL(url) })).then(read);
};
const getState = (roomId: string, p: string, as: string | null = p) => get(stateGet, `roomId=${roomId}&playerId=${p}`, as);

interface T { roomId: string; code: string; ps: string[]; as: (p: string) => string }
let n = 0;
/** 開房＋四家入座 */
async function seated(extra: object = { totalHands: 4 }): Promise<T> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}-${++n}`);
  const as = (p: string) => p;
  for (const p of ps) await card.addUser(uidOf(p), p);
  const { code, roomId } = (await post(create, { hostId: ps[0], ...extra })).body;
  for (const p of ps) { const j = await post(join, { code, playerId: p, name: p }, as(p)); if (j.status !== 200) throw new Error(JSON.stringify(j)); }
  return { roomId, code, ps, as };
}
async function openConfirm(t: T): Promise<string> {
  return (await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], proto: 2 })).body.confirm.id;
}
async function start(t: T): Promise<void> {
  const confirmId = await openConfirm(t);
  for (const p of t.ps.slice(1)) await post(ready, { roomId: t.roomId, playerId: p, confirmId, proto: 2 }, t.as(p));
}
/** 把這一局改成第 winner 家剩一張、輪到他自由出牌，其他家剩 left；出掉就結束 */
const finishHand = async (t: T, winner: number, left: Card[][], keys?: Record<string, string>): Promise<Res> => {
  let k = 0;
  for (let i = 0; i < 4; i++) {
    const h = i === winner ? ["3S"] : left[k++];
    await db.query(`update big2_players set hand = $3, card_count = $4 where room_id = $1 and seat = $2`, [t.roomId, i, JSON.stringify(h), h.length]);
  }
  await db.query(`update big2_rooms set current_turn = $2, last_play = null, pass_count = 0 where id = $1`, [t.roomId, winner]);
  return post(play, { roomId: t.roomId, playerId: t.ps[winner], seatKey: keys?.[t.ps[winner]], cards: ["3S"] }, keys ? null : t.as(t.ps[winner]));
};
const next = (t: T, i: number) => post(cont, { roomId: t.roomId, playerId: t.ps[i] }, t.as(t.ps[i]));
const nextAll = async (t: T) => { const r: number[] = []; for (let i = 0; i < 4; i++) r.push((await next(t, i)).status); return r; };
const ask = (t: T, i: number, as?: string | null) => post(request, { roomId: t.roomId, playerId: t.ps[i] }, as);
const vote = (t: T, i: number, approve: unknown, as?: string | null) => post(voteRoute, { roomId: t.roomId, playerId: t.ps[i], approve }, as);
const LEFT: Card[][] = [["4C"], ["5C", "6C"], ["4D", "6D", "7C", "8C", "9C", "10C", "2C"]]; // 底分 5：贏家 +155，其他 -5、-10、-140

const say = (t: T, i: number, b: object = { text: "你好" }, as?: string | null) => post(chat, { roomId: t.roomId, playerId: t.ps[i], ...b }, as);
const toss = (t: T, i: number, kind: string, to: number, as?: string | null) => post(effect, { roomId: t.roomId, playerId: t.ps[i], effect: kind, to: t.ps[to] }, as);
const past = (t: T, as: string | null) => get(history, `roomId=${t.roomId}`, as);
const texts = (r: Res) => r.body.messages?.map((m: { text: string }) => m.text);
const stored = async (roomId: string) => (await db.query<{ n: number }>(`select count(*)::int n from mj_chat_messages where room_id = $1`, [roomId])).rows[0].n;
const rates = async (roomId: string) => (await db.query<{ n: number }>(`select count(*)::int n from mj_chat_rate where room_id = $1`, [roomId])).rows[0].n;
/** 不等真的時間：清掉聊天冷卻、把特效時鐘往後撥 */
const cool = async () => { await db.exec(`delete from mj_chat_rate`); fx.clock.now += 60_000; };
const topicsOf = async (t: T, i: number) => (await post(ticket, { game: "big2", roomId: t.roomId, playerId: t.ps[i] })).body.topics as string[];
const seatTopics = async (t: T) => { const r: string[] = []; for (let i = 0; i < t.ps.length; i++) r.push((await topicsOf(t, i))[1]); return r; };
const social = () => sent.filter((e) => e.event === "mj_chat" || e.event === "mj_effect");
const code = (r: Res) => [r.status, r.body.error];
const KINDS = ["heart", "money", "egg", "water", "punch", "clap", "dog", "stamp"];
process.env.SUPABASE_JWT_SECRET = "flow-test-jwt-secret-0123456789abcdef";

// ═══ S1、S2 ═══
{
  const t = await seated();
  const bad: string[] = [];
  const said: string[] = [];
  const round = async (when: string) => {
    const chans = (await seatTopics(t)).sort();
    const check = (r: Res, what: string) => {
      const got = social().map((e) => e.channel);
      if (r.status !== 200 || JSON.stringify(got.sort()) !== JSON.stringify(chans)) bad.push(`${when} ${what} ${r.status} ${JSON.stringify(r.body)} ${JSON.stringify(got)}`);
    };
    for (let i = 0; i < 4; i++) {
      await cool(); sent.length = 0;
      check(await say(t, i, { text: `${when}${i}` }), "文字"); said.push(`${when}${i}`);
    }
    await cool(); sent.length = 0;
    check(await say(t, 0, { phrase: "hurry" }), "快捷句");
    said.push(social()[0].payload.message ? (social()[0].payload.message as { text: string }).text : "");
    for (const [i, k] of KINDS.entries()) { await cool(); sent.length = 0; check(await toss(t, i % 4, k, (i + 1) % 4), k); }
    const h = [await past(t, t.ps[0]), await past(t, t.ps[3])];
    if (!h.every((x) => x.status === 200 && JSON.stringify(texts(x)) === JSON.stringify(said))) bad.push(`${when} 紀錄 ${JSON.stringify(h.map(texts))}`);
  };
  await round("等人");
  const confirmId = await openConfirm(t);
  await round("確認中");
  for (const p of t.ps.slice(1)) await post(ready, { roomId: t.roomId, playerId: p, confirmId, proto: 2 });
  const s1 = (await getState(t.roomId, t.ps[0])).body.status;
  await round("出牌中");
  await finishHand(t, 0, LEFT);
  const s2 = (await getState(t.roomId, t.ps[0])).body.status;
  await round("局間");
  await nextAll(t);
  await round("第二局");
  eq([bad, s1, s2, said.length], [[], "playing", "finished", 25], "S1 等人、確認中、出牌中、局間、第二局：四家文字、快捷句、六種互動都送得出，每次剛好送到四家通行票上的座位頻道；紀錄照順序讀得到、跨局還在");
  await cool(); sent.length = 0;
  const m = await say(t, 1, { text: " 看  這裡 " }), f = await toss(t, 1, "heart", 2);
  const ev = social();
  const top = await topicsOf(t, 1), top2 = await topicsOf(t, 1), all = await seatTopics(t);
  const p1 = ev[0].payload as { playerId: string; message: Record<string, unknown> }, p2 = ev[4].payload as { playerId: string; effect: Record<string, unknown> };
  eq([ev.length, ev.map((e) => e.payload.playerId), ev.some((e) => e.channel === `big2-${t.code}`), p1.message.from, p1.message.fromSeat, p1.message.fromName, JSON.stringify(p1.message) === JSON.stringify(m.body.message), JSON.stringify(p2.effect) === JSON.stringify(f.body.effect), [p2.effect.from, p2.effect.fromSeat, p2.effect.to, p2.effect.toSeat], f.body.cooldownMs],
    [8, [...t.ps, ...t.ps], false, t.ps[1], 1, t.ps[1], true, true, [t.ps[1], 1, t.ps[2], 2], 3500], "S2 一則聊天、一個互動各送四家一份，公開頻道沒有；發送者、座位是伺服器查的，廣播和回應同一份");
  eq([top[0], top.length, JSON.stringify(top) === JSON.stringify(top2), new Set(all).size, /^big2-\d{4}-p-[\w-]{32}$/.test(top[1])], [`big2-${t.code}`, 2, true, 4, true], "S2 通行票第一個永遠是公開頻道（舊頁面用），第二個是自己的座位頻道；重拿一樣、四家都不同");
  const leak = JSON.stringify([sent, await Promise.all([0, 1, 2, 3].map(async (i) => (await getState(t.roomId, t.ps[i])).body)), (await past(t, t.ps[0])).body]);
  eq([t.ps.some((p) => leak.includes(uidOf(p))), sent.some((e) => all.some((c) => JSON.stringify(e.payload).includes(c)))], [false, false], "S2 廣播內容、讀狀態、聊天紀錄都沒有帳號編號；廣播內容沒有座位頻道名稱");
}

// ═══ S3 ═══
{
  const t = await seated();
  const ps = t.ps;
  const p = (await post(prCreate, { hostId: ps[0], rounds: 1, baseScore: 2 })).body as { roomId: string; code: string };
  for (const x of ps) { const j = await post(prJoin, { code: p.code, playerId: x, name: x }); if (j.status !== 200) throw new Error(JSON.stringify(j)); }
  tokens["tok:guest"] = { id: uidOf(ps[1]), displayName: null, pictureUrl: null, isGuest: true }; // 坐在桌上的訪客
  tokens["tok:guest-out"] = { id: uidOf("guest-out"), displayName: null, pictureUrl: null, isGuest: true };
  const C = { text: "hi" }, E = { effect: "egg", to: ps[1] };
  type Case = [what: string, kind: "chat" | "effect", body: object, as: string | null, want: [number, string]];
  const both = (what: string, extra: object, as: string | null, want: [number, string]): Case[] => [[what, "chat", { ...C, ...extra }, as, want], [what, "effect", { ...E, ...extra }, as, want]];
  const GHOST = "00000000-0000-4000-8000-000000000000";
  const cases: Case[] = [
    ...both("沒登入", {}, null, [401, "not_logged_in"]),
    ...both("坐在桌上的訪客", {}, "tok:guest", [403, "guest_not_allowed"]),
    ...both("不在桌的訪客", {}, "tok:guest-out", [403, "not_in_room"]),
    ...both("不在這桌", {}, "stranger", [403, "not_in_room"]),
    ...both("不在這桌、冒用座位", { playerId: ps[0] }, "stranger", [403, "not_in_room"]),
    ...both("同桌冒用別人座位", { playerId: ps[2] }, ps[0], [403, "not_your_seat"]),
    ...both("沒有這間房", { roomId: GHOST }, ps[0], [404, "room_not_found"]),
    ...both("房間編號格式不對", { roomId: "1234" }, ps[0], [400, "bad_request"]),
    ...both("太長的內容", { pad: "x".repeat(3000) }, ps[0], [413, "too_large"]),
    ["空白訊息", "chat", { text: "   " }, ps[0], [400, "empty_text"]],
    ["41 個字", "chat", { text: "字".repeat(41) }, ps[0], [400, "text_too_long"]],
    ["不認得的快捷句", "chat", { text: undefined, phrase: "nope" }, ps[0], [400, "unknown_phrase"]],
    ["不認得的互動", "effect", { effect: "bomb" }, ps[0], [400, "unknown_effect"]],
    ["沒給對象", "effect", { to: undefined }, ps[0], [400, "target_required"]],
    ["對象不在桌", "effect", { to: "stranger" }, ps[0], [400, "bad_target"]],
    ["丟自己", "effect", { to: ps[0] }, ps[0], [400, "cannot_target_self"]],
  ];
  sent.length = 0;
  const bad: string[] = [];
  for (const [what, kind, body, as, want] of cases) {
    const full = { ...(kind === "chat" ? C : E), ...body };
    const a = await post(kind === "chat" ? chat : effect, { roomId: t.roomId, ...full }, as);
    const b = await post(kind === "chat" ? prChat : prEffect, { roomId: p.roomId, ...full }, as);
    if (JSON.stringify(code(a)) !== JSON.stringify(want) || JSON.stringify(a) !== JSON.stringify(b)) bad.push(`${what} ${kind} 大老二=${JSON.stringify(a)} 撿紅點=${JSON.stringify(b)} 預期=${JSON.stringify(want)}`);
  }
  eq([bad, cases.length, social().length, await stored(t.roomId), await rates(t.roomId)], [[], 25, 0, 0, 0], "S3 25 種不該過的請求：狀態碼、錯誤碼、整份回應都和撿紅點一樣；沒有廣播、沒有存、不算冷卻");
  const H = (as: string | null, id = t.roomId, pid = p.roomId) => Promise.all([get(history, `roomId=${id}`, as), get(prHistory, `roomId=${pid}`, as)]);
  const reads = [await H(null), await H("stranger"), await H("tok:guest-out"), await H(ps[0], GHOST, GHOST), await H(ps[0], "", ""), await H(ps[0], "x", "x")];
  const guest = await past(t, "tok:guest");
  eq([reads.map(([a]) => code(a)), reads.every(([a, b]) => JSON.stringify(a) === JSON.stringify(b)), guest.status],
    [[[401, "not_logged_in"], [403, "not_allowed"], [403, "not_allowed"], [404, "room_not_found"], [400, "bad_request"], [400, "bad_request"]], true, 200], "S3 讀紀錄：沒登入、不在桌、沒有這房、格式不對都和撿紅點一樣；同桌的訪客可以讀");
}

// ═══ S4 ═══
{
  const t = await seated();
  const a = await say(t, 0), b = await say(t, 0), other = await say(t, 1);
  eq([a.status, code(b), b.body.retryAfterMs > 0 && b.body.retryAfterMs <= 2000, b.body.retryAfterSec, other.status, await stored(t.roomId)], [200, [429, "rate_limited"], true, 2, 200, 2], "S4 同一人 2 秒內再送：429 rate_limited 附還要等多久、不存；別人不受影響");
  for (let i = 0; i < 4; i++) { await db.query(`update mj_chat_rate set sent_at = (select array_agg(x - interval '3 seconds') from unnest(sent_at) x) where room_id = $1 and user_id = $2`, [t.roomId, uidOf(t.ps[0])]); await say(t, 0); }
  await db.query(`update mj_chat_rate set sent_at = (select array_agg(x - interval '2.1 seconds') from unnest(sent_at) x) where room_id = $1 and user_id = $2`, [t.roomId, uidOf(t.ps[0])]);
  const burst = await say(t, 0);
  eq([code(burst), burst.body.retryAfterMs > 2000 && burst.body.retryAfterMs <= 15000], [[429, "rate_limited"], true], "S4 15 秒內連發 5 則後要等更久：429 附還要等多久");
  // 互動冷卻（決策 325、329）：輕組 3.5 秒、重組 5 秒、重組接收保護 5 秒；大老二和撿紅點各跑一次同一張表（3.4 秒擋、3.6 秒過；4.9 秒擋、5.1 秒過）
  const prT = (await post(prCreate, { hostId: t.ps[0], rounds: 1, baseScore: 2 })).body as { roomId: string; code: string };
  for (const x of t.ps) { const j = await post(prJoin, { code: prT.code, playerId: x, name: x }); if (j.status !== 200) throw new Error(JSON.stringify(j)); }
  const prToss = (i: number, kind: string, to: number) => post(prEffect, { roomId: prT.roomId, playerId: t.ps[i], effect: kind, to: t.ps[to] });
  const fxBounds = async (send: (i: number, kind: string, to: number) => Promise<Res>) => {
    await cool();
    const r = (x: Res) => [...code(x), x.body.retryAfterMs ?? x.body.cooldownMs];
    const out = [await send(0, "heart", 1), await send(0, "money", 2), await send(0, "egg", 1), await send(2, "water", 1), await send(2, "punch", 3)].map(r);
    fx.clock.now += 3400; out.push(r(await send(0, "clap", 2)), r(await send(0, "water", 3)), r(await send(3, "egg", 1)));
    fx.clock.now += 200; out.push(r(await send(0, "clap", 2)), r(await send(0, "water", 3)));
    fx.clock.now += 1300; out.push(r(await send(0, "egg", 2)), r(await send(3, "egg", 1)));
    fx.clock.now += 200; out.push(r(await send(0, "egg", 2)), r(await send(3, "egg", 1)));
    return out;
  };
  const want = [[200, undefined, 3500], [429, "cooldown", 3500], [200, undefined, 5000], [429, "target_protected", 5000], [200, undefined, 5000],
    [429, "cooldown", 100], [429, "cooldown", 1600], [429, "target_protected", 1600], [200, undefined, 3500], [429, "cooldown", 1400],
    [429, "cooldown", 100], [429, "target_protected", 100], [200, undefined, 5000], [200, undefined, 5000]];
  eq([await fxBounds((i, k, to) => toss(t, i, k, to)), await fxBounds(prToss)], [want, want],
    "S4 互動冷卻（大老二、撿紅點同一張表）：成功回 cooldownMs 輕 3500、重 5000；輕組 3.4 秒擋、3.6 秒過；重組 4.9 秒擋、5.1 秒過；重組打中後 5 秒內別人再用重組 429 target_protected，4.9 秒擋、5.1 秒過");
}

// ═══ S5 ═══
const closeAt = (t: T, agoMs: number) => db.query(`update match_records set settings = jsonb_set(settings, '{closedAt}', to_jsonb($2::bigint)) where room_id::text = $1`, [t.roomId, Date.now() - agoMs]);
const exists = async (t: T) => (await db.query(`select 1 from big2_rooms where id = $1`, [t.roomId])).rows.length;
{
  const t = await seated();
  await start(t);
  for (let h = 0; h < 3; h++) { await finishHand(t, h, LEFT); await nextAll(t); }
  const chans = (await seatTopics(t)).sort();
  await cool();
  await say(t, 0, { text: "最後一局" }); await toss(t, 0, "heart", 1);
  const before = await stored(t.roomId);
  await finishHand(t, 3, LEFT);
  eq([before, await exists(t), await stored(t.roomId), await rates(t.roomId)], [1, 0, 0, 0], "S5、S6 整場打完關房：聊天紀錄和聊天冷卻都清掉");
  sent.length = 0;
  const c = [await say(t, 0, { text: "打得好" }), await say(t, 0), await say(t, 3, { phrase: "hurry" })];
  const e = [await toss(t, 0, "heart", 2), await toss(t, 1, "egg", 0)];
  const chansOk = [0, 4, 8].every((i) => JSON.stringify(social().slice(i, i + 4).map((x) => x.channel).sort()) === JSON.stringify(chans));
  const out = [await say(t, 0, {}, "stranger"), await toss(t, 0, "egg", 1, "stranger"), await say(t, 1, {}, t.ps[0]), await say(t, 0, {}, null)];
  eq([c.map(code), e.map(code), social().length, chansOk, await stored(t.roomId), code(await past(t, t.ps[0])), out.map(code)],
    [[[200, null], [429, "rate_limited"], [200, null]].map(([s, x]) => [s, x ?? undefined]), [[429, "cooldown"], [200, undefined]], 12, true, 0, [404, "room_not_found"], [[403, "not_in_room"], [403, "not_in_room"], [403, "not_your_seat"], [401, "not_logged_in"]]],
    "S5 最後一局剛打完 3 秒內：聊天、快捷句、互動照樣送到四家；不存紀錄；關房前丟過的冷卻連著算；外人、冒用、沒登入照樣擋");
  await cool(); await closeAt(t, 2500);
  const near = await say(t, 0);
  await cool(); await closeAt(t, 3100);
  eq([near.status, code(await say(t, 0)), code(await toss(t, 0, "egg", 1))], [200, [404, "room_not_found"], [404, "room_not_found"]], "S5 關房 2.5 秒還能送；超過 3 秒：聊天、互動都 404 room_not_found");
}

// ═══ S6 ═══
{
  const keep = await seated(); await say(keep, 0, { text: "還開著" });
  // 解散
  const t = await seated(); await start(t);
  await finishHand(t, 0, LEFT); await nextAll(t);
  await cool(); await say(t, 1); await toss(t, 1, "egg", 0);
  await ask(t, 0); for (const i of [1, 2, 3]) await vote(t, i, true);
  eq([await exists(t), await stored(t.roomId), await rates(t.roomId), fx.calls.deleteRoomEffects.includes(t.roomId), code(await say(t, 0)), code(await toss(t, 0, "egg", 1)), code(await past(t, t.ps[0]))], [0, 0, 0, true, [404, "room_not_found"], [404, "room_not_found"], [404, "room_not_found"]], "S6 解散：聊天、聊天冷卻、特效冷卻都清掉；沒有 3 秒寬限");
  // 最後一人離開
  const l = await seated(); await cool(); await say(l, 0); await say(l, 1);
  const n: number[] = [];
  for (let i = 0; i < 4; i++) { await post(leave, { roomId: l.roomId, playerId: l.ps[i] }); n.push(await stored(l.roomId)); }
  eq([n, await exists(l), await rates(l.roomId)], [[2, 2, 2, 0], 0, 0], "S6 等人時有人離開：紀錄還在；最後一人離開、房間刪掉才一起清");
  // 閒置清除
  const idle = await seated(); await cool(); await say(idle, 0);
  const now = Date.now();
  await db.query(`alter table big2_rooms disable trigger user`); await db.query(`update big2_rooms set updated_at = now() - interval '3 days' where id = $1`, [idle.roomId]); await db.query(`alter table big2_rooms enable trigger user`);
  // 假 PostgREST 不支援 or 篩選：換成同樣意思的「很久沒更新」
  const direct = globalThis.fetch;
  globalThis.fetch = ((i: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(i));
    if (u.searchParams.has("or")) { u.searchParams.delete("or"); u.searchParams.set("updated_at", `lt.${new Date(now - 86_400_000).toISOString()}`); }
    return direct(u, init);
  }) as typeof fetch;
  const swept = await sweepIdleRooms(now);
  globalThis.fetch = direct;
  eq([swept.big2, await exists(idle), await stored(idle.roomId)], [1, 0, 0], "S6 閒置太久被清掉的房：聊天也清掉");
  // 別款的聊天不會把大老二的當孤兒；大老二的也不會清掉別款的
  const p = (await post(prCreate, { hostId: "px", rounds: 1, baseScore: 2 })).body as { roomId: string; code: string };
  await post(prJoin, { code: p.code, playerId: "px", name: "px" });
  await cool(); await post(prChat, { roomId: p.roomId, text: "撿紅點" }, "px");
  const k1 = await stored(keep.roomId);
  await say(keep, 1);
  eq([k1, await stored(keep.roomId), await stored(p.roomId)], [1, 2, 1], "S6 還開著的房：別間關房、撿紅點有人講話，大老二的聊天都還在；大老二講話也不會清掉撿紅點的");
  // 清除失敗
  const f = await seated(); await start(f); await cool(); await say(f, 0);
  const real = globalThis.fetch, err = console.error; console.error = () => {};
  globalThis.fetch = (async (i: RequestInfo | URL, init?: RequestInit) => String(i).includes("mj_chat_") ? Promise.reject(new Error("模擬斷線")) : real(i, init)) as typeof fetch;
  await ask(f, 0); let v!: Res; for (const i of [1, 2, 3]) v = await vote(f, i, true);
  globalThis.fetch = real; console.error = err;
  eq([v.body.result, await exists(f), sent.at(-1)!.event], ["granted", 0, "room_closed"], "S6 清聊天失敗：不影響關房和廣播");
  await cool(); await say(keep, 0);
  eq(await stored(f.roomId), 0, "S6 漏清的聊天由下一則聊天順手清掉");
}

// ═══ S7 ═══
{
  const ps = ["oa", "ob", "oc", "od"], keys: Record<string, string> = {};
  const { code: c, roomId } = (await post(legacyCreate, { hostId: "oa" })).body;
  for (const p of ps) keys[p] = (await post(legacyJoin, { code: c, playerId: p, name: p })).body.seatKey;
  const t: T = { roomId, code: c, ps, as: (p) => p };
  const tk = await post(ticket, { game: "big2", roomId, playerId: "oa", seatKey: keys.oa }, null);
  const tk2 = await post(ticket, { game: "big2", roomId, playerId: "oa", seatKey: keys.oa }, "oa");
  const r = [await say(t, 0), await say(t, 0, {}, null), await toss(t, 0, "egg", 1), await past(t, "oa")];
  const confirmId = (await post(readyCheck, { roomId, playerId: "oa", seatKey: keys.oa, proto: 2 }, null)).body.confirm.id;
  for (const p of ps.slice(1)) await post(ready, { roomId, playerId: p, confirmId, proto: 2 }, null);
  const st = [(await finishHand(t, 0, LEFT, keys)).status];
  for (const p of ps) st.push((await post(cont, { roomId, playerId: p, seatKey: keys[p] }, null)).status);
  const s = await getState(roomId, "oa", null);
  eq([[tk.status, tk.body.topics], [tk2.status, tk2.body.topics], r.map(code), st, s.body.status], [[200, [`big2-${c}`]], [200, [`big2-${c}`]], [[403, "not_in_room"], [401, "not_logged_in"], [403, "not_in_room"], [403, "not_allowed"]], Array(5).fill(200), "playing"], "S7 沒綁帳號的舊房：票照舊只有公開頻道；聊天、互動、讀紀錄是一般的 403 不是 500；照常打牌、換下一局");
  // 混坐：兩個舊座位、兩個新座位
  const m = (await post(legacyCreate, { hostId: "ma" })).body;
  for (const p of ["ma", "mb"]) await post(legacyJoin, { code: m.code, playerId: p, name: p });
  for (const p of ["mc", "md"]) { await card.addUser(uidOf(p), p); const j = await post(join, { code: m.code, playerId: p, name: p }); if (j.status !== 200) throw new Error(JSON.stringify(j)); }
  const x: T = { roomId: m.roomId, code: m.code, ps: ["ma", "mb", "mc", "md"], as: (p) => p };
  await cool(); sent.length = 0;
  const g = [await say(x, 2), await toss(x, 2, "egg", 3), await toss(x, 3, "heart", 0), await say(x, 0)];
  const chans = social().map((e) => e.channel);
  eq([g.map(code), chans.includes(`big2-${m.code}`), [2, 3].every((i) => chans.includes(chans[i]))], [[[200, undefined], [200, undefined], [400, "bad_target"], [403, "not_in_room"]], false, true], "S7 新舊座位混坐：有帳號的照樣聊天、互動；丟舊座位 400 bad_target；舊座位自己送 403");
}

// ═══ S8 ═══
{
  const t = await seated();
  const chan = (await topicsOf(t, 3))[1];
  await cool(); await say(t, 3);
  const k = await post(kick, { roomId: t.roomId, playerId: t.ps[0], targetPlayerId: t.ps[3] });
  await cool(); sent.length = 0;
  const r = [await say(t, 3), await toss(t, 3, "egg", 0), await past(t, t.ps[3]), await post(ticket, { game: "big2", roomId: t.roomId, playerId: t.ps[3] }), await toss(t, 0, "egg", 3)];
  const ok = await say(t, 0);
  eq([k.status, r.map(code), ok.status, social().length, social().some((e) => e.channel === chan)], [200, [[403, "not_in_room"], [403, "not_in_room"], [403, "not_allowed"], [403, "forbidden"], [400, "bad_target"]], 200, 3, false], "S8 被請出的人：不能送、不能讀、拿不到票、不能被丟；之後的聊天只送剩下三家，不會送到他原本的頻道");
}

// ═══ S9 ═══
{
  const th = (await import("../../lib/thirteen/server")).privateChannel, pr = (await import("../../lib/pickred/server")).privateChannel;
  const R = "11111111-1111-4111-8111-111111111111", U = "00000000-0000-4000-8000-0000000000a1";
  eq([th(R, "1234", "p1", U), th(R, "1234", "p1", null), pr(R, "1234", "p1", U), pr(R, "1234", "p1", null)],
    ["th-1234-p-nI9I_KEfZMeTM4_pnjQPb96O82sH_0zp", "th-1234-p-syz2dTVAimSF09dWgw_LBmopyeorrWq1", "pr-1234-p-wcE1bcKH8a_KxUTKnIPH6GQNDd5O00-a", "pr-1234-p-MkMqi1kN4Iq9q4NreEo_pRcba_skuC7z"], "S9 抽成共用之後，十三支、撿紅點的座位頻道名稱和 fb51f4a 一模一樣（上線當下開著的桌不會斷）");
}
console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
