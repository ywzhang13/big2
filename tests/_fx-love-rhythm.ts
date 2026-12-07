// 互動特效「愛心」的音畫節奏（老闆 2026-12-07：叮聲要對上愛心到達）：
//   L1 節奏常數：9 顆到達時間單調遞增、間隔一樣；pluck 音高照順序往上爬；chime 排在最後一顆之後
//   L2 旁觀、被丟的人各播一次，完整播完
//   L3 真的排進音訊時鐘的聲音：9 聲 pluck 單調遞增、間隔一樣（±5ms）、音高遞增；第一聲在發射後 LOVE_FLY；
//      chime 晚於最後一聲 pluck；發射聲都在第一聲 pluck 之前，不和到達聲疊在一起
//   L4 砸錢換新動畫（2026-12-07）後照樣完整播完；L5 播到一半中止，還沒到點的 pluck、chime 都不響
// 假 DOM、假 AudioContext 沿用 tests/_fx-clap.ts 的寫法，在 node 裡跑真的 engine.ts。
import type { FxKind, FxRunLog } from "../lib/mahjong/fx/engine";
import { el, installFakeDom } from "./support/fake-dom";

// 假的 fetch：音效檔回傳帶檔名的 ArrayBuffer，解碼後的 AudioBuffer 就知道是哪一個音效
const nameOf = new WeakMap<ArrayBuffer, string>();
installFakeDom({
  fetch: async (url: string) => ({
    ok: true,
    blob: async () => new Blob(["x"]),
    text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }),
    arrayBuffer: async () => { const ab = new ArrayBuffer(8); nameOf.set(ab, String(url).replace(/^.*\/s\/|\.mp3$/g, "")); return ab; },
  }),
});
// 假的 AudioContext：時鐘跟著真實時間走，記下每一聲排在幾毫秒後（at）、音量、音高；
// stop() 記下停止的時間，「真的響了」＝開始時間已經到了、而且在被停止之前就到點（heard）
type Played = { name: string; at: number; vol: number; rate: number; when: number; stoppedAt: number | null };
let played: Played[] = [];
const T0 = performance.now();
const acNow = () => (performance.now() - T0) / 1000;
const heard = (p: Played, now = acNow()) => p.when <= now && (p.stoppedAt === null || p.when < p.stoppedAt);
const param = (value = 0) => ({ value, setTargetAtTime(v: number) { this.value = v; } });
const node = () => ({ connect: (x: unknown) => x });
class FakeAC {
  get currentTime() { return acNow(); }
  state = "running"; destination = node();
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
  createGain() { return { ...node(), gain: param(1) }; }
  async decodeAudioData(ab: ArrayBuffer) { return { name: nameOf.get(ab) ?? "?" }; }
  createBufferSource() {
    let rec: Played | null = null;
    const s = { buffer: null as { name: string } | null, playbackRate: param(1), g: null as null | { gain: { value: number } },
      connect(g: { gain: { value: number } }) { s.g = g; return g; },
      start(when: number) { rec = { name: s.buffer?.name ?? "?", at: Math.round((when - acNow()) * 1000), vol: +(s.g?.gain.value ?? 0).toFixed(3), rate: s.playbackRate.value, when, stoppedAt: null }; played.push(rec); },
      stop() { if (!rec) throw new Error("InvalidStateError"); rec.stoppedAt ??= acNow(); } };
    return s;
  }
}
(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAC;

const E = await import("../lib/mahjong/fx/engine");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms: number) { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await sleep(20); } return true; }
const job = (kind: FxKind, from = 1, to = 0) => ({ kind, from, to, mySeat: 0, crack: true, muted: false });
const clean = (r: FxRunLog) => !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const idle = () => until(() => !E.isFxBusy(), 8000);
const ms = (p: Played) => p.when * 1000;
const inc = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]);

ok(await E.preloadFx(), "假 DOM 上預載完成");
const layer = el();
E.setFxLayer(layer as unknown as HTMLElement);

// ---------- L1 節奏常數 ----------
{
  const at = Array.from({ length: E.LOVE_N }, (_, i) => E.lovePluckAt(i));
  const gaps = at.slice(1).map((t, i) => t - at[i]);
  const rates = Array.from({ length: E.LOVE_N }, (_, i) => E.lovePluckRate(i));
  ok(E.LOVE_N === 9 && inc(at) && gaps.every((g) => g === E.LOVE_GAP), `L1 9 顆的到達時間單調遞增、間隔都一樣（${at.join("／")}ms，間隔 ${E.LOVE_GAP}ms）`);
  ok(inc(rates), `L1 pluck 音高照順序往上爬（${rates.map((r) => r.toFixed(2)).join("／")}）`);
  ok(E.LOVE_CHIME > 0, `L1 chime 排在最後一顆到達之後 ${E.LOVE_CHIME}ms`);
}

