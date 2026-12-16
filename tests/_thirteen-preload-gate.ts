// 十三支提早抓（阿妍〈預先載入素材〉卡 C）E5：等人房的提早抓還沒抓完就開始理牌——第一批照抓，剩下的等亮牌圖載完才接著抓（不跟亮牌圖搶網路）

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
  set src(v: string) { imgs.push(v); held.push(() => this.onload?.()); } };
const held: (() => void)[] = []; // 圖片都卡著，release() 才載完
const release = () => { for (const f of held.splice(0)) f(); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const A = await import("../components/gameTable/thAudio");
const fetched: string[] = [];
A.__testAudio({ makeCtx: () => ({ state: "suspended", decodeAudioData: async () => ({ duration: 1 }), createGain: () => ({ gain: { value: 1 }, connect() {} }), createWaveShaper: () => ({ connect() {} }), destination: {}, resume: async () => {} }) as unknown as AudioContext,
  fetch: async (u) => { fetched.push(u); await sleep(400); return new ArrayBuffer(8); } }); // 慢網路：每個音檔 0.4 秒
const S = await import("../components/thirteen/sfx");
const F = await import("../components/thirteen/ThRevealFx");
{
  const early = F.preloadRevealEarly(); // 等人房
  await sleep(350);
  ok(fetched.length === 4 && fetched[0] === S.sfxSrc("start"), `E5 等人房：第一批 4 個音檔先抓，第一個是「開始比牌」（${fetched.length}）`);
  void F.preloadRevealFx(); // 第一批還沒好就開始理牌
  await sleep(1500);
  const reveal = imgs.filter((u) => !F.EARLY_IMGS.includes(u)).length;
  ok(reveal === F.FX_NAMES.length + 1 && fetched.length === 4, `E5 理牌開始、亮牌圖還沒載完：提早抓停在第一批（${fetched.length} 個），亮牌圖 ${reveal} 張照常發出`);
  release(); // 亮牌圖載完
  const all = S.preloadList().length + S.voiceList().length;
  for (let t = 0; t < 100 && fetched.length < all; t++) { await sleep(100); release(); }
  await Promise.race([early, sleep(3000)]); release();
  ok(fetched.length === all && F.EARLY_IMGS.every((u) => imgs.includes(u)), `E5 亮牌圖好了：剩下的音效、配音、彈孔接著抓完（${fetched.length}/${all}）`);
}
for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
process.exit(0);
