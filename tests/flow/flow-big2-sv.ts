// 大老二事件帶版本號 sv（Supabase 廣播改寫第 2 批卡 K2，2026-12-06）。記憶體 PostgreSQL（PGlite）跑正式站 schema（含 row_version trigger），
// 大老二路由和 lib/big2/*Store.ts 都是真程式碼，透過 thirteen-postgrest 打進資料庫；只有廣播用替身（stub-broadcast 的 sent）。
//   V1 開局 game_start 帶 sv，等於開局那次存檔後房間的 row_version
//   V2 出牌 play_cards、過 pass 都帶 sv，等於那次存檔後的 row_version；一路打下去每個事件 +1（中間沒有漏號）
//   V3 結束：game_over 和最後一手 play_cards 同一次存檔、同一個 sv
//   V4 /api/game/state 回 sv，等於最後一個事件的 sv（四家讀到的都一樣）
//   V5 下一局（continue）的 game_start 也帶 sv，等於 row_version；之後出牌、過照樣 +1
//   V6 入座、開局確認（ready_check／ready）事件先不帶 sv（卡上規定，這些不一定讓 row_version +1）
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

if (process.env.TEST_BIG2_REAL_DB !== "1") { // 和 flow-big2-full-game 一樣：要大老二 store 走真程式碼，自己重開一個行程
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
const { compareCards } = await import("../../lib/card");
const { detectCombo } = await import("../../lib/combo");
const { beats } = await import("../../lib/compare");
type Card = import("../../lib/constants").Card;

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}

const SUPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase");
const db = new PGlite();
await db.exec(SUPABASE_SETUP);
for (const f of ["schema.sql", "mahjong-schema.sql", "migrations/20261016_match_records.sql", "migrations/20261017_mahjong_login.sql",
  "migrations/20261019_mahjong_rls_enforce.sql", "migrations/20261120_big2_start_confirm.sql",
  "migrations/20261202_big2_room_kick.sql", "migrations/20261213_big2_deal.sql"]) await db.exec(readFileSync(path.join(SUPA, f), "utf8"));
const BASE = "http://big2-sv.test", ANON = "test-anon-key";
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON;
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
installPostgrest(db, BASE, { anonKey: ANON });

const { POST: create } = await import("../../app/api/game/create/route");
const { POST: join } = await import("../../app/api/game/join/route");
const { GET: state } = await import("../../app/api/game/state/route");
const { POST: readyCheck } = await import("../../app/api/game/ready-check/route");
const { POST: ready } = await import("../../app/api/game/ready/route");
const { POST: play } = await import("../../app/api/game/play/route");
const { POST: pass } = await import("../../app/api/game/pass/route");
const { POST: cont } = await import("../../app/api/game/continue/route");

type Res = { status: number; body: Record<string, unknown> };
type Ev = { event: string; payload: Record<string, unknown> };
const post = (fn: (r: Request) => Promise<Response>, url: string, body: unknown): Promise<Res> =>
  fn(new Request(`http://x${url}`, { method: "POST", body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, body: await r.json() }));
const getState = async (roomId: string, playerId: string, seatKey?: string): Promise<Res> => {
  const url = `http://x/api/game/state?roomId=${roomId}&playerId=${playerId}`;
  const req = new Request(url, { headers: seatKey ? { "x-big2-seat-key": seatKey } : {} });
  const r = await state(Object.assign(req, { nextUrl: new URL(url) }) as unknown as Parameters<typeof state>[0]);
  return { status: r.status, body: await r.json() };
};
const room = async (id: string) => (await db.query<{ status: string; current_turn: number; last_play: { cards: Card[] } | null; start_confirm: { id: string } | null; row_version: string }>(
  `select status, current_turn, last_play, start_confirm, row_version from big2_rooms where id = $1`, [id])).rows[0];
const rv = async (id: string) => Number((await room(id)).row_version);
const sortC = (h: Card[]) => [...h].sort(compareCards);
const SV_EVENTS = ["game_start", "play_cards", "pass", "game_over"];

const ps = ["a", "b", "c", "d"].map((x) => `${x}-sv`);
const { code, roomId } = (await post(create, "/api/game/create", { hostId: ps[0] })).body as { code: string; roomId: string };
void code;
const keys: Record<string, string> = {};
sent.length = 0;
for (const p of ps) keys[p] = (await post(join, "/api/game/join", { code, playerId: p, name: "N" + p })).body.seatKey as string;

