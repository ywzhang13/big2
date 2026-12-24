// 麻將開局素材先載＋音效搬長期快取（決策 334 收尾）：
//   P1 先載清單：開局全部音效＋豹子類三張圖；檔案都在，音效都放在長期快取的資料夾，並登記在 scripts/immutable-assets.json；印出總大小
//   P2 大廳／等人畫面（同一頁）：頁面 load 之後才開始、音效低優先；每個檔請求一次且只一次（再呼叫不會重載）
//   P3 先載失敗（404、斷線）：不丟錯，之後播放照常回結果（只是那個聲音出不來）
//   P4 舊的暫放網址（/mahjong-opening/ 的三個音效、授權檔、三張圖）程式和測試都不再引用，整個資料夾已移走；三張圖在長期快取 /mahjong-fx/opening/ 並登記
//   M  音效關閉（共用「互動音效」靜音或音量 0）：開局、換牌全部的聲音都不播（不抓檔、不建 source）；開著才會去播
//   W  換牌和開局只走 playOpeningSfx（同一套音量、靜音）；觀戰不響「輪到你」和倒數
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const src = (f: string) => readFileSync(f, "utf8");

// 最小瀏覽器：document 一開始還在載（readyState loading），load 事件由測試觸發；Image、fetch 都記下網址
const imgs: string[] = [];
const fetches: { url: string; priority?: string }[] = [];
let fail404 = false;
const loadCbs: (() => void)[] = [];
const g = globalThis as unknown as Record<string, unknown>;
const doc = { readyState: "loading", images: [], addEventListener() {}, querySelector: () => null, documentElement: { style: { setProperty() {} }, dataset: {} } };
g.window = { matchMedia: () => ({ matches: false }), innerWidth: 844, innerHeight: 390, removeEventListener() {},
  addEventListener: (e: string, cb: () => void) => { if (e === "load") loadCbs.push(cb); } };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.document = doc;
g.Image = class { onload: (() => void) | null = null; onerror: (() => void) | null = null; fetchPriority = ""; decoding = "";
  set src(v: string) { imgs.push(v); setTimeout(() => (fail404 ? this.onerror?.() : this.onload?.()), 0); } };
g.fetch = async (url: string, init?: { priority?: string }) => {
  fetches.push({ url, priority: init?.priority });
  if (fail404) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
};

const P = await import("../components/mahjong/opening/preload");
const O = await import("../components/mahjong/opening/openingSfx");
const { IMMUTABLE_ASSET_DIRS } = await import("../lib/staticCache");

// ── P1 清單 ──
const { sfx, art } = P.openingPreloadSrcs();
const all = [...sfx, ...art];
const size = (u: string) => (existsSync(path.join("public", u)) ? statSync(path.join("public", u)).size : -1);
const reg = JSON.parse(src("scripts/immutable-assets.json")) as Record<string, string>;
const longCache = (u: string) => IMMUTABLE_ASSET_DIRS.some((d) => u.startsWith(`/${d}/`));
const total = all.reduce((t, u) => t + Math.max(0, size(u)), 0);
ok(sfx.length === new Set(Object.values(O.OPENING_SFX).map((x) => x.src)).size && art.join() === "/mahjong-fx/opening/mjo-burst.v1.webp,/mahjong-fx/opening/mjo-dust.v1.webp,/mahjong-fx/opening/mjo-x2-gold.v2.webp",
  `P1 先載清單：音效 ${sfx.length} 個（開局全部聲音）＋圖 ${art.length} 張（爆光、金粉、金色 ×2）`);
ok(all.every((u) => size(u) > 0) && sfx.every((u) => longCache(u) && u in reg),
  `P1 檔案都在；音效都在長期快取資料夾、登記在 immutable-assets.json；總大小 ${(total / 1024).toFixed(1)} KB（音效 ${(sfx.reduce((t, u) => t + size(u), 0) / 1024).toFixed(1)} KB、圖 ${(art.reduce((t, u) => t + size(u), 0) / 1024).toFixed(1)} KB）`);
console.log("先載清單：\n" + all.map((u) => `  ${u}  ${size(u)} B`).join("\n"));

// ── P2 只載一次、load 之後才開始 ──
P.warmOpeningAssets();
await sleep(20);
const before = fetches.length;
for (const cb of loadCbs.splice(0)) cb(); // 頁面 load
await sleep(20);
P.warmOpeningAssets(); P.warmOpeningAssets(); // 大廳 → 開房 → 等人畫面又掛一次
await sleep(20);
for (const cb of loadCbs.splice(0)) cb();
await sleep(20);
const count = (u: string) => fetches.filter((f) => f.url === u).length + imgs.filter((x) => x === u).length;
ok(before === 0 && fetches.length === sfx.length, `P2 音效等頁面 load 之後才開始下載（load 前 ${before} 個、之後 ${fetches.length} 個）`);
ok(all.every((u) => count(u) === 1) && imgs.length === art.length, `P2 每個檔請求一次且只一次（呼叫三次）：${JSON.stringify(Object.fromEntries(all.map((u) => [u.split("/").pop(), count(u)])))}`);
ok(fetches.every((f) => f.priority === "low"), "P2 音效用低優先下載（不跟大廳本身搶網路）");

