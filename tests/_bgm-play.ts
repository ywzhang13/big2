// 背景音樂播放流程（lib/bgm.ts apply，老馬 2026-12-01，審伯 R1、R2）：用假的 AudioContext、fetch 控制下載延遲和失敗
//   R1 總結算的 D：關→開、音量 0→35、回復預設，同一次總結算都只開始播 1 次；離開結算、下一場的總結算照樣播
//   P  音樂讓路（卡 B）：要進的大廳圖好了（最多 5 秒）才下載；離開大廳中止還沒載完的大廳曲；換頁空檔不算離開
//   R2 換曲：新曲下載、解碼好才淡出舊曲；下載或解碼失敗留著舊曲；等待中換場景或關掉，過期的請求不能開播
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ---------- 假環境 ----------
const store = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
const docListeners = new Map<string, Array<() => void>>();
g.document = { visibilityState: "visible", addEventListener: (e: string, f: () => void) => { docListeners.set(e, [...(docListeners.get(e) ?? []), f]); } };
g.window = g;
(g as { addEventListener: unknown }).addEventListener = () => {};

const NAME: Record<number, string> = { 1: "A", 2: "B", 3: "C", 4: "D" };
type Src = { name: string; stopped: boolean };
const sources: Src[] = [];
const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, setValueCurveAtTime() {} });
const node = () => { const n = { gain: param(), connect: (x: unknown) => x ?? n, disconnect() {} }; return n; };
let decodeFail = false;
class FakeAC {
  state = "running"; currentTime = 0; sampleRate = 32000; destination = {};
  createGain() { return node(); }
  createBufferSource() {
    const rec: Src = { name: "", stopped: false };
    return { buffer: null as null | { id: number }, onended: null, connect: (x: unknown) => x,
      start(this: { buffer: { id: number } }) { rec.name = NAME[this.buffer.id]; sources.push(rec); }, stop(at = 0) { if (at < 10) rec.stopped = true; } }; // 循環段一開始就排好 145 秒後結束，不算；換曲淡出是 1.55 秒內停
  }
  decodeAudioData(b: ArrayBuffer) { return decodeFail ? Promise.reject(new Error("bad")) : Promise.resolve({ id: new Uint8Array(b)[0], duration: 100 }); }
  resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); }
}
g.AudioContext = FakeAC;

// fetch：每個網址一個可以手動放行的請求（模擬下載延遲）；fail 的網址回 404
const ID: Record<string, number> = { "wuxia-lobby-a": 1, "wuxia-game-b": 2, "wuxia-final-c": 3, "wuxia-end-d": 4 };
const waiting = new Map<string, () => void>();
const failUrls = new Set<string>();
let autoRelease = true;
const fetched: string[] = [], signals = new Map<string, AbortSignal | undefined>();
g.fetch = (url: string, o?: { signal?: AbortSignal }) => new Promise((res, rej) => {
  fetched.push(url); signals.set(url, o?.signal); o?.signal?.addEventListener("abort", () => rej(new Error("AbortError")));
  const key = Object.keys(ID).find((k) => url.includes(k))!;
  const go = () => res(failUrls.has(key) ? { ok: false } : { ok: true, arrayBuffer: () => Promise.resolve(new Uint8Array([ID[key]]).buffer) });
  if (autoRelease) go(); else waiting.set(key, go);
});
const release = (key: string) => { const f = waiting.get(key); waiting.delete(key); f?.(); };
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

const B = await import("../lib/bgm");
const id = Symbol("page");
const playing = () => sources.filter((s) => !s.stopped).map((s) => s.name).join("");
const starts = (n: string) => sources.filter((s) => s.name === n).length;
const tap = () => (docListeners.get("pointerdown") ?? []).forEach((f) => f());

