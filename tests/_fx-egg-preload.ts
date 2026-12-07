// 雞蛋影片下載卡住、失敗都不能擋住互動特效的預載（審伯 2026-12-07 R1）：
//   三種情境 × 三條預載路徑，每種組合各開一個子程序（引擎的「載好了沒」是模組層級的狀態，要乾淨的起點）
//   情境：webm＝影片請求一直不回、still＝最後一格靜止圖一直不回、fail＝影片下載失敗（斷線）
//   路徑：mj＝麻將首次預載（preloadFx）、th＝十三支分批預載（preloadFxGently）、th-mj＝十三支載到一半切進麻將
//   P1 其他素材好了就 ready（不等影片）；P2 愛心、砸錢照播；P3 雞蛋走 Lottie 退回版、完整收尾
//   P4 之後下載成功（卡住的放行／網路恢復），下一則雞蛋改播影片
import { execFile } from "node:child_process";
import type { FxKind, FxRunLog } from "../lib/mahjong/fx/engine";
import { el, installFakeDom, type El } from "./support/fake-dom";

const CASES = ["mj", "th", "th-mj"].flatMap((p) => ["webm", "still", "fail"].map((s) => `${p}:${s}`));
const one = process.env.EGG_PRELOAD_CASE;

if (!one) {
  const outs = await Promise.all(CASES.map((c) => new Promise<string>((done) => execFile(process.execPath, ["--import", "./tests/support/register.mjs", "tests/_fx-egg-preload.ts"], { env: { ...process.env, EGG_PRELOAD_CASE: c } }, (err, out, bad) => done(out || `❌ ${c} 子程序沒有輸出：${err?.message ?? ""} ${bad}`)))));
  const lines = outs.join("\n").split("\n").filter((l) => /^[✅❌]/.test(l));
  console.log(lines.join("\n"));
  const failed = lines.filter((l) => l.startsWith("❌")).length;
  console.log(`合計：通過 ${lines.length - failed}、失敗 ${failed}`);
  process.exit(failed || lines.length !== CASES.length * 6 ? 1 : 0);
}

const [path, stuck] = one.split(":") as ["mj" | "th" | "th-mj", "webm" | "still" | "fail"];
const TARGET = stuck === "still" ? /\/egg-v4-[ab]-last\.webp$/ : /\/egg-v4-[ab]\.webm$/;
let broken = true;
const held: (() => void)[] = [];
const body = () => ({ ok: true, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(8) });
installFakeDom({
  fetch: (url: string) => {
    if (broken && TARGET.test(String(url))) {
      if (stuck === "fail") return Promise.reject(new Error("斷線"));
      return new Promise((go) => held.push(() => go(body()))); // 一直不回，放行後才回（像晚到的請求）
    }
    return Promise.resolve(body());
  },
});
Object.assign(globalThis, { addEventListener() {}, removeEventListener() {} }); // 十三支分批預載會聽手指（watchFinger）
// 假 <video>：play 後 EGG_VIDEO_MS 送 ended
const doc = (globalThis as unknown as { document: { createElement: (tag?: string) => El } }).document;
let shown: string[] = [];
doc.createElement = (tag?: string) => {
  const e = el(), ap = e.appendChild as (c: El) => El;
  if (tag === "video") {
    const on = new Map<string, Set<() => void>>();
    Object.assign(e, {
      currentTime: 0, setAttribute() {}, load() {}, pause() {},
      addEventListener(t: string, f: () => void) { if (!on.has(t)) on.set(t, new Set()); on.get(t)!.add(f); },
      removeEventListener(t: string, f: () => void) { on.get(t)?.delete(f); },
      play() { setTimeout(() => [...(on.get("ended") ?? [])].forEach((f) => f()), E.EGG_VIDEO_MS); return Promise.resolve(); },
    });
  }
  e.appendChild = (c: El) => { shown.push(String((c.dataset as Record<string, string>).k ?? "?")); return ap(c); };
  return e;
};
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  currentTime = 0; state = "running"; destination = {};
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { const p = () => ({ value: 0, setTargetAtTime() {} }); return { connect: (x: unknown) => x, threshold: p(), knee: p(), ratio: p(), attack: p(), release: p() }; }
  createGain() { return { connect: (x: unknown) => x, gain: { value: 1, setTargetAtTime() {} } }; }
  async decodeAudioData() { return { duration: 1 }; }
  createBufferSource() { return { buffer: null, playbackRate: { value: 1 }, connect: (x: unknown) => x, start() {}, stop() {}, addEventListener() {} }; }
};

const E = await import("../lib/mahjong/fx/engine");
const name = `[${{ mj: "麻將首次預載", th: "十三支分批預載", "th-mj": "十三支載到一半切進麻將" }[path]}・${{ webm: "影片卡住", still: "靜止圖卡住", fail: "影片下載失敗" }[stuck]}]`;
const out: string[] = [];
const ok = (cond: boolean, msg: string) => out.push(`${cond ? "✅" : "❌"} ${name} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = <T>(p: Promise<T>, ms: number) => Promise.race([p, sleep(ms).then(() => "還在等" as const)]);
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
async function play(kind: FxKind, to: number) {
  shown = [];
  const n0 = E.fxLog.length;
  E.enqueueFx({ kind, from: 1, to, mySeat: 0, crack: true, muted: false });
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
ok(r === true && E.isFxReady(), `P1 其他素材好了就 ready，不等雞蛋影片（${r}）`);
E.setFxLayer(el() as unknown as HTMLElement);
const love = await play("love", 2), cash = await play("cash", 2);
ok(clean(love) && clean(cash), "P2 愛心、砸錢照播、完整收尾");
const egg = await play("egg", 0);
ok(clean(egg) && shown.includes("eggLottie") && !shown.includes("eggVideo"), `P3 雞蛋走 Lottie 退回版、完整收尾（${shown.join("、")}）`);
const egg2 = await play("egg", 2);
ok(clean(egg2) && shown.includes("eggLottie") && !shown.includes("eggVideo"), `P3 還沒好時旁觀的雞蛋也走 Lottie（${shown.join("、")}）`);
// 之後下載成功：卡住的放行（晚到照樣用）／網路恢復後下一次預載或丟雞蛋時重抓
broken = false;
held.splice(0).forEach((go) => go());
if (stuck === "fail") void E.preloadFx();
await sleep(50);
const v1 = await play("egg", 0);
ok(clean(v1) && shown.includes("eggVideo") && shown.includes("eggStill") && !shown.includes("eggLottie"), `P4 下載成功後，被丟的人的雞蛋改播影片（${shown.join("、")}）`);
const v2 = await play("egg", 2);
ok(clean(v2) && shown.includes("eggVideo") && !shown.includes("eggLottie"), `P4 旁觀的雞蛋也改播影片（${shown.join("、")}）`);
console.log(out.join("\n"));
process.exit(0);