// ── P3 先載失敗 ──
{
  fail404 = true;
  let threw = false;
  const onRej = () => { threw = true; };
  process.on("unhandledRejection", onRej);
  P.__resetOpeningPreload(); // 當作另一個分頁
  (doc as { readyState: string }).readyState = "complete";
  const n0 = fetches.length;
  P.warmOpeningAssets();
  await sleep(50);
  process.off("unhandledRejection", onRej);
  ok(!threw && fetches.length - n0 === sfx.length, `P3 先載全部 404：不丟錯（${threw ? "有" : "沒有"}未處理的錯誤），${fetches.length - n0} 個音效照樣各請求一次`);
  fail404 = false;
}

// ── M 音效開關 ──
const A = await import("../components/gameTable/thAudio");
const { setPrefs } = await import("../lib/account/prefs");
const audioFetch: string[] = [];
let sources = 0;
const fakeCtx = () => ({ state: "running", currentTime: 0, decodeAudioData: async () => ({ duration: 1 }), destination: {}, resume: async () => {},
  createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect: (n: unknown) => n, disconnect() {} }), createWaveShaper: () => ({ connect: (n: unknown) => n }),
  createBufferSource: () => { sources++; return { buffer: null, connect: (n: unknown) => n, disconnect() {}, start() {}, onended: null }; } }) as unknown as AudioContext;
A.__testAudio({ makeCtx: fakeCtx, fetch: async (u) => { audioFetch.push(u); return new ArrayBuffer(8); }, now: () => 0 });
const keys = [...Object.keys(O.OPENING_SFX), "flip"] as Parameters<typeof O.playOpeningSfx>[0][];
const swapKeys = ["tile", "tileSoft", "turn", "remind", "remind2", "hintSmall"] as const; // 換牌用到的（MjSwap 的 SwapSound）
const playAll = () => Promise.all(keys.map((k) => O.playOpeningSfx(k)));
setPrefs({ fxMuted: true });
const muted = await playAll();
ok(muted.every((r) => r === "silent") && audioFetch.length === 0 && sources === 0, `M1 互動音效靜音：開局、換牌 ${keys.length} 種聲音全部不播（${[...new Set(muted)].join()}，抓檔 ${audioFetch.length}、播放 ${sources}）`);
setPrefs({ fxMuted: false, fxVol: 0 });
const zero = await playAll();
ok(zero.every((r) => r === "silent") && sources === 0, `M2 互動音效音量 0：一樣全部不播（${[...new Set(zero)].join()}）`);
setPrefs({ fxVol: 70 });
const on = await playAll();
ok(on.every((r) => r === "played") && sources === keys.length && swapKeys.every((k) => keys.includes(k)), `M3 打開（70）：${keys.length} 種都會播（${[...new Set(on)].join()}、播放 ${sources}），含換牌的 ${swapKeys.join("、")}`);

// ── W 只走同一套、觀戰不響提醒 ──
{
  const dir = "components/mahjong/opening";
  const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && f !== "openingSfx.ts");
  const other = files.filter((f) => /new Audio\(|playBuffer\(|playSrc\(|\.play\(\)/.test(src(path.join(dir, f))));
  const live = src(`${dir}/MjSwapLive.tsx`), stage = src(`${dir}/MjOpeningStage.tsx`);
  ok(other.length === 0 && /const sfx = \(k: SwapSound\) => \{ void playOpeningSfx\(k\)/.test(live) && /void playOpeningSfx\(q\.k\)/.test(stage),
    `W1 開局（MjOpeningStage）、換牌（MjSwapLive）的聲音都只走 playOpeningSfx → 共用 thAudio（音量、靜音同一套）${other.length ? " 其他播放：" + other.join() : ""}`);
  ok(/if \(turn && !watch\) sfx\("turn"\)/.test(live) && /if \(turn && !watch && left !== lastTick\.current/.test(live),
    "W2 觀戰：不響「輪到你」和倒數（和其他款觀戰一樣只看不提醒）；換牌放牌、拿牌聲照常（看到的和被看的那一家一樣）");
}

// ── P4 舊網址不再引用 ──
{
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = ["app", "components", "lib", "hooks", "tests", "scripts"].flatMap(walk).filter((f) => /\.(tsx?|mjs|json|css)$/.test(f) && !f.endsWith("_mj-opening-preload.ts"));
  const OLD = /mahjong-opening\//;
  const hits = files.filter((f) => OLD.test(src(f)));
  ok(hits.length === 0 && !existsSync("public/mahjong-opening"),
    `P4 舊的暫放網址 /mahjong-opening/：程式、測試、登記表引用 ${hits.length} 筆${hits.length ? " " + hits.join() : ""}；舊資料夾已移走`);
  const ART = ["/mahjong-fx/opening/mjo-burst.v1.webp", "/mahjong-fx/opening/mjo-dust.v1.webp", "/mahjong-fx/opening/mjo-x2-gold.v2.webp"];
  ok(ART.every((u) => u in reg && existsSync("public" + u)), "P4 三張開局圖搬到 /mahjong-fx/opening/（長期快取）並登記雜湊");
  ok(existsSync("public/mahjong-fx/LICENSE-2026-12-24-opening-sfx.txt") && "/mahjong-fx/LICENSE-2026-12-24-opening-sfx.txt" in reg, "P4 授權說明搬到 public/mahjong-fx/LICENSE-2026-12-24-opening-sfx.txt（新檔名，長期快取資料夾裡的檔不原地改）");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
