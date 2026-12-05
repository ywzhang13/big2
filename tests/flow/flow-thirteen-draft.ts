// 十三支觀戰理牌看牌（2026-12-06 老闆定案；阿妍〈十三支觀戰理牌看牌-唯讀探索與規格〉④、⑦-6）。路由、db 層、SQL 都是真的（PGlite），
// 登入、廣播、觀戰資料表用 tests/support 的替身。即時排列 POST /api/thirteen/draft、觀戰畫面 targetHand、sync=1 的 th_draft_sync：
//   D1 p1 送合法排列、1 位同意看 p1 的觀戰者 → 200 sent:1，剛好 1 筆 th_draft、送到那位的觀戰頻道、牌全是 p1 的
//   D2 沒人看 p3 → 200 sent:0，沒有任何廣播
//   D3 別的座位冒充 p1、觀戰者自己打、沒登入 → 403／403／401，沒有廣播
//   D4 別家的牌、沒發的那張、重複、墩超過張數、格式不對、太大、局數錯、已送出、等人、亮牌後 → 400／413／409，沒有廣播
//   D5 名單：A 看 p1（同意）、B 看 p0（同意）、C 申請 p1 未同意、D 被拒絕、E 已收回 → p1 的排列只到 A；公開頻道、四個座位頻道、B～E 都 0 筆
//   D6 收回 A 之後下一筆不送給他（sent:0、沒有廣播）；A 的 view 403、回應沒有牌
//   D7 sync=1：同意的觀戰者在理牌中 → p1 座位頻道 1 筆 th_draft_sync，內容沒有牌；沒同意、看 p0、已送出、亮牌後 → 沒有這筆
//   D8 整局防外洩：四家都送排列（只有 p1 有人看），觀戰者拿到的所有回應、送到他的觀戰頻道和公開頻道的所有廣播 → p0、p2、p3 的牌 0 張，
//      p1 的牌只在 targetHand 和 th_draft（④-1 四種送出狀況、④-2 廣播、④-3 state API、④-5 看別人）
//   D9 加一色：16 張裡任挑 13 張以內都可以，混入別家的牌 400；targetHand 16 張、送出後 arrangement 13 張（④-7）；下一局 handNo 和牌換新（④-6）
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { requestSpectate, respondSpectate, revokeSpectate } from "../support/stub-spectate-store";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { POST as tickRoute } from "../../app/api/thirteen/tick/route";
import { GET as spViewRoute } from "../../app/api/thirteen/spectate/view/route";
import { POST as draftRoute } from "../../app/api/thirteen/draft/route";
import { clock, NEXT_HAND_MAX_MS } from "../../lib/thirteen/flow";
import { privateChannel, publicChannel } from "../../lib/thirteen/server";
import { spectatorChannelName } from "../../lib/mahjong/access";
import { autoArrange } from "../../lib/thirteen/arrange";
import { ruleOf } from "../support/thirteen-rule";
import type { Card } from "../../lib/thirteen/cards";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
let NOW = Date.parse("2026-12-06T12:00:00Z");
clock.now = () => NOW;

const PIDS = ["p0", "p1", "p2", "p3"];
const uid = (i: number) => `00000000-0000-4000-8000-0000000000d${i}`;
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = { id: uid(i), displayName: `玩家${i}`, pictureUrl: null, isGuest: false }; });
const W = ["A", "B", "C", "D", "E"];
const wid = (w: string) => `00000000-0000-4000-8000-00000000f0${W.indexOf(w)}0`;
W.forEach((w) => { tokens[`tk-${w}`] = { id: wid(w), displayName: `觀戰${w}`, pictureUrl: null, isGuest: false }; });
const auth = (as?: string): Record<string, string> => (as ? { authorization: `Bearer tk-${as}` } : {});
async function post(fn: (r: Request) => Promise<Response>, body: object | string, as?: string) {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", ...auth(as) }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function get(fn: (r: Request) => Promise<Response>, q: string, as?: string) {
  const r = await fn(new Request(`http://x/?${q}`, { headers: auth(as) }));
  return { status: r.status, body: await r.json() };
}
const ids = (cs: Card[]) => cs.map((c) => c.id);
const state = (roomId: string, as: string, playerId: string | null = as) => get(stateRoute, `roomId=${roomId}${playerId ? `&playerId=${playerId}` : ""}`, as);
const view = (roomId: string, as: string, target: string, sync = false) => get(spViewRoute, `roomId=${roomId}&target=${target}${sync ? "&sync=1" : ""}`, as);
/** 每筆排列間隔 250ms（限流每位每秒 5 次） */
const draft = (roomId: string, as: string | undefined, body: object | string) => { NOW += 250; return post(draftRoute, body, as); };
const rowsOf = (cs: Card[], n = [3, 5, 5]) => ({ front: ids(cs.slice(0, n[0])), middle: ids(cs.slice(3, 3 + n[1])), back: ids(cs.slice(8, 8 + n[2])) });
const since = (b: number) => sent.slice(b);
const cardsIn = (x: unknown, cards: string[]) => { const t = JSON.stringify(x); return cards.filter((id) => t.includes(`"${id}"`)); };

