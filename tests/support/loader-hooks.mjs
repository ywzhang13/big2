// npm test 用的 Node 模組 hook（不需要另外安裝套件）：
//   - 支援專案裡沒寫副檔名的 import，以及 tsconfig 的 "@/..." 路徑
//   - 用專案已有的 typescript 把 .ts 轉成 JS（會移除只當型別用的 import）
//   - 路由裡的 "@/lib/mahjong/db"、"realtime/roomBroadcast"、"broadcast" 換成 tests/support 的記憶體版本（不連資料庫）；
//     "gameLogic" 換成 forced-deal（沒指定花牌時和真的完全一樣，用來測開局花牌）；
//     "records/store"（對局紀錄的資料庫存取）換成記憶體版本；"auth"（驗證登入 token）、"guest/store"（遊客帳號與猜錯次數）、"pairing/store"（主畫面登入交接）換成記憶體版本；
//     "mahjong/donate/store"（斗內的自摸次數）換成記憶體 PostgreSQL 版本（跑真的 SQL 函式）；
//     "mahjong/userPrefs/store"（帳號的偏好設定）換成記憶體 PostgreSQL 版本（跑真的 migration）；
//     "social/effects/store"（互動特效冷卻）換成記憶體 PostgreSQL 版本（跑真的 SQL 函式）；
//     "social/chat/store"（聊天冷卻、語音檔）換成記憶體版本（冷卻跑真的 SQL 函式，語音檔存在記憶體）；
//     "mahjong/zimoFx/store"（自摸特效庫、斗內）換成記憶體 PostgreSQL 版本（跑真的 migration 和 SQL 函式）；
//     "spectate/store"（觀戰申請、同意、收回）換成記憶體 PostgreSQL 版本（跑真的 migration 和 SQL 函式）；
//     "big2/leaveStore"、"big2/dealStore"、"big2/roomStore"、"big2/startConfirmStore"（大老二等人階段退出、發牌、加入房間／讀牌桌狀態的資料存取）換成記憶體版本；
//     "mahjong/replay/store"（牌局回放）換成記憶體 PostgreSQL 版本（跑真的 migration 和 SQL 函式）；
//     "roomCard/store"（房卡帳）換成記憶體 PostgreSQL 版本（跑真的 migration 和 SQL 函式）；
//     "next/server" 的 after() 在測試裡不跑
//   - 轉好的 JS 存在 node_modules/.cache/big2-test-ts（key＝typescript 版本＋選項＋檔案路徑＋原始碼的 sha256，原始碼一改就換 key，不會拿到舊的）；
//     先寫暫存檔再 rename，平行跑的行程同時寫也不會讀到寫一半的檔。TEST_TS_CACHE=0 可以關掉
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const STUBS = {
  "@/lib/mahjong/db": "tests/support/stub-db.ts",
  "@/lib/realtime/roomBroadcast": "tests/support/stub-broadcast.ts",
  "@/lib/mahjong/gameLogic": "tests/support/forced-deal.ts",
  "@/lib/records/store": "tests/support/stub-records-store.ts",
  "@/lib/broadcast": "tests/support/stub-broadcast.ts",
  "@/lib/auth": "tests/support/stub-auth.ts",
  "@/lib/guest/store": "tests/support/stub-guest-store.ts",
  "@/lib/pairing/store": "tests/support/stub-pairing-store.ts",
  "@/lib/mahjong/donate/store": "tests/support/stub-donate-store.ts",
  "@/lib/mahjong/userPrefs/store": "tests/support/stub-prefs-store.ts",
  "@/lib/social/effects/store": "tests/support/stub-effects-store.ts",
  "@/lib/social/chat/store": "tests/support/stub-chat-store.ts",
  "@/lib/mahjong/zimoFx/store": "tests/support/stub-zimofx-store.ts",
  "@/lib/spectate/store": "tests/support/stub-spectate-store.ts",
  "@/lib/mahjong/replay/store": "tests/support/stub-replay-store.ts",
  "@/lib/big2/leaveStore": "tests/support/stub-big2-leave-store.ts",
  "@/lib/big2/dealStore": "tests/support/stub-big2-deal-store.ts",
  "@/lib/big2/roomStore": "tests/support/stub-big2-room-store.ts",
  "@/lib/big2/startConfirmStore": "tests/support/stub-big2-start-confirm-store.ts",
  "@/lib/roomCard/store": "tests/support/stub-roomcard-store.ts",
  "next/server": "tests/support/stub-next-server.ts",
};

