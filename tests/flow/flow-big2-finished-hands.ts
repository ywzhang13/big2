// 大老二結算時讀狀態回四家剩牌（決策 128，老闆 2026-12-13）：結算畫面重新整理後還看得到。
// 記憶體 PostgreSQL（PGlite）跑真的 schema，大老二路由和 lib/big2/*Store.ts 都是真程式碼。
//   H1 等人、開局確認、出牌中都沒有 finishedHands（帶不帶入座憑證都一樣）
//   H2 結算：四家剩牌和資料庫、game_over 廣播一致，贏家是空陣列；H3 不在這房 403、沒有剩牌
//   H4 開下一局的過程：每寫一筆資料庫的前後都讀一次狀態，讀到的只能是上一局的剩牌，不能有新手牌；
//      讀狀態讀到一半（讀完房間、還沒讀手牌）剛好發了下一局，也不能回新手牌
//   H5 下一局開始後不再回；下一局結束回的是下一局的剩牌
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") { // 大老二 store 要走真程式碼，自己重開一個行程
  const register = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../support/register.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", register, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, TEST_BIG2_REAL_DB: "1" } });
  process.stdout.write((r.stdout ?? "") + (r.stderr ?? ""));
  process.exit(r.status ?? 1);
}

const { PGlite } = await import("@electric-sql/pglite");
const { readFileSync } = await import("node:fs");
const { installPostgrest } = await import("../support/thirteen-postgrest");
const { SUPABASE_SETUP } = await import("../support/pg-mj");
const { sent } = await import("../support/stub-broadcast");

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = new PGlite();
await db.exec(SUPABASE_SETUP);
for (const f of ["schema.sql", "mahjong-schema.sql", "migrations/20261016_match_records.sql", "migrations/20261017_mahjong_login.sql",
  "migrations/20261019_mahjong_rls_enforce.sql", "migrations/20261120_big2_start_confirm.sql", "migrations/20261127_big2_rls_enforce.sql",
  "migrations/20261202_big2_room_kick.sql", "migrations/20261213_big2_deal.sql", "migrations/20261213_big2_base_score.sql", "migrations/20261214_big2_rounds.sql"]) await db.exec(readFileSync(path.join(SUPA, f), "utf8"));
const BASE = "http://big2-finished.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
installPostgrest(db, BASE, { anonKey: "test-anon-key" });
// 每一筆改資料庫的請求（PATCH、發牌函式）前後插一個動作；probe 裡自己的請求不再觸發。beforeHands：下一次讀四家手牌之前插一個動作（只一次）
let probe: (() => Promise<void>) | null = null, beforeHands: (() => Promise<void>) | null = null;
const dbFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (beforeHands && /big2_players\?select=.*hand/.test(url)) { const f = beforeHands; beforeHands = null; await f(); }
  const p = init?.method === "PATCH" || url.includes("/rpc/big2_deal") ? probe : null;
  const guarded = async () => { if (!p) return; probe = null; try { await p(); } finally { probe = p; } };
  await guarded();
  const r = await dbFetch(input, init);
  await guarded();
  return r;
}) as typeof fetch;

const { legacyCreate: create, legacyJoin: join } = await import("../support/big2-legacy"); // 上線 LINE 登入前開的舊房（沒局數、沒帳號）：新版後端照舊規則跑
const { GET: state } = await import("../../app/api/game/state/route");
const { POST: readyCheck } = await import("../../app/api/game/ready-check/route");
const { POST: ready } = await import("../../app/api/game/ready/route");
const { POST: play } = await import("../../app/api/game/play/route");
const { POST: cont } = await import("../../app/api/game/continue/route");

