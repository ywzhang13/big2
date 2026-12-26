// 狗叫、蓋章的選配圖（狗的圖示、蓋章的底面／印痕／玉獅／小章 4 張）卡住、失敗都不能擋住原本 6 款的預載（審伯 2026-12-26 選單卡 R1 必修 1；蓋章正式動畫沿用）：
//   三種情境 × 卡哪張（狗、印章、兩張）× 三條預載路徑，每種組合各開一個子程序（引擎的「載好了沒」是模組層級的狀態，要乾淨的起點）
//   情境：hang＝圖示請求一直不回、fail＝404、decode＝下載好了但解碼一直不結束
//   路徑：mj＝麻將首次預載（preloadFx）、th＝十三支分批預載（preloadFxGently）、th-mj＝十三支載到一半切進麻將
//   D1 其他素材好了就 ready（不等圖示）；D2 原本 6 款照播、完整收尾；D3 卡住的那款退回只亮名牌、沒卡的照飛圖示，都完整收尾
//   D4 卡住時連播好幾次，同一張圖示同時只抓一次（不疊請求）；D5 之後下載成功，下一則改飛圖示
import { execFile } from "node:child_process";
import type { FxKind, FxRunLog } from "../lib/social/fx/engine";
import { el, installFakeDom } from "./support/fake-dom";

const CASES = ["mj", "th", "th-mj"].flatMap((p) => ["hang", "fail", "decode"].flatMap((s) => ["dog", "stamp", "both"].map((t) => `${p}:${s}:${t}`)));
const PER_CASE = 6; // 每個子程序 D1～D5 共 6 項
const one = process.env.DOG_STAMP_PRELOAD_CASE;

if (!one) {
  const outs = await Promise.all(CASES.map((c) => new Promise<string>((done) => execFile(process.execPath, ["--import", "./tests/support/register.mjs", "tests/_fx-dog-stamp-preload.ts"], { env: { ...process.env, DOG_STAMP_PRELOAD_CASE: c } }, (err, out, bad) => done(out || `❌ ${c} 子程序沒有輸出：${err?.message ?? ""} ${bad}`)))));
  const lines = outs.join("\n").split("\n").filter((l) => /^[✅❌]/.test(l));
  console.log(lines.join("\n"));
  const failed = lines.filter((l) => l.startsWith("❌")).length;
  console.log(`合計：通過 ${lines.length - failed}、失敗 ${failed}`);
  process.exit(failed || lines.length !== CASES.length * PER_CASE ? 1 : 0);
}

const [path, stuck, tgt] = one.split(":") as ["mj" | "th" | "th-mj", "hang" | "fail" | "decode", "dog" | "stamp" | "both"];
const DOG_RE = /\/dog-(run\.v2|bark-side\.v8|bark-front\.v8)\.webp$|\/s\/dog-bark-(side|front)\.v3\.mp3$/, STAMP_RE = /\/stamp-(bottom|print|body|print-s)\.v2\.webp$/;
const TARGET = { test: (u: string) => (tgt !== "stamp" && DOG_RE.test(u)) || (tgt !== "dog" && STAMP_RE.test(u)) };
const stuckDog = tgt !== "stamp", stuckStamp = tgt !== "dog";
let broken = true;
const held: (() => void)[] = [];
let iconFetches = 0;
// 解碼卡住：卡住那張的 blob 做記號，createObjectURL 回特別的網址，<img>.decode() 看到就一直不結束（放行後才結束）
const marked = new WeakSet<Blob>();
const body = (mark = false) => ({ ok: true, blob: async () => { const b = new Blob(["x"]); if (mark) marked.add(b); return b; }, text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(8) });
installFakeDom({
  fetch: (url: string, init?: { signal?: AbortSignal }) => {
    if (TARGET.test(String(url))) iconFetches++;
    if (broken && stuck === "decode" && TARGET.test(String(url))) return Promise.resolve(body(true));
    if (broken && TARGET.test(String(url))) {
      if (stuck === "fail") return Promise.resolve({ ...body(), ok: false, status: 404 });
      return new Promise((go, no) => { // 一直不回，放行後才回；被中止就照真的 fetch 丟錯
        held.push(() => go(body()));
        init?.signal?.addEventListener("abort", () => no(new Error("aborted")));
      });
    }
    return Promise.resolve(body());
  },
});
{
  let n = 0;
  const ou = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b: Blob) => (marked.has(b) ? `blob:stuck-${++n}` : ou(b));
  const g = globalThis as unknown as { Image: () => { src: string; decode: () => Promise<void> } }, Img = g.Image;
  g.Image = function Image() {
    const i = Img();
    i.decode = () => (String(i.src).startsWith("blob:stuck-") && broken ? new Promise<void>((go) => held.push(go)) : Promise.resolve());
    return i;
  } as unknown as typeof Img;
}
Object.assign(globalThis, { addEventListener() {}, removeEventListener() {} }); // 十三支分批預載會聽手指（watchFinger）
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  currentTime = 0; state = "running"; destination = {};
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { const p = () => ({ value: 0, setTargetAtTime() {} }); return { connect: (x: unknown) => x, threshold: p(), knee: p(), ratio: p(), attack: p(), release: p() }; }
  createGain() { return { connect: (x: unknown) => x, gain: { value: 1, setTargetAtTime() {} } }; }
  async decodeAudioData() { return { duration: 1 }; }
  createBufferSource() { return { buffer: null, playbackRate: { value: 1 }, connect: (x: unknown) => x, start() {}, stop() {}, addEventListener() {} }; }
};