async function newMatch(totalHands = 8) {
  const c = await post(createRoute, { hostId: "p0", arrangeSec: 120, totalHands }, "p0");
  for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.body.code, playerId: p, name: `玩家${i}` }, p);
  await post(startRoute, { roomId: c.body.roomId, playerId: "p0" }, "p0");
  const roomId = c.body.roomId as string, code = c.body.code as string;
  const hands: Card[][] = [];
  for (const p of PIDS) hands.push((await state(roomId, p)).body.me.hand);
  const rest = ids((await db.query<{ r: Card[] }>(`select game_state->'rest' r from th_rooms where id = $1`, [roomId])).rows[0].r);
  const handNo = (await state(roomId, "p0")).body.handNo as number;
  return { roomId, code, hands, rest, handNo };
}
async function approve(roomId: string, w: string, target: string, yes = true) {
  const r = await requestSpectate(roomId, wid(w), target, `觀戰${w}`, null);
  if (!r.ok) throw new Error(`申請失敗 ${w}`);
  await respondSpectate(roomId, target, r.requestId, yes);
  return r.requestId;
}
async function submit(roomId: string, p: string) {
  const a = autoArrange((await state(roomId, p)).body.me.hand as Card[], await ruleOf(db, roomId));
  return post(submitRoute, { roomId, playerId: p, front: ids(a.front), middle: ids(a.middle), back: ids(a.back) }, p);
}

