// 撿紅點隨機模擬 10,000 局（純規則引擎）。每局從洗牌、切牌、重洗確認一路隨機合法操作打到結算，檢查：
//   S1 每局都正常結算（異常局應該是 0）：結束時海底是空的、四家吃到的牌剛好 52 張不重複
//   S2 原始得分總和都是 280；最終結算點數總和都是 0
//   S3 最後一張公牌都是切到的牌，由莊家翻開並吃走
//   S4 每一步 52 張都在、沒有重複
// 另外印出重洗、通殺、零分、雙紅五、130 加倍的次數（只是參考，不當通過條件）。
import { buildDeck, sumPoints, type HandState, type Seat } from "../lib/pickred";
import { newHand } from "../lib/pickred";
import { playOut, seeded } from "./support/pickred-sim";

const N = 10_000;
const results: string[] = [];
const check = (ok: boolean, msg: string) => results.push(`${ok ? "✅" : "❌"} ${msg}`);
const all = (s: HandState) => [...s.deck, ...s.hands.flat(), ...s.sea, ...s.pile, ...s.captured.flat(), ...(s.pending ? [s.pending.card] : [])].map((c) => c.id);
const DECK = buildDeck().map((c) => c.id).sort().join();

const t0 = performance.now();
let anomaly = 0, seaLeft = 0, rawBad = 0, finalBad = 0, lastBad = 0, zoneBad = 0, capturedBad = 0;
const stat = { redeals: 0, forced: 0, tongsha: 0, zero: 0, doubleZero: 0, double130: 0, redFive: 0 };
const anomalySeeds: number[] = [];
for (let k = 1; k <= N; k++) {
  const rng = seeded(k);
  const dealer = (k % 4) as Seat;
  const s0 = newHand({ handNo: 1, dealer, baseScore: 1 + (k % 100), double130: k % 2 === 0, rng });
  const end = playOut(s0, rng, (l) => {
    const a = all(l.state);
    if (a.length !== 52 || [...a].sort().join() !== DECK) zoneBad++;
    if (l.events.some((e) => e.type === "redeal" && e.kind === "forced")) stat.forced++;
  }, 0.1);
  stat.redeals += end.redeals;
  if (end.phase !== "settled" || !end.result) { anomaly++; anomalySeeds.push(k); continue; }
  if (end.sea.length) seaLeft++;
  const got = end.captured.flat().map((c) => c.id);
  if (got.length !== 52 || [...got].sort().join() !== DECK) capturedBad++;
  if (end.captured.map(sumPoints).reduce((a, b) => a + b, 0) !== 280 || end.result.raw.reduce((a, b) => a + b, 0) !== 280) rawBad++;
  if (end.result.final.reduce((a, b) => a + b, 0) !== 0) finalBad++;
  if (!(end.lastCapture?.seat === end.dealer && end.lastCapture.cardId === end.cutCard?.id && end.cutRevealed)) lastBad++;
  const kinds = end.result.items.map((i) => i.key);
  for (const key of ["tongsha", "zero", "doubleZero", "double130", "redFive"] as const) if (kinds.includes(key)) stat[key]++;
}
const ms = Math.round(performance.now() - t0);

check(anomaly === 0, `S1 ${N.toLocaleString()} 局異常局數 ${anomaly}（應該是 0）${anomalySeeds.length ? `；種子 ${anomalySeeds.slice(0, 10).join(",")}` : ""}`);
check(seaLeft === 0, `S1 結束時海底都是空的（有剩的 ${seaLeft} 局）`);
check(capturedBad === 0, `S1 四家吃到的牌合計剛好 52 張、不重複（不符 ${capturedBad} 局）`);
check(rawBad === 0, `S2 原始得分總和都是 280（不符 ${rawBad} 局）`);
check(finalBad === 0, `S2 最終結算點數總和都是 0（不符 ${finalBad} 局）`);
check(lastBad === 0, `S3 最後一張都是切到的牌、由莊家翻開並吃走（不符 ${lastBad} 局）`);
check(zoneBad === 0, `S4 每一步 52 張都在、沒有重複（不符 ${zoneBad} 步）`);
console.log(results.join("\n"));
console.log(`統計：自願＋強制重洗共 ${stat.redeals} 次（強制 ${stat.forced}）、通殺 ${stat.tongsha}、單一零分 ${stat.zero}、雙零分 ${stat.doubleZero}、130 加倍 ${stat.double130}、雙紅五 ${stat.redFive}；耗時 ${ms} ms`);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
