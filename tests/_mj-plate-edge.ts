// 麻將名牌被畫面邊緣切掉（老闆 2026-12-01 image-63「右邊界有點被 cut 掉了，手機電腦都是」）
//   E1 共用名牌（gamePlate.css）的旗、觀戰人數往右凸 3px——這是共用元件，不改；麻將的右家名牌改成不凸出（right:0，貼齊名牌右緣；不改掛左邊，左下是分數會被蓋到）
//   E2 側欄名牌：寬 > 700 時側欄 88＝名牌 88；≤ 700（667 這類）側欄 80，名牌等比縮成 80，不會左右各凸 4px 貼到畫面邊
//   E3 側欄名牌外緣離畫面邊（扣安全區）＝.mjm-mid 左右內距 4px，兩種寬度都 ≥ 4；右家的旗、觀戰人數不會超出名牌右緣
// 實際畫面（852×393／932×430 動態島左右、852×340、667×375、1280／1440／1920 桌機，四家都帶觀戰人數）在預覽站量過：超出 0、太貼 0
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync("app/globals.css", "utf8"));
const gp = strip(readFileSync("components/gamePlate.css", "utf8"));
const px = (re: RegExp, s: string) => Number(re.exec(s)?.[1] ?? NaN);

// E1
const viewR = px(/\.gp-view\s*\{[^}]*right:\s*(-?\d+)px/, gp), flagR = px(/\.gp-flag\s*\{[^}]*right:\s*(-?\d+)px/, gp);
ok(viewR === -3 && flagR === -3, `E1 共用名牌照舊：觀戰人數、旗都 right:${viewR}px（往右凸 3px，十三支、大老二不受影響）`);
const rv = /\.mjm-side\.right \.gp \.gp-view\s*\{\s*right:\s*(-?\d+)(?:px)?;\s*\}/.exec(css), rf = /\.mjm-side\.right \.gp \.gp-flag\s*\{\s*right:\s*(-?\d+)(?:px)?;\s*\}/.exec(css);
ok(!!rv && !!rf && Number(rv[1]) >= 0 && Number(rf[1]) >= 0, `E1 麻將右家名牌：觀戰人數、旗 right:${rv?.[1]}／${rf?.[1]}（不往畫面邊凸）`);

// E2
const PLATE = px(/\.gp\s*\{[^}]*width:\s*(\d+)px/, gp);
const colWide = px(/\.mjm-side \.sideplate\s*\{[^}]*width:\s*(\d+)px/, css);
// 2026-12-16 舊檔清理：沒畫面用的 .mjm-plate-v 已從同一條規則拿掉，只剩 .mjm-side .sideplate
const narrow = /@media \(max-width: 700px\)\s*\{[^}]*\.mjm-side \.sideplate\s*\{\s*width:\s*(\d+)px/.exec(css);
const colNarrow = Number(narrow?.[1] ?? NaN);
const zoom = Number(/@media \(max-width: 700px\)\s*\{\s*\.mjm-side \.sideplate > \.gp\.in-flow\s*\{\s*--gp-s:\s*([\d.]+);\s*\}/.exec(css)?.[1] ?? NaN);
ok(PLATE === 88 && colWide === 88 && colNarrow === 80, `E2 名牌 ${PLATE}、側欄寬 ${colWide}、窄螢幕側欄 ${colNarrow}`);
ok(Math.abs(PLATE * zoom - colNarrow) < 0.01, `E2 窄螢幕名牌縮成 ${PLATE}×${zoom}＝${(PLATE * zoom).toFixed(2)}，剛好放進側欄 ${colNarrow}（不會左右各凸 ${(PLATE - colNarrow) / 2}px）`);
ok(/\.gp\.in-flow\s*\{[^}]*zoom:\s*var\(--gp-s, 1\)/.test(gp), "E2 共用名牌 in-flow 用 zoom: var(--gp-s, 1)（縮放靠這個）");

// E3
const midPad = px(/\.mjm-mid\s*\{[^}]*padding:\s*0 (\d+)px/, css);
const overhang = (col: number, z: number) => (PLATE * z - col) / 2;
ok(midPad >= 4 && midPad - overhang(colWide, 1) >= 4 && midPad - overhang(colNarrow, zoom) >= 4 - 0.01,
  `E3 名牌外緣離畫面邊：寬螢幕 ${midPad - overhang(colWide, 1)}px、窄螢幕 ${(midPad - overhang(colNarrow, zoom)).toFixed(2)}px（都 ≥ 4）`);
ok(!!rv && !!rf && midPad - overhang(colWide, 1) + Math.min(Number(rv[1]), Number(rf[1])) >= 4, `E3 右家觀戰人數、旗離畫面邊 ${midPad - overhang(colWide, 1) + Math.min(Number(rv?.[1]), Number(rf?.[1]))}px（原本 ${midPad - overhang(colWide, 1) + viewR}px）`);

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
