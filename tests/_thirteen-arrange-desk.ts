// 十三支理牌畫面：電腦版整組往下、牌型標示「+N」不被遮住（老闆 2026-11-28）
//   D1 電腦版（寬 ≥1100 且高 ≥700）：理牌那一塊上下留白一樣（上 15、下 15；原本上 8、下 22，內容偏上、下面空一塊）
//   D2 彩金牌跟著整組往下（66 → 73，多的就是上緣多出來的 7）
//   D3 手機不變：基本樣式照舊是上 8、下 max(--pad-b, 安全區)，彩金牌 66；往下移只寫在電腦版的 media query 裡
//   L1 牌型標示放不下時換行（不再 nowrap），牌型名字不拆字（keep-all），「+N」換到第二行
//   L2 標示和墩名同一條中線（名字欄置中），標示固定同寬＝放得下最長的「黑桃同花順」（老闆 2026-11-28「沒對齊」）；不再往左挪；一行時高度撐回原本（全站行高 1.5＋上下 1px）
//   L3 名字欄最高一張牌高：換成兩行也不會把那一排撐高
// 實際畫面（1440×900、1920×960、852×393 逐像素比對）在預覽站截圖驗收，這支只鎖住規則
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const css = readFileSync("components/thirteen/thArrange.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const DESK = "@media (min-width: 1100px) and (min-height: 700px)";
const desk = (() => { const i = css.indexOf(DESK); if (i < 0) return ""; let d = 0, j = css.indexOf("{", i); const s = j; for (; j < css.length; j++) { if (css[j] === "{") d++; if (css[j] === "}" && --d === 0) break; } return css.slice(s, j + 1); })();
const pt = desk.match(/\.th-arr-stage\s*\{[^}]*padding-top:\s*(\d+)px[^}]*padding-bottom:\s*(\d+)px/);
ok(!!pt && pt[1] === pt[2] && pt[1] === "15", `D1 電腦版理牌上下留白一樣（上 ${pt?.[1]}、下 ${pt?.[2]}）`);
const lk = desk.match(/\.th-arr-lucky\s*\{\s*top:\s*(\d+)px/);
ok(!!lk && Number(lk[1]) === 66 + (15 - 8), `D2 彩金牌跟著往下 7（top ${lk?.[1]}）`);
// media 要寫在彩金牌基本樣式後面，不然基本樣式的 top: 66px 會蓋掉
ok(css.indexOf(DESK) > css.indexOf(".th-arr-lucky {"), "D2 電腦版的覆寫寫在彩金牌基本樣式後面（才蓋得過去）");

const base = css.replace(desk, "");
ok(/\.th-arr-stage\s*\{[^}]*padding:\s*8px max\(14px, var\(--sa-r\)\) max\(var\(--pad-b\), env\(safe-area-inset-bottom\)\)/.test(base)
  && /\.th-arr-lucky\s*\{[^}]*top:\s*66px/.test(base), "D3 手機（基本樣式）照舊：上 8、下 max(--pad-b, 安全區)，彩金牌 66");

// F 沒有瀏海那一側離螢幕邊 10（決策 150）；沒有瀏海的手機（安全區 0）也會標方向，位置要跟原本一樣
const num = (e: string, sa: number, s2: number): number => Function("min", "max", `return ${e.replace(/^calc/, "").replace(/var\(--sa-[lr]\)/g, String(sa)).replace(/var\(--th-s2, 1\)/g, String(s2)).replace(/(\d)px/g, "$1")}`)(Math.min, Math.max) as number;
const padR = /html\[data-mj-notch="left"\] \.th-arr-stage \{ padding-right: ([^;]+); \}/.exec(base)?.[1] ?? "NaN";
const menuL = /html\[data-mj-notch="right"\] \.th-arr \.mjm-menu-pop \{ left: ([^;]+); \}/.exec(base)?.[1] ?? "NaN";
ok([1, 1.0077, 1.128].every((s2) => Math.abs(num(padR, 10, s2) * s2 - 10) < 1e-6 && Math.abs(num(menuL, 10, s2) * s2 - 10) < 1e-6), "F 有瀏海的手機：右欄右緣、選單左緣換算成螢幕剛好 10");
ok(num(padR, 0, 0.7903) === 14 && num(menuL, 0, 0.7903) === 6, "F 沒有瀏海的手機：照原本的 14、6");

const type = [...base.matchAll(/\.th-type\s*\{([^}]*)\}/g)].map((m) => m[1]).join(";");
const last = (prop: string) => [...type.matchAll(new RegExp(`(?:^|;|\\s)${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1].trim()).pop();
ok(last("white-space") === "normal" && last("word-break") === "keep-all", `L1 牌型標示放不下就換行、名字不拆字（white-space ${last("white-space")}、word-break ${last("word-break")}）`);
ok(!/translateX/.test(type) && last("width") === "calc(5em + 12px)" && last("box-sizing") === "border-box" && last("padding-left") === "6px" && last("padding-right") === "6px",
  `L2 標示固定同寬（${last("width")}＝最長的「黑桃同花順」5 個字＋左右 6px），不再往左挪`);
const rowName = [...base.matchAll(/\.th-row-name\s*\{([^}]*)\}/g)].map((m) => m[1]).join(";");
ok([...rowName.matchAll(/align-items:\s*([^;]+)/g)].map((m) => m[1].trim()).pop() === "center", "L2 墩名和標示都以欄位中線置中（名字欄 align-items: center）");
const names = Object.values((await import("../lib/thirteen/hand")).CAT_NAME) as string[];
ok(Math.max(...names.map((n) => [...n].length)) === 5, `L2 最長的牌型名字是 5 個字（${names.filter((n) => [...n].length === 5).join("、")}），5em 放得下`);
ok(last("line-height") === "1.2" && last("min-height") === "calc(1.5em + 2px)" && last("align-items") === "center", "L2 一行時高度撐回原本（1.5 行高＋上下 1px），字置中");
ok(/\.th-row-name\s*\{[^}]*max-height:\s*var\(--slot-h\)/.test(base), "L3 名字欄最高一張牌高，兩行也不撐高那一排");

for (const r of results) console.log(r);
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail}/${results.length} 通過`);
if (fail) process.exit(1);