// ---------- L2、L3 真的播一次愛心（旁觀、被丟的人各一次），記下每一聲排在音訊時鐘的哪個時間 ----------
for (const [who, to] of [["旁觀", 2], ["被丟的人", 0]] as const) {
  played = [];
  const n0 = E.fxLog.length;
  ok(E.enqueueFx(job("love", 1, to)), `L2 ${who}：收下愛心`);
  await idle();
  const r = E.fxLog.slice(n0)[0];
  ok(!!r && clean(r), `L2 ${who}：完整播完、沒有殘留（動畫 ${r?.done}/${r?.anims}、殘留 ${r?.left}）`);
  const pl = played.filter((p) => p.name.startsWith("heart-pluck"));
  const tk = played.filter((p) => p.name === "heart-tick");
  const ch = played.filter((p) => p.name === "heart-chime");
  const t = pl.map(ms), gaps = t.slice(1).map((v, i) => v - t[i]);
  ok(pl.length === E.LOVE_N, `L3 ${who}：9 顆各響一聲 pluck（${pl.length} 聲）`);
  ok(inc(t) && gaps.every((g) => Math.abs(g - E.LOVE_GAP) <= 5), `L3 ${who}：pluck 時間單調遞增、間隔 ${E.LOVE_GAP}±5ms（${gaps.map((g) => g.toFixed(1)).join("／")}）`);
  ok(inc(pl.map((p) => p.rate)), `L3 ${who}：pluck 音高照到達順序遞增（${pl.map((p) => p.rate.toFixed(2)).join("／")}）`);
  ok(Math.abs(t[0] - t0Of(pl, tk) - E.LOVE_FLY) <= 5, `L3 ${who}：第一聲 pluck 在第一顆發射後 ${E.LOVE_FLY}±5ms（${(t[0] - t0Of(pl, tk)).toFixed(1)}ms）`);
  ok(ch.length === 1 && ms(ch[0]) > t.at(-1)! && Math.abs(ms(ch[0]) - t.at(-1)! - E.LOVE_CHIME) <= 5, `L3 ${who}：chime 只響一聲、晚於最後一聲 pluck ${ch[0] ? (ms(ch[0]) - t.at(-1)!).toFixed(1) : "?"}ms`);
  ok(tk.length > 0 && tk.every((p) => ms(p) < t[0] - 20), `L3 ${who}：發射聲 ${tk.length} 聲都在第一聲 pluck 之前（最後一聲發射聲早 ${tk.length ? (t[0] - ms(tk.at(-1)!)).toFixed(0) : "?"}ms），不和到達聲疊在一起`);
}
/** 第一顆發射的時間：第一聲發射聲 */
function t0Of(_pl: Played[], tk: Played[]) { return tk.length ? ms(tk[0]) : NaN; }

// ---------- L4 砸錢（2026-12-07 第三版：貼在名牌上）：14 張鈔票各一聲 swish＋貼上的輕「啪」、3 枚金幣各一聲貼上的叮，沒有 thud、coin-stack（細節見 _fx-egg-cash） ----------
{
  played = [];
  const n0 = E.fxLog.length;
  E.enqueueFx(job("cash", 1, 2));
  await idle();
  const r = E.fxLog.slice(n0)[0];
  const coins = played.filter((p) => /^coin-[123](\.v2)?$/.test(p.name)), swish = played.filter((p) => p.name === "bill-swish"), thud = played.filter((p) => p.name === "thud");
  const stack = played.filter((p) => p.name === "coin-stack"), tile = played.filter((p) => p.name === "tile");
  ok(!!r && clean(r) && swish.length === 14 && coins.length === 3 && tile.length === 14 && thud.length === 0 && stack.length === 0, `L4 砸錢：完整播完、14 聲鈔票、3 聲金幣、14 聲貼上、沒有 thud、coin-stack（${swish.length}／${coins.length}／${tile.length}／${thud.length}／${stack.length}）`);
}

// ---------- L5 播到一半中止：還沒到點的 pluck、chime 都不會響 ----------
{
  played = [];
  E.enqueueFx(job("love", 1, 2));
  await sleep(300);
  E.abortFx();
  await idle();
  await sleep(1200);
  const late = played.filter((p) => (p.name.startsWith("heart-pluck") || p.name === "heart-chime") && heard(p));
  ok(late.length === 0, `L5 發射 0.3 秒時中止：之後 pluck、chime 一聲都沒響（${late.length} 聲）`);
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
