// 狗叫的叫聲補載（審伯 R1 必修 1）：圖都載好、叫聲（dog-bark-frenzy.mp3）第一次失敗時，之後播狗叫要在背景補載、補好後出聲。
//   三種失敗各開一個子程序（引擎的載入狀態是整頁一份）：
//   fail＝第一次請求 404；decode＝第一次解碼失敗；hang＝請求一直不回（放行前連播好幾次都不能重抓）
//   每種都驗：S1 失敗時狗叫動畫照播、完整收尾，原本 6 款照常；S2 補載只在播狗叫時觸發、請求還沒結束不重抓；S3 補好之後下一次狗叫出聲
import { execFile } from "node:child_process";
import type { FxKind, FxRunLog } from "../lib/social/fx/engine";
import { el, installFakeDom } from "./support/fake-dom";

const CASE = process.env.DOG_SOUND_CASE as "fail" | "decode" | "hang" | undefined;
if (!CASE) {
  const outs = await Promise.all(["fail", "decode", "hang"].map((c) => new Promise<string>((done) => execFile(process.execPath, ["--import", "./tests/support/register.mjs", "tests/_fx-dog-sound.ts"], { env: { ...process.env, DOG_SOUND_CASE: c } }, (err, out, bad) => done(out || `❌ ${c} 子程序沒有輸出：${err?.message ?? ""} ${bad}`)))));
  const lines = outs.join("\n").split("\n").filter(Boolean);
  console.log(lines.join("\n"));
  const fail = lines.filter((l) => l.startsWith("❌")).length;
  console.log(`合計：通過 ${lines.length - fail}、失敗 ${fail}`);
  process.exit(fail ? 1 : 0);
}

const DOG = /\/s\/dog-bark-frenzy\.mp3$/;
let broken = true, dogFetches = 0, decodeFails = 0;
const held: (() => void)[] = [];
const body = (dog: boolean) => ({ ok: true, status: 200, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(dog ? 7 : 8) });
installFakeDom({
  fetch: (url: string) => {
    const dog = DOG.test(String(url));
    if (!dog) return Promise.resolve(body(false));
    dogFetches++;
    if (broken && CASE === "fail") return Promise.resolve({ ...body(true), ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(3) }); // 404 頁是 HTML：解不出聲音
    if (broken && CASE === "hang") return new Promise((go) => held.push(() => go(body(true))));
    return Promise.resolve(body(true));
  },
});
const starts: number[] = [];
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  currentTime = 0; state = "running"; destination = {};
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { const p = () => ({ value: 0, setTargetAtTime() {} }); return { connect: (x: unknown) => x, threshold: p(), knee: p(), ratio: p(), attack: p(), release: p() }; }
  createGain() { return { connect: (x: unknown) => x, gain: { value: 1, setTargetAtTime() {} } }; }
  async decodeAudioData(ab: ArrayBuffer) {
    if ((ab.byteLength === 7 && broken && CASE === "decode") || ab.byteLength === 3) { decodeFails++; throw new Error("decode"); }
    return { duration: ab.byteLength === 7 ? 1.5 : 1, dog: ab.byteLength === 7 };
  }
  createBufferSource() { const s = { buffer: null as unknown, playbackRate: { value: 1 }, connect: (x: unknown) => x, start(t: number) { if ((s.buffer as { dog?: boolean })?.dog) starts.push(t); }, stop() {}, addEventListener() {} }; return s; }
};

const E = await import("../lib/social/fx/engine");
const out: string[] = [];
const name = `[叫聲${{ fail: "第一次 404", decode: "第一次解碼失敗", hang: "請求一直不回" }[CASE]}]`;
const ok = (c: boolean, m: string) => out.push(`${c ? "✅" : "❌"} ${name} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
async function play(kind: FxKind, to = 2) {
  const n0 = E.fxLog.length;
  E.enqueueFx({ kind, from: 1, to, mySeat: 0, crack: true, muted: false });
  for (let i = 0; i < 300 && E.isFxBusy(); i++) await sleep(20);
  return E.fxLog.slice(n0)[0];
}

ok(await E.preloadFx() && E.isFxReady(), "S1 叫聲沒載到也照樣準備好（選配，不等）");
await sleep(50);
E.setFxLayer(el() as unknown as HTMLElement);
const f0 = dogFetches;
ok(f0 === 1, `S2 預載只抓叫聲一次（${f0}）`);
const six: FxRunLog[] = [];
for (const k of ["love", "cash", "clap", "egg", "slipper", "punch"] as FxKind[]) six.push((await play(k, 0))!);
ok(six.every(clean) && dogFetches === f0, `S1 原本 6 款照播、完整收尾，播它們不會去抓叫聲（${six.map((x) => `${x?.kind}${clean(x) ? "✓" : "✗"}`).join(" ")}；抓了 ${dogFetches}）`);
starts.length = 0;
const d1 = await play("dog");
ok(clean(d1) && d1!.imgs === 2 && starts.length === 0, `S1 叫聲沒有時狗叫動畫照播、完整收尾、沒出聲（imgs ${d1?.imgs}、叫聲 ${starts.length}）`);
if (CASE === "hang") {
  await play("dog"); await play("dog");
  ok(dogFetches === 1 && held.length === 1, `S2 請求還沒結束：連播 3 次都不重抓（抓了 ${dogFetches}、掛著 ${held.length}）`);
  broken = false;
  held.splice(0).forEach((go) => go());
} else {
  ok(dogFetches === 2, `S2 播狗叫時背景補載一次（抓了 ${dogFetches}；第一次${CASE === "decode" ? "解碼失敗 " + decodeFails + " 次" : " 404"}）`);
  broken = false;
  await play("dog"); // 上面那次補載是在 broken 時抓的：這次再觸發一次（真的網路恢復後的情況）
}
await sleep(50);
starts.length = 0;
const d2 = await play("dog");
ok(clean(d2) && starts.length === 1, `S3 補好之後下一次狗叫出聲（叫聲 ${starts.length} 次、共抓 ${dogFetches} 次）`);
const f1 = dogFetches;
await play("dog");
ok(dogFetches === f1, `S2 載好之後不再抓（${dogFetches}）`);
console.log(out.join("\n"));
process.exit(0);
