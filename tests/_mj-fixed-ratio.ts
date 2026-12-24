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
ok(/\(hover: hover\) and \(pointer: fine\)/.test(comp) && /\(any-pointer: coarse\)/.test(comp) && /maxTouchPoints > 0/.test(comp) && /get\("fr"\) === "off"/.test(comp), "F4 電腦（滑鼠或觸控板、沒有觸控）一律套；?fr=off 關掉");
ok(/return on !== null && on === want \? <Fragment key=\{on \? "fr" : "raw"\}>\{children\}<\/Fragment> : null;/.test(comp) && /return \(\) => off\?\.\(\);/.test(comp), "F4 先套好再畫子元件（切換中先不畫、切換後重掛）；卸載時還原");

// ── T（決策 366）：平板也走放大；手機、電腦分流和改前一樣 ──
{
  const { frWantedBy } = await import("../components/mahjong/MjFixedRatio");
  type Dev = { w: number; h: number; touch: boolean };
  /** 模擬一台裝置的 matchMedia：大小條件照視窗算（evalMedia），指標條件照裝置（觸控＝coarse、沒 hover；電腦＝fine＋hover） */
  const mm = (d: Dev) => (q: string) => {
    const leaf = (f: string) => {
      const t = f.replace(/[()\s]/g, "");
      if (t === "hover:hover") return !d.touch;
      if (t === "pointer:fine") return !d.touch;
      if (t === "any-pointer:coarse" || t === "pointer:coarse") return d.touch;
      return false;
    };
    const v = evalMedia(q, d.w, d.h, leaf);
    return v ?? q.split(/\s+and\s+/).every(leaf);
  };
  const want = (d: Dev, search = "") => frWantedBy(mm(d), d.touch ? 5 : 0, search);
  /** 改前的規則（a413131～e18fa74）：只有電腦套 */
  const before = (d: Dev) => !d.touch;
  /** 改前、改後的分流結果：走哪一張牌桌（放大＝手機牌桌放大；不放大時照真的視窗判斷手機橫拿） */
  const board = (d: Dev, fr: boolean) => {
    if (fr) { const st = frStage(d.w, d.h); return evalMedia(ML, st.w, st.h, () => false) ? "手機牌桌放大" : "??"; }
    if (evalMedia(ML, d.w, d.h, () => false)) return "手機牌桌";
    if (d.touch && d.h > d.w && d.w <= 820) return "轉向提示";
    return "平板牌桌 MjBoard";
  };
  for (const [name, d] of [["手機 844×390", { w: 844, h: 390, touch: true }], ["小手機 667×375", { w: 667, h: 375, touch: true }], ["手機直拿 390×844", { w: 390, h: 844, touch: true }],
    ["電腦 1280×720", { w: 1280, h: 720, touch: false }], ["電腦 1920×1080", { w: 1920, h: 1080, touch: false }]] as [string, Dev][]) {
    const a = board(d, before(d)), b = board(d, want(d));
    ok(a === b && want(d) === before(d), `T④ ${name}：分流和改前相同（${b}）`);
  }
  for (const [name, d] of [["平板橫拿 1024×768", { w: 1024, h: 768, touch: true }], ["平板橫拿 1180×820", { w: 1180, h: 820, touch: true }], ["大平板直拿 1024×1366", { w: 1024, h: 1366, touch: true }]] as [string, Dev][]) {
    const st = frStage(d.w, d.h);
    const padTB = st.oy * st.s, padLR = (d.w - st.w * st.s) / 2;
    const fits = st.w * st.s <= d.w + 0.01 && (st.h + 2 * st.oy) * st.s <= d.h + 0.01 && padTB >= -0.01;
    ok(board(d, before(d)) === "平板牌桌 MjBoard" && want(d) && board(d, true) === "手機牌桌放大" && fits,
      `T① ${name}：改前走平板牌桌、改後走手機牌桌放大；倍率 ${st.s.toFixed(3)}、虛擬 ${st.w.toFixed(0)}×${st.h.toFixed(0)}、上下各補 ${padTB.toFixed(1)}px、左右各補 ${padLR.toFixed(1)}px，不超出畫面`);
  }
  ok(!want({ w: 1024, h: 768, touch: true }, "?fr=off") && want({ w: 768, h: 1024, touch: true }) === false && want({ w: 1366, h: 1024, touch: true }),
    "T 平板 ?fr=off 照舊關掉；iPad 一般尺寸直拿 768×1024 照舊轉向提示；iPad Pro 橫拿 1366×1024 也放大");
}
ok(!/<iframe/.test(comp), "F4 沒有 iframe（只載入一份程式）");
ok(/alive = false/.test(comp) && /cancelAnimationFrame\(raf\)/.test(comp) && /ac\.abort\(\)/.test(comp) && /signal: ac\.signal/.test(comp), "R1 卸載：擋殘留回呼、取消 rAF、拿掉 link load 監聽（瀏覽器實測在 _mj-fixed-ratio-dom.mjs）");

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n_mj-fixed-ratio：通過 ${results.length - fail}、失敗 ${fail}`);
if (fail) process.exit(1);