// V1 開局
await post(readyCheck, "/api/game/ready-check", { roomId, playerId: ps[0], seatKey: keys[ps[0]], proto: 2 });
const cid = (await room(roomId)).start_confirm?.id;
for (const p of ps.slice(1)) await post(ready, "/api/game/ready", { roomId, playerId: p, confirmId: cid, proto: 2 });
const preStart = sent.filter((e) => !SV_EVENTS.includes(e.event));
const gs1 = sent.find((e) => e.event === "game_start");
eq([(await room(roomId)).status, typeof gs1?.payload.sv, gs1?.payload.sv === (await rv(roomId))], ["playing", "number", true], "V1 開局 game_start 帶 sv，等於開局那次存檔後房間的 row_version");
eq([preStart.length > 0, preStart.filter((e) => "sv" in e.payload).map((e) => e.event)], [true, []],
  `V6 入座、開局確認的事件（${[...new Set(preStart.map((e) => e.event))].join("、")}）先不帶 sv`);

/** 照規則打一手（自由出牌出最小單張，跟牌出最小能壓過的單張，壓不過就過）；回傳這手的事件、存檔後的 row_version */
async function step(): Promise<{ kind: string; status: number; evs: Ev[]; after: number; over: boolean }> {
  const rm = await room(roomId);
  const p = ps[rm.current_turn];
  const hand = sortC((await getState(roomId, p, keys[p])).body.myHand as Card[]);
  const last = rm.last_play ? detectCombo(rm.last_play.cards) : null;
  const card = last ? hand.find((c) => { const cb = detectCombo([c]); return cb && beats(last, cb); }) : hand[0];
  const b = sent.length;
  const res = card ? await post(play, "/api/game/play", { roomId, playerId: p, seatKey: keys[p], cards: [card] })
    : await post(pass, "/api/game/pass", { roomId, playerId: p, seatKey: keys[p] });
  return { kind: card ? "play" : "pass", status: res.status, evs: sent.slice(b), after: await rv(roomId), over: res.body.gameOver === true };
}

// V2／V3 一路打到結束
const steps: Awaited<ReturnType<typeof step>>[] = [];
for (let i = 0; i < 400; i++) { const s = await step(); steps.push(s); if (s.over) break; }
const bad = steps.filter((s) => s.status !== 200).length;
const main = steps.map((s) => s.evs.find((e) => e.event === (s.kind === "play" ? "play_cards" : "pass"))!);
const svs = main.map((e) => e.payload.sv as number);
const startSv = gs1!.payload.sv as number;
eq([bad, steps.at(-1)?.over, steps.some((s) => s.kind === "pass"), steps.length > 13], [0, true, true, true], "V2 前提：一張一張打到結束，出牌和過都有，全部 200");
eq([svs.every((v) => typeof v === "number"), svs.every((v, i) => v === steps[i].after)], [true, true], "V2 每一手 play_cards／pass 都帶 sv，等於那次存檔後的 row_version");
eq(svs.every((v, i) => v === (i === 0 ? startSv : svs[i - 1]) + 1), true, `V2 一路打下去每個事件 +1、沒有漏號（${startSv} → ${svs.at(-1)}，共 ${svs.length} 手）`);
const lastEvs = steps.at(-1)!.evs;
const go = lastEvs.find((e) => e.event === "game_over");
eq([lastEvs.map((e) => e.event), go?.payload.sv, go?.payload.sv === svs.at(-1)], [["play_cards", "game_over"], svs.at(-1), true], "V3 結束：game_over 和最後一手 play_cards 同一次存檔、同一個 sv");

// V4
const st = await Promise.all(ps.map((p) => getState(roomId, p, keys[p])));
eq(st.map((r) => r.body.sv), ps.map(() => svs.at(-1)), "V4 /api/game/state 回 sv，等於最後一個事件的 sv（四家都一樣）");

// V5 下一局
const b5 = sent.length;
for (const p of ps) await post(cont, "/api/game/continue", { roomId, playerId: p, seatKey: keys[p] });
const gs2 = sent.slice(b5).find((e) => e.event === "game_start");
const more: Awaited<ReturnType<typeof step>>[] = [];
for (let i = 0; i < 3; i++) more.push(await step());
const moreSv = more.map((s) => s.evs[0]?.payload.sv as number);
const st2 = await getState(roomId, ps[0], keys[ps[0]]);
eq([(await room(roomId)).status, typeof gs2?.payload.sv, gs2?.payload.sv as number > svs.at(-1)!, moreSv.every((v, i) => v === (i === 0 ? gs2!.payload.sv as number : moreSv[i - 1]) + 1),
  moreSv.every((v, i) => v === more[i].after), st2.body.sv === moreSv.at(-1)],
  ["playing", "number", true, true, true, true], "V5 下一局 game_start 帶 sv（比上一局最後的大）；接著出牌、過照樣每手 +1、等於 row_version；state 的 sv 跟上");

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
