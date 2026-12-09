// 十三支丟道具不卡（老馬 2026-12-04；老闆：開始比牌時有高機率點不出互動卡、丟不出表情）
//   P1 理牌就載：先後是「亮牌圖、亮牌音效 → 丟道具素材」，前面的沒好之前一個丟道具檔都不抓
//   P2 一次一小批：同時在下載的檔不超過 5 個；手指按著（拖牌）時不開始下一批，放開才繼續
//   P3 分批載到一半進麻將（preloadFx）：不等前面的、剩下的一次載完，麻將不會因此變慢
//   P4 載失敗回 false，再呼叫會重試
//   R1 補播：素材沒好或 hold 時全部收下；可以播之後照收到的順序、一則都不少、不會同時全播；補播途中新來的排最後
//   R2 補播和真的引擎接起來：6 則輕組（含最長的拍手）＋3 則重組混著，一則都沒被引擎丟掉
import type { FxKind } from "../lib/mahjong/fx/engine";
import { readFileSync } from "node:fs";
import { el, installFakeDom } from "./support/fake-dom";
installFakeDom();

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms: number) { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await sleep(10); } return true; }

// 假網路：記每個丟道具檔什麼時候開始、同時幾個；每個檔 20 毫秒
const realFetch = globalThis.fetch;
const got: string[] = [];
let flying = 0, most = 0, failNext = false;
globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
  got.push(String(u)); flying++; most = Math.max(most, flying);
  await sleep(20); flying--;
  if (failNext) { failNext = false; throw new Error("斷線"); }
  return realFetch(u, init);
}) as typeof fetch;
const L = new Map<string, Set<(e: unknown) => void>>();
Object.assign(globalThis.window, {
  addEventListener: (t: string, f: (e: unknown) => void) => { L.set(t, (L.get(t) ?? new Set()).add(f)); },
  removeEventListener: (t: string, f: (e: unknown) => void) => { L.get(t)?.delete(f); },
});
const fire = (t: string) => L.get(t)?.forEach((f) => f({}));

const E = await import("../lib/mahjong/fx/engine");
{
  failNext = true;
  ok((await E.preloadFxGently(Promise.resolve())) === false && !E.isFxReady(), "P4 有檔案載不到：回 false、不算載好");
  got.length = 0; most = 0;
  let open!: () => void;
  const before = new Promise<void>((r) => { open = r; });
  const p = E.preloadFxGently(before);
  await sleep(120);
  ok(got.length === 0, "P1 亮牌圖、亮牌音效還沒好：一個丟道具檔都沒抓");
  open();
  ok(await until(() => got.length > 0, 1000), "P1 前面的好了才開始抓丟道具素材");
  fire("pointerdown");
  await sleep(150);
  const held = got.length;
  await sleep(300);
  ok(got.length === held && held <= 5, `P2 手指按著時不開始下一批（停在 ${held} 個檔）`);
  fire("pointerup");
  ok(await until(() => got.length > held, 1000), "P2 放開後繼續載");
  ok(most <= 5, `P2 同時在下載的檔最多 ${most} 個（上限 5）`);
  fire("pointerdown"); // 按著不放，再進麻將：不等手指、一次載完
  await sleep(100);
  const rest = got.length;
  const t0 = Date.now();
  const q = E.preloadFx();
  ok((await q) && (await p) && E.isFxReady(), "P4 失敗之後再呼叫會重試，這次載好了");
  ok(got.length > rest + 5 && Date.now() - t0 < 3500, `P3 進麻將後剩下 ${got.length - rest} 個檔一次載完（${Date.now() - t0}ms），不用等手指放開`);
  ok(new Set(got).size === got.length, "P3 沒有同一個檔載兩次");
}

const { createFxReplay, REPLAY_GAP_MS } = await import("../lib/social/fx/replay");
{
  let t = 0, can = false, busyUntil = 0;
  const out: { id: number; at: number }[] = [];
  const r = createFxReplay<{ kind: FxKind; id: number }>({ canPlay: () => can, now: () => t, busy: () => t < busyUntil, room: () => true, play: (m) => { out.push({ id: m.id, at: t }); busyUntil = Math.max(busyUntil, t + 1800); } });
  const kinds: FxKind[] = ["love", "cash", "egg", "clap", "love", "slipper", "punch", "cash"];
  kinds.forEach((kind, id) => r.push({ kind, id }));
  for (; t < 5000; t += 150) r.tick();
  ok(out.length === 0, "R1 不能播的時候全部先收著");
  can = true;
  for (let n = 0; n < 200; n++, t += 150) { r.tick(); if (n === 3) r.push({ kind: "love", id: 99 }); }
  ok(out.map((x) => x.id).join() === [...kinds.keys(), 99].join(), `R1 可以播之後照收到的順序全部補播，補播途中新來的排最後（${out.map((x) => x.id).join("、")}）`);
  ok(out.every((x, i) => i === 0 || x.at - out[i - 1].at >= REPLAY_GAP_MS), "R1 一則一則來，不會同時全播");
  const n = out.length;
  r.push({ kind: "love", id: 100 });
  ok(out.length === n + 1, "R1 沒有排著的、可以播：收到就馬上播，不用等");
}
{
  E.setFxLayer(el() as unknown as HTMLElement);
  let can = false;
  const from = E.fxLog.length;
  const r = createFxReplay<{ kind: FxKind }>({ canPlay: () => can, play: (m) => { E.enqueueFx({ kind: m.kind, from: 1, to: 0, mySeat: 0, crack: false, muted: true }); } });
  const kinds: FxKind[] = ["clap", "clap", "love", "clap", "cash", "clap", "egg", "slipper", "punch"];
  kinds.forEach((kind) => r.push({ kind }));
  can = true;
  const timer = setInterval(r.tick, 50);
  await until(() => E.fxLog.length - from >= kinds.length, 25000);
  clearInterval(timer);
  const log = E.fxLog.slice(from); const played = [...log].sort((a, b) => a.at - b.at);
  ok(log.length === kinds.length && log.every((x) => !x.dropped && !x.aborted), `R2 真的引擎：${log.filter((x) => !x.dropped).length}/${kinds.length} 則播完，沒有被丟掉的`);
  ok(played.map((x) => x.kind).join() === kinds.join(), `R2 開始播的順序和收到的一樣（${played.map((x) => x.kind).join("、")}）`);
}

// 十三支真的用這條路（其他兩款不受影響：MjFx 照舊用 preloadFx）
const social = readFileSync("components/thirteen/ThSocial.tsx", "utf8"), menu = readFileSync("components/social/SocialFxMenu.tsx", "utf8"), mj = readFileSync("components/mahjong/MjFx.tsx", "utf8");
ok(/preloadFxGently\(preloadRevealFx\(\)\.then\(preloadSfx\)\)/.test(social) && /preloadFx = preloadToss \}/.test(social) && /useEffect\(\(\) => \{ void preloadFx\(\); \}, \[preloadFx\]\);/.test(social), "G1 ThSocial 一掛上（理牌）就照「亮牌圖 → 亮牌音效 → 丟道具」的順序載");
ok(!/disabled=/.test(menu) && /createFxReplay/.test(menu), "G2 素材還在載時按鈕也按得下去，排著等載好");
ok(/void preloadFx\(\)\.then/.test(mj), "G3 麻將的丟道具照舊用原本的預載");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