// ---------- R2：新曲好了才換，失敗留舊曲（先跑：要用還沒下載過的曲子） ----------
B.setBgmClaim(id, "game"); tap(); await flush();
ok(playing() === "B", "前置：點畫面後牌局播 B");
autoRelease = false;
B.setBgmClaim(id, "final"); await flush();
ok(playing() === "B" && waiting.has("wuxia-final-c"), "R2 C 第一次下載中（沒快取、延遲）：B 繼續播，不會空白");
release("wuxia-final-c"); await flush();
ok(playing() === "C" && starts("C") === 1, "R2 下載好：B 淡出、C 開始（交叉切換）");
B.setBgmClaim(id, "game"); await flush();
ok(playing() === "B", "前置：回到牌局 B（已快取，馬上換）");
// 下載失敗：留著舊曲
failUrls.add("wuxia-lobby-a");
B.setBgmClaim(id, "lobby"); await flush(); release("wuxia-lobby-a"); await flush();
ok(playing() === "B" && starts("A") === 0, "R2 下載失敗（404）：B 照播，A 沒開始");
failUrls.delete("wuxia-lobby-a");
// 解碼失敗：留著舊曲
B.setBgmClaim(id, "game"); await flush();
decodeFail = true;
B.setBgmClaim(id, "final"); await flush();
ok(playing() === "B" && starts("C") === 1, "R2 解碼失敗：B 照播，C 沒開始");
decodeFail = false;
B.setBgmClaim(id, "game"); await flush();
B.setBgmClaim(id, "final"); await flush();
ok(waiting.has("wuxia-final-c"), "R2 解碼失敗後再進最後一局：重新下載（壞掉的檔不留在快取）");
release("wuxia-final-c"); await flush();
ok(playing() === "C" && starts("C") === 2, "R2 重新下載成功：C 開始");
// 過期請求：下載中又換回原本的場景
B.setBgmClaim(id, "game"); await flush();
B.setBgmClaim(id, "lobby"); await flush();
ok(waiting.has("wuxia-lobby-a"), "前置：A 下載中（上次失敗沒快取）");
B.setBgmClaim(id, "game"); await flush();
release("wuxia-lobby-a"); await flush();
ok(playing() === "B" && starts("A") === 0, "R2 下載中又換回牌局：過期的 A 請求不能開播，B 照播");
// 過期請求：下載中關掉音樂
B.setBgmClaim(id, "end"); await flush();
ok(waiting.has("wuxia-end-d") && playing() === "B", "前置：D 下載中，B 照播");
B.setBgmOn(false); await flush();
release("wuxia-end-d"); await flush();
ok(playing() === "" && starts("D") === 0, "R2 下載中關掉音樂：B 淡出、過期的 D 不開播");
autoRelease = true;

// ---------- R1：總結算 D 只播一次 ----------
B.setBgmClaim(id, "game"); B.setBgmOn(true); await flush();
ok(playing() === "B", "前置：牌局 B");
B.setBgmClaim(id, "end"); await flush();
ok(starts("D") === 1, "R1 進總結算：D 開始播 1 次");
B.setBgmOn(false); await flush(); B.setBgmOn(true); await flush();
ok(starts("D") === 1, "R1 D 播放中 關→開：不從頭重播（D 仍是 1 次）");
B.setBgmVol(0); await flush(); B.setBgmVol(35); await flush();
ok(starts("D") === 1, "R1 音量 0→35：不重播");
B.setBgmOn(false); B.setBgmVol(0); await flush(); B.setBgmOn(true); B.setBgmVol(B.BGM_DEFAULT_VOL); await flush();
ok(starts("D") === 1, "R1 回復預設（開關打開、音量回 35）：不重播");
B.setBgmClaim(id, "lobby"); await flush(); B.setBgmClaim(id, "game"); await flush(); B.setBgmClaim(id, "end"); await flush();
ok(starts("D") === 2, "R1 離開結算、下一場的總結算：照樣播 D（第 2 次）");

const grace = () => new Promise((r) => setTimeout(r, B.DROP_GRACE_MS + 50));
const dropWait = () => B.bgmDropWaiting();

