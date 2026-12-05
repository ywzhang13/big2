"use client";
// 武俠背景音樂（老闆 2026-12-01，曲子由老闆用 Suno 生成；規劃見阿哲〈背景音樂-武俠風格規劃與生成prompt-2026-12-01〉）。
// 大廳循環播 A、牌局 B、最後一局 C、整場結束 D 播一次。三款遊戲的頁面只呼叫 useBgm(場景)，切歌、淡入淡出、循環都在這裡。
//
// 為什麼用 Web Audio、不用 <audio>：
//   ・iPhone 不理 <audio>.volume，音量只能靠 GainNode 調；交叉淡入淡出也要 GainNode。
//   ・<audio> 是 MediaPlayback 類別，會把玩家的 Spotify 停掉；Web Audio 跟音效一樣是 ambient（跟背景音樂混音、靜音開關打開時沒聲音，老闆 2026-11-23 的決定）。
// 記憶體：解碼後的曲子很大，所以檔案轉成單聲道 32kHz、64kbps（public/mahjong-fx/bgm；v2 由原始曲重壓，老馬 2026-12-04），用 32kHz 的 AudioContext 解碼，150 秒約 19MB；
//   同時只留「正在播」和「正在淡出」的那首，原始 mp3（每首約 0.2～1.2MB）留著，回到同一場景時重新解碼。
// 自動播放：第一次點畫面（touchend、click、按鍵）才建 AudioContext，之前不建，主控台不會有自動播放的警告。
// 切到背景、鎖屏：AudioContext 直接 suspend（停在原處），回到前景再接著播。
// 循環：每首的頭尾有淡入、淡出段，裁掉後用 3 秒交叉淡化接回開頭（LOOPS），聽不出接縫。
import { useEffect, useState, useSyncExternalStore } from "react";

export type BgmScene = "lobby" | "game" | "final" | "end";

const DIR = "/mahjong-fx/bgm/";
/** loop＝[從第幾秒開始, 第幾秒接回開頭]（量過每 0.25 秒的音量，避開開頭的靜音和結尾的淡出）；null＝只播一次 */
export const TRACKS: Record<BgmScene, { url: string; loop: readonly [number, number] | null }> = {
  lobby: { url: `${DIR}wuxia-lobby-a.v2.mp3`, loop: [2.0, 147.0] },  // A 清幽村莊（149.96 秒：前 2 秒幾乎無聲，147 秒起淡出）
  game: { url: `${DIR}wuxia-game-b.v2.mp3`, loop: [0.5, 145.0] },    // B 高手過招（149.72 秒：145 秒起淡出）
  final: { url: `${DIR}wuxia-final-c.v2.mp3`, loop: [0.25, 120.75] }, // C 決戰（122.4 秒：121 秒起收尾）
  end: { url: `${DIR}wuxia-end-d.v2.mp3`, loop: null },              // D 收刀入鞘（19.8 秒，播一次）
};
/** 音樂音量預設 35（0～100，設定的拉桿；實際增益＝數值／100，35 就是原本的「音效原本大小的 35%」） */
export const BGM_DEFAULT_VOL = 35;
/** 循環接縫的交叉淡化秒數 */
export const LOOP_XF = 3;
/** 換場景時舊曲淡出、新曲淡入的秒數（進結算 D 時舊曲收得快一點，D 開頭的大鼓不淡入） */
const SCENE_FADE = 1.5, END_FADE_OUT = 0.8;
/** 播了幾秒之後，在背景先下載下一個可能用到的曲子（只下載不解碼；不跟開局搶網路） */
const PREFETCH_AFTER_MS = 8000;
const NEXT: Record<BgmScene, BgmScene[]> = { lobby: ["game"], game: ["final", "end"], final: ["end"], end: ["lobby"] };

/** 第 n 段循環（n 從 0 起）從什麼時候開始、播哪一段：第一段從 loop[0] 開始，每段長 loop[1]-loop[0]，下一段在這段結束前 LOOP_XF 秒接上 */
export function loopSegment(loop: readonly [number, number], t0: number, n: number): { at: number; offset: number; until: number } {
  const len = loop[1] - loop[0];
  const at = t0 + n * (len - LOOP_XF);
  return { at, offset: loop[0], until: at + len };
}

// ---------------- 各遊戲：現在該播哪一首 ----------------

