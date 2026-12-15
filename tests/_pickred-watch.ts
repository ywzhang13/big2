// 撿紅點觀戰者（阿妍規劃 B7，老馬 2026-12-15）：觀戰畫面 API 失敗時怎麼辦（prWatchOutcome，同十三支 watchOutcome），
// 以及只讀的管道：觀戰頁只打 /api/pickred/spectate/view、只訂閱公開頻道，不用玩家身分讀狀態、不訂閱座位頻道（原始碼檢查）
import { readFileSync } from "node:fs";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); results.push(`${ok ? "✅" : "❌"} ${m}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };
const { prWatchOutcome } = await import("../components/pickred/usePickredWatch");
const rec = { roomCode: "1234", endReason: "completed", players: [] };
eq(prWatchOutcome(403, {}), { kind: "revoked" }, "W1 403＝同意被收回");
eq(prWatchOutcome(404, {}), { kind: "gone" }, "W2 404＝房間不在、沒有紀錄");
eq(prWatchOutcome(410, { record: rec }), { kind: "ended", record: rec }, "W3 410 附紀錄＝整場結束");
eq(prWatchOutcome(410, { error: "room_ended" }), { kind: "wait", ms: 1000 }, "W4 410 還沒有紀錄（整場剛打完、房間正在關）＝等 1 秒再抓");
eq(prWatchOutcome(429, { retryAfterMs: 50 }), { kind: "wait", ms: 300 }, "W5 429 太頻繁：至少等 300ms");
eq(prWatchOutcome(429, { retryAfterMs: 99999 }), { kind: "wait", ms: 5000 }, "W6 429：最多等 5 秒");
eq([prWatchOutcome(500, {}), prWatchOutcome(0, {})], [{ kind: "ignore" }, { kind: "ignore" }], "W7 伺服器錯誤、網路錯誤：等保險輪詢");
const src = readFileSync("components/pickred/usePickredWatch.ts", "utf8").replace(/\/\/.*$/gm, "");
eq([/\/api\/pickred\/spectate\/view/.test(src), /\/api\/pickred\/state/.test(src), /privateChannel|-p-/.test(src), /as: "spectator"/.test(src)], [true, false, false, true],
  "W8 只讀管道：觀戰畫面 API、觀戰者通行票；不讀玩家狀態、不訂閱座位頻道");
const desk = readFileSync("components/pickred/PrWatchDesk.tsx", "utf8").replace(/\/\/.*$/gm, "");
eq([/dispFromView\([^)]*false\)/.test(desk), /DeskOverlays|CutPicker/.test(desk)], [true, false], "W9 觀戰牌桌：照 view 畫、human＝false（不能點、不能拖）；沒有切牌、重洗操作層");
console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
