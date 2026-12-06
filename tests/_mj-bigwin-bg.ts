// 麻將大牌圖背景慢慢載（阿妍〈預先載入素材〉卡 E，老馬 2026-12-06）：真的呼叫 BigWin8Fx 的 prefetchBigWin8Next／stopBigWin8Prefetch／preloadBigWin8，假 fetch 可以攔住
//   B1 結算時載一種：一次一個檔、低優先；只 fetch，不建 Image、不建 canvas／img 元素（手機不解碼、不預熱）；一種 ≤1.3MB
//   B2 載的途中再叫：不多開
//   B3 載完的不重載，下一次結算換下一種
//   B4 中止（打牌開始、離房、換房）：正在下載的取消、後面的檔不再下載；下次結算重新載那一種
//   B5 真的胡了某一種：背景下載讓路（中止），之後背景也不再載那一種
//   B6 頁面：只在結算畫面（status finished、胡牌演出播完）才載，離開結算就停；背景下載沒有計時器
//   B7 每一種（手機、電腦）都 ≤1.3MB
//   B8 每一局只挑一種（審伯 R1）：同局載完重進不再載、同局中途取消重進只補同一種、A 房→B 房→A 房原局不多載、真的下一局才換下一種
import { readFileSync, statSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const size = (u: string) => statSync(`public${u}`).size;

// 最小瀏覽器（手機：pointer coarse）：記下建了幾個 Image、哪些元素
let images = 0;
const created: string[] = [];
const g = globalThis as unknown as Record<string, unknown>;
g.matchMedia = (q: string) => ({ matches: q.includes("coarse"), addEventListener() {}, removeEventListener() {} });
g.window = globalThis;
g.document = { images: [], fonts: { add() {} }, createElement: (t: string) => { created.push(t); return { getContext: () => null, style: {} }; }, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
g.Image = class { decode = async () => {}; src = ""; constructor() { images++; } };
g.FontFace = class { load() { return Promise.resolve(this); } };

// 假 fetch：hold＝true 時請求先掛著，next() 放行一個
type Req = { url: string; init?: RequestInit; done: () => void };
const reqs: Req[] = [];
let hold = true;
let inflight = 0, maxInflight = 0;
g.fetch = ((url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
  inflight++; maxInflight = Math.max(maxInflight, inflight);
  let settled = false;
  const finish = () => { if (settled) return; settled = true; inflight--; resolve(new Response(new ArrayBuffer(8), { status: 200 })); };
  init?.signal?.addEventListener("abort", () => { if (settled) return; settled = true; inflight--; reject(new DOMException("aborted", "AbortError")); });
  const r: Req = { url, init, done: finish };
  reqs.push(r);
  if (!hold) setTimeout(finish, 1);
})) as typeof fetch;
const nextOne = async () => { const r = reqs[reqs.length - 1]; r.done(); await sleep(5); };
const drain = async () => { for (let i = 0; i < 20; i++) { const n = reqs.length; await nextOne(); if (reqs.length === n) break; } };

const B = await import("../components/mahjong/BigWin8Fx");
const W = await import("../lib/mahjong/bigWin");
const filesOf = (t: Parameters<typeof W.bigWin8Files>[0], d: "pc" | "mobile" = "mobile") => { const f = W.bigWin8Files(t, d); return [...f.art, f.sfx, f.font, ...(f.font16 ? [f.font16] : []), ...(f.fontLigu ? [f.fontLigu] : [])]; };
const LIMIT = 1.3 * 1024 * 1024;

// B1
const t1 = B.BIG_WIN8_BG_ORDER[0];
{
  const imgs0 = images;
  ok(B.prefetchBigWin8Next("r:1") === t1, `B1 結算：開始載第一種（${t1}，大牌比頂級常見，先載）`);
  await sleep(5);
  ok(reqs.length === 1 && reqs[0].init?.priority === "low", "B1 一次只發一個請求、低優先");
  await drain();
  const urls = reqs.map((r) => r.url);
  const want = filesOf(t1);
  ok(JSON.stringify(urls) === JSON.stringify(want), `B1 下載這一種的圖、手機版專屬音效、牌型名字型：${urls.length} 個檔`);
  ok(maxInflight === 1, `B1 一次一個檔（同時最多 ${maxInflight} 個）`);
  const total = want.reduce((a, u) => a + size(u), 0);
  ok(total <= LIMIT, `B1 這一種共 ${(total / 1024).toFixed(0)}KB ≤ 1.3MB`);
  ok(images === imgs0 && created.length === 0, `B1 只下載不解碼：沒有建 Image（${images - imgs0}）、沒有建 canvas／img 元素（${created.join(",") || "無"}）`);
}

// B8 審伯 R1 原始反例：先載完第一種，離房（stop）後同一局結算重進
{
  B.stopBigWin8Prefetch();
  const n = reqs.length;
  const t = B.prefetchBigWin8Next("r:1");
  await sleep(5);
  ok(t === null && reqs.length === n, `B8 同一局重進：先載 ${t1}，不會接著開始載 ${B.BIG_WIN8_BG_ORDER[1]}（回 ${t}）`);
}

// B2、B3
{
  const n = reqs.length;
  const t2 = B.prefetchBigWin8Next("r:2");
  ok(t2 === B.BIG_WIN8_BG_ORDER[1], `B3 下一次結算：換下一種（${t2}），已載完的 ${t1} 不重載`);
  await sleep(5);
  ok(B.prefetchBigWin8Next("r:2") === null && reqs.length === n + 1, "B2 載的途中再叫：不多開");
  await drain();
  ok(!reqs.slice(n).some((r) => W.BIG_WIN8[t1].art.some((a) => r.url.endsWith(a))), `B3 載第二種時沒有重抓 ${t1} 的圖`);
}

// B4 中止
{
  const t3 = B.BIG_WIN8_BG_ORDER[2];
  const n = reqs.length;
  ok(B.prefetchBigWin8Next("r:3") === t3, `B4 前提：開始載第三種（${t3}）`);
  await sleep(5);
  await nextOne(); // 第一個檔載完，第二個在下載
  const live = reqs[reqs.length - 1];
  B.stopBigWin8Prefetch(); // 開始打下一局／離房
  await sleep(20);
  ok(live.init?.signal?.aborted === true && reqs.length === n + 2, `B4 打牌開始、離房：正在下載的取消（${live.url.split("/").pop()}），後面的檔不再下載（這次共 ${reqs.length - n} 個請求）`);
  ok(inflight === 0, `B4 中止後沒有還在路上的背景請求（${inflight}）`);
  const n2 = reqs.length;
  ok(B.prefetchBigWin8Next("r:4") === t3, `B4 下次結算：重新載被中止的 ${t3}`);
  await sleep(5);
  await drain();
  ok(reqs.length - n2 === filesOf(t3).length, `B4 重新載完 ${t3}（${reqs.length - n2} 個檔）`);
}

// B8 每一局只挑一種（審伯 R1）：接著用還沒載過的第 4～6 種
{
  const F = B;
  const [o0, o1, o2] = F.BIG_WIN8_BG_ORDER.slice(3, 6);
  const load = async (round: string) => { const t = F.prefetchBigWin8Next(round); await sleep(5); await drain(); return t; };
  // 同局載完後重進（離房卸載＝stop，再進來＝同一個 round 再叫）
  ok(await load("A:1-1-0") === o0, `B8 前提：A 房第 1 局載 ${o0}`);
  F.stopBigWin8Prefetch();
  let n = reqs.length;
  ok(F.prefetchBigWin8Next("A:1-1-0") === null && (await sleep(5), reqs.length === n), `B8 同局載完後離房再進：不再下載（沒有開始載 ${o1}）`);
  // 真的下一局：換下一種，中途取消
  ok(F.prefetchBigWin8Next("A:1-2-0") === o1, `B8 真的下一局：換下一種 ${o1}`);
  await sleep(5); await nextOne();
  F.stopBigWin8Prefetch(); await sleep(20);
  // 同局取消後重進：只補同一種
  n = reqs.length;
  ok(F.prefetchBigWin8Next("A:1-2-0") === o1, `B8 同局下載途中離房再進：補同一種 ${o1}，不換 ${o2}`);
  await sleep(5); await nextOne();
  F.stopBigWin8Prefetch(); await sleep(20); // 又離開（去 B 房）
  // A 房→B 房→A 房原局
  ok(await load("B:3-1-0") === o1, `B8 去 B 房結算：B 房這一局補完還沒載完的 ${o1}`);
  F.stopBigWin8Prefetch();
  n = reqs.length;
  ok(F.prefetchBigWin8Next("A:1-2-0") === null && (await sleep(5), reqs.length === n), `B8 回 A 房原局：${o1} 已載完，不再多載（沒有開始載 ${o2}）`);
  ok(await load("A:1-3-0") === o2, `B8 A 房真的進下一局：才換下一種 ${o2}`);
}

// B5 真的胡了
{
  const t4 = B.BIG_WIN8_BG_ORDER[6];
  ok(B.prefetchBigWin8Next("r:5") === t4, `B5 前提：背景在載 ${t4}`);
  await sleep(5);
  const live = reqs[reqs.length - 1];
  const win = B.BIG_WIN8_BG_ORDER[8]; // 真的胡了別種
  hold = false;
  void B.preloadBigWin8(win);
  await sleep(20);
  ok(live.init?.signal?.aborted === true, `B5 真的胡了 ${win}：背景下載 ${t4} 讓路（中止）`);
  hold = true;
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) { const t = B.prefetchBigWin8Next(`r:6-${i}`); if (!t) break; seen.push(t); await sleep(5); await drain(); }
  ok(!seen.includes(win) && seen.includes(t4), `B5 之後背景照順序補載（${seen.join("、")}），不再載已經胡過、載過的 ${win}`);
  ok(B.prefetchBigWin8Next("r:7") === null, "B5 全部載過：結算時不再下載");
}