/** 麻將：這一局是不是整場最後一局（第 totalRounds 圈的第 4 局；連莊時一樣是最後一局）。規則同 lib/mahjong/gameLogic.ts isAllRoundsComplete */
export function mahjongIsLastGame(totalRounds: number | undefined, round: { currentRound: number; currentGame: number } | undefined): boolean {
  if (!totalRounds || !round) return false;
  return (round.currentRound - 1) * 4 + round.currentGame >= totalRounds * 4;
}

/** 麻將（打牌頁、觀戰頁共用）：牌局中、等人以外現在該播哪一首
 *  ・整場打完（over）：末局胡牌演出還在播時 C，演出播完、出總結算 D（只播一次）
 *  ・其他（牌局、每局胡牌演出、每局結算）：最後一局，或有人宣告眼牌，C；不然 B。眼牌每局重來，下一局自然回 B
 *  （每局結算不換 D：老闆 2026-12-01「總結算再切音樂就可以」） */
export function mahjongBgm(s: {
  over: boolean; holdResult: boolean; eyeSeats?: number[];
  totalRounds?: number; roundInfo?: { currentRound: number; currentGame: number };
}): BgmScene {
  if (s.over) return s.holdResult ? "final" : "end";
  return mahjongIsLastGame(s.totalRounds, s.roundInfo) || (s.eyeSeats?.length ?? 0) > 0 ? "final" : "game";
}

/** 十三支：第 handNo 局是不是最後一局 */
export const thirteenIsLastHand = (handNo: number, totalHands: number | undefined) => !!totalHands && handNo >= totalHands;

// ---------------- 開關（只存這台裝置，同震動 components/gamePrefs/vibrate.ts） ----------------

export const BGM_KEY = "gp.bgm";
const onListeners = new Set<() => void>();
let memOn: boolean | null = null;
/** 背景音樂開不開：存 "0" 是關，沒有這個 key 就是開 */
export function bgmOn(): boolean {
  if (memOn !== null) return memOn;
  try { return localStorage.getItem(BGM_KEY) !== "0"; } catch { return true; }
}
export function setBgmOn(on: boolean): void {
  memOn = on;
  try { if (on) localStorage.removeItem(BGM_KEY); else localStorage.setItem(BGM_KEY, "0"); } catch { /* 存不了：這一頁照樣用 memOn */ }
  onListeners.forEach((l) => l());
  apply();
}
function subscribeOn(l: () => void) {
  onListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === BGM_KEY) memOn = null; else if (e.key === BGM_VOL_KEY) memVol = null; else return;
    l(); setMasterGain(); apply();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => { onListeners.delete(l); if (typeof window !== "undefined") window.removeEventListener("storage", onStorage); };
}
export function useBgmOn(): boolean {
  return useSyncExternalStore(subscribeOn, bgmOn, () => true);
}

/** 背景音樂音量（0～100，只存這台裝置）：沒存過就是預設 35 */
export const BGM_VOL_KEY = "gp.bgmVol";
let memVol: number | null = null;
export function bgmVol(): number {
  if (memVol !== null) return memVol;
  try {
    const v = localStorage.getItem(BGM_VOL_KEY);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : BGM_DEFAULT_VOL;
  } catch { return BGM_DEFAULT_VOL; }
}
export function setBgmVol(v: number): void {
  memVol = Math.min(100, Math.max(0, Math.round(v)));
  try { if (memVol === BGM_DEFAULT_VOL) localStorage.removeItem(BGM_VOL_KEY); else localStorage.setItem(BGM_VOL_KEY, String(memVol)); } catch { /* 存不了：這一頁照樣用 memVol */ }
  onListeners.forEach((l) => l());
  setMasterGain();
  apply();
}
export function useBgmVol(): number {
  return useSyncExternalStore(subscribeOn, bgmVol, () => BGM_DEFAULT_VOL);
}
/** 要不要出聲：開關打開而且音量不是 0（音量 0 跟關掉一樣：不建 AudioContext、不下載、不播） */
const audible = () => bgmOn() && bgmVol() > 0;

// ---------------- 誰要播什麼 ----------------

// 同一頁可能有兩層元件各自呼叫 useBgm（例：麻將頁外層管大廳、牌桌元件管牌局）：沒在管的那層傳 null，
// 實際播的是「最後登記、而且不是 null」的那一個
const claims = new Map<symbol, BgmScene | null>();
export function wantedScene(list: Iterable<BgmScene | null>): BgmScene | null {
  let s: BgmScene | null = null;
  for (const v of list) if (v) s = v;
  return s;
}