const TS_OPTIONS = {
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX,
  esModuleInterop: true,
};
const CACHE_SALT = `${ts.version}\0${JSON.stringify(TS_OPTIONS)}\0`;
let CACHE = process.env.TEST_TS_CACHE === "0" ? "" : path.join(ROOT, "node_modules/.cache/big2-test-ts");
if (CACHE) try { mkdirSync(CACHE, { recursive: true }); } catch { CACHE = ""; }

// scripts/ts-register.mjs 用 { stubs: false } 註冊：只轉 TypeScript、解析路徑，連真的資料庫
let useStubs = true;
// realBig2Db：大老二的 store（"@/lib/big2/..."）不換成記憶體版本，走真的 supabase-js（tests/flow/flow-big2-rls.ts 接記憶體 PostgreSQL 用）
let realBig2Db = false;
// realMjDb：麻將的 lib/mahjong/db.ts 走真的 supabase-js（tests/flow/flow-mj-lobby-race.ts 接記憶體 PostgreSQL 用）
let realMjDb = false;
// realSpectateDb：觀戰和對局紀錄的 store 走真的 supabase-js（tests/flow/flow-spectate-clean.ts 接記憶體 PostgreSQL 用）
let realSpectateDb = false;
const SPECTATE_REAL = ["@/lib/spectate/store", "@/lib/records/store"];
export async function initialize(data) {
  if (data?.stubs === false) useStubs = false;
  if (data?.realBig2Db === true) realBig2Db = true;
  if (data?.realMjDb === true) realMjDb = true;
  if (data?.realSpectateDb === true) realSpectateDb = true;
}

export async function resolve(spec, ctx, next) {
  if (useStubs && STUBS[spec] && !(realBig2Db && spec.startsWith("@/lib/big2/")) && !(realMjDb && spec === "@/lib/mahjong/db") && !(realSpectateDb && SPECTATE_REAL.includes(spec))) return next(pathToFileURL(path.join(ROOT, STUBS[spec])).href, ctx);
  if (spec.startsWith("@/")) spec = pathToFileURL(path.join(ROOT, spec.slice(2))).href;
  const isRel = spec.startsWith("./") || spec.startsWith("../");
  if ((isRel || spec.startsWith("file:")) && !path.extname(spec)) {
    const base = spec.startsWith("file:")
      ? fileURLToPath(spec)
      : path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), spec);
    for (const ext of [".ts", ".tsx", "/index.ts"]) {
      if (existsSync(base + ext)) return next(pathToFileURL(base + ext).href, ctx);
    }
  }
  return next(spec, ctx);
}

export async function load(url, ctx, next) {
  // 元件 import 的樣式表：測試不需要，當空模組（瀏覽器才看得到樣式）
  if (url.startsWith("file:") && url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
  if (url.startsWith("file:") && /\.tsx?$/.test(url) && !url.includes("/node_modules/")) {
    const file = fileURLToPath(url);
    const src = readFileSync(file, "utf8");
    const key = CACHE && path.join(CACHE, createHash("sha256").update(CACHE_SALT).update(file).update("\0").update(src).digest("hex") + ".js");
    if (key && existsSync(key)) return { format: "module", source: readFileSync(key, "utf8"), shortCircuit: true };
    const { outputText } = ts.transpileModule(src, { fileName: file, compilerOptions: TS_OPTIONS });
    if (key) {
      try { const tmp = `${key}.${process.pid}.tmp`; writeFileSync(tmp, outputText); renameSync(tmp, key); } catch { /* 快取寫不進去就算了，下次再轉 */ }
    }
    return { format: "module", source: outputText, shortCircuit: true };
  }
  return next(url, ctx);
}
