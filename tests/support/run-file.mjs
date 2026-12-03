// 跑一個測試檔：等它結束，回傳完整輸出、結果（status 0＝通過）和秒數。run-all.mjs 用；規則的測試在 tests/_run-file.ts。
// 通過只有兩種：
//   ① 行程自己以 0 結束，而且 fd 3 回報的結束碼就是一個完整的 0
//   ② 行程已經回報 0，但 Node 24 的 process.exit 偶爾會死結（主執行緒等 V8 背景編譯收尾、背景編譯等主執行緒回收記憶體），永遠不結束；
//      由「這裡的計時器」在回報後 10 秒收掉。是不是自己收的看 reaped，不看訊號種類：別人送的訊號（回報前、回報後都一樣）一律算失敗
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

// --import 要給 file:// 網址：Windows 的 C:\... 絕對路徑會被當成 "c:" 協定而載入失敗（Mac 給網址也照常）
const REGISTER = pathToFileURL(fileURLToPath(new URL("./register.mjs", import.meta.url))).href;

export function runFile(file, { graceMs = 10_000, node = process.execPath } = {}) {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const child = spawn(node, ["--import", REGISTER, file], { stdio: ["ignore", "pipe", "pipe", "pipe"], env: { ...process.env, TEST_EXIT_FD: "3" } });
    let out = "", report = "", reaped = false, timer;
    const reported = () => (/^\d{1,3}\n$/.test(report) ? Number(report) : null); // 剛好一筆完整的結束碼才算數
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (out += d));
    child.stdio[3].setEncoding("utf8").on("data", (d) => {
      report += d;
      timer ??= setTimeout(() => { if (child.exitCode === null && child.signalCode === null) reaped = child.kill("SIGKILL"); }, graceMs);
    });
    child.on("error", (e) => { out += `\n${e.stack ?? e}`; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const r = reported();
      const own = reaped && signal === "SIGKILL";
      const status = own ? (r ?? 1) : signal ? 1 : code !== 0 ? (code ?? 1) : r === 0 ? 0 : 1;
      if (own) out += `\n（已跑完、回報結束碼 ${report.trim()}，但 Node 卡在結束階段，${graceMs / 1000} 秒後由執行器收掉）`;
      else if (signal) out += `\n（行程被 ${signal} 中斷）`;
      else if (code === 0 && r !== 0) out += `\n（結束碼是 0，但回報的是 ${JSON.stringify(report)}，不算通過）`;
      resolve({ out, status, signal, reaped: own, secs: (performance.now() - t0) / 1000 });
    });
  });
}
