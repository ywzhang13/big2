// 大老二 LINE 登入、局數、房卡、整場總結算（決策 135、136、139，老柯 2026-12-14）。
// 記憶體 PostgreSQL（PGlite）跑正式站現況＋20261214_big2_rounds.sql；大老二路由、大老二和對局紀錄的 store 都是真程式碼（真的 supabase-js）。
// 房卡帳是另一個記憶體 PostgreSQL（stub-roomcard-store），跑真的扣卡函式（含 20261214_big2_room_cards.sql）。
//   A 登入與開房：沒登入 401、被停權 403、局數只收 4／8／16（沒帶＝8）；入座認帳號、記大頭照；別人的帳號讀不到狀態、不能替人動作
//   B 4 局整場：每局發牌後四家各扣 1 張（整場剛好 4 張）；總結算和逐局加總一致；第 5 局開不了；重新整理拿得到總結算；歷史紀錄有這場
//   C 同時按、重送：只發一次牌、局號只 +1、每人只扣 1 張
//   D 老闆不扣、餘額可以是負數；沒開成的不扣；有人被停權不能開局，打到一半被停權照常打完
//   E 中途回大廳：my-room 查得到自己的房，換手機用新的玩家 id 也回原座位；踢人、滿房、房主座位
//   F 整場打完但關房失敗：讀狀態照樣有總結算，之後再讀就補關；中途結束用已經打完的局算總結算
//   G 上線前開的舊房：照舊一直打、不扣卡、沒有局數和總結算
//   T 名次同分並列
//   N 房號四位數、取不到安全亂數就開不了房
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
const { asUser, tokens, uidOf } = await import("../support/stub-auth");
const { sent } = await import("../support/stub-broadcast");
const card = await import("../support/stub-roomcard-store");
const { fixCrypto } = await import("../support/fixed-crypto");
const { OWNER_USER_ID } = await import("../../lib/mahjong/zimoFx/rules");
const { big2RoundScores } = await import("../../lib/big2/scoring");
const { big2Final } = await import("../../lib/big2/match");
const { legacyCreate, legacyJoin } = await import("../support/big2-legacy");
type Final = import("../../lib/big2/match").Big2Final;
type Card = import("../../lib/big2/constants").Card;

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const db = await setupThirteenDb();
for (const f of ["20261120_big2_start_confirm", "20261127_big2_rls_enforce", "20261202_big2_room_kick", "20261213_big2_base_score", "20261213_big2_deal", "20261214_big2_rounds"])
  await db.exec(readFileSync(path.join(MIG, `${f}.sql`), "utf8"));
// 資料庫請求加一點點隨機延遲（同時送出的請求才會交錯）；failClose＝關房函式回錯誤
let failClose = false;
const dbFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  await new Promise((r) => setTimeout(r, Math.random() * 3));
  if (failClose && String(input).includes("/rpc/close_room_with_record")) return new Response(JSON.stringify({ code: "XX000", message: "模擬資料庫錯誤" }), { status: 500, headers: { "content-type": "application/json" } });
  return dbFetch(input, init);
}) as typeof fetch;

const route = async (n: string) => (await import(`../../app/api/${n}/route`)) as Record<"POST" | "GET", (r: Request) => Promise<Response>>;
const [create, join, kick, readyCheck, ready, play, cont] = await Promise.all(["create", "join", "kick", "ready-check", "ready", "play", "continue"].map(async (n) => (await route(`game/${n}`)).POST));
const stateGet = (await route("game/state")).GET, myRoomGet = (await route("game/my-room")).GET, recordsGet = (await route("records")).GET;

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

