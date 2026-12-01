// 背景音樂播放流程（lib/bgm.ts apply，老馬 2026-12-01，審伯 R1、R2）：用假的 AudioContext、fetch 控制下載延遲和失敗
//   R1 總結算的 D：關→開、音量 0→35、回復預設，同一次總結算都只開始播 1 次；離開結算、下一場的總結算照樣播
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
g.fetch = (url: string) => new Promise((res) => {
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

// 換頁（首頁→三款大廳，老闆 2026-12-02）：舊頁卸載、新頁再登記同一首 A：接著播，不從頭
const grace = () => new Promise((r) => setTimeout(r, B.DROP_GRACE_MS + 50));
B.setBgmClaim(id, "lobby"); await flush();
const aBefore = starts("A");
ok(playing() === "A", "前置：大廳播 A");
const id2 = Symbol("next-page");
B.dropBgmClaim(id); B.setBgmClaim(id2, "lobby"); await flush(); await grace();
ok(playing() === "A" && starts("A") === aBefore, "換頁 首頁→遊戲大廳（都要 A）：A 接著播，沒有從頭（開始次數不變）");

// 最後一個元件卸載：取消預載計時器（不會在 8 秒後還下載）
B.dropBgmClaim(id2); await flush();
ok(playing() === "A", "卸載最後一個元件：換頁空檔內先不停");
await grace();
ok(playing() === "", "卸載最後一個元件：空檔過了還沒人登記，音樂淡出");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);

export {};
