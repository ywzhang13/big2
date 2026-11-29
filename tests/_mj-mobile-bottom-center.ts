// 麻將手機版上下置中（老闆 2026-11-29「舊版的改上下置中」）：
//   有 home 條的 iPhone 加到主畫面（安全區 21）：舊版上 0、牌底 27 → 上 13、牌底 14（差 1），上＋下仍是 27，牌桌高度跟 5px 版一樣。
//   安全區 0（Safari 有網址列、SE、8 Plus、桌機）：上 0、牌底 6，跟改之前一樣。實際版面另外用瀏覽器量。
import { readFileSync } from "node:fs";
const css = readFileSync("app/globals.css", "utf8");
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

ok(css.includes("padding: min(calc(var(--sa-b) * 100), max(0px, calc(var(--sa-b) - 8px))) var(--sa-r) 0 var(--sa-l);"), "C1 .mjm-app 上方留白＝min(安全區×100, max(0, 安全區−8))（左右改讀 --sa-l／--sa-r，2026-11-29 填滿沒有動態島那側）");
ok(css.includes(".mjm-hand { display: flex; align-items: flex-end; justify-content: center; padding: 8px 8px max(5px, calc(6px - var(--sa-b)), calc(var(--sa-b) - 7px)); }"), "C2 手牌下內距＝max(5, 6−安全區, 安全區−7)");
ok(!/\.mjm-hand \{[^}]*padding-bottom/.test(css) && !/\.mjm-hand \{ padding: [^}]*\}/.test(css.replace(/\.mjm-hand \{ display: flex;[^}]*\}/, "")), "C3 沒有別的規則再改手牌下內距");

const top = (sa: number) => Math.min(sa * 100, Math.max(0, sa - 8));
const bottom = (sa: number) => Math.max(5, 6 - sa, sa - 7);
const was = (sa: number) => Math.min(sa * 100, sa + 1) + Math.max(5, 6 - sa); // 414f196：上＋下
ok(top(21) === 13 && bottom(21) === 14 && top(21) + bottom(21) === was(21), `C4 安全區 21：上 ${top(21)}、牌底 ${bottom(21)}，合計 ${top(21) + bottom(21)}＝改之前（牌桌高度不變）`);
ok(top(0) === 0 && bottom(0) === 6, "C5 安全區 0：上 0、牌底 6，跟改之前一樣");
for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