const E = await import("../lib/social/fx/engine");
const name = `[${{ mj: "麻將首次預載", th: "十三支分批預載", "th-mj": "十三支載到一半切進麻將" }[path]}・${{ dog: "狗", stamp: "印章", both: "兩張" }[tgt]}圖示${{ hang: "請求一直不回", fail: "404", decode: "解碼一直不結束" }[stuck]}]`;
const out: string[] = [];
const ok = (cond: boolean, msg: string) => out.push(`${cond ? "✅" : "❌"} ${name} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = <T>(p: Promise<T>, ms: number) => Promise.race([p, sleep(ms).then(() => "還在等" as const)]);
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
async function play(kind: FxKind, to: number) {
  const n0 = E.fxLog.length;
  E.enqueueFx({ kind, from: 1, to, mySeat: 0, crack: true, muted: true });
  for (let i = 0; i < 400 && E.isFxBusy(); i++) await sleep(20);
  return E.fxLog.slice(n0)[0];
}

let r: boolean | "還在等";
if (path === "mj") r = await settle(E.preloadFx(), 5000);
else if (path === "th") r = await settle(E.preloadFxGently(Promise.resolve()), 5000);
else {
  const g = E.preloadFxGently(Promise.resolve());
  await sleep(5);
  r = await settle(E.preloadFx(), 5000);
  r = r === true && await settle(g, 1000) === true;
}
ok(r === true && E.isFxReady(), `D1 其他素材好了就 ready，不等狗叫、蓋章的圖示（${r}）`);
E.setFxLayer(el() as unknown as HTMLElement);
const six: FxRunLog[] = [];
for (const k of ["love", "cash", "clap", "egg", "slipper", "punch"] as FxKind[]) six.push((await play(k, 0))!);
ok(six.every(clean), `D2 原本 6 款照播、完整收尾（${six.map((x) => `${x?.kind}${clean(x) ? "✓" : "✗"}`).join(" ")}）`);
await sleep(50); // 沒卡的那張在背景載好
const dog = await play("dog", 2), stamp = await play("stamp", 0);
ok(clean(dog) && clean(stamp) && dog!.imgs === (stuckDog ? 0 : 2) && stamp!.imgs === (stuckStamp ? 0 : 2), `D3 卡住的退回只亮名牌、沒卡的照飛圖示，都完整收尾（狗 imgs ${dog?.imgs}、印章 imgs ${stamp?.imgs}）`);
await play("dog", 3); await play("stamp", 2);
// 狗 3 張連續圖＋側面、正面 2 個叫聲（叫聲不經過圖片解碼，所以「解碼卡住」時只掛 3 張、叫聲照常載好）、蓋章 4 張（底面、印痕、玉獅、小章）
const nHeld = (stuckDog ? (stuck === "decode" ? 3 : 5) : 0) + (stuckStamp ? 4 : 0), nFetch = (stuckDog ? 5 : 0) + (stuckStamp ? 4 : 0);
ok(stuck === "fail" || (held.length === nHeld && iconFetches === nFetch), `D4 卡住時連播好幾次，同一張圖示同時只抓一次（掛著 ${held.length}、抓過 ${iconFetches} 次）`);
// 之後下載成功：卡住的放行（晚到照樣用）／網路恢復後下一次播放時重抓
broken = false;
held.splice(0).forEach((go) => go());
if (stuck === "fail") { await play("dog", 2); await play("stamp", 0); } // 這兩次觸發重抓（仍只亮名牌）
await sleep(50);
const dog2 = await play("dog", 2), stamp2 = await play("stamp", 0);
ok(clean(dog2) && dog2!.imgs === 2, `D5 素材晚到／恢復後，狗叫改播正式動畫（跑步＋側面瘋吠，imgs ${dog2?.imgs}）`);
ok(clean(stamp2) && stamp2!.imgs === 2, `D5 素材晚到／恢復後，蓋章改播正式動畫（底面＋印痕，imgs ${stamp2?.imgs}）`);
console.log(out.join("\n"));
process.exit(0);
