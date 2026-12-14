// 四款共用的六個標準金色和按鈕樣式（小宜〈四款遊戲樣式統一方案〉第 1、3 節，決策 147）：只在 app/globals.css 定義一次，各款引用，不再各寫各的。
import { readFileSync, readdirSync, statSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, root), "utf8");
let bad = 0;
const ok = (v: boolean, n: string) => { if (!v) bad++; console.log(`${v ? "✅" : "❌"} ${n}`); };
const walk = (d: string): string[] => readdirSync(new URL(d, root)).flatMap((f) => { const p = `${d}/${f}`; return statSync(new URL(p, root)).isDirectory() ? walk(p) : p.endsWith(".css") ? [p] : []; });

const g = read("app/globals.css");
const GOLD: Record<string, string> = { "--gold-l": "#F0D68A", "--gold": "#C9A96E", "--gold-btn-1": "#E3C27A", "--gold-btn-2": "#C9A14A", "--gold-ink": "#2A1408", "--gold-hi": "#FFE18A" };
const css = [...walk("app"), ...walk("components")].map((f) => [f, read(f)] as const);
for (const [k, v] of Object.entries(GOLD)) {
  const defs = css.flatMap(([f, t]) => [...t.matchAll(new RegExp(`${k}:\\s*([^;]+);`, "g"))].map((m) => `${f} ${m[1]}`));
  ok(defs.length === 1 && defs[0] === `app/globals.css ${v}`, `G1 ${k} 只定義一次＝${v}${defs.length === 1 ? "" : `（${defs.join("、")}）`}`);
}
ok(g.includes("--btn-gold: linear-gradient(180deg, var(--gold-btn-1), var(--gold-btn-2));") && g.includes("--btn-line-border: 1px solid rgba(201,169,110,.55);") && g.includes("--btn-line-bg: rgba(0,0,0,.35);") && g.includes("--btn-r: 12px;"), "G2 主要鈕漸層、次要鈕的底和框、圓角 12 等於規格");

/** 某個選擇器開頭的那一條樣式 */
const rule = (f: string, sel: string) => { const t = read(f), i = t.indexOf(`${sel} {`); return i < 0 ? "" : t.slice(i, t.indexOf("}", i)); };
const MAIN: [string, string, string][] = [
  ["麻將 吃碰槓", "app/globals.css", ".mjm-claimbar .b"], ["麻將 打出", "app/globals.css", ".mjm-btn"], ["共用 class", "app/globals.css", ".btn-gold"],
  ["十三支 送出", "components/thirteen/thArrange.css", ".th-btn-submit.is-ready"], ["撿紅點", "components/pickred/pickred.css", ".pr-btn"], ["大老二 出牌", "components/big2/big2.css", ".b2-btn.is-play"],
  ["開房", "components/gameLobby/gameLobby.css", ".gl-btn"], ["開局確認", "components/gameLobby/startConfirm.css", ".stc-btn"], ["結算", "components/gameResult/gameResult.css", ".gr .gr-btn"],
];
for (const [n, f, s] of MAIN) { const r = rule(f, s); ok(/background: var\(--(btn|gl)-gold\)/.test(r) && /color: var\(--gold-ink\)/.test(r) && /font-weight: 800/.test(r) && /box-shadow: var\(--btn-gold-shadow\)/.test(r), `G3 主要鈕 ${n}：標準金底、深字、粗 800、同一種陰影`); }
const LINE: [string, string, string][] = [
  ["麻將 過", "app/globals.css", ".mjm-claimbar .b.pass"], ["共用 class", "app/globals.css", ".btn-line"], ["十三支 對調、推薦排法", "components/thirteen/thArrange.css", ".th-btn"], ["撿紅點 繼續遊戲", "components/pickred/pickred.css", ".pr-btn.is-line"],
  ["大老二 Pass", "components/big2/big2.css", ".b2-btn.is-pass"], ["開房", "components/gameLobby/gameLobby.css", ".gl-btn.line"], ["開局確認", "components/gameLobby/startConfirm.css", ".stc-btn.line"], ["結算", "components/gameResult/gameResult.css", ".gr .gr-btn.ghost"],
];
for (const [n, f, s] of LINE) { const r = rule(f, s); ok(/background: var\(--btn-line-bg\)/.test(r) && /border: var\(--btn-line-border\)/.test(r) && /color: var\(--gold-l\)/.test(r), `G4 次要鈕 ${n}：金線框金字`); }
ok(/\.mjm-claimbar \.b\.win \{ background: linear-gradient\(135deg, #dc2626, #ef4444\); color: #fff;/.test(g), "G5 麻將「胡」照舊是紅色");
ok(rule("app/globals.css", ".mjm-claimbar .b").includes("height: 48px") && rule("app/globals.css", ".mjm-claimbar .b").includes("font-size: 19px") && rule("components/gameResult/gameResult.css", ".gr .gr-btn").includes("height: 38px") && /\.stc-btn \{ height: 40px;/.test(read("components/gameLobby/startConfirm.css")), "G6 「不必統一」的尺寸照舊：吃碰槓 48／19、結算 38、開局確認 40");
console.log(bad ? `失敗 ${bad}` : "全部通過");
process.exit(bad ? 1 : 0);
