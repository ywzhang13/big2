// 首頁（娛樂城大廳）背景音樂（老闆 2026-12-02「大廳是不是沒背景音樂」：第二十六批音樂、大廳分開做，合併時首頁漏接 useBgm）
// 首頁要登記 lobby 場景（A）；拿掉 useBgm("lobby") 就會變紅
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

ok(/import\s*\{[^}]*\buseBgm\b[^}]*\}\s*from\s*["']@\/lib\/bgm["']/.test(src), "首頁 import lib/bgm 的 useBgm");
ok(/\buseBgm\(\s*["']lobby["']\s*\)/.test(src), "首頁呼叫 useBgm(\"lobby\")：播大廳曲 A");


// 預先載入（阿妍〈預先載入素材〉卡 A、B，老馬 2026-12-06）
const strip = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
for (const g of ["mahjong", "thirteen"]) {
  const pg = strip(`../app/${g}/page.tsx`), lay = strip(`../app/${g}/layout.tsx`);
  ok(new RegExp(`preload\\(LOBBY_BG\\.${g}\\.src, \\{ as: "image", fetchPriority: "high" \\}\\)`).test(pg) && new RegExp(`preload\\(TITLE\\.${g}\\.ink,`).test(pg),
    `A ${g} 大廳頁一開頁就預先載入背景圖和招牌字`);
  ok(!/LOBBY_BG|lobby-/.test(lay), `A ${g} 不放在 layout（觀戰、排行榜、後台頁不多抓大廳圖）`);
}
const home = strip("../components/lobby/WuxiaHome.tsx");
ok(/onPointerDown=\{\(\) => onPress\(g\.key\)\}/.test(home) && /bgmWaitFor\(fetchImage\(LOBBY_BG\[key\]\.src, "high"\)\)/.test(home), "B 首頁按下遊戲卡：先抓要進的大廳圖，音樂等它");
ok(/localStorage\.getItem\(LAST_KEY\)/.test(home) && /if \(!isNext\(last\)\) return;/.test(home) && /fetchImage\(LOBBY_BG\[game\]\.src, "low"\)/.test(home), "B 首頁可以點之後背景抓上次玩的那一款，沒玩過不抓");
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