// B6 頁面
{
  const page = readFileSync("app/mahjong/page.tsx", "utf8");
  ok(/const bigWinBgOk = state\.status === "finished" && !bgWarmPause;/.test(page), "B6 只在結算畫面載（status finished，而且胡牌演出播完：bgWarmPause 含打牌中、演出中）");
  ok(/const bigWinBgRound = `\$\{roomId\}:\$\{ws\.handKey\}`;\s*useEffect\(\(\) => \{\s*if \(!bigWinBgOk\) return;\s*prefetchBigWin8Next\(bigWinBgRound\);\s*return stopBigWin8Prefetch;\s*\}, \[bigWinBgOk, bigWinBgRound\]\);/.test(page), "B6 離開結算（開始打下一局）、離房（卸載）、換房（roomId 變）都會停；局別＝房號＋胡牌演出的 handKey");
  const src = readFileSync("components/mahjong/BigWin8Fx.tsx", "utf8");
  const bg = src.slice(src.indexOf("export function prefetchBigWin8Next"), src.indexOf("let nid = 7000;"));
  ok(!/setTimeout|setInterval|new Image|createElement|decode/.test(bg), "B6 背景下載沒有計時器、沒有 Image／元素／解碼");
}

// B7 每一種都 ≤1.3MB
{
  const over = W.BIG_WIN_ORDER.flatMap((d) => (["mobile", "pc"] as const).map((dv) => [d.theme, dv, filesOf(d.theme, dv).reduce((a, u) => a + size(u), 0)] as const)).filter(([, , n]) => n > LIMIT);
  ok(over.length === 0, `B7 每一種（手機、電腦）都 ≤1.3MB${over.length ? "：" + over.map(([t, d, n]) => `${t}/${d} ${(n / 1024).toFixed(0)}KB`).join("、") : ""}`);
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
