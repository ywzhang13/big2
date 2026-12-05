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
ok(/onPointerDown=\{\(\) => onPress\(g\.key\)\}/.test(home) && /bgmWaitFor\(h\.press\(key\)\)/.test(home), "B 首頁按下遊戲卡：先抓要進的大廳圖，音樂等它");
ok(/localStorage\.getItem\(LAST_KEY\)/.test(home) && /homePreloader\(isNext\(last\) \? last : null\)/.test(home) && /return \(\) => \{ h\.leave\(\);/.test(home) && /onClick=\{\(\) => onOpen\(g\.key, g\.href\)\}/.test(home),
  "B 首頁可以點之後背景抓上次玩的那一款；離開首頁 leave、點下去記住要進哪一款");

// R2 首頁預抓的清理和交接（審伯 c14246a R2）：可以控制的 Image、計時器
{
  const { register } = await import("node:module");
  register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, n) => n(/^next\\/(navigation|link|image|dynamic)$/.test(s) ? s + ".js" : s, c);')}`);
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://stub.supabase.co"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "anon-stub";
  const { homePreloader } = await import("../components/lobby/WuxiaHome");
  const { LOBBY_BG, TITLE } = await import("../components/lobby/lobbyArt");
  type FImg = { src: string; fetchPriority: string; onload: (() => void) | null; onerror: (() => void) | null; set: string[] };
  const env = (ready = true) => {
    const imgs: FImg[] = [], timers = new Map<number, () => void>(); let n = 0; let onReady: (() => void) | null = null;
    const deps = {
      image: () => { const i: FImg = { fetchPriority: "auto", onload: null, onerror: null, set: [], get src() { return this.set.at(-1) ?? ""; }, set src(v: string) { this.set.push(v); } }; imgs.push(i); return i as never; },
      setT: (f: () => void) => { timers.set(++n, f); return n as never; }, clearT: (t: unknown) => { timers.delete(t as number); },
      ready: () => ready, onReady: (f: () => void) => { onReady = f; return () => { onReady = null; }; },
    };
    const tick = () => { for (const [k, f] of [...timers]) { timers.delete(k); f(); } };
    return { deps, imgs, timers, tick, fireLoad: () => onReady?.(), hasLoad: () => onReady !== null };
  };
  const M = [LOBBY_BG.mahjong.src, TITLE.mahjong.ink], T = [LOBBY_BG.thirteen.src, TITLE.thirteen.ink];
  const live = (i: FImg) => i.onload !== null || i.onerror !== null;
  const cancelled = (i: FImg) => !live(i) && i.src === "";
  {
    const e = env(); const h = homePreloader(null, e.deps);
    ok(e.timers.size === 0 && e.imgs.length === 0 && !e.hasLoad(), "R2-0 沒玩過：不排計時器、不抓");
    h.leave();
  }
  {
    const e = env(); const h = homePreloader("mahjong", e.deps);
    ok(e.timers.size === 1 && e.imgs.length === 0, "R2-1 前置：可以點之後排 300ms 計時器");
    h.leave(); e.tick();
    ok(e.timers.size === 0 && e.imgs.length === 0, "R2-1 300ms 計時器還沒到就離開首頁：計時器清掉，一張都不抓");
    const e2 = env(false); const h2 = homePreloader("mahjong", e2.deps);
    ok(e2.hasLoad(), "R2-1 頁面還沒載完：等 load");
    h2.leave(); e2.fireLoad(); e2.tick();
    ok(!e2.hasLoad() && e2.imgs.length === 0, "R2-1 還沒 load 就離開：load 監聽拿掉，之後也不抓");
  }
  {
    const e = env(); const h = homePreloader("mahjong", e.deps); e.tick();
    ok(e.imgs.length === 2 && e.imgs.every(live) && e.imgs.every((i) => i.fetchPriority === "low") && JSON.stringify(e.imgs.map((i) => i.src)) === JSON.stringify(M), "R2-2 前置：背景抓上次玩的麻將大廳圖、招牌字（low）");
    h.go(null); h.leave();
    ok(e.imgs.every(cancelled) && h.loading().length === 0, "R2-2 兩張背景預抓已開始、沒進任何大廳就離開：兩張都取消、監聽拿掉");
  }
  {
    const e = env(); const h = homePreloader("thirteen", e.deps); e.tick();
    let settled = false; void h.press("mahjong").then(() => { settled = true; });
    const mj = e.imgs[2];
    ok(e.imgs.length === 3 && mj.src === M[0] && mj.fetchPriority === "high", "R2-3 前置：上次玩十三支、這次按麻將：抓麻將大廳圖（high）");
    h.go("mahjong"); h.leave();
    ok(cancelled(e.imgs[0]) && cancelled(e.imgs[1]) && e.imgs[0].set[0] === T[0] && e.imgs[1].set[0] === T[1], "R2-3 進麻將：上次玩的十三支背景預抓取消");
    ok(live(mj) && mj.set.length === 1 && h.loading().join() === M[0], "R2-3 要進的麻將大廳圖留著繼續下載，給大廳的 <img> 接手（不取消、不重抓）");
    mj.onload?.(); await Promise.resolve();
    ok(!live(mj) && h.loading().length === 0 && settled, "R2-3 接手的那張下載好：監聽拿掉，音樂的等待跟著結束");
  }
  {
    const e = env(); const h = homePreloader("mahjong", e.deps); e.tick();
    const p1 = h.press("mahjong"), p2 = h.press("mahjong");
    ok(e.imgs.length === 2 && p1 === p2 && e.imgs[0].fetchPriority === "high", "R2-4 背景預抓中又按同一款、連按兩次：同一個網址不重抓（改成 high）");
    h.go("mahjong"); h.leave();
    ok(e.imgs.every(live) && e.imgs.every((i) => i.set.length === 1), "R2-4 進麻將：背景抓的大廳圖、招牌字都留給大廳接手");
    e.imgs[0].onerror?.(); e.imgs[1].onload?.();
    ok(!e.imgs.some(live) && h.loading().length === 0, "R2-4 失敗、成功都收尾：監聽拿掉");
  }
  {
    const e = env(); const h = homePreloader(null, e.deps);
    let settled = false; void h.press("thirteen").then(() => { settled = true; });
    h.go(null); h.leave(); await Promise.resolve();
    ok(cancelled(e.imgs[0]) && settled, "R2-5 按下遊戲卡但沒進去（去了別頁）：取消，音樂的等待也跟著結束（5 秒計時器會清掉）");
    const before = e.imgs.length; void h.press("thirteen");
    ok(e.imgs.length === before + 1, "R2-5 取消過的網址：下次再按會重新抓");
  }
}
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