// ═══ N 房號（決策 157 改用安全亂數） ═══
{
  await card.addUser(uidOf("code-host"), "code-host");
  const rooms = async () => (await db.query<{ n: number }>("select count(*)::int n from big2_rooms")).rows[0].n;
  const open = async (u: number) => { const restore = fixCrypto(() => (u + 0.5) / 2 ** 32); const r = await post(create, { hostId: "code-host" }); restore(); return r.body.code; };
  eq([await open(0), await open(4500), await open(8999)], ["1000", "5500", "9999"], "N1 大老二房號照舊是 1000～9999 的四位數：亂數最小 1000、最大 9999");
  const before = await rooms(), desc = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
  const r = await post(create, { hostId: "code-host" });
  Object.defineProperty(globalThis, "crypto", desc);
  eq([r.status, await rooms() - before], [500, 0], "N2 取不到安全亂數：大老二開房失敗、沒有建出房間，不退回一般亂數");
}

interface T { roomId: string; code: string; ps: string[]; as: (p: string) => string }
let n = 0;
/** 開房＋四家入座；owner＝第四家是老闆帳號 */
async function seated(extra: object = { totalHands: 4 }, owner = false): Promise<T> {
  const ps = ["a", "b", "c", "d"].map((x) => `${x}-${++n}`);
  if (owner) tokens[`tok:${ps[3]}`] = { id: OWNER_USER_ID, displayName: null, pictureUrl: null, isGuest: false };
  const as = (p: string) => (owner && p === ps[3] ? `tok:${p}` : p);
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
const row = async (t: { roomId: string }) => (await db.query<{ status: string; hand_no: number; total_hands: number | null; scores: Record<string, number> }>(`select status, hand_no, total_hands, scores from big2_rooms where id = $1`, [t.roomId])).rows[0];
const hands = async (t: { roomId: string }) => (await db.query<{ hand: Card[] }>(`select hand from big2_players where room_id = $1 order by seat`, [t.roomId])).rows.map((r) => r.hand);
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
const ledger = async (t: { roomId: string }) => (await (await card.db()).query<{ user_id: string; hand_no: number; delta: number; balance_after: number; game: string }>(
  `select user_id, hand_no, delta, balance_after, game from room_card_ledger where room_id = $1 order by id`, [t.roomId])).rows;
/** 每家被扣的局號 */
const charged = async (t: T) => { const l = await ledger(t); return t.ps.map((p) => l.filter((x) => x.user_id === uidOf(p)).map((x) => x.hand_no)); };
const suspend = (p: string, on: boolean) => card.setSuspended(OWNER_USER_ID, uidOf(p), on, uidOf(`${p}-${on}-op`));
const rooms = async () => (await db.query<{ n: number }>(`select count(*)::int n from big2_rooms`)).rows[0].n;

const LEFT: Card[][] = [["4C"], ["5C", "6C"], ["4D", "6D", "7C", "8C", "9C", "10C", "2C"]]; // 1 份、2 份、7×2×2＝28 份（被加倍）

// ═══ A ═══
{
  await card.addUser(uidOf("x"), "x");
  const before = await rooms();
  const anon = await post(create, { hostId: "x", totalHands: 4 }, null);
  const bad = [];
  for (const v of [5, 0, "8", null, 12, true, [8]]) { const r = await post(create, { hostId: "x", totalHands: v }); bad.push([r.status, r.body.error]); }
  await suspend("x", true);
  const sus = await post(create, { hostId: "x" });
  eq([anon.status, anon.body.error, bad, sus.status, sus.body.error, await rooms()], [401, "not_logged_in", Array(7).fill([400, "bad_total_hands"]), 403, "suspended", before],
    "A1 開房：沒登入 401、局數 5／0／字串／null／12 都 400 bad_total_hands、被停權 403，都沒建出房間");
  const t = await seated();
  const susJoin = await post(join, { code: t.code, playerId: "x", name: "x" });
  await suspend("x", false);
  const out = [];
  for (const v of [{}, { totalHands: 4 }, { totalHands: 8 }, { totalHands: 16 }]) { const r = await post(create, { hostId: "x", ...v }); out.push([r.status, (await row(r.body)).total_hands, (await row(r.body)).hand_no]); }
  eq([out, susJoin.status, susJoin.body.error], [[[200, 8, 0], [200, 4, 0], [200, 8, 0], [200, 16, 0]], 403, "suspended"], "A2 局數沒帶＝8，4／8／16 照存，還沒開局是第 0 局；被停權的人不能加入");
}
{
  tokens["tok:pic"] = { id: uidOf("pic"), displayName: null, pictureUrl: "https://profile.line-scdn.net/pic", isGuest: false };
  tokens["tok:http"] = { id: uidOf("http"), displayName: null, pictureUrl: "http://evil/pic", isGuest: false };
  const r = (await post(create, { hostId: "pic", totalHands: 4 }, "tok:pic")).body;
  const anon = await post(join, { code: r.code, playerId: "pic", name: "阿明" }, null);
  const steal = await post(join, { code: r.code, playerId: "pic", name: "阿明" }, "http");
  const names = [];
  for (const name of ["", "   ", "一二三四五六七八九", 5]) names.push((await post(join, { code: r.code, playerId: "pic", name }, "tok:pic")).body.error);
  const ok = await post(join, { code: r.code, playerId: "pic", name: " 阿明 " }, "tok:pic");
  const two = await post(join, { code: r.code, playerId: "http", name: "阿華" }, "tok:http");
  const taken = await post(join, { code: r.code, playerId: "http", name: "阿偷" }, "thief");
  sent.length = 0;
  const again = await post(join, { code: r.code, playerId: "新手機", name: "小明" }, "tok:pic");
  eq([anon.status, anon.body.error, steal.status, steal.body.error, names, taken.status, taken.body.error], [401, "not_logged_in", 403, "host_reserved", Array(4).fill("bad_name"), 409, "player_taken"],
    "A3 入座：沒登入 401；別人的帳號拿房主的玩家 id 403 host_reserved、拿已入座的玩家 id 409 player_taken；名字空白、超過 8 個字 400 bad_name");
  eq([ok.body, two.body.seat, "seatKey" in ok.body, again.body, sent.map((e) => [e.event, e.payload.renamed, e.payload.name])],
    [{ seat: 0, roomId: r.roomId, playerId: "pic" }, 1, false, { seat: 0, roomId: r.roomId, playerId: "pic", rejoined: true }, [["player_joined", true, "小明"]]],
    "A4 同一個帳號換手機（新的玩家 id）回原座位、回原本的 playerId；等人時改名有廣播；不再發入座憑證");
  const s = await getState(r.roomId, "pic", "tok:pic"), noLogin = await getState(r.roomId, "pic", null), other = await getState(r.roomId, "pic", "tok:http");
  eq([s.body.players.map((p: { name: string; avatarUrl: string | null }) => [p.name, p.avatarUrl]), s.body.handNo, s.body.totalHands, noLogin.status, noLogin.body.error, other.status, other.body.error],
    [[["小明", "https://profile.line-scdn.net/pic"], ["阿華", null]], 0, 4, 401, "not_logged_in", 403, "not_your_seat"],
    "A5 讀狀態：有名字、大頭照（不是 https 的不收）、第幾局、共幾局；沒登入 401、別人的帳號 403");
}

// ═══ B 4 局整場 ═══
{
  const t = await seated({ totalHands: 4, baseScore: 10 });
  sent.length = 0;
  await start(t);
  const winners = [0, 1, 1, 3], sum = [0, 0, 0, 0], bad: string[] = [], seen: unknown[] = [];
  const dbl = [0, 0, 0, 0];
  let last: Res = { status: 0, body: null };
  for (let h = 1; h <= 4; h++) {
    const real = await hands(t);
    for (let i = 0; i < 4; i++) { // 出牌中：整包回應找不到任何一張別家的牌
      const s = await getState(t.roomId, t.ps[i]);
      const text = JSON.stringify({ ...s.body, myHand: undefined });
      if (JSON.stringify(s.body.myHand) !== JSON.stringify(real[i])) bad.push(`第 ${h} 局 ${i} 拿到的不是自己的牌`);
      if (real.flat().some((c) => text.includes(`"${c}"`))) bad.push(`第 ${h} 局 ${i} 看得到別家的牌`);
      if (i === 0) seen.push([s.body.handNo, s.body.totalHands, (await charged(t)).map((x) => x.length)]);
    }
    last = await finishHand(t, winners[h - 1], LEFT);
    const go = sent.filter((e) => e.event === "game_over").at(-1)!.payload as { hands: Record<string, Card[]> };
    const round = big2RoundScores(t.ps.map((p) => ({ player_id: p, hand: go.hands[p] })), 10);
    t.ps.forEach((p, i) => { sum[i] += round[p]; if (go.hands[p].length >= 7) dbl[i]++; });
    if (h < 4) {
      const st = await nextAll(t);
      if (st.some((x) => x !== 200)) bad.push(`第 ${h} 局之後按下一局 ${st}`);
      if (JSON.stringify(t.ps.map((p) => sent.filter((e) => e.event === "game_start").at(-1)!.payload.scores as Record<string, number>).map((s, i) => s[t.ps[i]])) !== JSON.stringify(sum)) bad.push(`第 ${h} 局累計不對`);
    }
  }
  eq([bad, seen], [[], [1, 2, 3, 4].map((h) => [h, 4, [h, h, h, h]])], "B1 每局出牌中：讀狀態只有自己的牌；第幾局／共幾局正確；每發一局四家各多扣 1 張，累計分數正確");
  const l = await ledger(t);
  eq([await charged(t), l.length, [...new Set(l.map((x) => `${x.game}${x.delta}`))], Math.min(...l.map((x) => x.balance_after))], [Array(4).fill([1, 2, 3, 4]), 16, ["big2-1"], -4], "B2 4 局整場：四家各扣剛好 4 張（第 1～4 局各 1 張），沒充值的餘額是 -4");
  const f = last.body.final as Final;
  eq([f.totalHands, f.handsPlayed, f.baseScore, t.ps.map((_, i) => f.rows.find((r) => r.seat === i)!.totalScore)], [4, 4, 10, sum], "B3 總結算四家總分＝逐局加總（用每局 game_over 亮的牌另外算一次）");
  eq([t.ps.map((_, i) => f.rows.find((r) => r.seat === i)!).map((r) => [r.playerName, r.wins, r.doubled]), f.rows.map((r) => r.rank), f.rows.every((r, i) => i === 0 || f.rows[i - 1].totalScore >= r.totalScore)],
    [t.ps.map((p, i) => [p, winners.filter((w) => w === i).length, dbl[i]]), [1, 2, 3, 4], true], "B3 名次、贏幾局、被加倍幾局都對，照名次排");
  eq([sent.filter((e) => e.event === "game_over").at(-1)!.payload.final, sent.filter((e) => e.event === "room_closed").map((e) => (e.payload as { final?: unknown }).final)], [f, [f]], "B3 最後一局的 game_over、關房廣播都帶同一份總結算");
  const starts = sent.filter((e) => e.event === "game_start").length;
  const fifth = await Promise.all([0, 1, 2, 3].map((i) => next(t, i)));
  eq([fifth.map((r) => [r.status, JSON.stringify(r.body.record?.final) === JSON.stringify(f)]), sent.filter((e) => e.event === "game_start").length - starts, (await ledger(t)).length], [Array(4).fill([410, true]), 0, 16], "B4 第 5 局開不了：四家按下一局都 410 附總結算，沒有發牌、沒有再扣");
  const re = await Promise.all([getState(t.roomId, t.ps[1]), post(join, { code: t.code, playerId: t.ps[2], name: "c" }), getState(t.roomId, t.ps[1])]);
  eq(re.map((r) => [r.status, r.body.record?.endReason, JSON.stringify(r.body.record?.final) === JSON.stringify(f)]), Array(3).fill([410, "completed", true]), "B5 重新整理（讀狀態、用房號回來）：410，總結算還在");
  const h = await get(recordsGet, "game=big2", t.ps[1]);
  const it = h.body.items[0];
  eq([h.status, h.body.counts.big2, it.game, it.roomCode, it.totalHands, it.handsPlayed, it.endReason, it.myScore, it.players.map((p: { totalScore: number }) => p.totalScore)], [200, 1, "big2", t.code, 4, 4, "completed", sum[1], sum], "B6 歷史紀錄有這一場：局數、打了幾局、自己和四家的分數");
  eq((await get(myRoomGet, "", t.ps[0])).body, { room: null }, "B7 打完之後沒有進行中的房");
}

// ═══ C 同時按、重送 ═══
{
  const bad: string[] = [];
  for (let i = 0; i < 15; i++) {
    const t = await seated();
    const id = await openConfirm(t);
    sent.length = 0;
    const agree = (k: number) => post(ready, { roomId: t.roomId, playerId: t.ps[k], confirmId: id, proto: 2 });
    await Promise.all([1, 2, 3, 3, 2, 1].map(agree));
    const one = [(await row(t)).hand_no, sent.filter((e) => e.event === "game_start").length, await charged(t)];
    if (JSON.stringify(one) !== JSON.stringify([1, 1, Array(4).fill([1])])) bad.push(`第一局 ${JSON.stringify(one)}`);
    await finishHand(t, 0, LEFT);
    sent.length = 0;
    await Promise.all([0, 1, 2, 3, 3, 2, 1, 0].map((k) => next(t, k)));
    await next(t, 3); // 晚到的重送
    const all = (await hands(t)).flat();
    const two = [(await row(t)).hand_no, sent.filter((e) => e.event === "game_start").length, await charged(t), new Set(all).size];
    if (JSON.stringify(two) !== JSON.stringify([2, 1, Array(4).fill([1, 2]), 52])) bad.push(`下一局 ${JSON.stringify(two)}`);
  }
  eq(bad, [], "C1 三家同時同意各送兩次、四家同時按下一局各送兩次再補一次（各 15 輪）：只發一次牌、局號 +1、每人只扣 1 張");
}

// ═══ D 房卡與停權 ═══
{
  const t = await seated({ totalHands: 4 }, true);
  await card.topup(OWNER_USER_ID, uidOf(t.ps[0]), 10, uidOf("d-top"));
  const confirmId = await openConfirm(t);
  const anon = await post(ready, { roomId: t.roomId, playerId: t.ps[1], confirmId, proto: 2 }, null);
  const other = await post(ready, { roomId: t.roomId, playerId: t.ps[1], confirmId, proto: 2 }, t.ps[2]);
  for (const p of t.ps.slice(1, 3)) await post(ready, { roomId: t.roomId, playerId: p, confirmId, proto: 2 });
  eq([anon.status, other.status, (await ledger(t)).length], [401, 403, 0], "D1 替別人按同意：沒登入 401、別的帳號 403；四家沒到齊、沒發牌就不扣");
  await suspend(t.ps[1], true);
  sent.length = 0;
  const last = await post(ready, { roomId: t.roomId, playerId: t.ps[3], confirmId, proto: 2 }, t.as(t.ps[3]));
  const begin = await post(readyCheck, { roomId: t.roomId, playerId: t.ps[0], proto: 2 });
  eq([last.status, last.body.error, last.body.players, (await row(t)).status, sent.map((e) => [e.event, e.payload.reason]), begin.status, begin.body.error, (await ledger(t)).length],
    [403, "player_suspended", [{ seat: 1, name: t.ps[1] }], "waiting", [["ready_check_cancelled", "suspended"]], 403, "player_suspended", 0], "D2 有人被停權：最後一家同意時不開局、回到等人；房主也不能再發起；不扣卡");
  await suspend(t.ps[1], false);
  await start(t);
  await card.setSuspended(OWNER_USER_ID, uidOf(t.ps[1]), true, uidOf("d-mid"));
  await finishHand(t, 0, LEFT);
  eq([await nextAll(t), (await row(t)).hand_no], [[200, 200, 200, 200], 2], "D3 打到一半才被停權：照常打、照常開下一局");
  const l = await ledger(t), bal = await card.accounts(t.ps.map(uidOf));
  eq([await charged(t), l.some((x) => x.user_id === OWNER_USER_ID), t.ps.map((p) => bal.get(uidOf(p))?.balance ?? null)], [[[1, 2], [1, 2], [1, 2], []], false, [8, -2, -2, null]], "D4 兩局各扣 1 張，老闆帳號不扣；有充值的剩 8、沒充值的 -2");
}

// ═══ E 回到房間 ═══
{
  const t = await seated();
  const waiting = (await get(myRoomGet, "", t.ps[1])).body.room;
  await start(t);
  const mine = (await get(myRoomGet, "", t.ps[1])).body.room;
  const back = await post(join, { code: mine.code, playerId: "別支手機", name: "改名" }, t.ps[1]);
  const s = await getState(t.roomId, back.body.playerId, t.ps[1]);
  await finishHand(t, 0, LEFT);
  const between = (await get(myRoomGet, "", t.ps[1])).body.room;
  tokens["tok:guest"] = { id: uidOf("guest"), displayName: null, pictureUrl: null, isGuest: true };
  const anon = await get(myRoomGet, "", null), guest = await get(myRoomGet, "", "tok:guest");
  const base = { roomId: t.roomId, code: t.code };
  eq([waiting, mine, between], [
    { ...base, status: "waiting", seat: 1, playerId: t.ps[1], handNo: 0, totalHands: 4 },
    { ...base, status: "playing", seat: 1, playerId: t.ps[1], handNo: 1, totalHands: 4 },
    { ...base, status: "finished", seat: 1, playerId: t.ps[1], handNo: 1, totalHands: 4 }], "E1 my-room：等人、出牌中、局間都查得到自己的房和座位");
  eq([back.body, s.body.myHand.length, s.body.players[1].name, anon.status, anon.body.error, guest.body], [{ seat: 1, roomId: t.roomId, playerId: t.ps[1], rejoined: true }, 13, t.ps[1], 401, "not_logged_in", { room: null }],
    "E2 換手機回來：回原座位、拿得到手牌，開打後不改名；沒登入 401、遊客沒有");
  const late = await post(join, { code: t.code, playerId: "late", name: "晚到" });
  eq([late.status, late.body.error], [409, "game_in_progress"], "E3 開打後陌生人不能加入");
}
{
  const t = await seated();
  const full = await post(join, { code: t.code, playerId: "fifth", name: "第五" });
  const k = await post(kick, { roomId: t.roomId, playerId: t.ps[0], targetPlayerId: t.ps[2] });
  const b = await post(join, { code: t.code, playerId: "換瀏覽器", name: "c" }, t.ps[2]);
  eq([full.status, k.status, b.status, b.body.error, (await get(myRoomGet, "", t.ps[2])).body.room], [400, 200, 403, "kicked", null], "E4 第五個人 400；被踢的帳號換玩家 id 也回不來，my-room 沒有這間");
}

// ═══ F 關房失敗、中途結束 ═══
{
  const t = await seated();
  await start(t);
  for (let h = 1; h < 4; h++) { await finishHand(t, h % 4, LEFT); await nextAll(t); }
  failClose = true;
  const err = console.error; console.error = () => {};
  const last = await finishHand(t, 0, LEFT);
  const s = await getState(t.roomId, t.ps[1]);
  const c = await next(t, 0);
  const mine = (await get(myRoomGet, "", t.ps[1])).body.room;
  failClose = false; console.error = err;
  const j = JSON.stringify(last.body.final);
  eq([last.status, s.status, s.body.status, JSON.stringify(s.body.final) === j, c.status, c.body.error, mine, (await charged(t)).map((x) => x.length)], [200, 200, "finished", true, 409, "match_over", null, [4, 4, 4, 4]],
    "F1 整場打完但關房失敗：讀狀態照樣有總結算，下一局 409 match_over，不算進行中的房，不多扣");
  const after = await getState(t.roomId, t.ps[1]);
  eq([after.status, JSON.stringify(after.body.record?.final) === j, (await row(t)) === undefined], [410, true, true], "F2 之後再讀狀態就補關房、補紀錄，410 附同一份總結算");
}
{
  const { closeBig2Room } = await import("../../lib/records/close");
  const { loadRoomPlayers, loadRoomState } = await import("../../lib/big2/roomStore");
  const t = await seated();
  await start(t);
  await finishHand(t, 2, LEFT); await nextAll(t); // 第 2 局打到一半
  const r = await loadRoomState(t.roomId);
  await closeBig2Room(r, (await loadRoomPlayers(t.roomId))!, "dissolved", { rowVersion: Number(r.row_version) });
  const rec = (await getState(t.roomId, t.ps[0])).body.record;
  eq([rec.endReason, rec.final.handsPlayed, rec.final.totalHands, rec.final.rows[0].seat, rec.final.rows[0].totalScore], ["dissolved", 1, 4, 2, 155], "F3 中途結束：用已經打完的局出總結算（沒打完的那局不算），下一張卡的解散可以直接用");
}

// ═══ G 舊房 ═══
{
  const ps = ["oa", "ob", "oc", "od"], keys: Record<string, string> = {};
  const { code, roomId } = (await post(legacyCreate, { hostId: "oa" })).body;
  for (const p of ps) keys[p] = (await post(legacyJoin, { code, playerId: p, name: p })).body.seatKey;
  const t: T = { roomId, code, ps, as: (p) => p };
  const confirmId = (await post(readyCheck, { roomId, playerId: "oa", seatKey: keys.oa, proto: 2 }, null)).body.confirm.id;
  for (const p of ps.slice(1)) await post(ready, { roomId, playerId: p, confirmId, proto: 2 }, null);
  const st: number[] = [];
  for (let h = 0; h < 5; h++) {
    st.push((await finishHand(t, 0, LEFT, keys)).status);
    for (const p of ps) st.push((await post(cont, { roomId, playerId: p, seatKey: keys[p] }, null)).status);
  }
  const url = `http://x/api?roomId=${roomId}&playerId=oa`;
  const s = await read(await stateGet(Object.assign(new Request(url, { headers: { "x-big2-seat-key": keys.oa } }), { nextUrl: new URL(url) })));
  eq([[...new Set(st)], s.body.status, s.body.handNo, s.body.totalHands, "final" in s.body, s.body.myHand.length, s.body.scores.oa, (await ledger(t)).length], [[200], "playing", null, null, false, 13, 31 * 5 * 5, 0],
    "G1 上線前開的舊房：不用登入、只帶入座憑證，連打 5 局照常、分數照舊累計、沒有局數和總結算、一張都不扣");
}

// ═══ T 並列 ═══
{
  const f = big2Final([0, 1, 2, 3].map((seat) => ({ seat, playerName: `p${seat}` })), { totalHands: 4, baseScore: 5, history: [{ handNo: 1, winner: 2, scores: [-5, -5, 20, -10], doubled: [false, false, false, true] }] });
  eq(f.rows.map((r) => [r.seat, r.rank, r.wins, r.doubled]), [[2, 1, 1, 0], [0, 2, 0, 0], [1, 2, 0, 0], [3, 4, 0, 1]], "T1 同分並列：1、2、2、4");
}
console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
