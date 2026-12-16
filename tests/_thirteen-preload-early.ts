// 十三支提早抓（阿妍〈預先載入素材〉卡 C，老馬 2026-12-06）：等人房就抓亮牌音效、牌型配音、彈孔圖；理牌中才進來的人補抓
//   E1 清單：配音 16 段全載；音效只載正式會播的（靜音的不載）；彈孔圖和 ThTable、ThResult 用的是同一個檔
//   E2 等人房：牌面（大廳先載的）好了才開始，音效、配音、彈孔一起抓；再叫一次不重抓
//   E3 理牌中才進來：見 tests/_thirteen-preload-mid.ts（要一份沒經過等人房的模組）
//   E4 舊的小彈孔 hole1～4：只剩結算用的 hole1 手機版，其他都退休、檔案刪了
import { existsSync, readdirSync, readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pub = (src: string) => existsSync(`public${src}`);

// 最小瀏覽器：Image 記下抓了哪些網址；document.images 放「畫面上還沒載完的牌面」
const imgs: string[] = [];
const screen: { complete: boolean; loading: string }[] = [];
const g = globalThis as unknown as Record<string, unknown>;
g.window = { matchMedia: () => ({ matches: false }), innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.document = { images: screen, addEventListener() {}, querySelector: () => null, documentElement: { style: { setProperty() {} }, dataset: {} } };
g.Image = class { onload: (() => void) | null = null; onerror: (() => void) | null = null; decode = async () => {};
  set src(v: string) { imgs.push(v); setTimeout(() => this.onload?.(), 5); } };

const A = await import("../components/gameTable/thAudio");
const fetched: string[] = [];
A.__testAudio({ makeCtx: () => ({ state: "suspended", decodeAudioData: async () => ({ duration: 1 }), createGain: () => ({ gain: { value: 1 }, connect() {} }), createWaveShaper: () => ({ connect() {} }), destination: {}, resume: async () => {} }) as unknown as AudioContext,
  fetch: async (u) => { fetched.push(u); return new ArrayBuffer(8); } });
const S = await import("../components/thirteen/sfx");
const F = await import("../components/thirteen/ThRevealFx");

// ---- E1 清單 ----
{
  const voices = [...S.voiceList(), ...S.ghostVoiceList()]; // 鬼牌模式的兩段只在鬼牌房載（preloadGhostFx），合起來＝資料夾全部
  const files = readdirSync("public/tiles/thirteen/voice").filter((f) => f.endsWith(".mp3")).map((f) => `/tiles/thirteen/voice/${f}`).sort();
  ok(JSON.stringify([...voices].sort()) === JSON.stringify(files), `E1 牌型配音 ${voices.length} 段＝voice 資料夾全部 ${files.length} 個檔`);
  const list = S.preloadList();
  ok(list.includes(S.sfxSrc("start")) && list.every(pub), `E1 亮牌音效清單有「開始比牌」，${list.length} 個檔都存在`);
  ok([...S.SFX_MUTED].every((k) => !list.includes(S.sfxSrc(k))), "E1 靜音的（衝三、鐵支、同花順、集氣、全壘打、煙火）正式不播，不載");
  const table = readFileSync("components/thirteen/ThTable.tsx", "utf8"), result = readFileSync("components/thirteen/ThResult.tsx", "utf8");
  const hole = /const HOLE_SRC = "([^"]+)", HOLE_BIG_SRC = "([^"]+)"/.exec(table), small = /const HOLE = "([^"]+)"/.exec(result);
  ok(!!hole && !!small && JSON.stringify([...F.EARLY_IMGS].sort()) === JSON.stringify([hole[1], hole[2], small[1]].sort()) && F.EARLY_IMGS.every(pub),
    `E1 彈孔圖＝牌桌的小、大彈孔（ThTable）＋結算的小彈孔（ThResult）：${F.EARLY_IMGS.map((s) => s.split("/").pop()).join("、")}`);
}

// ---- E2 等人房 ----
{
  const wait = readFileSync("components/thirteen/ThWaiting.tsx", "utf8");
  ok(/useEffect\(\(\) => holdRevealEarly\(\), \[\]\);/.test(wait), "E2 等人畫面一打開就叫 holdRevealEarly（離房放手，見 tests/_thirteen-preload-leave.ts）");
  screen.push({ complete: false, loading: "eager" }); // 牌面還在載
  const p = F.preloadRevealEarly();
  await sleep(600);
  ok(fetched.length === 0 && imgs.length === 0, "E2 牌面還沒載完：音效、配音、彈孔一個都還沒抓（牌優先）");
  screen[0].complete = true;
  await p;
  const want = [...S.preloadList(), ...S.voiceList()];
  ok(want.every((u) => fetched.includes(u)) && fetched.length === want.length, `E2 牌面好了：亮牌音效、配音共 ${fetched.length} 個檔都抓了，沒有多抓`);
  ok(F.EARLY_IMGS.every((u) => imgs.includes(u)) && imgs.length === F.EARLY_IMGS.length, "E2 彈孔圖都抓了，亮牌圖還沒開始（理牌才載）");
  const n = fetched.length + imgs.length;
  ok((await F.preloadRevealEarly(), F.preloadRevealEarly() === p) && fetched.length + imgs.length === n, "E2 再叫一次：同一個結果，不重抓");
  const nf = fetched.length, holes = imgs.filter((u) => F.EARLY_IMGS.includes(u)).length;
  await F.preloadRevealFx();
  ok(fetched.length === nf && imgs.filter((u) => F.EARLY_IMGS.includes(u)).length === holes, "E2 之後進理牌：音效、配音、彈孔不重抓");
}

// ---- E4 舊的小彈孔 ----
{
  const retired = JSON.parse(readFileSync("scripts/retired-assets.json", "utf8")) as Record<string, string>;
  const imm = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, string>;
  const gone = ["/tiles/thirteen/fx/th-fx-hole1.v1.d.webp", ...[2, 3, 4].flatMap((i) => ["m", "d"].map((s) => `/tiles/thirteen/fx/th-fx-hole${i}.v1.${s}.webp`))];
  ok(gone.every((k) => k in retired && !(k in imm) && !pub(k)), "E4 hole1 電腦版、hole2～4：退休、刪檔、不在長期快取清單");
  ok(pub("/tiles/thirteen/fx/th-fx-hole1.v1.m.webp") && "/tiles/thirteen/fx/th-fx-hole1.v1.m.webp" in imm, "E4 hole1 手機版留著：結算畫面（ThResult）還在用");
  ok(!F.FX_NAMES.some((n) => /^hole\d$/.test(n)) && !Object.keys(F.FX_AR).some((n) => /^hole\d$/.test(n)), "E4 亮牌圖預載清單沒有 hole1～4（特效層從來沒畫過它們）");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