// ---------- D1～D7：一桌，A 看 p1、B 看 p0、C 未同意、D 被拒絕、E 已收回 ----------
{
  const m = await newMatch();
  const reqA = await approve(m.roomId, "A", "p1");
  await approve(m.roomId, "B", "p0");
  const rc = await requestSpectate(m.roomId, wid("C"), "p1", "觀戰C", null); // 只申請
  await approve(m.roomId, "D", "p1", false);
  const reqE = await approve(m.roomId, "E", "p1");
  await revokeSpectate(m.roomId, "p1", reqE);
  const chOf = (w: string) => spectatorChannelName(m.code, m.roomId, wid(w));
  const seatCh = PIDS.map((p, i) => privateChannel(m.roomId, m.code, p, uid(i)));
  const p1 = m.hands[1], p1Ids = ids(p1);

  // D1／D5
  let b = sent.length;
  const ok1 = await draft(m.roomId, "p1", { roomId: m.roomId, playerId: "p1", handNo: m.handNo, rows: rowsOf(p1, [2, 3, 0]) });
  const ev1 = since(b);
  eq([rc.ok, ok1.status, ok1.body, ev1.map((e) => [e.event, e.channel === chOf("A"), e.payload.playerId, e.payload.handNo === m.handNo, e.payload.at === NOW]),
    cardsIn(ev1, ids(m.hands.flat())).every((id) => p1Ids.includes(id)), (ev1[0]?.payload.rows as { front: string[] } | undefined)?.front],
    [true, 200, { sent: 1 }, [["th_draft", true, "p1", true, true]], true, p1Ids.slice(0, 2)],
    "D1 p1 送合法排列（還沒排滿也可以）、A 同意看 p1 → 200 sent:1；剛好 1 筆 th_draft 到 A 的觀戰頻道，帶 playerId、handNo、伺服器時間 at、只有 p1 的牌 id");
  const chans = new Set(ev1.map((e) => e.channel));
  eq([chans.has(publicChannel(m.code)), seatCh.map((c) => chans.has(c)), ["B", "C", "D", "E"].map((w) => chans.has(chOf(w)))],
    [false, [false, false, false, false], [false, false, false, false]],
    "D5 名單：p1 的排列只到 A；公開頻道、四個座位頻道、看 p0 的 B、未同意的 C、被拒絕的 D、已收回的 E 都 0 筆");

  // D2
  b = sent.length;
  const ok2 = await draft(m.roomId, "p3", { roomId: m.roomId, playerId: "p3", handNo: m.handNo, rows: rowsOf(m.hands[3]) });
  eq([ok2.status, ok2.body, since(b).length], [200, { sent: 0 }, 0], "D2 沒人看 p3 → 200 sent:0，沒有任何廣播");

  // D3
  b = sent.length;
  const body1 = { roomId: m.roomId, playerId: "p1", handNo: m.handNo, rows: rowsOf(p1, [1, 0, 0]) };
  const d3 = [await draft(m.roomId, "p2", body1), await draft(m.roomId, "A", body1), await draft(m.roomId, undefined, body1)];
  eq([d3.map((r) => [r.status, r.body.error]), since(b).length], [[[403, "not_your_seat"], [403, "not_your_seat"], [401, "not_logged_in"]], 0],
    "D3 別的座位冒充 p1、觀戰者自己打、沒登入 → 403／403／401，沒有廣播");

  // D4（理牌中能測的部分）
  b = sent.length;
  const bad = (rows: unknown, handNo = m.handNo) => draft(m.roomId, "p1", { roomId: m.roomId, playerId: "p1", handNo, rows });
  const d4 = [
    await bad({ front: [m.hands[0][0].id], middle: [], back: [] }),
    await bad({ front: [m.rest[0]], middle: [], back: [] }),
    await bad({ front: [p1Ids[0], p1Ids[0]], middle: [], back: [] }),
    await bad({ front: p1Ids.slice(0, 4), middle: [], back: [] }),
    await bad({ front: [], middle: p1Ids.slice(0, 6), back: [] }),
    await bad({ front: [], middle: [] }),
    await bad({ front: [1], middle: [], back: [] }),
    await bad(rowsOf(p1), m.handNo + 1),
    await draft(m.roomId, "p1", JSON.stringify({ roomId: m.roomId, playerId: "p1", handNo: m.handNo, rows: rowsOf(p1), pad: "x".repeat(2100) })),
    await draft(m.roomId, "p1", "{壞掉的 json"),
  ];
  eq([d4.map((r) => [r.status, r.body.error]), since(b).length],
    [[[400, "not_your_card"], [400, "not_your_card"], [400, "duplicate_card"], [400, "bad_size"], [400, "bad_size"], [400, "bad_input"], [400, "bad_input"],
      [409, "stale_hand"], [413, "too_large"], [400, "bad_request"]], 0],
    "D4 別家的牌、沒發的那張（彩金牌）、重複、頭墩 4 張、中墩 6 張、少一墩、牌不是字串、局數錯、超過 2KB、壞掉的 JSON → 400／409／413，都沒有廣播");

  // 限流：同一位每秒 5 次
  b = sent.length;
  const burst: number[] = [];
  NOW += 2000;
  for (let i = 0; i < 6; i++) burst.push((await post(draftRoute, body1, "p1")).status);
  eq([burst, since(b).length], [[200, 200, 200, 200, 200, 429], 5], "D4 限流：同一位玩家同一秒第 6 筆 429，前 5 筆照送");
  NOW += 2000;

  // D7（理牌中、還沒送出）
  b = sent.length;
  const syncA = await view(m.roomId, "A", "p1", true);
  const syncEv = since(b);
  b = sent.length;
  const noSync = [await view(m.roomId, "C", "p1", true), await view(m.roomId, "A", "p0", true), await view(m.roomId, "D", "p1", true)];
  const noSyncEv = since(b);
  eq([syncA.status, syncEv.map((e) => [e.event, e.channel === seatCh[1], JSON.stringify(e.payload)]), cardsIn(syncEv, [...ids(m.hands.flat()), ...m.rest]),
    noSync.map((r) => r.status), noSyncEv.length],
    [200, [["th_draft_sync", true, JSON.stringify({ handNo: m.handNo })]], [], [403, 403, 403], 0],
    "D7 sync=1：A 理牌中讀 p1 → p1 的座位頻道 1 筆 th_draft_sync { handNo }，沒有任何牌；未同意的 C、A 去看沒同意他的 p0、被拒絕的 D → 403、沒有這筆");

  // D4／D7（p1 送出後）
  await submit(m.roomId, "p1");
  b = sent.length;
  const afterSub = await bad(rowsOf(p1));
  const syncAfterSub = await view(m.roomId, "A", "p1", true);
  eq([afterSub.status, afterSub.body.error, syncAfterSub.status, since(b).length], [409, "already_submitted", 200, 0],
    "D4／D7 p1 送出後：排列 409 already_submitted；A 帶 sync=1 照樣 200 但不送 th_draft_sync；都沒有廣播");

  // D6：收回 A
  await revokeSpectate(m.roomId, "p1", reqA);
  b = sent.length;
  const p0After = await draft(m.roomId, "p0", { roomId: m.roomId, playerId: "p0", handNo: m.handNo, rows: rowsOf(m.hands[0]) }); // B 看 p0 照收
  const p0Ev = since(b);
  const aView = await view(m.roomId, "A", "p1");
  eq([p0After.body, p0Ev.map((e) => e.channel === chOf("B")), aView.status, aView.body.error, cardsIn(aView.body, ids(m.hands.flat()))],
    [{ sent: 1 }, [true], 403, "not_approved", []],
    "D6 收回 A 後 A 的 view 403、回應沒有牌；看 p0 的 B 不受影響，p0 的排列照樣只到 B");
  const revokedA = await approve(m.roomId, "A", "p2"); // A 改看 p2（還沒送出）
  b = sent.length;
  const p1Gone = await draft(m.roomId, "p2", { roomId: m.roomId, playerId: "p2", handNo: m.handNo, rows: rowsOf(m.hands[2], [1, 0, 0]) });
  eq([!!revokedA, p1Gone.body, since(b).map((e) => e.channel === chOf("A"))], [true, { sent: 1 }, [true]], "D6 A 改看 p2 並被同意後，只收到 p2 的排列");

  // 亮牌後
  for (const p of ["p0", "p2", "p3"]) await submit(m.roomId, p);
  b = sent.length;
  const afterRv = await bad(rowsOf(p1));
  const syncRv = await view(m.roomId, "A", "p2", true);
  eq([afterRv.status, afterRv.body.error, syncRv.body.phase, syncRv.body.targetHand, since(b).length], [409, "not_arranging", "revealed", null, 0],
    "D4／D7 亮牌後：排列 409 not_arranging；sync=1 不送 th_draft_sync；targetHand 是 null；都沒有廣播");

  // 等人階段
  const c = await post(createRoute, { hostId: "p0", arrangeSec: 120, totalHands: 8 }, "p0");
  await post(joinRoute, { code: c.body.code, playerId: "p0", name: "玩家0" }, "p0");
  b = sent.length;
  const waiting = await draft(c.body.roomId, "p0", { roomId: c.body.roomId, playerId: "p0", handNo: 0, rows: { front: [], middle: [], back: [] } });
  eq([waiting.status, waiting.body.error, since(b).length], [409, "not_arranging", 0], "D4 等人階段：排列 409 not_arranging，沒有廣播");
}