type Hands = Record<string, string[]>;
type Res = { status: number; body: Record<string, unknown> & { finishedHands?: Hands } };
const post = (fn: (r: Request) => Promise<Response>, body: unknown): Promise<Res> =>
  fn(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const ps = ["a", "b", "c", "d"];
const { code, roomId } = (await post(create, { hostId: "a" })).body as unknown as { code: string; roomId: string };
const keys: Record<string, string> = {};
for (const p of ps) keys[p] = (await post(join, { code, playerId: p, name: "N" + p })).body.seatKey as string;
const getState = async (playerId: string, seatKey?: string): Promise<Res> => {
  const url = `http://x/api/game/state?roomId=${roomId}&playerId=${playerId}`;
  const r = await state(Object.assign(new Request(url, { headers: seatKey ? { "x-big2-seat-key": seatKey } : {} }), { nextUrl: new URL(url) }) as unknown as Parameters<typeof state>[0]);
  return { status: r.status, body: await r.json() };
};
const dbHands = async (): Promise<Hands> => Object.fromEntries((await db.query<{ player_id: string; hand: string[] }>(
  `select player_id, hand from big2_players where room_id = $1 order by seat`, [roomId])).rows.map((r) => [r.player_id, r.hand]));
/** [狀態, 帶憑證有沒有 finishedHands, 不帶憑證有沒有] */
const look = async () => { const x = await getState("b", keys.b), y = await getState("b"); return [x.body.status, "finishedHands" in x.body, "finishedHands" in y.body]; };
/** winner 剩一張、自由出牌出掉就結束；其他三家的手牌不動 */
async function finishHand(winner: string): Promise<Hands> {
  const h = await dbHands();
  const card = h[winner][0];
  await db.query(`update big2_players set hand = $2, card_count = 1 where room_id = $1 and player_id = $3`, [roomId, JSON.stringify([card]), winner]);
  await db.query(`update big2_rooms set current_turn = $2, last_play = '{"seat":0,"cards":["3C"],"playerName":"x","combo":{"type":"single","rank":3,"suit":0,"cards":["3C"]}}', pass_count = 0 where id = $1`, [roomId, ps.indexOf(winner)]);
  if (card === "3C") await db.query(`update big2_rooms set last_play = null where id = $1`, [roomId]);
  const r = await post(play, { roomId, playerId: winner, seatKey: keys[winner], cards: [card] });
  if (r.body.gameOver !== true) throw new Error("這局沒有結束：" + JSON.stringify(r));
  return { ...h, [winner]: [] };
}

const waiting = await look();
await post(readyCheck, { roomId, playerId: "a", seatKey: keys.a, proto: 2 });
const confirming = await look();
const cid = (await db.query<{ c: string }>(`select start_confirm->>'id' c from big2_rooms where id = $1`, [roomId])).rows[0].c;
for (const p of ps.slice(1)) await post(ready, { roomId, playerId: p, confirmId: cid, proto: 2 });
const playing = await look();
eq([waiting, confirming, playing], [["waiting", false, false], ["ready_check", false, false], ["playing", false, false]], "H1 等人、開局確認、出牌中：都沒有 finishedHands");

// d 贏：最後一個座位，發下一局時他的新牌最後才寫，前三家的新牌已經在資料庫裡
const h1 = await finishHand("d");
const views = await Promise.all([...ps.map((p) => getState(p, keys[p])), getState("b")]);
const over = sent.filter((e) => e.event === "game_over").at(-1)?.payload.hands as Hands;
eq([await dbHands(), views.map((v) => v.body.finishedHands), over], [h1, Array(5).fill(h1), h1], "H2 結算：四家讀到的剩牌和資料庫、game_over 廣播一致，贏家是空陣列");
const outsider = await getState("zz", "x");
eq([outsider.status, "finishedHands" in outsider.body], [403, false], "H3 不在這房的人 403，沒有剩牌");

for (const p of ps.slice(0, 3)) await post(cont, { roomId, playerId: p, seatKey: keys[p] });
eq((await getState("a", keys.a)).body.finishedHands, h1, "H4 三家按了下一局、還在等一家：剩牌照樣看得到");
const seen: [unknown, string][] = [];
probe = async () => { const s = (await getState("a")).body; seen.push([s.status, s.finishedHands === undefined ? "沒有" : JSON.stringify(s.finishedHands) === JSON.stringify(h1) ? "上一局" : "外流"]); };
const last = await post(cont, { roomId, playerId: "d", seatKey: keys.d });
probe = null;
eq([last.status, seen], [200, [["finished", "上一局"], ["playing", "沒有"]]], "H4 發下一局只有一筆寫入：寫入前讀到上一局的剩牌，寫入後已經是出牌中、沒有剩牌");

const h2 = await dbHands();
eq([await look(), ps.map((p) => h2[p].length), new Set(Object.values(h2).flat()).size], [["playing", false, false], [13, 13, 13, 13], 52], "H5 下一局開始：不再回上一局的剩牌；四家各 13 張、52 張不重複");
const h2end = await finishHand("a");
eq((await getState("c", keys.c)).body.finishedHands, h2end, "H5 下一局結束：回的是下一局的剩牌");

for (const p of ps.slice(0, 3)) await post(cont, { roomId, playerId: p, seatKey: keys[p] });
beforeHands = async () => { await post(cont, { roomId, playerId: "d", seatKey: keys.d }); };
const torn = (await getState("b")).body;
eq([torn.status, "finishedHands" in torn, (await getState("b")).body.status], ["finished", false, "playing"], "H4 讀完房間（已結束）、讀手牌之前剛好發了下一局：不回 finishedHands，新手牌沒外流");

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
