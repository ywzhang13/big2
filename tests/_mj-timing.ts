// 麻將 API 分段計時（lib/mahjong/timing.ts，決策 228 K0）：只量時間、寫一行 log，不改結果
//   T1 沒開（不是 Vercel、沒設 MJ_TIMING_LOG）：不寫 log，回傳原樣
//   T2 開了：各段時間加總、次數、狀態碼、總時間 ≥ 各段加總，logic 不為負；回傳的 Response 就是原本那個
//   T3 拋錯：錯誤原樣拋出，還是寫一行 st:"throw"；被包的函式拋錯也記到該段
//   T4 兩個請求同時跑，各自的段不會混在一起
//   T5 不在 withTiming 裡呼叫被包的函式：直接呼叫原函式
//   T6 三支路由都有包 withTiming，且讀房間、存檔、廣播、關房、驗座位、等特效都改走 timed
import { readFileSync } from "node:fs";
import { timed, withTiming, timingLine } from "../lib/mahjong/timing";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const parse = (l: string) => JSON.parse(l.slice(4));

const load = timed("load", async (x: number) => { await sleep(30); return x * 2; });
const save = timed("save", async () => { await sleep(20); return 7; });
const bad = timed("bcast", async () => { await sleep(10); throw new Error("boom"); });

// T1
delete process.env.MJ_TIMING_LOG; delete process.env.VERCEL;
{
  const logs: string[] = [];
  const res = new Response("a", { status: 201 });
  const out = await withTiming("discard", async () => { await load(1); return res; }, (l) => logs.push(l));
  ok(out === res && logs.length === 0, "T1 沒開：不寫 log，回傳同一個 Response");
}

process.env.MJ_TIMING_LOG = "1";
// T2
{
  const logs: string[] = [];
  const res = Response.json({ success: true }, { status: 200 });
  const out = await withTiming("draw", async () => {
    const a = await load(2); const b = await load(3); await save(); await sleep(15);
    return a + b === 10 ? res : new Response("x");
  }, (l) => logs.push(l));
  const j = parse(logs[0]);
  ok(out === res && logs.length === 1 && logs[0].startsWith("mjt "), "T2 開了：回傳同一個 Response、寫一行 mjt");
  ok(j.api === "draw" && j.st === 200 && j.n.load === 2 && j.n.save === 1 && j.n.bcast === undefined, `T2 次數與狀態碼（${logs[0]}）`);
  ok(j.load >= 55 && j.save >= 18 && j.bcast === 0 && j.logic >= 10 && j.ms >= j.load + j.save, "T2 各段時間加總、logic＝其他時間、總時間 ≥ 各段");
}
// T3
{
  const logs: string[] = [];
  let caught: unknown = null;
  try { await withTiming("action", async () => { await bad(); return new Response("x"); }, (l) => logs.push(l)); } catch (e) { caught = e; }
  const j = parse(logs[0]);
  ok(caught instanceof Error && caught.message === "boom", "T3 錯誤原樣拋出");
  ok(j.st === "throw" && j.n.bcast === 1 && j.bcast >= 8, "T3 拋錯也寫一行，失敗的那段照樣記時間");
}
// T4
{
  const logs: string[] = [];
  await Promise.all([
    withTiming("discard", async () => { await load(1); await load(1); return new Response("a"); }, (l) => logs.push(l)),
    withTiming("draw", async () => { await save(); return new Response("b"); }, (l) => logs.push(l)),
  ]);
  const by = Object.fromEntries(logs.map((l) => { const j = parse(l); return [j.api, j]; }));
  ok(by.discard.n.load === 2 && by.discard.n.save === undefined && by.draw.n.save === 1 && by.draw.n.load === undefined, "T4 同時兩個請求，各段各記各的");
}
// T5
ok((await load(5)) === 10 && (await save()) === 7, "T5 不在 withTiming 裡：照常呼叫原函式");
ok(timingLine({ api: "x", ms: { load: 1.4, auth: 0, pace: 0, save: 0, bcast: 0, close: 0 }, n: { load: 1, auth: 0, pace: 0, save: 0, bcast: 0, close: 0 } }, 404, 3.6)
  === 'mjt {"api":"x","st":404,"ms":4,"load":1,"auth":0,"pace":0,"save":0,"bcast":0,"close":0,"logic":2,"n":{"load":1}}', "T5 一行格式固定（給統計腳本讀）");
// T6
for (const api of ["discard", "draw", "action"]) {
  const src = readFileSync(new URL(`../app/api/mahjong/${api}/route.ts`, import.meta.url), "utf8");
  const wrapped = ["load\", loadRoomRaw", "save\", saveGameStateIfUnchangedRaw", "auth\", seatOwnerErrorRaw", "bcast\", mjBroadcastBatchRaw", "close\", closeMahjongIfOverRaw", "pace\", waitPaceOnceRaw"].every((w) => src.includes(`timed("${w})`));
  ok(wrapped && src.includes(`withTiming("${api}", () => retryOnConflict(`), `T6 ${api}：六種耗時呼叫都包了計時，整個請求包 withTiming`);
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
