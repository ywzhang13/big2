// 首頁（娛樂城大廳）背景音樂（老闆 2026-12-02「大廳是不是沒背景音樂」：第二十六批音樂、大廳分開做，合併時首頁漏接 useBgm）
// 首頁要登記 lobby 場景（A）；拿掉 useBgm("lobby") 就會變紅
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

ok(/import\s*\{[^}]*\buseBgm\b[^}]*\}\s*from\s*["']@\/lib\/bgm["']/.test(src), "首頁 import lib/bgm 的 useBgm");
ok(/\buseBgm\(\s*["']lobby["']\s*\)/.test(src), "首頁呼叫 useBgm(\"lobby\")：播大廳曲 A");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
