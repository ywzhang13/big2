// 測試執行器怎麼判斷一個檔有沒有過（tests/support/run-file.mjs；審伯 RUN-R1，老柯 2026-12-03）
//   E1 正常 0 通過；E2 正常非 0、丟錯、exit 監聽才改成非 0：失敗
//   E3 回報結束碼之前被 SIGTERM／SIGINT／SIGKILL 中斷：失敗；E4 先回報 0、之後才被中斷：一樣失敗（審伯重現的漏判）
//   E5 回報 0 之後卡住：執行器自己收掉，算通過；回報 3 之後卡住：失敗；E6 卡住、但在執行器收掉之前被別人 SIGKILL：失敗
//   E7 沒回報、回報壞掉、回報兩次：失敗（正常結束和卡住被收掉都一樣）；E8 行程開不起來：失敗
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runFile } from "./support/run-file.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "run-file-"));
const results: string[] = [];
const HANG = "process.on('exit', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0));";
const STUCK = { graceMs: 1500 }; // 只有故意卡住的情況縮短等待；其他情況電腦再忙也不會被提早收掉
const kill = (s: string) => `process.kill(process.pid, '${s}'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);`;
let n = 0;
type Run = { status: number; signal: string | null; reaped: boolean };
async function run(src: string, opts: { graceMs?: number; node?: string } = {}): Promise<Run> {
  const f = path.join(dir, `case${++n}.mjs`);
  writeFileSync(f, `import { writeSync } from 'node:fs';\n${src}\n`);
  return await runFile(f, { graceMs: 20_000, ...opts }) as Run;
}
/** 每個情況跑一次，檢查有沒有過、是不是執行器自己收掉的 */
async function check(msg: string, pass: boolean, reaped: boolean, cases: Promise<Run>[]) {
  const rs = await Promise.all(cases);
  const ok = rs.every((r) => (r.status === 0) === pass && r.reaped === reaped);
  results.push(`${ok ? "✅" : "❌"} ${msg}：${rs.map((r) => `status ${r.status}${r.signal ? `／${r.signal}` : ""}${r.reaped ? "／執行器收掉" : ""}`).join("、")}`);
}
const SIGNALS = ["SIGTERM", "SIGINT", "SIGKILL"];

await check("E1 正常以 0 結束（跑完、process.exit(0)）：通過", true, false, [run("1"), run("process.exit(0)")]);
await check("E2 process.exit(1)、丟錯、exit 監聽才改成 1：失敗", false, false, [run("process.exit(1)"), run("throw new Error('x')"), run("process.on('exit', () => process.exit(1))")]);
await check("E3 回報之前被 SIGTERM／SIGINT／SIGKILL 中斷：失敗", false, false, SIGNALS.map((s) => run(kill(s))));
await check("E4 先回報 0、之後才被 SIGTERM／SIGINT／SIGKILL 中斷：失敗", false, false, SIGNALS.map((s) => run(`process.on('exit', () => { ${kill(s)} });`)));
await check("E5a 回報 0 之後卡住，執行器自己收掉：通過", true, true, [run(HANG, STUCK)]);
await check("E5b 回報 3 之後卡住，執行器自己收掉：失敗", false, true, [run(`${HANG} process.exit(3);`, STUCK)]);
await check("E6 回報 0 之後卡住，執行器收掉之前先被別人 SIGKILL：失敗", false, false,
  [run(`import { spawn } from 'node:child_process'; spawn('sh', ['-c', 'sleep 0.5; kill -9 ' + process.pid], { detached: true, stdio: 'ignore' }).unref(); ${HANG}`)]);
await check("E7a 以 0 結束，但沒回報、回報壞掉、回報兩次：失敗", false, false,
  [run("process.removeAllListeners('exit')"), run("process.removeAllListeners('exit'); writeSync(3, 'x\\n')"), run("process.removeAllListeners('exit'); writeSync(3, '0')"), run("writeSync(3, '0\\n')")]);
await check("E7b 回報壞掉、回報兩次之後卡住被收掉：失敗", false, true, [run(`process.removeAllListeners('exit'); writeSync(3, 'x\\n'); ${HANG}`, STUCK), run(`writeSync(3, '0\\n'); ${HANG}`, STUCK)]);
await check("E8 行程開不起來：失敗", false, false, [run("1", { node: path.join(dir, "no-such-node") })]);

rmSync(dir, { recursive: true, force: true });
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