/** 頁面用：這個元件希望現在播哪一首；null＝這個元件不管（交給別的元件） */
export function useBgm(scene: BgmScene | null): void {
  const [id] = useState(() => Symbol("bgm"));
  useEffect(() => { setBgmClaim(id, scene); }, [id, scene]);
  useEffect(() => () => { dropBgmClaim(id); }, [id]);
}
/** useBgm 的本體（單元測試直接呼叫）：登記這個元件要播哪一首 */
export function setBgmClaim(id: symbol, scene: BgmScene | null): void {
  if (dropTimer) { clearTimeout(dropTimer); dropTimer = null; } // 換頁空檔內有新頁接手：空檔結束，不留計時器
  claims.set(id, scene);
  apply();
}
/** 最後一個元件卸載後，等多久還沒人登記才停（換頁的空檔） */
export const DROP_GRACE_MS = 300;
let dropTimer: ReturnType<typeof setTimeout> | null = null;
/** 元件卸載：拿掉登記；最後一個也走了就取消預載（審伯建議）
 *  最後一個卸載多半是換頁（首頁點入口卡進三款大廳）：舊頁先卸載、新頁才登記，中間沒人要播。
 *  先不停，等 DROP_GRACE_MS 還沒人登記才淡出；新頁要的是同一首（A）就接著播、不從頭（老闆 2026-12-02「大廳沒背景音樂」） */
export function dropBgmClaim(id: symbol): void {
  claims.delete(id);
  if (claims.size > 0) { apply(); return; }
  if (dropTimer) clearTimeout(dropTimer);
  dropTimer = setTimeout(() => {
    dropTimer = null;
    if (claims.size > 0) return; // 新頁已經登記（setBgmClaim 自己會 apply）
    if (prefetchTimer) { clearTimeout(prefetchTimer); prefetchTimer = null; }
    apply();
  }, DROP_GRACE_MS);
}

// ---------------- 播放 ----------------

type Voice = { scene: BgmScene; gain: GainNode; srcs: Set<AudioBufferSourceNode>; timer: ReturnType<typeof setInterval> | null };

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let voice: Voice | null = null;
let token = 0;           // 每次換曲 +1：還沒載完的舊請求回來時丟掉
let pending: BgmScene | null = null; // 正在下載、解碼的那一首（同一首不重複載）
let endDone = false;      // D 這一次已經播過（回到前景、重新開音樂都不再播）
const startCount: Record<BgmScene, number> = { lobby: 0, game: 0, final: 0, end: 0 }; // 每首開始播的次數（預覽測試頁顯示）
let bound = false;
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
const raw = new Map<string, Promise<ArrayBuffer | null>>();
const downloading = new Map<string, AbortController>(); // 還在下載的曲子（離開大廳時中止大廳曲）
let lastWant: BgmScene | null = null;

// 音樂讓路（阿妍〈預先載入素材〉卡 B）：要進的大廳背景圖先載，音樂晚一點才開始下載，不跟它搶網路
/** 音樂最多等多久（背景圖一直沒好也照樣下載音樂） */
export const BGM_WAIT_MAX_MS = 5000;
let gate: Promise<void> = Promise.resolve();
let gateWait: { timer: ReturnType<typeof setTimeout>; end: () => void } | null = null;
/** p 完成（或過了 BGM_WAIT_MAX_MS）之前，音樂先不開始下載；已經在下載的不受影響。
 *  首頁按下遊戲卡時呼叫：同一次按下觸發的第一次音樂下載也會等（load 先讓出一輪才看 gate）
 *  p 先好就清掉 5 秒計時器；再呼叫一次（連按）：舊的計時器清掉，在等舊的那些跟著新的一起放行（審伯 c14246a R2） */
export function bgmWaitFor(p: Promise<unknown>): void {
  const old = gateWait;
  if (old) clearTimeout(old.timer);
  let w!: { timer: ReturnType<typeof setTimeout>; end: () => void };
  gate = new Promise<void>((resolve) => {
    const end = () => { clearTimeout(w.timer); if (gateWait === w) gateWait = null; resolve(); old?.end(); };
    w = { timer: setTimeout(end, BGM_WAIT_MAX_MS), end };
  });
  gateWait = w;
  void p.then(w.end, w.end);
}

