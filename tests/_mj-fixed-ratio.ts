// 麻將電腦版固定比例（老闆決策 80：照 2K 螢幕瀏覽器 300% 的樣子，試用版 proto/mj-fixed-ratio 0f2eae6 看過 OK）
//   F1 大小：高 424 為基準、倍率＝視窗高÷424、寬跟著視窗；比 16:9 窄時寬 754、高最多 500、再多上下置中；Ctrl＋滾輪（視窗 CSS 寬高等比變）螢幕大小不變
//   F2 media query 用虛擬視窗判斷：手機橫拿那條成立、not 分組、Tailwind 範圍寫法、和 hover 等條件混寫、逗號；沒有大小條件不動
//   F3 vw／vh 改讀變數、沒設變數時退回原單位；不改到網址或名稱裡的字；改過的不再改
//   F4 接線：打牌頁（含大廳、回放）、觀戰頁都包 MjFixedRatio；只有電腦（滑鼠、沒有觸控）才套；?fr=off 關掉；先套好才畫子元件；卸載會還原
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const { frStage, evalMedia, rewriteViewportUnits, rewriteKeyframes, hasViewportUnits, sizeFeature, FR_H, FR_MIN_W, FR_MAX_H } = await import("../lib/mahjong/fixedRatio");
const near = (a: number, b: number, e = 0.5) => Math.abs(a - b) <= e;

ok(FR_H === 424 && FR_MIN_W === 754 && FR_MAX_H === 500, "F1 基準：高 424（老闆截圖 1273÷3）、最窄 754（16:9）、最高 500");
let s = frStage(2560, 1269);
ok(near(s.s, 2.993, 0.001) && near(s.w, 855.3) && s.h === 424 && s.oy === 0, `F1 老闆的 2560×1269：倍率 2.993、虛擬 855×424（${s.s.toFixed(3)}、${s.w.toFixed(1)}×${s.h}）`);
s = frStage(3440, 1440);
ok(near(s.w, 1013) && s.h === 424 && s.oy === 0, `F1 3440×1440：寬跟著延伸到 1013，不留側邊（${s.w.toFixed(1)}）`);
s = frStage(1920, 1080);
ok(near(s.w, 754, 0.1) && near(s.h, 424, 0.2) && near(s.s, 2.546, 0.001), "F1 1920×1080（16:9）：754×424、倍率 2.546");
s = frStage(1280, 500);
ok(near(s.w, 1085.4) && s.h === 424, "F1 1280×500（很扁）：仍是 424 高、寬 1085");
s = frStage(1280, 1024);
ok(s.w === 754 && s.h === 500 && near(s.s, 1280 / 754, 0.001) && near(s.oy, (1024 / s.s - 500) / 2, 0.01) && s.oy > 0, `F1 1280×1024（比 16:9 窄）：寬 754、高長到 500、上下各留 ${s.oy.toFixed(1)}`);
s = frStage(1280, 760);
ok(s.w === 754 && near(s.h, 760 / (1280 / 754), 0.01) && s.h < 500 && s.oy === 0, "F1 比 16:9 稍窄：高先往下長（還沒到 500 不留邊）");
const zoomSame = [[2560, 1269], [1920, 1080], [1280, 1024], [3440, 1440]].every(([w, h]) => [0.67, 1.5, 3].every((z) => {
  const a = frStage(w, h), b = frStage(w / z, h / z);
  return near(a.s, b.s * z, 1e-9) && near(a.w, b.w, 1e-6) && near(a.h, b.h, 1e-6);
}));
ok(zoomSame, "F1 Ctrl＋滾輪 67%／150%／300%：倍率×瀏覽器縮放不變、虛擬視窗不變（螢幕上大小一樣）");

const real = (q: string) => q === "(hover:hover)" || q === "(pointer:fine)";
const ML = "(orientation: landscape) and (max-height: 500px)";
ok(evalMedia(ML, 855, 424, real) === true && evalMedia(ML, 754, 500, real) === true && evalMedia(ML, 2560, 1269, real) === false, "F2 手機橫拿那條：虛擬視窗 855×424、754×500 成立，原本的大視窗不成立");
ok(evalMedia(`not (${ML})`, 855, 424, real) === false && evalMedia("not ((orientation: landscape) and (max-height: 500px))", 1280, 720, real) === true, "F2 not ((…) and (…)) 分組");
ok(evalMedia("(width >= 40rem)", 855, 424, real) === true && evalMedia("(width >= 64rem)", 855, 424, real) === false && evalMedia("(48rem <= width < 64rem)", 855, 424, real) === true, "F2 Tailwind 範圍寫法（rem＝16px）");
ok(evalMedia("(hover: hover) and (min-width: 700px)", 855, 424, real) === true && evalMedia("(hover: none) and (min-width: 700px)", 855, 424, real) === false, "F2 大小以外的條件交給瀏覽器判斷");
ok(evalMedia("(max-width: 600px), (max-height: 500px)", 855, 424, real) === true && evalMedia("screen and (max-height: 400px)", 855, 424, real) === false && evalMedia("not screen and (max-height: 400px)", 855, 424, real) === true, "F2 逗號、媒體類型、not screen");
ok(evalMedia("(prefers-reduced-motion: reduce)", 855, 424, real) === null && evalMedia("(hover: hover)", 855, 424, real) === null, "F2 沒有大小條件：回 null，不改寫");
ok(sizeFeature("max-device-width: 500px", 855, 424) === null && sizeFeature("min-aspect-ratio: 16/9", 855, 424) === true, "F2 device-* 不換算；aspect-ratio 用虛擬視窗");

