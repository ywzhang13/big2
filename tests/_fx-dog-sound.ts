// 狗叫的叫聲補載（審伯 R1 必修 1）：圖都載好、叫聲（v6 起分側面 dog-bark-side.mp3、正面 dog-bark-front.mp3 兩個檔）第一次失敗時，之後播狗叫要在背景補載、補好後出聲。
//   三種失敗各開一個子程序（引擎的載入狀態是整頁一份）：
//   fail＝第一次請求 404；decode＝第一次解碼失敗；hang＝請求一直不回（放行前連播好幾次都不能重抓）
//   每種都驗：S1 失敗時狗叫動畫照播、完整收尾，原本 6 款照常；S2 補載只在播狗叫時觸發、兩個檔各抓一次、請求還沒結束不重抓；
//   S3 補好之後下一次狗叫出聲（看側面播側面那個、看正面播正面那個）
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

const DOG = /\/s\/dog-bark-(side|front)\.v3\.mp3$/;
const LEN = { side: 7, front: 6 } as const; // 用資料長度分辨兩個叫聲（其他音效 8、404 頁 3）
let broken = true, dogFetches = 0, decodeFails = 0;
const held: (() => void)[] = [];
const body = (n: number) => ({ ok: true, status: 200, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(n) });
installFakeDom({
  fetch: (url: string) => {
    const m = DOG.exec(String(url));
    if (!m) return Promise.resolve(body(8));
    const n = LEN[m[1] as keyof typeof LEN];
    dogFetches++;
    if (broken && CASE === "fail") return Promise.resolve({ ...body(n), ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(3) }); // 404 頁是 HTML：解不出聲音
    if (broken && CASE === "hang") return new Promise((go) => held.push(() => go(body(n))));
    return Promise.resolve(body(n));
  },
});
const starts: string[] = []; // 出聲的是哪個叫聲
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  currentTime = 0; state = "running"; destination = {};
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { const p = () => ({ value: 0, setTargetAtTime() {} }); return { connect: (x: unknown) => x, threshold: p(), knee: p(), ratio: p(), attack: p(), release: p() }; }
  createGain() { return { connect: (x: unknown) => x, gain: { value: 1, setTargetAtTime() {} } }; }
  async decodeAudioData(ab: ArrayBuffer) {
    const dog = ab.byteLength === LEN.side ? "side" : ab.byteLength === LEN.front ? "front" : "";
    if ((dog && broken && CASE === "decode") || ab.byteLength === 3) { decodeFails++; throw new Error("decode"); }
    return { duration: dog ? 1.4 : 1, dog };
  }
  createBufferSource() { const s = { buffer: null as unknown, playbackRate: { value: 1 }, connect: (x: unknown) => x, start() { const d = (s.buffer as { dog?: string })?.dog; if (d) starts.push(d); }, stop() {}, addEventListener() {} }; return s; }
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
ok(f0 === 2, `S2 預載兩個叫聲各抓一次（${f0}）`);
const six: FxRunLog[] = [];
for (const k of ["love", "cash", "clap", "egg", "slipper", "punch"] as FxKind[]) six.push((await play(k, 0))!);
ok(six.every(clean) && dogFetches === f0, `S1 原本 6 款照播、完整收尾，播它們不會去抓叫聲（${six.map((x) => `${x?.kind}${clean(x) ? "✓" : "✗"}`).join(" ")}；抓了 ${dogFetches}）`);
starts.length = 0;
const d1 = await play("dog");
ok(clean(d1) && d1!.imgs === 2 && starts.length === 0, `S1 叫聲沒有時狗叫動畫照播、完整收尾、沒出聲（imgs ${d1?.imgs}、叫聲 ${starts.length}）`);
if (CASE === "hang") {
  await play("dog"); await play("dog");
  ok(dogFetches === 2 && held.length === 2, `S2 請求還沒結束：連播 3 次都不重抓（抓了 ${dogFetches}、掛著 ${held.length}）`);
  broken = false;
  held.splice(0).forEach((go) => go());
} else {
  ok(dogFetches === 4, `S2 播狗叫時背景補載一次、兩個檔各一次（抓了 ${dogFetches}；第一次${CASE === "decode" ? "解碼失敗 " + decodeFails + " 次" : " 404"}）`);
  broken = false;
  await play("dog"); // 上面那次補載是在 broken 時抓的：這次再觸發一次（真的網路恢復後的情況）
}
await sleep(50);
starts.length = 0;
const d2 = await play("dog");
ok(clean(d2) && starts.join() === "side", `S3 補好之後下一次狗叫出聲：看側面播 dog-bark-side 一次（${starts.join("、") || "沒聲音"}、共抓 ${dogFetches} 次）`);
starts.length = 0;
const d3 = await play("dog", 0);
ok(clean(d3) && starts.join() === "front", `S3 看正面播 dog-bark-front 一次（${starts.join("、") || "沒聲音"}）`);
const f1 = dogFetches;
await play("dog");
ok(dogFetches === f1, `S2 載好之後不再抓（${dogFetches}）`);
console.log(out.join("\n"));
process.exit(0);
