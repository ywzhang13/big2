// 伺服器改送私人頻道（Supabase 方案 B 卡 K3，老柯 2026-12-07）：用真的 supabase-js，只把 fetch 換成假的，攔下 REST 廣播的內容
//   P0 少了 SUPABASE_SERVICE_ROLE_KEY：不丟錯、不送、記一行 warn（跟送出失敗一樣，API 不會因為廣播 500）
//   P1 大老二 broadcast：送到 big2-房號，messages[].private＝true；apikey 和 Authorization 都是 service role 金鑰（K1 規則沒有 INSERT，anon 送私人頻道會被丟掉）
//   P2 麻將 mjBroadcast：公開事件（mj-房號）和私人事件（座位頻道）每一則都是 private＝true，用 service role 金鑰送
//   P3 十三支（lib/thirteen/server.ts 的 send 走 mjBroadcastBatch、明確指定頻道）：公開 th-房號、座位頻道、觀戰頻道每一則都是 private＝true
//   P4 測試用的替身（tests/support/stub-broadcast.ts）三個函式記下來的每一筆也都是 private＝true，流程測試的 sent 跟真的程式一致
export {}; // 讓 tsc 把這支當成模組（檔案裡有頂層 await）
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const SERVICE = "service-role-stub";
delete process.env.SUPABASE_SERVICE_ROLE_KEY; // P0 先測沒有金鑰（register.mjs 會給預設值）

type Msg = { topic: string; event: string; payload: Record<string, unknown>; private?: boolean };
const calls: { url: string; headers: Headers; msgs: Msg[] }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  calls.push({ url: String(input), headers: new Headers(init?.headers), msgs: (JSON.parse(String(init?.body ?? "{}")).messages ?? []) as Msg[] });
  return new Response(null, { status: 202 });
}) as typeof fetch;

const warns: string[] = [];
const origWarn = console.warn;
console.warn = (...a: unknown[]) => { warns.push(a.map(String).join(" ")); };

const { broadcast } = await import("../lib/broadcast");
const { mjBroadcast, mjBroadcastBatch } = await import("../lib/realtime/roomBroadcast");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const msgs = () => calls.flatMap((c) => c.msgs);
const allPrivate = () => msgs().length > 0 && msgs().every((m) => m.private === true);
// apikey 和 Authorization: Bearer 都是 service role（lib/broadcast.ts 的 getBroadcastClient 呼叫 setAuth；本機沙盒只帶 apikey 會 500）
const byService = () => calls.length > 0 && calls.every((c) => c.headers.get("apikey") === SERVICE && c.headers.get("authorization") === `Bearer ${SERVICE}`);
const reset = () => { calls.length = 0; warns.length = 0; };

// P0
reset();
let threw = false;
try {
  await broadcast("1234", "play_cards", { playerId: "p1" });
  await mjBroadcast("5678", "mj_discard", { playerId: "p1" });
} catch { threw = true; }
ok(!threw && calls.length === 0, "P0 沒有 service role 金鑰：不丟錯、不送");
ok(warns.filter((w) => w.includes("[broadcast] 無法送出")).length === 2, "P0 沒有金鑰：每次記一行 warn");

process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;

// P1
reset();
await broadcast("1234", "play_cards", { playerId: "p1", cards: ["3C"] }, 5);
ok(calls.length === 1 && msgs()[0]?.topic === "big2-1234" && msgs()[0]?.event === "play_cards" && msgs()[0]?.payload.sv === 5, "P1 大老二：頻道 big2-1234、事件名、sv 不變");
ok(allPrivate(), "P1 大老二：private＝true");
ok(byService(), "P1 大老二：用 service role 金鑰送");

// P2
reset();
await mjBroadcast("5678", "mj_discard", { playerId: "p1", tile: "m1" }, 9);
await mjBroadcast("5678", "mj_draw_tile", { playerId: "p2", tile: "p3" }, 10);
const topics = msgs().map((m) => m.topic);
ok(calls.length === 2 && topics[0] === "mj-5678" && topics[1] !== "mj-5678" && topics[1].startsWith("mj-5678"), "P2 麻將：公開事件送 mj-5678、私人事件送座位頻道（規則不變）");
ok(allPrivate(), "P2 麻將：公開、座位頻道都是 private＝true");
ok(byService(), "P2 麻將：用 service role 金鑰送");

// P3
reset();
await mjBroadcastBatch("4321", [
  { event: "th_state", payload: { n: 1 }, channel: "th-4321" },
  { event: "th_hand", payload: { n: 2 }, channel: "th-4321-p-seat" },
  { event: "th_draft", payload: { n: 3 }, channel: "mj-4321-s-viewer" },
], 3);
ok(JSON.stringify(msgs().map((m) => m.topic)) === JSON.stringify(["th-4321", "th-4321-p-seat", "mj-4321-s-viewer"]), "P3 十三支：照指定的頻道、照順序送");
ok(allPrivate(), "P3 十三支：公開、座位、觀戰頻道都是 private＝true");
ok(byService(), "P3 十三支：用 service role 金鑰送");

// P4
const stub = await import("./support/stub-broadcast");
stub.sent.length = 0;
await stub.broadcast("1234", "play_cards", { playerId: "p1" });
await stub.mjBroadcast("5678", "mj_draw_tile", { playerId: "p2" });
await stub.mjBroadcastBatch("4321", [{ event: "th_state", payload: {}, channel: "th-4321" }]);
ok(stub.sent.length === 3 && stub.sent.every((s) => s.private === true), "P4 替身三個函式記下來的每一筆都是 private＝true");

console.warn = origWarn;
for (const r of results) console.log(r);
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail}/${results.length} 通過`);
if (fail) process.exit(1);