const IN_CURVE = curve((x) => Math.sin((x * Math.PI) / 2));
const OUT_CURVE = curve((x) => Math.cos((x * Math.PI) / 2));
function curve(f: (x: number) => number): Float32Array {
  const a = new Float32Array(64);
  for (let i = 0; i < a.length; i++) a[i] = f(i / (a.length - 1));
  return a;
}

const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

function load(url: string): Promise<ArrayBuffer | null> {
  let p = raw.get(url);
  if (!p) {
    const ctl = new AbortController();
    downloading.set(url, ctl);
    const q: Promise<ArrayBuffer | null> = new Promise((r) => setTimeout(r, 0)).then(() => gate)
      .then(() => (ctl.signal.aborted ? null : fetch(url, { signal: ctl.signal }))).then((r) => (r?.ok ? r.arrayBuffer() : null)).catch(() => null); // 等的時候就中止了：不發請求
    p = q;
    raw.set(url, q);
    // 下載失敗：下次再試。只清自己的：中止後馬上回來重新下載的那份不能被這裡刪掉（審伯 c14246a R1）
    void q.then((b) => { if (downloading.get(url) === ctl) downloading.delete(url); if (!b && raw.get(url) === q) raw.delete(url); });
  }
  return p;
}

/** 中止還沒載完的下載，快取同時拿掉：馬上回來要同一首會重新下載，不會接到這份已中止、最後是空的（審伯 c14246a R1） */
function abortLoad(url: string) {
  const ctl = downloading.get(url);
  if (!ctl) return;
  ctl.abort();
  downloading.delete(url);
  raw.delete(url);
}

/** 第一次點畫面才建（iPhone、Chrome 都要使用者操作才能出聲；先建會在主控台留警告） */
function ensureCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC({ sampleRate: 32000 }); } catch { ctx = new AC(); } // 舊版不給指定取樣率：用預設（記憶體多一點）
  master = ctx.createGain();
  master.gain.value = bgmVol() / 100;
  master.connect(ctx.destination);
  return ctx;
}

function bind() {
  if (bound || typeof document === "undefined") return;
  bound = true;
  // iPhone 只有 touchend、click、按鍵算使用者操作（同 lib/gameAudioSession.ts）
  const onGesture = () => {
    if (!audible() || !wantedScene(claims.values())) return; // 關著、音量 0、沒有要播：不建 AudioContext
    const c = ensureCtx();
    if (c && c.state !== "running" && visible()) void c.resume().catch(() => {});
    apply();
  };
  for (const e of ["pointerdown", "touchend", "click", "keydown"] as const) document.addEventListener(e, onGesture, true);
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (!visible()) void ctx.suspend().catch(() => {}); // 切到背景、鎖屏：停在原處
    else if (audible() && voice) void ctx.resume().catch(() => {});
  });
  window.addEventListener("pagehide", () => { void ctx?.suspend().catch(() => {}); });
}

/** 音量拉桿：正在播的音樂 0.1 秒內跟上 */
function setMasterGain() {
  if (!ctx || !master) return;
  master.gain.setTargetAtTime(bgmVol() / 100, ctx.currentTime, 0.03);
}

/** 現在該播哪一首（關掉、音量 0 時是 null） */
const desired = () => (audible() ? wantedScene(claims.values()) : null);