// ---------- 審伯 4cf836c R1：換頁空檔（最後一個卸載後 300ms）內改設定，同一次總結算的 D 不能重播 ----------
// 現在 id 停在 end（D 已播 2 次）
let pg = id;
const takeover = async (mid: () => void, after: () => void) => {
  const next = Symbol("gap");
  B.dropBgmClaim(pg); mid(); B.setBgmClaim(next, "end"); after(); pg = next;
  await flush(); await grace();
};
await takeover(() => B.setBgmOn(false), () => B.setBgmOn(true));
ok(starts("D") === 2, "R1 空檔內 關→開、同一次結算接手：D 不重播（仍 2 次）");
await takeover(() => B.setBgmVol(0), () => B.setBgmVol(35));
ok(starts("D") === 2, "R1 空檔內 音量 0→35、同一次結算接手：D 不重播");
await takeover(() => { B.setBgmOn(false); B.setBgmVol(0); }, () => { B.setBgmOn(true); B.setBgmVol(B.BGM_DEFAULT_VOL); });
ok(starts("D") === 2, "R1 空檔內 關＋音量 0 → 開＋35、同一次結算接手：D 不重播");
ok(!dropWait(), "接手後不留換頁計時器");
B.setBgmClaim(pg, "lobby"); await flush(); B.setBgmClaim(pg, "end"); await flush();
ok(starts("D") === 3, "R1 真正離開結算（回大廳）再進總結算：D 照樣播 1 次（第 3 次）");
B.dropBgmClaim(pg); await flush(); await grace();
ok(playing() === "" && !dropWait(), "空檔內沒人接手：空檔結束後淡出、計時器清掉");
pg = Symbol("after-gap");
B.setBgmClaim(pg, "end"); await flush();
ok(starts("D") === 4, "R1 空檔確實結束（沒人接手）後的下一次總結算：D 照樣播 1 次（第 4 次）");

// ---------- 換頁空檔的計時（審伯建議） ----------
B.setBgmClaim(pg, "lobby"); await flush(); await grace();
ok(playing() === "A", "前置：大廳 A");
// 空檔內換成不同曲接手：新曲正常換上，舊計時器不會事後把它停掉
let nx = Symbol("diff");
B.dropBgmClaim(pg); B.setBgmClaim(nx, "game"); pg = nx; await flush();
ok(!dropWait(), "空檔內不同曲接手：計時器馬上取消");
await grace();
ok(playing() === "B", "空檔內不同曲接手：A 換成 B，空檔過後 B 照播、只有一首");
// 接手後又卸載：重新算空檔，過了才停
nx = Symbol("again");
B.dropBgmClaim(pg); B.setBgmClaim(nx, "game"); await flush(); B.dropBgmClaim(nx); await flush();
ok(playing() === "B" && dropWait(), "接手後又卸載：重新進空檔，先不停");
await grace();
ok(playing() === "" && !dropWait(), "接手後又卸載：空檔過了停掉、計時器清掉");
// 空檔內切到背景，再由同一首接手、回前景：不重播、不疊兩首
pg = Symbol("bg"); B.setBgmClaim(pg, "lobby"); await flush();
const aNow = starts("A");
const doc = g.document as { visibilityState: string };
const vis = (v: string) => { doc.visibilityState = v; (docListeners.get("visibilitychange") ?? []).forEach((f) => f()); };
nx = Symbol("bg2");
B.dropBgmClaim(pg); vis("hidden"); B.setBgmClaim(nx, "lobby"); pg = nx; await flush(); vis("visible"); await flush(); await grace();
ok(playing() === "A" && starts("A") === aNow && !dropWait(), "空檔內切到背景、同一首接手、回前景：A 接著播，沒重播、只有一首、沒留計時器");

// 換頁（首頁→三款大廳，老闆 2026-12-02）：舊頁卸載、新頁再登記同一首 A：接著播，不從頭
B.setBgmClaim(pg, "lobby"); await flush();
const aBefore = starts("A");
ok(playing() === "A", "前置：大廳播 A");
const id2 = Symbol("next-page");
B.dropBgmClaim(pg); B.setBgmClaim(id2, "lobby"); await flush(); await grace();
ok(playing() === "A" && starts("A") === aBefore, "換頁 首頁→遊戲大廳（都要 A）：A 接著播，沒有從頭（開始次數不變）");

