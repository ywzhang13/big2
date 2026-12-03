// npm test：跑 tests/_*.ts（計分單元測試）和 tests/flow/*.ts（API 流程測試，記憶體版資料庫）。
// 每個檔案用獨立的 node 行程跑；同時跑幾個檔由 TEST_JOBS 決定（預設＝CPU 核心數，最多 10；TEST_JOBS=1 就是原本一個一個跑，方便除錯）。
// 靠真實時間判斷的檔（SOLO）先一個一個單獨跑，跑完才開始平行：平行時 CPU 滿載，會把它們拖到超過門檻。
// 輸出照檔名排序（跟序列跑一樣），每個檔印 ✅／❌ 數量；最後的合計格式不變，再列出最慢的 10 個檔。任何一個檔失敗就以非 0 結束。
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const groups = [
  ["單元測試", readdirSync(here).filter((f) => /^_.*\.ts$/.test(f)).map((f) => path.join(here, f)).sort()],
  ["API 流程測試", readdirSync(path.join(here, "flow")).filter((f) => f.endsWith(".ts")).map((f) => path.join(here, "flow", f)).sort()],
];
// --import 要給 file:// 網址：Windows 的 C:\... 絕對路徑會被當成 "c:" 協定而載入失敗（Mac 給網址也照常）
const register = pathToFileURL(path.join(here, "support", "register.mjs")).href;
const envJobs = Number(process.env.TEST_JOBS);
const jobs = Number.isInteger(envJobs) && envJobs >= 1 ? envJobs : Math.min(10, availableParallelism());

// 量 CPU 時間、或容許誤差在 0.3 秒以內的檔；新增這類測試要加進來（檔名打錯會直接報錯）
const SOLO = ["_thirteen-arrange-bonus.ts", "_fx-lanes.ts", "_mj-voice.ts", "_thirteen-remind-clip.ts", "flow/flow-fx-multi.ts"].map((f) => path.join(here, f));

/** 跑一個檔：等它結束，回傳完整輸出、結束碼和秒數（輸出先收起來，輪到它時才照順序印） */
function runFile(file) {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", register, file], { stdio: ["ignore", "pipe", "pipe", "pipe"], env: { ...process.env, TEST_EXIT_FD: "3" } });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (out += d));
    // Node 24 的 process.exit 偶爾會死結（主執行緒等 V8 背景編譯收尾、背景編譯等主執行緒回收記憶體），行程永遠不結束、整套測試跟著卡住。
    // 測試程式全部跑完時會從 fd 3 先回報結束碼（support/register.mjs）；回報後 10 秒還沒結束就收掉，結束碼用它回報的。
    let reported = null, timer;
    child.stdio[3].setEncoding("utf8").on("data", (d) => {
      reported = Number(d);
      timer = setTimeout(() => { console.log(`（${path.relative(here, file)} 已跑完、結束碼 ${reported}，但 Node 卡在結束階段，已收掉）`); child.kill("SIGKILL"); }, 10_000);
    });
    child.on("error", (e) => { out += `\n${e.stack ?? e}`; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ out, status: code ?? reported ?? 1, signal, secs: (performance.now() - t0) / 1000 });
    });
  });
}

const all = groups.flatMap(([, files]) => files);
const results = new Array(all.length);
const done = all.map(() => { let r; const p = new Promise((res) => (r = res)); return { p, r }; });
const run = async (i) => { results[i] = await runFile(all[i]); done[i].r(); };
const solo = SOLO.map((f) => { const i = all.indexOf(f); if (i < 0) throw new Error(`SOLO 裡的檔不存在：${f}`); return i; });
const pool = all.map((_, i) => i).filter((i) => !solo.includes(i));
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
    const { out, status, signal } = results[idx++];
    const p = (out.match(/✅/g) ?? []).length;
    const f = (out.match(/❌/g) ?? []).length;
    pass += p; fail += f;
    const ok = status === 0 && f === 0;
    if (!ok) failed++;
    console.log(`${ok ? "✅" : "❌"} ${path.relative(here, file)}：通過 ${p}、失敗 ${f}`);
    if (!ok) console.log((signal ? `（行程被 ${signal} 結束）\n` : "") + out.split("\n").filter((l) => !l.startsWith("✅")).join("\n"));
  }
  console.log(`${label}合計：通過 ${pass}、失敗 ${fail}`);
}
await finished;

const slow = all.map((f, i) => [path.relative(here, f), results[i].secs]).sort((a, b) => b[1] - a[1]).slice(0, 10);
console.log(`\n最慢的 10 個檔（同時跑 ${jobs} 個，總共 ${((performance.now() - t0) / 1000).toFixed(1)} 秒）：`);
for (const [f, s] of slow) console.log(`  ${s.toFixed(1).padStart(6)} 秒  ${f}`);
process.exit(failed > 0 ? 1 : 0);
