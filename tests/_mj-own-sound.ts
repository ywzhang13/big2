// 麻將自摸、大牌、隕石的專屬音效不排在丟道具素材後面（阿妍〈預先載入素材〉卡 D，老馬 2026-12-06）
//   D1 丟道具素材（圖、動畫、互動音效）故意卡住、preloadFx 一直沒好：自摸、八台大牌、隕石音效照樣下載、解碼
//   D2 同上：自摸、大牌音效照樣出聲（AudioBufferSource 有 start）
//   D3 牌面還沒載完（牌優先）：專屬音效先不下載；載完才開始
//   D4 同一個檔只下載一次
//   D5 舊大牌音效 bigwin-t2／g3：沒人播，移出預載、刪檔、退休
import { existsSync, readFileSync } from "node:fs";
import { installFakeDom } from "./support/fake-dom";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 假網路：丟道具素材永遠不回來；其他（專屬音效）20ms 回來
const got: string[] = [];
const OWN = /\/mahjong-fx\/(s\/(zimo|meteor)-|bigwin8\/)/;
installFakeDom({
  fetch: (u: RequestInfo | URL) => {
    const url = String(u); got.push(url);
    if (!OWN.test(url)) return new Promise(() => {}); // 丟道具：卡住
    return sleep(20).then(() => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  },
});
const g = globalThis as unknown as Record<string, unknown>;
const pending: { complete: boolean; loading: string }[] = [];
(g.document as Record<string, unknown>).images = pending;
g.matchMedia = () => ({ matches: true }); // 手機
const started: number[] = [];
class FakeAC {
  state = "running"; currentTime = 0; outputLatency = 0; baseLatency = 0; destination = {};
  createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect() {} }; }
  createGain() { return { gain: { value: 1, setTargetAtTime() {} }, connect: (x: unknown) => x }; }
  createBufferSource() { return { buffer: null as unknown, connect: (x: unknown) => x, start: () => { started.push(Date.now()); }, stop() {} }; }
  async decodeAudioData() { return { duration: 3 }; }
  async resume() {}
}
g.AudioContext = FakeAC;

const E = await import("../lib/mahjong/fx/engine");
const own = () => got.filter((u) => OWN.test(u));

// D3 牌面還沒載完：先不下載
pending.push({ complete: false, loading: "eager" });
const fx = E.preloadFx(); // 丟道具素材：這次會一直卡住
const zimo = E.preloadZimoFxSound("storm");
const b8url = "/mahjong-fx/bigwin8/sfx/dasanyuan-mobile.mp3";
const big = E.preloadBigWin8Sound(b8url);
const meteor = E.preloadMeteorSound();
await sleep(700);
ok(own().length === 0 && got.length === 0, "D3 牌面還沒載完：專屬音效、丟道具素材都還沒下載（牌優先）");
pending[0].complete = true;

// D1 丟道具卡住，專屬音效照樣好
const t0 = Date.now();
const [z, b, m] = await Promise.race([Promise.all([zimo, big, meteor]), sleep(3000).then(() => [null, null, null] as const)]);
let fxDone = false; void fx.then(() => { fxDone = true; });
await sleep(50);
ok(!fxDone && !E.isFxReady() && got.some((u) => !OWN.test(u)), "D1 前提：丟道具素材有在下載但卡住，preloadFx 一直沒好");
ok(!!z && !!b && !!m, `D1 丟道具卡住時，自摸（風暴）、八台大牌、隕石音效照樣下載解碼好了（${Date.now() - t0}ms）`);
ok(own().some((u) => u.includes("zimo-storm-mobile")) && own().includes(b8url) && own().some((u) => u.includes("meteor-mobile")), "D1 下載的是手機版的自摸、隕石音效和這一手的大牌音效");

// D2 照樣出聲
const n0 = started.length;
const stopZ = E.playZimoFxSound("storm", performance.now(), 1000);
const stopB = E.playBigWin8Sound(b8url, performance.now());
await sleep(50);
ok(started.length === n0 + 2, `D2 丟道具還卡著：自摸、大牌音效照樣出聲（開始播 ${started.length - n0} 個）`);
stopZ(); stopB();

// D4 不重複下載
const before = own().length;
await Promise.race([Promise.all([E.preloadZimoFxSound("storm"), E.preloadBigWin8Sound(b8url), E.preloadMeteorSound()]), sleep(1000)]);
ok(own().length === before && before === 3, `D4 再叫一次不重抓（專屬音效共下載 ${before} 次）`);

// D5 舊大牌音效
{
  const src = readFileSync("lib/mahjong/fx/engine.ts", "utf8");
  const retired = JSON.parse(readFileSync("scripts/retired-assets.json", "utf8")) as Record<string, string>;
  const imm = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, string>;
  const old = ["/mahjong-fx/s/bigwin-t2.mp3", "/mahjong-fx/s/bigwin-g3.mp3"];
  ok(!/bigwin-t2|bigwin-g3|playBigWinSound|bigWinHitMs/.test(src) && !got.some((u) => /bigwin-[tg]\d/.test(u)), "D5 bigwin-t2／g3 不在預載清單、沒有程式播它們，也沒被下載");
  ok(old.every((k) => k in retired && !(k in imm) && !existsSync(`public${k}`)), "D5 bigwin-t2／g3 刪檔、加進退休清單、移出長期快取清單");
  ok(!/preloadFx\(\)\.then\(async \(\) => \{\s*if \(!AC\) return null;/.test(src), "D1 程式：專屬音效不再接在 preloadFx 後面");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
process.exit(0); // 丟道具素材的下載故意永遠卡住，不等它