// 最後一個元件卸載：取消預載計時器（不會在 8 秒後還下載）
B.dropBgmClaim(id2); await flush();
ok(playing() === "A", "卸載最後一個元件：換頁空檔內先不停");
await grace();
ok(playing() === "", "卸載最後一個元件：空檔過了還沒人登記，音樂淡出");

// ---------- P 音樂讓路（預先載入卡 B）：新的一份模組（沒有快取過的曲子、還沒建 AudioContext） ----------
{
  const FRESH: string = "../lib/bgm.ts?fresh=1"; // 網址不同＝另一份模組（型別照 B）
  const P = (await import(FRESH)) as typeof B;
  const pid = Symbol("home"), A = P.TRACKS.lobby.url, Bu = P.TRACKS.game.url, got = (u: string) => fetched.filter((x) => x === u).length;
  autoRelease = false; fetched.length = 0;
  let open!: () => void; const img = new Promise<void>((r) => { open = r; });
  // 首頁第一次按下遊戲卡：同一次按下先觸發音樂（document 捕獲階段），卡片的 onPointerDown 才說「等大廳圖」
  P.setBgmClaim(pid, "lobby"); tap(); P.bgmWaitFor(img); await flush();
  ok(got(A) === 0, "P1 同一次按下觸發的音樂：大廳圖還沒好，先不下載 A");
  open(); await flush();
  ok(got(A) === 1, "P1 大廳圖好了：才開始下載 A（只下載 1 次）");
  // 離開大廳（進房）：還沒載完的 A 中止
  P.setBgmClaim(pid, "game"); await flush();
  ok(signals.get(A)?.aborted === true && got(Bu) === 1, "P2 A 還在下載就進房：A 中止，改下載 B");
  release("wuxia-game-b"); await flush();
  ok(playing().endsWith("B"), "P2 B 照常播");
  // 回大廳：中止過的 A 重新下載、照常播
  P.setBgmClaim(pid, "lobby"); await flush();
  ok(got(A) === 2 && signals.get(A)?.aborted === false, "P3 回大廳：中止過的 A 重新下載（不會卡在壞掉的快取）");
  // 換頁空檔（首頁→遊戲大廳，都要 A）：不算離開，不中止
  P.dropBgmClaim(pid); await flush(); P.setBgmVol(40); P.setBgmVol(35); await flush(); const pid2 = Symbol("lobby"); P.setBgmClaim(pid2, "lobby"); await flush();
  ok(signals.get(A)?.aborted === false && got(A) === 2, "P4 換頁空檔內（中間還調了音量）：還在下載的 A 不中止、不重抓");
  release("wuxia-lobby-a"); await flush();
  ok(playing().endsWith("A"), "P4 A 下載好照常播");
  // 大廳圖一直沒好：最多等 5 秒，音樂照樣下載
  P.bgmWaitFor(new Promise(() => {}));
  P.setBgmClaim(pid2, "final"); await flush();
  ok(got(P.TRACKS.final.url) === 0, "P5 等的圖一直沒好：先不下載");
  await new Promise((r) => setTimeout(r, P.BGM_WAIT_MAX_MS + 100)); await flush();
  ok(got(P.TRACKS.final.url) === 1, "P5 過了 5 秒：照樣下載（大廳圖壞掉也有音樂）");
  release("wuxia-final-c"); await flush();
  // 已經在播的不受影響：等待中換回大廳（A 已在快取）馬上播
  P.bgmWaitFor(new Promise(() => {})); P.setBgmClaim(pid2, "lobby"); await flush();
  ok(playing().endsWith("A"), "P6 已經下載過的曲子不用等：馬上換回 A");
  P.dropBgmClaim(pid2); autoRelease = true;
}

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);

export {};
