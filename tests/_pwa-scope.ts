// 加到主畫面：不管從哪一頁加，範圍都要涵蓋全站（2026-12-03）
//   範圍比全站小的話，iPhone 主畫面 App 走出範圍就會跳出網址列和工具列（原本 /mahjong 的範圍只有 /mahjong）
// 跑法：node --import ./tests/support/register.mjs tests/_pwa-scope.ts
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
let bad = 0;
const ok = (name: string, pass: boolean, detail = "") => { if (!pass) bad++; console.log(`${pass ? "✅" : "❌"} ${name}${pass ? "" : `：${detail}`}`); };

// app/ 底下每個 metadata 指到的 manifest
const used = new Set<string>();
for (const f of readdirSync(join(root, "app"), { recursive: true, encoding: "utf8" })) {
  if (!/\.tsx?$/.test(f)) continue;
  for (const m of readFileSync(join(root, "app", f), "utf8").matchAll(/manifest:\s*"([^"]+)"/g)) used.add(m[1]);
}
ok("找得到頁面用的 manifest", used.size > 0);
for (const href of used) {
  const m = JSON.parse(readFileSync(join(root, "public", href), "utf8")) as { id: string; scope: string; start_url: string; display: string };
  ok(`${href} 範圍是全站`, m.scope === "/", `scope=${m.scope}`);
  ok(`${href} 全螢幕開啟`, m.display === "standalone", `display=${m.display}`);
  ok(`${href} 起始頁在站內`, m.start_url.startsWith("/"), `start_url=${m.start_url}`);
}
// 已經裝好的 Android 靠 id 認得是同一個 App，改了 id 會變成兩個
ok("麻將的 id 沒變", (JSON.parse(readFileSync(join(root, "public/mahjong.webmanifest"), "utf8")) as { id: string }).id === "/mahjong");

process.exit(bad ? 1 : 0);
