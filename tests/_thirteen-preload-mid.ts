// 十三支提早抓（阿妍〈預先載入素材〉卡 C）E3：理牌中才進來（重新整理、斷線回來，沒經過等人房）——preloadRevealFx 先發亮牌圖，理牌畫面持有提早抓補抓亮牌音效、配音、彈孔

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// 最小瀏覽器：Image 記下抓了哪些網址；document.images 放「畫面上還沒載完的牌面」
export {}; // 沒有 import：標成模組，變數才不會和瀏覽器全域（screen）衝突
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
{
  // 照理牌畫面（ThArrange）的 effect：先叫 preloadRevealFx、再持有提早抓（審伯 R1 第二輪：preloadRevealFx 自己不開新的一輪）
  const fx = F.preloadRevealFx();
  F.holdRevealEarly();
  await fx;
  const firstEarly = imgs.findIndex((u) => F.EARLY_IMGS.includes(u));
  ok(firstEarly === F.FX_NAMES.length + 1, `E3 先發亮牌圖（牌背＋${F.FX_NAMES.length} 張特效），才補抓彈孔`);
  const want = [...S.preloadList(), ...S.voiceList()];
  ok(want.every((u) => fetched.includes(u)) && fetched.length === want.length && F.EARLY_IMGS.every((u) => imgs.includes(u)), `E3 理牌中才進來：亮牌音效、配音（${fetched.length} 個檔）、彈孔也都補抓了，沒有重複`);
}
for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
