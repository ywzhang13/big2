// 十三支打槍播放順序（老闆 2026-11-28「打槍順序有點亂，一家把該打的打完再換下一家」）
//   G1 任意打槍組合（6 組兩兩結算 × 沒槍／a 打 b／b 打 a，3^6＝729 種）：開槍的人照座位 0→1→2→3 輪，同一家連續打完才換下一家
//   G2 同一家打的對手順序固定：從他下家開始順時針（下家、對家、上家）
//   G3 跟兩兩結算是同一批槍（不多不少），時間軸上每槍 1.5 秒接著播
//   G4 四個視角拿到的順序一樣：時間軸只看座位（不吃 mySeat），把四家當自己各排一次結果相同
//   G5 總長度不變：前端 buildTimeline 的 end＝伺服器 revealDurationMs（729 種組合＋隨機 2000 局真牌）
//   G6 場內全壘打、全壘打照舊排在所有槍後面（場內全壘打先、全壘打後）
export {}; // 讓 tsc 把這支當成模組（檔案裡有頂層 await）
const { deal, autoArrange, revealOrder, scoreRound } = await import("../lib/thirteen");
const { revealDurationMs } = await import("../lib/thirteen/flow");
const T = await import("../components/thirteen/revealTimeline");
const { buildCase } = await import("../app/thirteen/preview/reveal/cases");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

const base = buildCase("gun")!;
const PAIRS: [number, number][] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
type Result = typeof base.result;
const withGuns = (code: number): Result => {
  const pairs = base.result.pairs.map((p, i) => {
    const k = Math.floor(code / 3 ** i) % 3;
    return { ...p, a: PAIRS[i][0], b: PAIRS[i][1], gunner: k === 0 ? null : k === 1 ? PAIRS[i][0] : PAIRS[i][1] };
  });
  return { ...base.result, pairs, homeRun: null };
};

let bad1 = 0, bad2 = 0, bad3 = 0, bad4 = 0, bad5 = 0, bad6 = 0, multi = 0;
for (let code = 0; code < 3 ** 6; code++) {
  const result = withGuns(code);
  const tl = T.buildTimeline({ order: base.order, result });
  const guns = tl.steps.filter((s): s is Extract<typeof s, { kind: "gun" }> => s.kind === "gun");
  const froms = guns.map((g) => g.from);
  if (new Set(froms).size > 1) multi++;
  // G1：座位不往回跳（0→1→2→3），同一家連續
  if (froms.some((f, i) => i > 0 && f < froms[i - 1])) bad1++;
  // G2：同一家內，對手照順時針距離遞增
  if (guns.some((g, i) => i > 0 && g.from === guns[i - 1].from && (g.to - g.from + 4) % 4 <= (guns[i - 1].to - g.from + 4) % 4)) bad2++;
  // G3：同一批槍、每槍 1.5 秒接著播
  const want = result.pairs.filter((p) => p.gunner !== null).map((p) => `${p.gunner}>${p.gunner === p.a ? p.b : p.a}`).sort().join();
  if (guns.map((g) => `${g.from}>${g.to}`).sort().join() !== want || guns.some((g, i) => g.dur !== 1500 || (i > 0 && g.t0 !== guns[i - 1].t0 + 1500) || g.n !== i)) bad3++;
  // G4：四個視角——時間軸不吃視角，各排一次順序要一樣（模擬四台裝置各自算）
  const seqs = [0, 1, 2, 3].map(() => JSON.stringify(T.buildTimeline({ order: base.order, result: structuredClone(result) }).steps.filter((s) => s.kind === "gun")));
  if (seqs.some((s) => s !== seqs[0])) bad4++;
  // G5：總長＝伺服器
  if (tl.end !== revealDurationMs(result)) bad5++;
  // G6：場內全壘打在最後一槍後面
  const ihr = tl.steps.find((s) => s.kind === "insidehr");
  if (ihr && guns.length && ihr.t0 !== guns[guns.length - 1].t0 + 1500) bad6++;
}
ok(bad1 === 0 && multi > 300, `G1 ${3 ** 6} 種打槍組合：開槍的人照座位 0→1→2→3 輪、一家打完才換下一家（多家開槍的組合 ${multi} 種，不符 ${bad1}）`);
ok(bad2 === 0, `G2 同一家打的對手：從下家開始順時針（下家、對家、上家），順序固定（不符 ${bad2}）`);
ok(bad3 === 0, `G3 播的槍跟兩兩結算是同一批，每槍 1.5 秒接著播、n 照播放順序（不符 ${bad3}）`);
ok(bad4 === 0, `G4 四個視角拿到的打槍順序一樣（不符 ${bad4}）`);
ok(bad6 === 0, `G6 場內全壘打接在最後一槍後面（不符 ${bad6}）`);

