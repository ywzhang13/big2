import { writeSync } from "node:fs";
import { register } from "node:module";
// run-all.mjs 跑的時候：測試程式全部結束時先把結束碼寫到 fd 3（原因見 run-file.mjs）。讀完就刪掉，測試自己開的子行程沒有這個 fd
if (process.env.TEST_EXIT_FD) {
  const fd = Number(process.env.TEST_EXIT_FD);
  delete process.env.TEST_EXIT_FD;
  process.on("exit", (code) => writeSync(fd, `${code}\n`));
}
// TEST_BIG2_REAL_DB=1、TEST_MJ_REAL_DB=1、TEST_SPECTATE_REAL_DB=1：大老二 store、麻將 db、觀戰和對局紀錄的 store 用真程式碼（見 loader-hooks.mjs 的 realBig2Db、realMjDb、realSpectateDb）
register("./loader-hooks.mjs", import.meta.url, { data: { realBig2Db: process.env.TEST_BIG2_REAL_DB === "1", realMjDb: process.env.TEST_MJ_REAL_DB === "1", realSpectateDb: process.env.TEST_SPECTATE_REAL_DB === "1" } });
// 座位頻道名稱用伺服器金鑰做 HMAC（lib/mahjong/access.ts）；測試給一個假值，不連任何服務
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