ok(rewriteViewportUnits("100dvh") === "calc(100 * var(--mj-fr-vh, 1dvh))" && rewriteViewportUnits("50vw") === "calc(50 * var(--mj-fr-vw, 1vw))", "F3 vw／dvh 改讀變數，沒設變數退回原單位");
const hw = rewriteViewportUnits("clamp(30px, calc((100dvw - var(--sa-l0) - var(--sa-r0) - 96px) / 18), 38px)");
ok(hw === "clamp(30px, calc((calc(100 * var(--mj-fr-vw, 1dvw)) - var(--sa-l0) - var(--sa-r0) - 96px) / 18), 38px)", "F3 手牌寬那種 clamp／calc 裡的 dvw 也改");
ok(rewriteViewportUnits("url(/a1vw.png)") === null && rewriteViewportUnits("12px") === null && rewriteViewportUnits("-2.5vmin") === "calc(-2.5 * var(--mj-fr-vmin, 1vmin))", "F3 網址裡的字不改、沒有視窗單位不改、負數和小數");
ok(rewriteViewportUnits(rewriteViewportUnits("100vh")!) === null, "F3 改過的不再改（重新掃描不會疊兩次）");

// R2（審伯 a7b14ca）：行內樣式快篩、Element.animate 關鍵影格
ok(hasViewportUnits("width:100vw") && hasViewportUnits("height: 50svh") && !hasViewportUnits("url(/a.png); width: 12px") && !hasViewportUnits("--mj-fr-vw: 8px"), "R2 快篩：有視窗單位才處理");
const kfA = [{ transform: "translate(-70vw, 30vh) scale(.78)", offset: 0, easing: "ease" }, { transform: "none", opacity: 1 }];
const kfA2 = rewriteKeyframes(kfA);
ok(kfA2 !== kfA && kfA2[0].transform === "translate(calc(-70 * var(--mj-fr-vw, 1vw)), calc(30 * var(--mj-fr-vh, 1vh))) scale(.78)" && kfA2[0].offset === 0 && kfA2[0].easing === "ease" && kfA2[1].transform === "none", "R2 關鍵影格陣列：vw／vh 改讀變數，offset／easing 不動");
const kfB = { transform: ["translateY(-18vh)", "translateY(0)"], opacity: [0, 1] };
const kfB2 = rewriteKeyframes(kfB);
ok(Array.isArray(kfB2.transform) && (kfB2.transform as string[])[0] === "translateY(calc(-18 * var(--mj-fr-vh, 1vh)))" && (kfB2.transform as string[])[1] === "translateY(0)", "R2 關鍵影格「屬性：值陣列」寫法也改");
const kfC = [{ transform: "translateX(4px)" }];
ok(rewriteKeyframes(kfC) === kfC && rewriteKeyframes(null) === null, "R2 沒有視窗單位的關鍵影格原物件傳回");

const play = readFileSync("app/mahjong/page.tsx", "utf8"), watch = readFileSync("app/mahjong/watch/page.tsx", "utf8"), comp = readFileSync("components/mahjong/MjFixedRatio.tsx", "utf8");
ok(/export default function MahjongPage\(\) \{\s*return <MjFixedRatio><MahjongPageInner \/><\/MjFixedRatio>;/.test(play) && /export default function MahjongWatchPage\(\) \{\s*return <MjFixedRatio><MahjongWatchPageInner \/><\/MjFixedRatio>;/.test(watch),
  "F4 打牌頁（含大廳、歷史紀錄的回放）、觀戰頁都包 MjFixedRatio");
ok(/\(hover: hover\) and \(pointer: fine\)/.test(comp) && /\(any-pointer: coarse\)/.test(comp) && /maxTouchPoints > 0/.test(comp) && /get\("fr"\) === "off"/.test(comp), "F4 只有電腦（滑鼠或觸控板、沒有觸控）才套；?fr=off 關掉");
ok(/return ready \? <>\{children\}<\/> : null;/.test(comp) && /return \(\) => off\?\.\(\);/.test(comp), "F4 先套好再畫子元件；卸載時還原");
ok(!/<iframe/.test(comp), "F4 沒有 iframe（只載入一份程式）");
ok(/alive = false/.test(comp) && /cancelAnimationFrame\(raf\)/.test(comp) && /ac\.abort\(\)/.test(comp) && /signal: ac\.signal/.test(comp), "R1 卸載：擋殘留回呼、取消 rAF、拿掉 link load 監聽（瀏覽器實測在 _mj-fixed-ratio-dom.mjs）");

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n_mj-fixed-ratio：通過 ${results.length - fail}、失敗 ${fail}`);
if (fail) process.exit(1);
