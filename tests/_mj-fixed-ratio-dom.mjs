// 麻將電腦版固定比例：真瀏覽器（內建 chromium、無視窗）驗審伯 a7b14ca 的 R1、R2
//   R1 卸載後殘留的 rAF／link load 回呼不能再掃描、改樣式，也不能干擾下一次掛載
//   R2 元素行內樣式（初始、掛載後新增、改 style）和 Element.animate 的視窗單位都依虛擬視窗算；卸載後跟 fr=off 一樣
// 跑法：node tests/_mj-fixed-ratio-dom.mjs（npm test 只收 .ts，這支要開瀏覽器所以另外跑）
//   FR_SRC=<資料夾> 可以改拿別的版本的 lib/、components/ 來跑（反證用：拿 a7b14ca 的版本應該要紅）
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.env.FR_SRC ?? process.cwd();
const tx = (file) => ts.transpileModule(readFileSync(path.join(root, file), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const files = {
  "/fr/lib.js": tx("lib/mahjong/fixedRatio.ts"),
  "/fr/comp.js": tx("components/mahjong/MjFixedRatio.tsx"),
  "/fr/react.js": "export const useEffect=()=>{},useLayoutEffect=()=>{},useState=(v)=>[v,()=>{}],Fragment=Symbol('F');",
  "/fr/jsx.js": "export const jsx=()=>null,jsxs=()=>null,Fragment=Symbol('F');",
};
let releaseLink;
const linkGate = new Promise((r) => (releaseLink = r));
const PAGE = `<!doctype html><html><head>
<script type="importmap">{"imports":{"react":"/fr/react.js","react/jsx-runtime":"/fr/jsx.js","@/lib/mahjong/fixedRatio":"/fr/lib.js"}}</script>
<style id="s1">@media (max-height: 450px) { .q1 { color: rgb(255, 0, 0); } } .w1 { width: 50vw; }</style>
</head><body style="margin:0"><div id="app"></div>
<script type="module">
  import * as M from "/fr/comp.js";
  window.M = M;
  // 假 rAF：排進去的回呼收起來，測試自己決定什麼時候跑（不管有沒有被取消，模擬競態）
  window.rafQ = [];
  window.requestAnimationFrame = (cb) => (window.rafQ.push(cb), window.rafQ.length);
  window.cancelAnimationFrame = () => {};
  window.runRaf = () => { const q = window.rafQ.splice(0); for (const cb of q) cb(performance.now()); return q.length; };
  window.ready = true;
</script></body></html>`;

const results = [];
const ok = (c, m) => results.push(`${c ? "✅" : "❌"} ${m}`);
const near = (a, b, e = 1) => Math.abs(a - b) <= e;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await ctx.newPage();
await page.route("http://fr.test/**", async (route) => {
  const u = new URL(route.request().url());
  if (u.pathname === "/") return route.fulfill({ contentType: "text/html", body: PAGE });
  if (u.pathname === "/late.css") {
    await linkGate;
    return route.fulfill({ contentType: "text/css", body: "@media (max-height: 450px) { .q3 { color: rgb(0, 0, 255); } } .w3 { width: 40vw; }" });
  }
  if (files[u.pathname]) return route.fulfill({ contentType: "text/javascript", body: files[u.pathname] });
  return route.fulfill({ status: 404, body: "" });
});
await page.goto("http://fr.test/");
await page.waitForFunction(() => window.ready === true);

// 一些頁面上的小工具
await page.evaluate(() => {
  window.mediaTexts = () => Array.from(document.styleSheets).flatMap((sh) => { try { return Array.from(sh.cssRules); } catch { return []; } })
    .filter((r) => r instanceof CSSMediaRule).map((r) => r.media.mediaText);
  window.cssText = () => Array.from(document.styleSheets).flatMap((sh) => { try { return Array.from(sh.cssRules); } catch { return []; } }).map((r) => r.cssText).join("\n");
  window.tick = () => new Promise((r) => setTimeout(r, 0)); // MutationObserver 回呼跑完
});

// ===== R1 =====
// ① 排入 rescan → 幀執行前卸載 → 執行待處理回呼，mediaText 保持原文
let r = await page.evaluate(async () => {
  const before = window.mediaTexts(), cssBefore = window.cssText();
  const off = window.M.activateFixedRatio();
  const mounted = window.mediaTexts();
  const s = document.createElement("style"); s.id = "s2";
  s.textContent = "@media (max-height: 450px) { .q2 { color: rgb(0, 128, 0); } } .w2 { width: 30vw; }";
  document.head.appendChild(s);
  await window.tick();
  const queued = window.rafQ.length;
  off();
  const ran = window.runRaf();
  return { before, mounted, queued, ran, after: window.mediaTexts(), cssBefore, cssAfter: window.cssText() };
});
ok(r.mounted[0] === "all" && r.before[0] === "(max-height: 450px)", `R1① 前提：掛載中手機橫拿條件被改成 all（${r.mounted}）`);
ok(r.queued >= 1 && r.ran >= 1, `R1① 前提：新樣式表排了 rescan、卸載後仍硬跑殘留回呼（排 ${r.queued}、跑 ${r.ran}）`);
ok(r.after.every((t) => t === "(max-height: 450px)"), `R1① 卸載後跑殘留回呼：所有 mediaText 保持原文（${r.after}）`);
ok(!/--mj-fr-/.test(r.cssAfter.split(".w2")[1] ?? ""), "R1① 卸載後跑殘留回呼：新樣式表的 30vw 沒被改寫");
await page.evaluate(() => document.getElementById("s2").remove());

// ② 新增還沒載完的 link → 卸載 → 觸發 load，不得改寫樣式
await page.evaluate(async () => {
  window.off2 = window.M.activateFixedRatio();
  const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "/late.css"; l.id = "l3";
  window.l3loaded = new Promise((res) => l.addEventListener("load", res));
  document.head.appendChild(l);
  await window.tick();
  window.off2();
  window.rafQ.length = 0; // 掛載期間排的先清掉，只看 load 之後會不會再排
});
releaseLink();
r = await page.evaluate(async () => {
  await window.l3loaded;
  await window.tick();
  const queuedAfterLoad = window.rafQ.length;
  window.runRaf();
  const sh = document.getElementById("l3").sheet;
  const rules = Array.from(sh.cssRules);
  return { queuedAfterLoad, media: rules.filter((x) => x instanceof CSSMediaRule).map((x) => x.media.mediaText), css: rules.map((x) => x.cssText).join(" "), all: window.mediaTexts() };
});
ok(r.queuedAfterLoad === 0, `R1② 卸載後 link 才載完：沒有再排 rescan（排了 ${r.queuedAfterLoad}）`);
ok(r.media.every((t) => t === "(max-height: 450px)") && !/--mj-fr-/.test(r.css), `R1② 卸載後 link 才載完：它的 media（${r.media}）和 40vw 都保持原文`);
ok(r.all.every((t) => t === "(max-height: 450px)"), "R1② 其他樣式表也保持原文");
await page.evaluate(() => document.getElementById("l3").remove());

// ③ 掛載 A → 卸載 A → 掛載 B → 執行 A 殘留回呼：B 的樣式和卸載還原都不受影響
//    A 在 1920×1080 掛（虛擬高 424 → max-height:450 成立），B 在 1280×1024 掛（虛擬高 500 → 不成立），A 的殘留回呼若還在跑就會把它改回 all
await page.evaluate(async () => {
  window.offA = window.M.activateFixedRatio();
  const s = document.createElement("style"); s.id = "s4";
  s.textContent = "@media (max-height: 450px) { .q4 { color: rgb(1, 2, 3); } }";
  document.head.appendChild(s);
  await window.tick();
  window.offA();
  window.rafA = window.rafQ.splice(0); // A 殘留的回呼
});
await page.setViewportSize({ width: 1280, height: 1024 });
r = await page.evaluate(async () => {
  window.offB = window.M.activateFixedRatio();
  const bState = window.mediaTexts();
  for (const cb of window.rafA) cb(performance.now());
  await window.tick();
  const afterA = window.mediaTexts();
  window.offB();
  window.runRaf();
  return { nA: window.rafA.length, bState, afterA, restored: window.mediaTexts() };
});
ok(r.nA >= 1 && r.bState.every((t) => t === "not all"), `R1③ 前提：A 留下 ${r.nA} 個回呼；B（虛擬高 500）把條件改成 not all（${r.bState}）`);
ok(r.afterA.every((t) => t === "not all"), `R1③ 跑完 A 的殘留回呼：B 的狀態不變（${r.afterA}）`);
ok(r.restored.every((t) => t === "(max-height: 450px)"), `R1③ B 卸載後全部還原成原文（${r.restored}）`);
await page.evaluate(() => document.getElementById("s4").remove());
await page.setViewportSize({ width: 1920, height: 1080 });

// ===== R2 =====（1920×1080：倍率 1080÷424＝2.547，虛擬視窗 754×424）
// 量真實螢幕像素：用卸載前存下的原始 getBoundingClientRect，再 ÷ 倍率 就是虛擬視窗裡的大小
const R2 = await page.evaluate(async () => {
  const realRect = Element.prototype.getBoundingClientRect;
  const app = document.getElementById("app");
  app.innerHTML = `
    <div id="cover" style="position:fixed;left:0;top:0;width:100vw;height:100vh"></div>
    <div id="calc" style="position:fixed;left:0;top:0;width:calc(100vw - 20px);height:10px;transform:translateX(-10vw)"></div>
    <div id="dvh" style="position:fixed;left:0;top:0;width:10px;height:100dvh"></div>
    <div id="svh" style="position:fixed;left:0;top:0;width:10px;height:50svh"></div>
    <div id="lvh" style="position:fixed;left:0;top:0;width:10px;height:50lvh"></div>
    <div id="upd" style="position:fixed;left:0;top:0;width:10px;height:10px"></div>`;
  const orig = Object.fromEntries(Array.from(app.children).map((e) => [e.id, e.getAttribute("style")]));
  // fr=off（沒套）時的真實大小，之後卸載要一樣
  const meas = (id) => { const b = realRect.call(document.getElementById(id)); return [b.x, b.y, b.width, b.height]; };
  const offState = Object.fromEntries(Object.keys(orig).map((id) => [id, meas(id)]));

  const off = window.M.activateFixedRatio();
  await window.tick();
  const s = Number(document.documentElement.dataset.mjFr);
  const body = realRect.call(document.body);
  const v = (id) => meas(id).map((n) => n / s);
  const init = { cover: v("cover"), body: [body.x / s, body.y / s, body.width / s, body.height / s], calc: v("calc"), dvh: v("dvh"), svh: v("svh"), lvh: v("lvh") };

  // ② 掛載後新增元素、改既有元素的 style（React 改 style、特效程式寫 el.style）
  const n = document.createElement("div"); n.id = "late"; n.setAttribute("style", "position:fixed;left:0;top:0;width:50vw;height:10px");
  app.appendChild(n);
  const wrap = document.createElement("section"); wrap.innerHTML = `<i id="deep" style="position:fixed;left:0;top:0;display:block;width:10px;height:25vh"></i>`;
  app.appendChild(wrap);
  document.getElementById("upd").style.height = "25vh";
  document.getElementById("upd").style.setProperty("width", "calc(20vw + 4px)");
  await window.tick();
  const dyn = { late: v("late"), deep: v("deep"), upd: v("upd") };
  // Element.animate 的關鍵影格
  const an = document.createElement("div"); an.id = "anim"; an.setAttribute("style", "position:fixed;left:0;top:0;width:10px;height:10px");
  app.appendChild(an);
  const a = an.animate([{ transform: "translateX(-10vw)" }, { transform: "translateX(-10vw)" }], { duration: 100000 });
  await window.tick();
  const anim = v("anim");
  a.cancel();
  n.remove(); wrap.remove(); an.remove();

  off();
  await window.tick();
  const norm = (css) => { const d = document.createElement("div"); d.style.cssText = css; return d.style.cssText; }; // 瀏覽器會重排字串，用同一套序列化比
  const back = Object.fromEntries(Object.keys(orig).filter((id) => id !== "upd").map((id) => [id, document.getElementById(id).style.cssText]));
  for (const id of Object.keys(back)) orig[id] = norm(orig[id]);
  const afterOff = Object.fromEntries(Object.keys(orig).filter((id) => id !== "upd").map((id) => [id, meas(id)]));
  const updStyle = document.getElementById("upd").getAttribute("style");
  // 卸載後新加的元素不再被改寫
  const z = document.createElement("div"); z.id = "z"; z.setAttribute("style", "position:fixed;width:50vw;height:1px"); app.appendChild(z);
  await window.tick();
  const zStyle = z.getAttribute("style");
  const zW = realRect.call(z).width;
  app.innerHTML = "";
  return { s, init, dyn, anim, orig, back, offState, afterOff, updStyle, zStyle, zW };
});
const { s, init, dyn, anim } = R2;
ok(near(s, 1080 / 424, 0.001), `R2 前提：1920×1080 倍率 ${s.toFixed(3)}`);
ok(near(init.cover[2], 754, 1) && near(init.cover[3], 424, 1) && near(init.cover[2], init.body[2], 0.5) && near(init.cover[3], init.body[3], 0.5),
  `R2① 行內 100vw／100vh 剛好蓋滿虛擬牌桌 754×424，沒有多乘倍率（${init.cover[2].toFixed(1)}×${init.cover[3].toFixed(1)}）`);
ok(near(dyn.late[2], 377, 1), `R2② 掛載後新增元素 50vw＝377（${dyn.late[2].toFixed(1)}）`);
ok(near(dyn.deep[3], 106, 1), `R2② 新增元素裡面的子元素 25vh＝106（${dyn.deep[3].toFixed(1)}）`);
ok(near(dyn.upd[3], 106, 1) && near(dyn.upd[2], 754 * 0.2 + 4, 1), `R2② 既有元素改 style.height＝25vh、setProperty width＝calc(20vw + 4px)（${dyn.upd[2].toFixed(1)}×${dyn.upd[3].toFixed(1)}）`);
ok(near(init.calc[2], 734, 1) && near(init.calc[0], -75.4, 1), `R2③ calc(100vw - 20px)＝734、負數位移 translateX(-10vw)＝-75.4（${init.calc[2].toFixed(1)}、${init.calc[0].toFixed(1)}）`);
ok(near(init.dvh[3], 424, 1) && near(init.svh[3], 212, 1) && near(init.lvh[3], 212, 1), `R2③ 100dvh／50svh／50lvh＝424／212／212（${init.dvh[3].toFixed(1)}／${init.svh[3].toFixed(1)}／${init.lvh[3].toFixed(1)}）`);
ok(near(anim[0], -75.4, 1), `R2 Element.animate 關鍵影格 translateX(-10vw)＝-75.4（${anim[0].toFixed(1)}）`);
ok(Object.entries(R2.back).every(([id, v]) => v === R2.orig[id]), "R2③ 卸載後行內樣式換回原字串（100vw、calc(100vw - 20px)、dvh／svh／lvh）");
ok(Object.entries(R2.afterOff).every(([id, b]) => b.every((x, i) => near(x, R2.offState[id][i], 0.5))), "R2③ 卸載後量到的大小和 fr=off 一樣（1920 寬的 100vw＝1920）");
ok(/height: 25vh/.test(R2.updStyle) && !/--mj-fr-/.test(R2.updStyle), `R2③ 掛載中改過的元素卸載後也換回原單位（${R2.updStyle}）`);
ok(R2.zStyle === "position:fixed;width:50vw;height:1px" && near(R2.zW, 960, 0.5), `R2 卸載後新加的元素不再改寫（50vw＝${R2.zW}）`);

// R1（審伯第一輪標準）：卸載後全域 API 都換回原本的（進出兩次也一樣）
const api = await page.evaluate(() => {
  const snap = () => ({
    rect: Element.prototype.getBoundingClientRect, animate: Element.prototype.animate, mm: window.matchMedia,
    efp: document.elementFromPoint, esfp: document.elementsFromPoint,
    d: ["clientX", "clientY", "pageX", "pageY", "x", "y"].map((k) => Object.getOwnPropertyDescriptor(MouseEvent.prototype, k)?.get),
    w: Object.getOwnPropertyDescriptor(window, "innerWidth")?.get, h: Object.getOwnPropertyDescriptor(window, "innerHeight")?.get,
    dpr: Object.getOwnPropertyDescriptor(window, "devicePixelRatio")?.get,
    vv: ["width", "height"].map((k) => Object.getOwnPropertyDescriptor(VisualViewport.prototype, k)?.get),
    html: document.documentElement.getAttribute("style"), body: document.body.getAttribute("style"),
  });
  const a = snap();
  for (let i = 0; i < 2; i++) { const off = window.M.activateFixedRatio(); off(); }
  const b = snap();
  const bad = Object.keys(a).filter((k) => Array.isArray(a[k]) ? a[k].some((v, i) => v !== b[k][i]) : a[k] !== b[k]);
  return { bad, iw: window.innerWidth, mm: window.matchMedia("(max-height: 500px)").matches };
});
ok(api.bad.length === 0 && api.iw === 1920 && api.mm === false, `R1 進出兩次後全域 API、html／body 樣式都換回原本的（不同：${api.bad.join(",") || "無"}；innerWidth ${api.iw}）`);

// ===== R2（審伯第一輪標準）：BigWin8 實際用的關鍵影格，三種視窗 =====
//   飛牌 translate(-22vw, -55vh)、雙向移動 mv(±70vw, ∓30vh)／mv(-16vw,-20vh)、掉落 translateY(-18vh)／translateY(42vh)；
//   像素座標 translate(120px, 30px) 不能被重複換算；卸載後（＝fr=off）照真實視窗算
//   computed transform 的 e、f＝位移（CSS px，跟版面同一套座標），translate 在最前面所以 rotate／scale 不影響
const BW = [
  ["飛牌", "translate(-22vw, -55vh) rotate(-20deg)", -0.22, -0.55],
  ["雙向移動（左）", "translate(-70vw, 30vh) rotate(-8deg) scale(0.78)", -0.70, 0.30],
  ["雙向移動（右）", "translate(70vw, -30vh) rotate(8deg) scale(0.78)", 0.70, -0.30],
  ["雙向移動（中途）", "translate(-16vw, -20vh) rotate(-3deg) scale(0.95)", -0.16, -0.20],
  ["掉落（起）", "translateY(-18vh) scale(.72)", 0, -0.18],
  ["掉落（落）", "translateY(42vh)", 0, 0.42],
];
for (const [W, H, vw, vh] of [[1920, 1080, 754, 424], [3440, 1440, 3440 / (1440 / 424), 424], [1280, 1024, 754, 500]]) {
  await page.setViewportSize({ width: W, height: H });
  const got = await page.evaluate(async (BW) => {
    const app = document.getElementById("app");
    const el = document.createElement("div"); el.setAttribute("style", "position:fixed;left:0;top:0;width:10px;height:10px"); app.appendChild(el);
    const at = (tf) => { const a = el.animate([{ transform: tf }, { transform: tf }], { duration: 100000, fill: "both" }); a.pause(); a.currentTime = 500; const m = new DOMMatrix(getComputedStyle(el).transform); a.cancel(); return [m.e, m.f]; };
    const off = window.M.activateFixedRatio();
    const on = BW.map(([, tf]) => at(tf)), px = at("translate(120px, 30px) rotate(-20deg)");
    off();
    const after = BW.map(([, tf]) => at(tf));
    el.remove();
    return { on, px, after };
  }, BW);
  BW.forEach(([name, , fx, fy], i) => {
    const [x, y] = got.on[i];
    ok(near(x, fx * vw, 1) && near(y, fy * vh, 1), `R2 BigWin8 ${W}×${H} ${name}：位移 ${x.toFixed(1)},${y.toFixed(1)}＝虛擬 ${(fx * vw).toFixed(1)},${(fy * vh).toFixed(1)}（沒多乘倍率）`);
  });
  ok(near(got.px[0], 120, 0.01) && near(got.px[1], 30, 0.01), `R2 BigWin8 ${W}×${H} 像素座標 translate(120px, 30px) 不重複換算（${got.px}）`);
  ok(BW.every(([, , fx, fy], i) => near(got.after[i][0], fx * W, 1) && near(got.after[i][1], fy * H, 1)), `R2 BigWin8 ${W}×${H} 卸載後＝fr=off：照真實視窗 ${W}×${H} 算`);
}
await page.setViewportSize({ width: 1920, height: 1080 });

// 手機、fr=off 不套用：觸控裝置、?fr=off 的 frWanted 都是 false，電腦是 true
const desk = await page.evaluate(() => window.M.frWanted());
await page.goto("http://fr.test/?fr=off"); await page.waitForFunction(() => window.ready === true);
const frOff = await page.evaluate(() => window.M.frWanted());
const mob = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const mp = await mob.newPage();
await mp.route("http://fr.test/**", (route) => { const u = new URL(route.request().url()); return u.pathname === "/" ? route.fulfill({ contentType: "text/html", body: PAGE }) : files[u.pathname] ? route.fulfill({ contentType: "text/javascript", body: files[u.pathname] }) : route.fulfill({ status: 404, body: "" }); });
await mp.goto("http://fr.test/"); await mp.waitForFunction(() => window.ready === true);
const phone = await mp.evaluate(() => window.M.frWanted());
await mob.close();
ok(desk === true && frOff === false && phone === false, `手機、fr=off 不套用（電腦 ${desk}、?fr=off ${frOff}、手機 ${phone}）`);

await browser.close();
console.log(results.join("\n"));
const fail = results.filter((x) => x.startsWith("❌")).length;
console.log(`\n_mj-fixed-ratio-dom：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