// ---------- D8／D9：整局防外洩（只有 A 看 p1），四種送出狀況，下一局 ----------
{
  const m = await newMatch();
  const b0 = sent.length;
  await approve(m.roomId, "A", "p1");
  const chA = spectatorChannelName(m.code, m.roomId, wid("A"));
  const p1Ids = ids(m.hands[1]);
  const others = [0, 2, 3].flatMap((i) => ids(m.hands[i]));
  const hidden = [...others, ...m.rest.slice(1)]; // 彩金牌 rest[0] 公開
  const lucky = m.rest[0];
  const responses: unknown[] = [];
  const watchAll = async () => {
    const v = await view(m.roomId, "A", "p1", true);
    const st = await state(m.roomId, "A", null);
    const peek = await view(m.roomId, "A", "p0");
    responses.push(v.body, st.body, peek.body);
    return { v, st, peek };
  };
  const draftAll = async () => {
    for (const [i, p] of PIDS.entries()) {
      const st = (await state(m.roomId, p)).body;
      if (st.players[i].submitted) continue;
      await draft(m.roomId, p, { roomId: m.roomId, playerId: p, handNo: m.handNo, rows: rowsOf(m.hands[i], [2, 4, 3]) });
    }
  };
  const steps: { v: { status: number; body: Record<string, unknown> }; st: { status: number; body: Record<string, unknown> }; peek: { status: number } }[] = [];
  await draftAll(); steps.push(await watchAll());              // 沒人送出
  await submit(m.roomId, "p0"); await draftAll(); steps.push(await watchAll()); // 別家送出
  await submit(m.roomId, "p1"); await draftAll(); steps.push(await watchAll()); // p1 送出
  await submit(m.roomId, "p2"); await draftAll(); steps.push(await watchAll()); // 除了一家都送出
  const beforeReveal = sent.slice(b0);
  const toA = beforeReveal.filter((e) => e.channel === chA), toPublic = beforeReveal.filter((e) => e.channel === publicChannel(m.code));
  const stripTH = (x: unknown) => JSON.parse(JSON.stringify(x), (k, v) => (k === "targetHand" ? undefined : v));
  eq([steps.map((s) => [s.v.status, s.v.body.me, s.st.status, s.peek.status]),
    cardsIn([responses, toA, toPublic], hidden), cardsIn([stripTH(responses), toA.filter((e) => e.event !== "th_draft"), toPublic], p1Ids),
    toA.every((e) => e.event === "th_draft" && e.payload.playerId === "p1"), toA.length > 0,
    steps.map((s) => (s.st.body.me ?? null)), cardsIn(steps.map((s) => s.st.body), p1Ids)],
    [[[200, null, 200, 403], [200, null, 200, 403], [200, null, 200, 403], [200, null, 200, 403]],
      [], [], true, true, [null, null, null, null], []],
    "D8 整局防外洩：沒人送出／別家送出／p1 送出／只剩一家，四種情況下觀戰者的 view、state、偷看 p0（403）回應，加上他觀戰頻道和公開頻道的所有廣播，p0、p2、p3 的牌和沒發的牌 0 張；p1 的牌只在 targetHand 和 th_draft；state API 連 p1 的牌都沒有；觀戰頻道只收到 p1 的 th_draft");
  eq(lucky === (steps[0].v.body.luckyCard as Card).id, true, "D8 彩金牌照舊公開（view 的 luckyCard），所以不算在上面的 0 張裡");

  // D9 加一色：16 張裡任挑 13 張以內都可以；混別家的牌 400
  const v0 = steps[0].v.body.targetHand as { hand: Card[]; arrangement: unknown };
  const v2 = steps[2].v.body.targetHand as { hand: Card[]; arrangement: { front: Card[]; middle: Card[]; back: Card[] } };
  const p3 = m.hands[3];
  const pick = [...p3.slice(3, 16)]; // 跳過前 3 張、用後 13 張
  const d9ok = await draft(m.roomId, "p3", { roomId: m.roomId, playerId: "p3", handNo: m.handNo, rows: { front: ids(pick.slice(0, 3)), middle: ids(pick.slice(3, 8)), back: ids(pick.slice(8, 13)) } });
  const d9bad = await draft(m.roomId, "p3", { roomId: m.roomId, playerId: "p3", handNo: m.handNo, rows: { front: [m.hands[1][0].id], middle: ids(pick.slice(3, 8)), back: [] } });
  eq([p3.length, v0.hand.length, v0.arrangement, ids(v0.hand).sort().join() === [...p1Ids].sort().join(), v2.arrangement && [...v2.arrangement.front, ...v2.arrangement.middle, ...v2.arrangement.back].length,
    d9ok.status, d9bad.status, d9bad.body.error],
    [16, 16, null, true, 13, 200, 400, "not_your_card"],
    "D9 加一色：targetHand 是 p1 的 16 張、送出前 arrangement null、送出後 13 張；p3 從 16 張裡挑後 13 張排列 200；混入 p1 的牌 400 not_your_card");

  // 亮牌 → 下一局：handNo、牌換新
  await submit(m.roomId, "p3");
  const rv = await view(m.roomId, "A", "p1");
  NOW += NEXT_HAND_MAX_MS + 1000;
  await post(tickRoute, { roomId: m.roomId, playerId: "p0" }, "p0");
  const next = await view(m.roomId, "A", "p1");
  const newHand = (await state(m.roomId, "p1")).body.me.hand as Card[];
  const nth = next.body.targetHand as { handNo: number; hand: Card[] } | null;
  eq([rv.body.phase, rv.body.targetHand, next.body.phase, nth?.handNo, ids(nth?.hand ?? []).sort().join() === ids(newHand).sort().join()],
    ["revealed", null, "arranging", m.handNo + 1, true], "D9 亮牌後 targetHand null；下一局 handNo +1，targetHand 換成 p1 新一局的牌");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