/** 依目前的開關、音量、場景決定換不換曲 */
function apply() {
  bind();
  const scene = wantedScene(claims.values());
  // D 播過的記號只在「場景真的離開結算」時清掉；關掉音樂、音量拉到 0 不算離開，重新打開不會從頭再播 D（審伯 R1）
  // 換頁空檔（dropTimer 還在等）也不算離開：這時沒人登記、場景是空的，但新頁可能就是同一次結算接手（審伯 4cf836c R1）
  if (scene !== "end" && !dropTimer) endDone = false;
  const want = audible() ? scene : null;
  // 離開大廳（進房、關掉音樂）：還沒載完的大廳曲停掉，不跟牌局素材搶網路；換頁空檔不算離開（首頁→遊戲大廳都要 A）
  if (!dropTimer) { if (lastWant === "lobby" && want !== "lobby") abortLoad(TRACKS.lobby.url); lastWant = want; }
  // 已經在播要的這首：還在下載的別首作廢（例：牌局→最後一局下載中，又回到牌局）
  if (voice?.scene === want) { if (pending) { token++; pending = null; } return; }
  if (want && pending === want) return;
  if (!want) { fadeOut(SCENE_FADE); token++; pending = null; return; }
  if (!ctx) return; // 還沒點過畫面：點了之後 onGesture 再 apply
  if (want === "end" && endDone) { fadeOut(SCENE_FADE); token++; pending = null; return; }
  const my = ++token;
  pending = want;
  // 舊曲先繼續播：新曲下載、解碼好了才交叉切換；失敗就留著舊曲（審伯 R2）
  const t = TRACKS[want];
  void load(t.url).then(async (bytes) => {
    if (my !== token) return;
    if (!bytes || !ctx) { pending = null; return; }
    // decodeAudioData 會把傳進去的 ArrayBuffer 拿走：給一份複本，原始檔留著下次用
    const buf = await ctx.decodeAudioData(bytes.slice(0)).catch(() => null);
    if (my !== token) return;
    pending = null;
    if (!buf) raw.delete(t.url); // 解碼失敗：丟掉這份檔，下次重新下載
    if (!buf || !ctx || desired() !== want) return; // 解碼失敗：舊曲照播；等待中場景或開關變了：不播
    fadeOut(want === "end" ? END_FADE_OUT : SCENE_FADE);
    if (want === "end") endDone = true;
    voice = start(want, buf);
    startCount[want]++;
    if (visible() && ctx.state !== "running") void ctx.resume().catch(() => {});
    if (prefetchTimer) clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      if (desired() === want) NEXT[want].forEach((s) => void load(TRACKS[s].url)); // 回呼時再確認還在這個場景
    }, PREFETCH_AFTER_MS);
  });
}

function start(scene: BgmScene, buf: AudioBuffer): Voice {
  const c = ctx!;
  const now = c.currentTime + 0.05;
  const gain = c.createGain();
  gain.connect(master!);
  const fadeIn = scene === "end" ? 0 : SCENE_FADE;
  gain.gain.setValueAtTime(fadeIn ? 0 : 1, now);
  if (fadeIn) gain.gain.linearRampToValueAtTime(1, now + fadeIn);
  const v: Voice = { scene, gain, srcs: new Set(), timer: null };
  const play = (at: number, offset: number, until: number | null, xfIn: boolean) => {
    const src = c.createBufferSource();
    src.buffer = buf;
    const env = c.createGain(); // 這一段自己的淡入淡出（循環接縫）；整首的換場淡出在 v.gain
    src.connect(env).connect(gain);
    if (xfIn) { env.gain.setValueAtTime(0, at); env.gain.setValueCurveAtTime(IN_CURVE, at, LOOP_XF); } else env.gain.setValueAtTime(1, at);
    src.onended = () => { v.srcs.delete(src); env.disconnect(); };
    v.srcs.add(src);
    src.start(at, offset); // 要先 start 才能排 stop
    if (until !== null) { env.gain.setValueCurveAtTime(OUT_CURVE, until - LOOP_XF, LOOP_XF); src.stop(until); }
  };
  const loop = TRACKS[scene].loop;
  if (!loop) { play(now, 0, null, false); return v; }
  let n = 0;
  const first = loopSegment(loop, now, 0);
  play(first.at, first.offset, first.until, false);
  // 下一段提前 2 秒排好（照 AudioContext 的時間；背景時 suspend，時間停住，回來接著排）
  v.timer = setInterval(() => {
    const next = loopSegment(loop, now, n + 1);
    if (c.currentTime < next.at - 2) return;
    n++;
    play(next.at, next.offset, next.until, true);
  }, 500);
  return v;
}

function fadeOut(sec: number) {
  const v = voice;
  voice = null;
  if (!v || !ctx) return;
  if (v.timer) clearInterval(v.timer);
  const t = ctx.currentTime;
  const g = v.gain.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0, t + sec);
  for (const s of v.srcs) { try { s.stop(t + sec + 0.05); } catch { /* 已經停了 */ } }
  setTimeout(() => v.gain.disconnect(), (sec + 0.3) * 1000); // 解碼後的曲子跟著節點一起放掉
}

/** 測試用：換頁空檔的計時器還在不在 */
export const bgmDropWaiting = () => dropTimer !== null;
/** 預覽站、測試用：現在的狀態 */
export function bgmDebug() {
  return { ctx: ctx?.state ?? "none", sampleRate: ctx?.sampleRate ?? 0, scene: voice?.scene ?? null, want: wantedScene(claims.values()), pending,
    on: bgmOn(), vol: bgmVol(), gain: master?.gain.value ?? null, endDone, starts: { ...startCount } };
}
