// 麻將手機橫拿：沒有動態島那一側只留 10px，多出的寬度給牌桌（老闆 2026-11-29 IMG_2529「右側空空的你可以填滿它嗎」）
//   N1 角度 → 動態島在哪邊：90＝左、270（−90）＝右，直拿、不知道＝不標（兩邊照舊）
//   N2 角度來源：先 screen.orientation.angle，沒有再 window.orientation
//   N3 CSS：<html data-mj-notch> 只把「沒有動態島那一側」的 --sa-l／--sa-r 收到 min(原值, 10px)；平常 --sa-l／--sa-r＝原值
//   N4 麻將手機版用到左右安全區的地方都改讀 --sa-l／--sa-r（牌桌外框、選單、吃碰橫幅），沒有漏掉直接寫 env 的
//   N5 接線：只在麻將手機版橫拿時標，轉向（screen.orientation change、orientationchange、resize）馬上重標，離開手機版就拿掉（2026-12-09 起打牌頁、觀戰頁共用 useNotchSide）
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const { notchSideOf, currentAngle } = await import("../lib/mahjong/notchSide");

ok(notchSideOf(90) === "left" && notchSideOf(270) === "right" && notchSideOf(-90) === "right", "N1 90＝動態島在左；270／−90＝在右");
ok(notchSideOf(0) === null && notchSideOf(180) === null && notchSideOf(null) === null && notchSideOf(undefined) === null && notchSideOf(NaN) === null, "N1 直拿、倒拿、不知道：不標（兩邊安全區照舊）");
ok(currentAngle({ screen: { orientation: { angle: 270 } }, orientation: 90 }) === 270, "N2 有 screen.orientation.angle 就用它");
ok(currentAngle({ orientation: -90 }) === -90 && currentAngle({}) === null, "N2 舊版 iOS 退回 window.orientation；都沒有＝不知道");

const css = readFileSync("app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
ok(/--sa-l0:\s*env\(safe-area-inset-left, 0px\);/.test(css) && /--sa-r0:\s*env\(safe-area-inset-right, 0px\);/.test(css) && /--sa-l:\s*var\(--sa-l0\);/.test(css) && /--sa-r:\s*var\(--sa-r0\);/.test(css),
  "N3 平常 --sa-l／--sa-r＝系統回報的原值（其他遊戲、桌機看到的值不變）");
ok(/html\[data-mj-notch="left"\]\s*\{\s*--sa-r:\s*min\(var\(--sa-r0\), 10px\);\s*\}/.test(css) && /html\[data-mj-notch="right"\]\s*\{\s*--sa-l:\s*min\(var\(--sa-l0\), 10px\);\s*\}/.test(css),
  "N3 動態島在左 → 右邊收到 min(原值, 10px)；在右 → 左邊收到 min(原值, 10px)");
const app = /\.mjm-app\s*\{[^}]*?padding:\s*([^;]+);/.exec(css)?.[1] ?? "";
const menu = /\.mjm-menu\s*\{[^}]*?left:\s*([^;]+);/.exec(css)?.[1] ?? "";
const claim = /\.mjm-claimbar\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
ok(/ var\(--sa-r\) 0 var\(--sa-l\)$/.test(app.trim()) && menu.trim() === "calc(6px + var(--sa-l))" && /padding-left: var\(--sa-l\); padding-right: var\(--sa-r\);/.test(claim),
  `N4 牌桌外框、選單、吃碰橫幅改讀 --sa-l／--sa-r（${app.trim()}｜${menu.trim()}）`);
ok(/--tile-hand-w: clamp\(30px, calc\(\(100dvw - var\(--sa-l0\) - var\(--sa-r0\) - 96px\) \/ 18\), 38px\);/.test(css), "N4 手牌寬用安全區原值：一側收窄時牌不變大，牌桌高度不變");
const mjmEnvLR = css.split("}").filter((blk) => /\.mjm-[\w-]+[^{]*\{/.test(blk) && /env\(safe-area-inset-(left|right)/.test(blk));
ok(mjmEnvLR.length === 0, `N4 .mjm-* 規則裡沒有直接寫 env(safe-area-inset-left／right)${mjmEnvLR.length ? "：" + mjmEnvLR.map((b) => b.trim().slice(0, 40)).join("｜") : ""}`);

// N5 接線（2026-12-09 搬到 components/gameTable/useNotchSide.ts，打牌頁和觀戰頁共用；行為照舊，細節在 _mj-notch-watch W1）
const hook = readFileSync("components/gameTable/useNotchSide.ts", "utf8");
ok(/useEffect\(\(\) => \(active \? attachNotchSide\(window, document\.documentElement\) : undefined\), \[active\]\);/.test(hook) && /root\.dataset\.mjNotch = side;/.test(hook) && /delete root\.dataset\.mjNotch;/.test(hook)
  && /const phoneLandscape = useMobileLandscape\(\);\n(?:\s*\/\/[^\n]*\n)*\s*useNotchSide\(phoneLandscape\);/.test(readFileSync("app/mahjong/page.tsx", "utf8")), "N5 只在手機真的橫拿時標，轉直拿就拿掉（打牌頁 useNotchSide(phoneLandscape)；轉直拿時手機牌桌留著但被提示蓋住，不標）");
ok(["change", "orientationchange", "resize"].every((t) => new RegExp(`addEventListener\\?\\.\\("${t}", apply\\)`).test(hook) && new RegExp(`removeEventListener\\?\\.\\("${t}", apply\\)`).test(hook)), "N5 轉向事件三種都聽（screen.orientation change、orientationchange、resize），拆的時候都拆");

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
