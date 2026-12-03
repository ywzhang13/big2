// npm test：跑 tests/_*.ts（計分單元測試）和 tests/flow/*.ts（API 流程測試，記憶體版資料庫）。
// 每個檔案用獨立的 node 行程跑；同時跑幾個檔由 TEST_JOBS 決定（預設＝CPU 核心數，最多 10；TEST_JOBS=1 就是原本一個一個跑，方便除錯）。
// 靠真實時間判斷的檔（SOLO）先一個一個單獨跑，跑完才開始平行：平行時 CPU 滿載，會把它們拖到超過門檻。
// 輸出照檔名排序（跟序列跑一樣），每個檔印 ✅／❌ 數量；最後的合計格式不變，再列出最慢的 10 個檔。任何一個檔失敗就以非 0 結束。
import { availableParallelism } from "node:os";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runFile } from "./support/run-file.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const groups = [
  ["單元測試", readdirSync(here).filter((f) => /^_.*\.ts$/.test(f)).map((f) => path.join(here, f)).sort()],
  ["API 流程測試", readdirSync(path.join(here, "flow")).filter((f) => f.endsWith(".ts")).map((f) => path.join(here, "flow", f)).sort()],
];
const envJobs = Number(process.env.TEST_JOBS);
const jobs = Number.isInteger(envJobs) && envJobs >= 1 ? envJobs : Math.min(10, availableParallelism());

// 量 CPU 時間、或容許誤差在 0.3 秒以內的檔；新增這類測試要加進來（檔名打錯會直接報錯）
const SOLO = ["_thirteen-arrange-bonus.ts", "_fx-lanes.ts", "_mj-voice.ts", "_thirteen-remind-clip.ts", "flow/flow-fx-multi.ts"].map((f) => path.join(here, f));
// 最慢的幾個檔最先開始（由慢到快），不然會拖在最後只剩它們在跑；只影響順序，不影響結果
const SLOW = ["_thirteen-reveal.ts", "_thirteen-v4-front.ts", "_thirteen-lucky-left.ts", "_thirteen-gun-v5.ts", "_thirteen-inside-hr.ts", "_thirteen-lucky-v5.ts", "_thirteen-deal16.ts"].map((f) => path.join(here, f));

const all = groups.flatMap(([, files]) => files);
const results = new Array(all.length);
const done = all.map(() => { let r; const p = new Promise((res) => (r = res)); return { p, r }; });
const run = async (i) => { results[i] = await runFile(all[i]); done[i].r(); };
const indexes = (files) => files.map((f) => { const i = all.indexOf(f); if (i < 0) throw new Error(`SOLO／SLOW 裡的檔不存在：${f}`); return i; });
const solo = indexes(SOLO), slow = indexes(SLOW);
const pool = [...slow, ...all.map((_, i) => i).filter((i) => !solo.includes(i) && !slow.includes(i))];
const t0 = performance.now();
const finished = (async () => {
  for (const i of solo) await run(i);
  await Promise.all(Array.from({ length: jobs }, async () => { while (pool.length) await run(pool.shift()); }));
})();

let failed = 0, idx = 0;
for (const [label, files] of groups) {
  let pass = 0, fail = 0;
  console.log(`\n=== ${label} ===`);
  for (const file of files) {
    await done[idx].p;
    const { out, status, reaped } = results[idx++];
    const p = (out.match(/✅/g) ?? []).length;
    const f = (out.match(/❌/g) ?? []).length;
    pass += p; fail += f;
    const ok = status === 0 && f === 0;
    if (!ok) failed++;
    console.log(`${ok ? "✅" : "❌"} ${path.relative(here, file)}：通過 ${p}、失敗 ${f}`);
    if (!ok) console.log(out.split("\n").filter((l) => !l.startsWith("✅")).join("\n"));
    else if (reaped) console.log(out.split("\n").at(-1));
  }
  console.log(`${label}合計：通過 ${pass}、失敗 ${fail}`);
}
await finished;

const slowest = all.map((f, i) => [path.relative(here, f), results[i].secs]).sort((a, b) => b[1] - a[1]).slice(0, 10);
console.log(`\n最慢的 10 個檔（同時跑 ${jobs} 個，總共 ${((performance.now() - t0) / 1000).toFixed(1)} 秒）：`);
for (const [f, s] of slowest) console.log(`  ${s.toFixed(1).padStart(6)} 秒  ${f}`);
process.exit(failed > 0 ? 1 : 0);
