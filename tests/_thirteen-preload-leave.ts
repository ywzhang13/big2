// 十三支等人房提早抓要能停（審伯〈預載第二段-33e7a9f〉R1，老馬 2026-12-06）：真的呼叫 holdRevealEarly／preloadRevealFx，假網路可以攔住請求
//   L1 等牌面時離房：牌面好了也一個都不抓
//   L2 第一批 4 個音檔下載中離房：等的人馬上結束；放行那 4 個之後，總請求數不再增加（修正前會一路抓到全部）
//   L3 重進：只補沒抓過的（已成功的音檔、彈孔圖不重抓）；彈孔圖下載中離房：取消（清掉 src），再重進才重抓那幾張
//   L4 等人房換成理牌（同一次畫面更新）：不中止，舊的放手函式再叫也動不到新的，全部載完、沒有重複
export {};
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tick = () => sleep(20);

// 最小瀏覽器：Image 記下網址；holdImgs＝true 時圖一直不回來（模擬卡住）
const imgs: string[] = [];
let holdImgs = false;
const heldImgs: { onload: (() => void) | null }[] = [];
const releaseImgs = () => { for (const i of heldImgs.splice(0)) i.onload?.(); };
const screen: { complete: boolean; loading: string }[] = [];
const g = globalThis as unknown as Record<string, unknown>;
g.window = { matchMedia: () => ({ matches: false }), innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.document = { images: screen, addEventListener() {}, querySelector: () => null, documentElement: { style: { setProperty() {} }, dataset: {} } };
g.Image = class { onload: (() => void) | null = null; onerror: (() => void) | null = null; decode = async () => {};
  set src(v: string) { imgs.push(v); if (!v) return; if (holdImgs) heldImgs.push(this); else setTimeout(() => this.onload?.(), 5); } };

// 假網路：blockAudio＝true 時音檔請求先掛著，release() 才回來
const A = await import("../components/thirteen/thAudio");
const fetched: string[] = [];
let blockAudio = false;
const held: (() => void)[] = [];
const releaseAudio = () => { for (const r of held.splice(0)) r(); };
A.__testAudio({ makeCtx: () => ({ state: "suspended", decodeAudioData: async () => ({ duration: 1 }), createGain: () => ({ gain: { value: 1 }, connect() {} }), createWaveShaper: () => ({ connect() {} }), destination: {}, resume: async () => {} }) as unknown as AudioContext,
  fetch: (u) => { fetched.push(u); return blockAudio ? new Promise<ArrayBuffer>((r) => held.push(() => r(new ArrayBuffer(8)))) : Promise.resolve(new ArrayBuffer(8)); } });
const S = await import("../components/thirteen/sfx");
const F = await import("../components/thirteen/ThRevealFx");
const audioAll = [...S.preloadList(), ...S.voiceList()];
const earlyImgReqs = () => imgs.filter((u) => F.EARLY_IMGS.includes(u));
const dupes = (a: string[]) => a.length - new Set(a).size;
/** 等一個 promise 最多 ms：回傳有沒有結束 */
const settles = (p: Promise<unknown>, ms = 200) => Promise.race([p.then(() => true), sleep(ms).then(() => false)]);

// L1 等牌面時離房
{
  screen.push({ complete: false, loading: "eager" });
  const release = F.holdRevealEarly();
  const p = F.preloadRevealEarly();
  await tick();
  release();
  await tick();
  ok(await settles(p), "L1 等牌面時離房：等的人馬上結束");
  screen[0].complete = true;
  await sleep(600); // whenScreenImagesLoaded 每 0.3 秒看一次
  ok(fetched.length === 0 && imgs.length === 0, "L1 牌面好了也一個都不抓（音檔 0、圖 0）");
}

// L2 第一批下載中離房
{
  blockAudio = true;
  const release = F.holdRevealEarly();
  const p = F.preloadRevealEarly();
  await sleep(400);
  ok(fetched.length === 4 && held.length === 4, `L2 前提：第一批 4 個音檔在下載、被攔住（${fetched.length}）`);
  release();
  await tick();
  ok(await settles(p), "L2 第一批下載中離房：等的人馬上結束，不留永久卡住的載入");
  releaseAudio();
  await sleep(300);
  ok(fetched.length === 4 && imgs.length === 0, `L2 放行第一批之後：總請求數不再增加（音檔 ${fetched.length}／${audioAll.length}，彈孔圖 ${imgs.length}）`);
  blockAudio = false;
}

// L3 重進補抓；彈孔圖下載中離房要取消
{
  holdImgs = true;
  const release = F.holdRevealEarly();
  const p = F.preloadRevealEarly();
  await sleep(400);
  ok(audioAll.every((u) => fetched.includes(u)) && fetched.length === audioAll.length, `L3 重進：補抓其餘音檔，已成功的 4 個不重抓（共 ${fetched.length} 個、重複 ${dupes(fetched)}）`);
  ok(earlyImgReqs().length === F.EARLY_IMGS.length, "L3 彈孔圖開始下載（被攔住）");
  release();
  await tick();
  ok(await settles(p) && imgs.filter((u) => u === "").length === F.EARLY_IMGS.length, "L3 彈孔圖下載中離房：清掉 src 取消請求、等的人結束");
  heldImgs.length = 0; // 被取消的圖不會再回來
}

// L4 等人房換成理牌
{
  holdImgs = true;
  const release = F.holdRevealEarly();
  await sleep(400);
  ok(earlyImgReqs().length === F.EARLY_IMGS.length * 2, "L4 前提：再進等人房，上次被取消的彈孔圖重抓（被攔住）");
  const blanks = imgs.filter((u) => u === "").length;
  release(); // 同一次畫面更新：ThWaiting 卸載、ThArrange 掛上
  const fx = F.preloadRevealFx();
  await tick();
  release(); // 舊的放手函式再叫一次也沒有作用
  await tick();
  ok(imgs.filter((u) => u === "").length === blanks, "L4 換成理牌：不中止還在下載的彈孔圖");
  const early = F.preloadRevealEarly();
  ok(!(await settles(early, 100)), "L4 理牌接手後，這一輪還在等那幾張彈孔圖（沒有被中止成已結束）");
  holdImgs = false;
  releaseImgs(); // 彈孔圖回來
  ok(await settles(early, 500), "L4 彈孔圖載完：這一輪結束");
  await settles(fx, 1500);
  ok(dupes(fetched) === 0 && fetched.length === audioAll.length, `L4 音檔全部只抓一次（${fetched.length}）`);
  const n = imgs.length;
  await F.preloadRevealEarly();
  ok(imgs.length === n, "L4 載完後再叫：彈孔圖不重抓");
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