// 舉例：原本兩兩結算順序是 0>1、2>0、1>2、3>1，會跳來跳去；改成 0>1、1>2、2>0、3>1
{
  const r = withGuns(1 + 2 * 3 + 1 * 27 + 2 * 81); // 0-1 由 0 打、0-2 由 2 打、1-2 由 1 打、1-3 由 3 打
  const seq = T.gunsOf(r).map((g) => `${g.from}>${g.to}`).join(" ");
  ok(seq === "0>1 1>2 2>0 3>1", `G1 例：兩兩結算是 0>1、2>0、1>2、3>1 → 播放 ${seq}`);
  const r3 = withGuns(1 + 1 * 3 + 1 * 9); // 0 打三家
  ok(T.gunsOf(r3).map((g) => g.to).join() === "1,2,3", "G2 例：0 號打三家 → 下家 1、對家 2、上家 3");
  const r4 = withGuns(2 * 9 + 2 * 81 + 2 * 243); // 3 打 0、1、2
  ok(T.gunsOf(r4).map((g) => g.to).join() === "0,1,2", "G2 例：3 號打三家 → 下家 0、對家 1、上家 2");
}

// G5 加上全壘打、真牌隨機局
{
  const hr = { ...withGuns(1 + 1 * 3 + 1 * 9), homeRun: 0 };
  const tl = T.buildTimeline({ order: base.order, result: hr });
  const order = tl.steps.filter((s) => s.kind === "gun" || s.kind === "insidehr" || s.kind === "homerun").map((s) => s.kind).join(",");
  ok(order === "gun,gun,gun,homerun" && tl.end === revealDurationMs(hr), `G6 全壘打局：三槍後才播全壘打，總長＝伺服器（${order}）`);
  const ihr = withGuns(2 + 2 * 3 + 2 * 9); // 0-1、0-2、0-3 都由對方開槍＝1、2、3 都打 0
  const it = T.buildTimeline({ order: base.order, result: { ...ihr, homeRun: null } });
  ok(it.steps.filter((s) => s.kind === "gun").map((s) => (s as { from: number }).from).join() === "1,2,3" && it.steps.some((s) => s.kind === "insidehr") && it.end === revealDurationMs(ihr),
    "G6 場內全壘打局：1、2、3 號依序打 0 號，接著場內全壘打，總長＝伺服器");
  let seed = 20261128, badT = 0;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 2000; i++) {
    const { hands } = deal(rnd); const a = hands.map((h) => autoArrange(h));
    const result = scoreRound(a);
    if (T.buildTimeline({ order: revealOrder(a), result }).end !== revealDurationMs(result)) badT++;
  }
  ok(bad5 === 0 && badT === 0, `G5 總長度不變：前端時間軸＝伺服器 revealDurationMs（729 種組合不符 ${bad5}、隨機 2000 局不符 ${badT}），REVEAL_TIMING 不用改`);
}

for (const r of results) console.log(r);
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail}/${results.length} 通過`);
if (fail) process.exit(1);
