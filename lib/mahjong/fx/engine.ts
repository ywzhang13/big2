// 麻將互動特效的播放引擎（小宜〈互動特效-5種定案規格-2026-10-20〉、原型 _engine.js／_keep_stream.js／_egg_water.js／_keep_punch.js）。
// 老闆遇過「只有聲音沒動畫、動畫只播一半」，所以照規格必做：
//   1. 先預載、先解碼：圖片 fetch 成 blob 網址，每張預先建好幾份 <img> 並 decode() 完，播放時直接拿池子裡的節點
//   2. 一次只播一個：其他的排隊，不疊加
//   3. 每個動畫和計時器都登記在「這一次播放」底下，全部結束（含之後才加進來的）才算播完；每次播放各自一份，計時器不互相干擾
//   4. 播完一定清乾淨：取消殘留動畫、清空特效層、拿掉名牌上的發光和抖動
//   5. 音效只在預載完成、圖片已經放上畫面之後才播
//   6. 分頁切到背景：正在播的立刻收掉、排隊的丟掉，回來時畫面是乾淨的
import { ALL_VOICE_KEYS, voiceUrl, type VoiceKey, type VoicePlayback } from "@/lib/mahjong/tableVoice";
import { whenScreenImagesLoaded } from "@/lib/perf/tableFirst";
import { registerAudioContext } from "@/lib/gameAudioSession";

export type FxKind = "love" | "cash" | "egg" | "water" | "punch" | "clap";
export type FxView = "sender" | "victim" | "bystander";
export const FX_KINDS: FxKind[] = ["love", "cash", "egg", "water", "punch", "clap"];
export const FX_LABEL: Record<FxKind, string> = { love: "愛心", cash: "砸錢", egg: "丟雞蛋", water: "潑水桶", punch: "拳擊", clap: "拍手" };
// 分兩組（老闆 2026-10-21）：輕組（愛心、砸錢、拍手）可以同時播、也能疊在重組上；重組（雞蛋、潑水、拳擊）一次只播一個、排隊。
// 發送冷卻每組共用：輕組 5 秒、重組 10 秒（伺服器擋，畫面倒數只是提示）。拍手是第 6 種（老闆 2026-10-22 定案「D-五下」），歸輕組
export const FX_LIGHT: readonly FxKind[] = ["love", "cash", "clap"];
export const isLightFx = (k: FxKind) => FX_LIGHT.includes(k);
export const FX_COOLDOWN: Record<FxKind, number> = { love: 5000, cash: 5000, egg: 10000, water: 10000, punch: 10000, clap: 5000 };

const BASE = "/mahjong-fx/";
const IMG = {
  heart: "heart-glossy.png",
  // 砸錢：老闆用 AI 生成、小宜去背的透明 WebP（2026-12-07）；舊的兩張鈔票、金幣堆不再使用
  billFlat: "cash-bill-flat.webp", billCurl: "cash-bill-curl.webp", coin: "cash-coin.webp", coinBurst: "cash-coin-burst.webp", cashPile: "cash-pile.webp",
  // 別人丟我：老闆給的正面拳套（拳套.png 依透明邊界裁切後置中成正方形，2026-10-21）
  gloveFront: "glove-front.webp",
  // 發送者／旁觀者飛過去的拳套：以「拳頭朝右的側面圖」為準，程式依飛行方向轉向／左右翻（換成老闆的圖只要換這個檔）
  gloveSide: "glove-side.png", crack: "glass-crack-thin.webp", star6: "star_06.png", star7: "star_07.png", spark5: "spark_05.png",
  light1: "light_01.png",
  // 丟雞蛋：老闆用 AI 生成、小宜去背的透明 WebP（2026-12-07）；舊的 Lottie 破蛋不再使用
  eggWhole: "egg-whole.webp", splatA: "egg-splat-a.webp", splatB: "egg-splat-b.webp",
  shell1: "egg-shell-1.webp", shell2: "egg-shell-2.webp", shell3: "egg-shell-3.webp", shell4: "egg-shell-4.webp", shell5: "egg-shell-5.webp", shell6: "egg-shell-6.webp",
  dripShort: "egg-drip-short.webp", yolk: "egg-yolk-slide.webp", dripLong: "egg-drip-long.webp",
  // 潑水：老闆用 AI 生成的 3 張（2026-10-20），砸中名牌的水花和被潑的人中間的皇冠是同一張冰藍水花皇冠
  bucket: "bucket-water.webp", burst: "splash-crown-ice.webp", overlay: "splash-overlay.webp",
  // 拍手：飛過去用 Microsoft Fluent Emoji 的立體拍手靜態圖（MIT，授權文字在 public/mahjong-fx/LICENSE-MIT-Microsoft.txt）
  clap: "clap-fluent.png",
} as const;
type ImgKey = keyof typeof IMG;
// 圖檔的高寬比（畫的時候照比例，不拉變形）
const BUCKET_AR = 652 / 640, CROWN_AR = 1109 / 1200, OVERLAY_AR = 806 / 1400;
/** 圖的高寬比，從預載好的圖讀（換圖不用改程式） */
const arOf = (k: ImgKey, fallback: number) => { const i = MASTER[k]?.[0]; return i && i.naturalWidth ? i.naturalHeight / i.naturalWidth : fallback; };
// 每張圖預先建幾份：輕組最多 4 則同時播（LIGHT_MAX），愛心一則用 9 顆、砸錢一則用鈔票 7 張（平的 4、捲的 3）＋金幣 3 枚＋迸出 1＋鈔票堆 1，所以備 4 則的量
// 丟雞蛋是重組、一次只播一則：被丟的人一次用 EGG_STREAKS 條長流痕
const COPIES: Partial<Record<ImgKey, number>> = { heart: 44, billFlat: 16, billCurl: 12, coin: 12, coinBurst: 4, cashPile: 4, clap: 4, dripLong: 4 };
const SOUNDS = ["heart-tick", "heart-pluck1", "heart-pluck2", "heart-chime", "bill-swish", "coin-1", "coin-2", "coin-3",
  "egg-crack1", "thud", "splash1", "splash2", "punch1", "punch2", "shatter1", "glass-heavy",
  "clap-hit-1", "clap-hit-2", "clap-hit-3", "clap-hit-4", "clap-hit-5",
  "tile", "turn-remind"] as const;
type SoundKey = (typeof SOUNDS)[number];
// 剪掉開頭靜音的版本（老闆 2026-12-07：聲音對上畫面；egg-crack1 約 0.08 秒、coin-1 0.07、coin-3 0.11；coin-2 本來就幾乎沒有）。長期快取不能同檔名換內容，所以用新檔名
const SOUND_FILE: Partial<Record<SoundKey, string>> = { "egg-crack1": "egg-crack1.v2", "coin-1": "coin-1.v2", "coin-3": "coin-3.v2" };

// ---------------- 預載 ----------------
const URL_OF: Partial<Record<ImgKey, string>> = {};
const MASTER: Partial<Record<ImgKey, HTMLImageElement[]>> = {};
const POOL: Partial<Record<ImgKey, HTMLImageElement[]>> = {};
const BUF: Partial<Record<SoundKey, AudioBuffer>> = {};
let AC: AudioContext | null = null;
let MIX: AudioNode | null = null; // 所有特效音效的總出口：總音量 → 壓縮器 → 喇叭，疊在一起也不會爆音
let FX_GAIN: GainNode | null = null; // 互動音效總音量（設定的「互動音效」拉霸、靜音；0＝不出聲，動畫照播）
let masterGain = 1;
let clapAnim: Blob | null = null; // 拍手的動態 WebP（每次播用新的 blob 網址，動畫才會從第一格開始）
let readyPromise: Promise<boolean> | null = null;
let ready = false;
export const isFxReady = () => ready;

/** 有上限的載入：signal＝放棄時中斷請求；moved＝有進展（收到資料、解碼好一張），重新計時 */
type Watch = { signal: AbortSignal; moved: () => void };
let onLoaded: (() => void) | null = null; // 十三支在等麻將那次載入時：載好一個檔就通知一下
const loaded = (w?: Watch) => { w?.moved(); onLoaded?.(); };
/** 讀回應內容；有上限的載入邊收邊回報，網路慢但有在前進就不會被當成卡住 */
async function received(r: Response, w?: Watch): Promise<Response> {
  if (!w || !r.body) return r;
  const reader = r.body.getReader(), parts: BlobPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Response(new Blob(parts, { type: r.headers.get("content-type") ?? "" }));
    parts.push(value);
    w.moved();
  }
}

/* 下面幾支載入都「載好才放進去、已經有就不動」：分批預載逾時後會重試，舊的那次晚到不能蓋掉正在用的圖 */
async function loadImg(k: ImgKey, w?: Watch) {
  if (MASTER[k]) return;
  const blob = await fetch(BASE + IMG[k], { signal: w?.signal }).then((r) => { if (!r.ok) throw new Error(IMG[k]); return received(r, w); }).then((r) => r.blob());
  const url = URL.createObjectURL(blob);
  const list: HTMLImageElement[] = [];
  for (let n = 0; n < (COPIES[k] ?? 2); n++) {
    const i = new Image();
    i.decoding = "sync";
    i.src = url;
    await i.decode();
    w?.moved();
    list.push(i);
  }
  if (MASTER[k]) return URL.revokeObjectURL(url);
  URL_OF[k] = url;
  MASTER[k] = list;
  POOL[k] = list.slice();
  loaded(w);
}

async function loadClap(w?: Watch) {
  if (clapAnim) return;
  const blob = await fetch(BASE + "clap-anim.webp", { signal: w?.signal }).then((r) => { if (!r.ok) throw new Error("clap-anim.webp"); return received(r, w); }).then((r) => r.blob());
  // 先解碼一次，第一次播不會等
  const u = URL.createObjectURL(blob), i = new Image();
  i.src = u;
  await i.decode().catch(() => {});
  URL.revokeObjectURL(u);
  clapAnim ??= blob;
  loaded(w);
}

/** 建 AudioContext 和總出口（總音量 → 壓縮器 → 喇叭）；特效音效和配音共用。建不起來回 false */
function ensureAudio(): boolean {
  try {
    AC ??= new AudioContext();
    registerAudioContext(AC); // 切背景、鎖屏回來時叫醒（lib/gameAudioSession.ts）
    if (!MIX) {
      const c = AC.createDynamicsCompressor();
      c.threshold.value = -14; c.knee.value = 8; c.ratio.value = 8; c.attack.value = 0.003; c.release.value = 0.25;
      c.connect(AC.destination);
      FX_GAIN = AC.createGain();
      FX_GAIN.gain.value = masterGain;
      FX_GAIN.connect(c);
      MIX = FX_GAIN;
    }
    return true;
  } catch { return false; }
}

async function loadSounds(names: readonly SoundKey[] = SOUNDS, w?: Watch) {
  if (!ensureAudio()) return;
  await Promise.all(names.map(async (n) => {
    if (BUF[n]) return;
    try {
      const ab = await fetch(`${BASE}s/${SOUND_FILE[n] ?? n}.mp3`, { signal: w?.signal }).then((r) => received(r, w)).then((r) => r.arrayBuffer());
      const buf = await AC!.decodeAudioData(ab);
      BUF[n] ??= buf;
      loaded(w);
    } catch { /* 這個音效載不到就安靜，動畫照播 */ }
  }));
}

/** 互動音效總音量（0＝靜音；1＝原本的大小）。改了立刻生效，正在播的音效也跟著變 */
export function setFxVolume(gain: number) {
  masterGain = Math.max(0, gain);
  if (FX_GAIN && AC) FX_GAIN.gain.setTargetAtTime(masterGain, AC.currentTime, 0.02);
}
export const getFxVolume = () => masterGain;

// ---------------- 牌桌音效：出牌聲、8 秒提醒聲（老闆 2026-10-22 選定；什麼時候響見 lib/mahjong/tableSound.ts） ----------------
// 和特效走同一條路（互動音效的音量、靜音、壓縮器），不佔特效的播放名額。
// 音量照「聽起來多大」對齊（K 加權最大 30ms RMS）：出牌聲和砸錢的金幣聲一樣大；提醒聲在金幣和愛心最後那聲叮的中間（稍大但比愛心小）。
// 出牌聲只用一個樣本（老闆 2026-10-22：聽得出有兩三種），每次都是同一聲
const TABLE_SND = { tile: { n: "tile", vol: 0.726 }, remind: { n: "turn-remind", vol: 1 } } as const;
export type TableSoundResult = { played: boolean; ac: string };
/** 播一聲牌桌音效：tile＝出牌聲、remind＝輪到自己太久的提醒。
 *  音訊被手機暫停（iPhone 沒有經過點擊解鎖、切回前景後變成 interrupted）時先叫醒再播；叫不醒就不算有出聲。
 *  回傳有沒有真的出聲（靜音、還沒載好、音訊叫不醒都是 false）和當下的音訊狀態 */
export async function playTableSound(kind: "tile" | "remind"): Promise<TableSoundResult> {
  const { n, vol } = TABLE_SND[kind];
  if (!AC || !BUF[n] || masterGain === 0) return { played: false, ac: AC?.state ?? "none" };
  if (AC.state !== "running") {
    // 叫醒最多等 0.3 秒：等太久聲音就和畫面對不上了，不如不播
    await Promise.race([AC.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
    const now = AC.state as AudioContextState; // resume 之後狀態可能變了（TypeScript 以為還是原本的）
    if (now !== "running") return { played: false, ac: now };
  }
  try {
    const s = AC.createBufferSource(), g = AC.createGain();
    s.buffer = BUF[n]!;
    g.gain.value = vol;
    s.connect(g).connect(MIX ?? AC.destination);
    s.start();
    return { played: true, ac: AC.state };
  } catch { return { played: false, ac: AC.state }; }
}

// ---------------- 牌桌配音：打牌唸牌名、吃碰槓胡自摸唸動作（老闆 2026-11-26；什麼時候唸見 lib/mahjong/tableVoice.ts） ----------------
// 和特效走同一條路（互動音效的音量、靜音、壓縮器）。39 個小檔（共約 350KB）等畫面上的牌面、名牌載完才下載（審伯 R3，跟特效同一道關卡）。
const VBUF: Partial<Record<VoiceKey, AudioBuffer>> = {};
let voicePreload: Promise<void> | null = null;
/** 預載全部配音：先等牌面優先關卡（whenScreenImagesLoaded，最多等 8 秒），再下載解碼。
 *  牌桌一打開就叫；重複叫共用同一筆，載失敗的那幾個下次叫再試 */
export function preloadVoice(): Promise<void> {
  voicePreload ??= (async () => {
    await whenScreenImagesLoaded();
    if (!ensureAudio()) { voicePreload = null; return; }
    await Promise.all(ALL_VOICE_KEYS.map(async (k) => {
      if (VBUF[k]) return;
      try { VBUF[k] = await AC!.decodeAudioData(await fetch(voiceUrl(k)).then((r) => r.arrayBuffer())); } catch { /* 載不到這句就不唸 */ }
    }));
    if (ALL_VOICE_KEYS.some((k) => !VBUF[k])) voicePreload = null;
  })();
  return voicePreload;
}
/**
 * 唸一句。done＝這句真的結束（播完、被 stop、沒播出來）才 resolve，值是播了幾毫秒（0＝沒出聲：靜音、還沒載好、音訊叫不醒、被取消）。
 * stop＝馬上停；還在等音訊叫醒就不會開始播。
 * 保險（審伯 R5）：onended 萬一沒來，看的是音訊時鐘（AudioContext.currentTime）不是牆鐘——鎖屏、音訊被中斷時時鐘停住，
 * 不會在聲音還沒播完時就放下一句；真的超過才先 stop 這句再結算。onended、stop、保險三條路只會結算一次。
 */
export function playVoice(k: VoiceKey): VoicePlayback {
  let cancelled = false;
  let src: AudioBufferSourceNode | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settle: (ms: number) => void = () => {};
  const done = new Promise<number>((res) => {
    let settled = false;
    settle = (ms) => { if (settled) return; settled = true; if (timer) clearTimeout(timer); res(ms); };
  });
  const stop = () => {
    cancelled = true;
    try { src?.stop(); } catch { /* 還沒 start 或已經停了 */ }
    settle(0);
  };
  void (async () => {
    const buf = VBUF[k];
    if (!AC || !buf || masterGain === 0) return settle(0);
    if (AC.state !== "running") {
      await Promise.race([AC.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
      if (cancelled || (AC.state as AudioContextState) !== "running") return settle(0);
    }
    if (cancelled) return settle(0);
    try {
      const ac = AC, s = ac.createBufferSource();
      s.buffer = buf;
      s.connect(MIX ?? ac.destination);
      src = s;
      const ms = Math.round(buf.duration * 1000);
      s.onended = () => settle(ms);
      const endAt = ac.currentTime + buf.duration + 0.3;
      const guard = () => {
        if (ac.currentTime >= endAt) { try { s.stop(); } catch { /* 已經停了 */ } settle(ms); }
        else timer = setTimeout(guard, 250);
      };
      s.start();
      timer = setTimeout(guard, ms + 300);
    } catch { settle(0); }
  })();
  return { done, stop };
}

// ---------------- 自摸、大牌、隕石的專屬音效怎麼載（阿妍〈預先載入素材〉卡 D，老馬 2026-12-06） ----------------
// 原本排在 preloadFx（丟道具的圖、動畫、音效）後面：丟道具素材卡住或很慢時，自摸、大牌音效也一直不下載、不出聲。
// 改成只等牌面優先關卡（和 preloadFx 同一道、只等一次），自己建音訊、自己下載解碼
let screenGate: Promise<void> | null = null;
const whenScreenReady = () => (screenGate ??= whenScreenImagesLoaded());
function loadOwnSound(url: string): Promise<AudioBuffer | null> {
  return whenScreenReady().then(async () => {
    if (!ensureAudio()) return null;
    const r = await fetch(url);
    if (!r.ok) return null;
    return AC!.decodeAudioData(await r.arrayBuffer());
  }).catch(() => null);
}

// ---------------- 帳號專屬「隕石自摸」的音效（老闆 2026-10-25；畫面在 components/mahjong/MeteorFx.tsx） ----------------
// 阿妍的 A 組①呼嘯＋C 組②撞擊爆炸、③碎石地鳴（老闆指定的混搭，s/meteor-*.mp3；授權見 LICENSE.txt）。
// 撞擊點在檔案的 1.000 秒；畫面撞擊在隕石段的 0.75 秒，所以從檔案的 0.25 秒對到畫面零點。
// 觸控裝置（手機）放手機加強版、其他放一般版。只有房間裡有這個帳號時才載（約 36KB），不是每個人都下載
const METEOR_HIT_S = 1.0;
const meteorBufs = new Map<string, Promise<AudioBuffer | null>>();
const meteorDefaultUrl = () => `${BASE}s/meteor-${typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? "mobile" : "pc"}.mp3`;
/** 先載好、解碼好（牌面好了就載，不等丟道具素材；載不到就回 null，特效照播、不出聲）。url 不給就照裝置選手機／電腦版 */
export function preloadMeteorSound(url = meteorDefaultUrl()): Promise<AudioBuffer | null> {
  if (!meteorBufs.has(url)) {
    meteorBufs.set(url, loadOwnSound(url));
  }
  return meteorBufs.get(url)!;
}
/**
 * 播隕石自摸音效；回傳停止函式。靜音、還沒載好、音訊沒解鎖就不響（和大牌音效一樣）。
 * zeroAt：隕石段動畫真正開始那一刻（performance.now）；impactMs：畫面撞擊點。
 * 從檔案「撞擊點－畫面撞擊點＋已經過了多久＋輸出延遲」的位置開始放，撞擊聲出喇叭的時間就是 zeroAt＋impactMs。
 * zeroAt＝null（減少動態）：從撞擊點前 0.05 秒開始放，只聽到撞擊和碎石
 */
export function playMeteorSound(zeroAt: number | null, impactMs: number, url = meteorDefaultUrl()): () => void {
  const ac = AC;
  let stopped = false;
  let stopNow = () => {};
  if (!ac || masterGain === 0) return () => {};
  const start = (b: AudioBuffer | null) => {
    if (!b || stopped || ac.state !== "running") return;
    const s = ac.createBufferSource(), g = ac.createGain();
    s.buffer = b;
    s.connect(g).connect(MIX ?? ac.destination);
    const latency = (ac.outputLatency || 0) + (ac.baseLatency || 0);
    const offset = zeroAt == null ? METEOR_HIT_S - 0.05
      : Math.max(0, METEOR_HIT_S - impactMs / 1000 + (performance.now() - zeroAt) / 1000 + latency);
    if (offset >= b.duration) return;
    try { s.start(ac.currentTime, offset); } catch { return; }
    stopNow = () => {
      g.gain.setTargetAtTime(0, ac.currentTime, 0.012);
      try { s.stop(ac.currentTime + 0.05); } catch { /* 已經播完 */ }
    };
  };
  const go = () => void preloadMeteorSound(url).then(start);
  if (ac.state === "running") go();
  else void ac.resume().then(go, () => {});
  return () => {
    if (stopped) return;
    stopped = true;
    stopNow();
  };
}

// ---------------- 自摸特效庫 5 種的專屬音效（阿妍 2026-10-31；畫面在 components/mahjong/ZimoFx.tsx） ----------------
// 雷霆、風暴、冰封、黑洞、櫻花各一般版／手機加強版一檔（s/zimo-<代號>-pc|mobile.mp3）。檔案 0 秒＝特效開始那一格，
// 主擊、牌、「自摸」字的點都做在檔案裡，從頭放就對準（和隕石不同：隕石是從撞擊點往回推）。
// 和隕石、大牌音效同一條路（互動音效的音量、靜音、壓縮器）。觸控裝置（手機）放手機加強版、其他放一般版。只有這一手真的要播那一種、或房間裡有人選了那一種才載
const zimoFxBufs = new Map<string, Promise<AudioBuffer | null>>();
// 櫻花紛飛（老闆 2026-11-05）換了 3.40 秒的新音效：長期快取素材不能同檔名換內容，所以用新檔名。如來神掌 zimo-rulai-*（4.20 秒，主擊 1.50）
const zimoFxFile = (fx: string) => (fx === "sakura" ? "sakura-v2" : fx === "rulai" ? "rulai-v4" : fx); // 主擊在 1.70 的 v4 音效（阿妍 2026-11-06）
const zimoFxUrl = (fx: string) => `${BASE}s/zimo-${zimoFxFile(fx)}-${typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? "mobile" : "pc"}.mp3`;
/** 先載好、解碼好（牌面好了就載，不等丟道具素材；載不到就回 null，特效照播、不出聲） */
export function preloadZimoFxSound(fx: string): Promise<AudioBuffer | null> {
  const url = zimoFxUrl(fx);
  if (!zimoFxBufs.has(url)) {
    zimoFxBufs.set(url, loadOwnSound(url));
  }
  return zimoFxBufs.get(url)!;
}
/**
 * 播自摸特效的專屬音效；回傳停止函式（跳過、換局、離開時呼叫）。靜音、還沒載好、音訊沒解鎖就不響。
 * zeroAt：特效動畫真正開始那一刻（performance.now）：從檔案「已經過了多久＋輸出延遲」的位置開始放，畫面和聲音同一條時間軸。
 * zeroAt＝null（減少動態）：從主擊前 0.05 秒開始放（hitMs＝這一種的主擊時間），只聽到主擊之後
 */
export function playZimoFxSound(fx: string, zeroAt: number | null, hitMs: number): () => void {
  const ac = AC;
  let stopped = false;
  let stopNow = () => {};
  if (!ac || masterGain === 0) return () => {};
  const start = (b: AudioBuffer | null) => {
    if (!b || stopped || ac.state !== "running") return;
    const s = ac.createBufferSource(), g = ac.createGain();
    s.buffer = b;
    s.connect(g).connect(MIX ?? ac.destination);
    const latency = (ac.outputLatency || 0) + (ac.baseLatency || 0);
    const offset = zeroAt == null ? Math.max(0, hitMs / 1000 - 0.05) : Math.max(0, (performance.now() - zeroAt) / 1000 + latency);
    if (offset >= b.duration) return;
    try { s.start(ac.currentTime, offset); } catch { return; }
    stopNow = () => {
      g.gain.setTargetAtTime(0, ac.currentTime, 0.012);
      try { s.stop(ac.currentTime + 0.05); } catch { /* 已經播完 */ }
    };
  };
  const go = () => void preloadZimoFxSound(fx).then(start);
  if (ac.state === "running") go();
  else void ac.resume().then(go, () => {});
  return () => {
    if (stopped) return;
    stopped = true;
    stopNow();
  };
}

// ---------------- 八台大牌新版的專屬音效（老闆 2026-10-25 定案阿妍的推薦款；畫面在 components/mahjong/BigWin8Fx.tsx） ----------------
// 每種牌型一個檔（一般版／手機加強版，網址由 BigWin8Fx 依裝置給），長度＝大牌段總長，重擊點已對在檔案裡（lib/mahjong/bigWin.ts 的 BIG_WIN8.hit）。
// 和大牌、隕石音效同一條路（互動音效的音量、靜音、壓縮器），播放音量 1。只有這一手真的是那一種大牌時才載
const bigWin8Bufs = new Map<string, Promise<AudioBuffer | null>>();
/** 先載好、解碼好（牌面好了就載，不等丟道具素材；載不到就回 null，特效照播、不出聲） */
export function preloadBigWin8Sound(url: string): Promise<AudioBuffer | null> {
  if (!bigWin8Bufs.has(url)) {
    bigWin8Bufs.set(url, loadOwnSound(url));
  }
  return bigWin8Bufs.get(url)!;
}
/**
 * 播八台大牌專屬音效；回傳停止函式（40ms 淡出）。靜音、還沒載好、音訊沒解鎖就不響。
 * zeroAt：大牌段動畫真正開始那一刻（performance.now）：從檔案「已經過了多久＋輸出延遲」的位置開始放，檔案第 t 秒在大牌段第 t 秒被聽到，
 * 不另外位移；zeroAt＝null（減少動態）從頭放
 */
export function playBigWin8Sound(url: string, zeroAt: number | null): () => void {
  const ac = AC;
  let stopped = false;
  let stopNow = () => {};
  if (!ac || masterGain === 0) return () => {};
  const start = (b: AudioBuffer | null) => {
    if (!b || stopped || ac.state !== "running") return;
    const s = ac.createBufferSource(), g = ac.createGain();
    s.buffer = b;
    g.gain.value = 1;
    s.connect(g).connect(MIX ?? ac.destination);
    const latency = (ac.outputLatency || 0) + (ac.baseLatency || 0);
    const offset = zeroAt == null ? 0 : Math.max(0, (performance.now() - zeroAt) / 1000 + latency);
    if (offset >= b.duration) return;
    try { s.start(ac.currentTime, offset); } catch { return; }
    stopNow = () => {
      g.gain.setTargetAtTime(0, ac.currentTime, 0.012);
      try { s.stop(ac.currentTime + 0.05); } catch { /* 已經播完 */ }
    };
  };
  const go = () => void preloadBigWin8Sound(url).then(start);
  if (ac.state === "running") go();
  else void ac.resume().then(go, () => {});
  return () => {
    if (stopped) return;
    stopped = true;
    stopNow();
  };
}

/** 進牌桌就呼叫：全部圖片解碼好才算 ready（音效載不到不擋）。
 *  牌優先（老馬 2026-11-21）：等牌桌上的牌面、大頭照載完才開始下載（約 1.4MB 圖＋24 個音效），4G 下手牌才不會空白好幾秒 */
export function preloadFx(): Promise<boolean> {
  hurryGentle?.(); // 十三支的分批預載還沒跑完就進了麻將：剩下的照麻將的規則一次載完
  if (ready) retrySounds();
  if (readyPromise) return readyPromise;
  let mine: Promise<boolean> | null = null;
  mine = (async () => {
    const until = loadUntil();
    try {
      await whenScreenReady();
      if (crossed) await loadAll(until);
      else await Promise.all([...(Object.keys(IMG) as ImgKey[]).map((k) => loadImg(k)), loadClap(), loadSounds()]);
      ready = true;
      return true;
    } catch (e) {
      console.warn("[mj-fx] 素材載入失敗", e);
      if (readyPromise === mine) readyPromise = null; // 下次再試
      return false;
    }
  })();
  readyPromise = mine;
  return mine;
}

// ---------------- 分批預載（十三支理牌時用；老馬 2026-12-04） ----------------
// 內容和 preloadFx 一樣、共用同一個「載好了沒」，只是排在 before（亮牌圖、亮牌音效）後面，一次一小批；
// 每批之間等手指放開、瀏覽器有空才繼續，理牌拖牌不會被解碼卡到。
// 每一段等待都有上限（審伯 2026-12-04 R3）：前面的亮牌圖、音效卡住就不等了；一批圖卡住就放棄（中斷請求）、回 false，再呼叫會重試，已經載好的不重抓
// 進過十三支之後（crossed），切到麻將的載入也都有上限；沒進過十三支、直接打麻將照原本的
/** 亮牌圖、亮牌音效最多等多久（慢速 4G 約 44 秒才全部載完，最後幾張是比牌後段才用的） */
export const BEFORE_MAX_MS = 40_000;
/** 丟道具素材多久沒有任何進展就放棄（有收到資料就重新計時，網路慢但有在前進不會被放棄） */
export const BATCH_MAX_MS = 30_000;
/** 一次載入的總上限：一直漏一點資料、永遠不結束的也到此為止（阿哲 2026-12-04）。十三支分批載時，整批載完才重新算 */
export const LOAD_MAX_MS = 180_000;
/** 圖都好了之後，音效最多再等多久 */
export const SOUNDS_WAIT_MS = 10_000;
let beforeGaveUp = false; // 前面的等到上限過一次：重試時不再等
let hurryGentle: (() => void) | null = null;
const GENTLE_IMGS = 3, GENTLE_SOUNDS = 5;
/** 手指按著最多等多久（iPhone 手指按著的牌被移走時不會收到放開的事件，不能一直等） */
const CALM_MAX_MS = 5000;
let fingerDownAt: number | null = null;
function watchFinger(): () => void {
  const down = () => { fingerDownAt = performance.now(); }, up = () => { fingerDownAt = null; };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  return () => {
    fingerDownAt = null;
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", up, true);
  };
}
const calm = () => new Promise<void>((done) => {
  const check = () => {
    if (fingerDownAt !== null && performance.now() - fingerDownAt < CALM_MAX_MS) setTimeout(check, 100);
    else if (window.requestIdleCallback) window.requestIdleCallback(() => done(), { timeout: 500 });
    else setTimeout(done, 50); // 舊 iPhone 沒有 requestIdleCallback
  };
  check();
});
const chunk = <T,>(list: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const loadUntil = () => performance.now() + LOAD_MAX_MS;
/** ms 內沒有 moved 就回 "late"；有 moved 也不會超過 until（performance.now） */
function after(ms: number, until = Infinity) {
  let t: ReturnType<typeof setTimeout>, moved = () => {};
  const p = new Promise<"late">((r) => { moved = () => { clearTimeout(t); t = setTimeout(() => r("late"), Math.min(ms, until - performance.now())); }; moved(); });
  return { p, moved, stop: () => clearTimeout(t) };
}
/** 載一批，BATCH_MAX_MS 沒有進展、或到了 until 就中斷請求、當成失敗 */
async function loadBatch(load: (w: Watch) => Promise<unknown>, until = loadUntil()) {
  const c = new AbortController(), cap = after(BATCH_MAX_MS, until);
  try {
    if (await Promise.race([load({ signal: c.signal, moved: cap.moved }), cap.p]) === "late") throw new Error("素材逾時");
  } finally { cap.stop(); c.abort(); }
}
let crossed = false; // 這次開著網頁進過十三支
let soundsRun: Promise<void> | null = null; // 音效正在載（同時只有一次）
/** 載還沒有的音效；載不到不擋，動畫照播 */
function runSounds(load: () => Promise<unknown>): Promise<void> {
  soundsRun ??= load().then(() => {}, () => {}).finally(() => { soundsRun = null; });
  return soundsRun;
}
/** 動畫能播了、但音效之前卡住沒載到的：再進牌桌、再播互動時補載 */
function retrySounds() { if (crossed && !soundsRun && SOUNDS.some((n) => !BUF[n])) void runSounds(() => loadBatch((w) => loadSounds(SOUNDS, w))); }
/** 音效最多再等 SOUNDS_WAIT_MS，剩下的在背景繼續載 */
async function waitSounds(run: Promise<unknown>, until: number) {
  const cap = after(SOUNDS_WAIT_MS, until);
  await Promise.race([run, cap.p]);
  cap.stop();
}
/** 圖和動畫都好了沒（不管音效） */
const hasArt = () => !!clapAnim && (Object.keys(IMG) as ImgKey[]).every((k) => MASTER[k]);
/** 還沒有的一次全載，有上限 */
async function loadAll(until: number) {
  const run = runSounds(() => loadBatch((w) => loadSounds(SOUNDS, w), until));
  await loadBatch((w) => Promise.all([...(Object.keys(IMG) as ImgKey[]).map((k) => loadImg(k, w)), loadClap(w)]), until);
  await waitSounds(run, until);
}
let gentle: Promise<boolean> | null = null;
export function preloadFxGently(before: Promise<unknown>): Promise<boolean> {
  crossed = true;
  if (ready) { retrySounds(); return Promise.resolve(true); }
  if (gentle) return gentle;
  const theirs = readyPromise; // 麻將那次還沒載完就進了十三支：先等它，太久沒進展就自己載
  const mine: Promise<boolean> = (async () => {
    let rush = false, until = loadUntil();
    const rushed = new Promise<void>((r) => { hurryGentle = () => { rush = true; r(whenScreenImagesLoaded()); }; });
    const unwatch = watchFinger();
    try {
      if (theirs) {
        const cap = after(BEFORE_MAX_MS, until);
        const art = new Promise<void>((r) => { onLoaded = () => { cap.moved(); if (hasArt()) r(); }; onLoaded(); });
        const end = Promise.race([theirs, cap.p]).finally(() => { onLoaded = null; cap.stop(); });
        if (await Promise.race([end, art.then(() => waitSounds(end, until))]) === true) return true;
        if (hasArt()) { // 只差音效：動畫先播，音效讓麻將那次在背景繼續載
          void runSounds(() => end);
          ready = true;
          return true;
        }
      }
      if (!beforeGaveUp) {
        const cap = after(BEFORE_MAX_MS, until);
        beforeGaveUp = await Promise.race([before.catch(() => {}), rushed, cap.p]) === "late";
        cap.stop();
      }
      const batches: ((w: Watch) => Promise<unknown>)[] = [
        ...chunk(Object.keys(IMG) as ImgKey[], GENTLE_IMGS).map((ks) => (w: Watch) => Promise.all(ks.map((k) => loadImg(k, w)))),
        loadClap,
      ];
      while (batches.length) {
        if (!rush) await Promise.race([calm(), rushed]);
        if (rush) break;
        await loadBatch(batches.shift()!, until);
        if (!rush) until = loadUntil(); // 整批載完才重新算；切進麻將後不再延長
      }
      if (rush) await loadAll(until);
      else await waitSounds(runSounds(async () => {
        for (const ns of chunk(SOUNDS, GENTLE_SOUNDS)) {
          if (!rush) await Promise.race([calm(), rushed]);
          await loadBatch((w) => loadSounds(ns, w)); // 有一批卡住就先停，之後由 retrySounds 補
        }
      }), until);
      ready = true;
      return true;
    } catch (e) {
      console.warn("[fx] 素材載入失敗", e);
      // 已經在麻將等著用了：再載一次（同一個總上限，時間用完就不載了）
      if (rush && performance.now() < until && await loadAll(until).then(() => true, () => false)) ready = true;
      if (!ready) gentle = readyPromise = null; // 下次再試
      return ready;
    } finally {
      unwatch();
      hurryGentle = null;
    }
  })();
  gentle = readyPromise = mine;
  return mine;
}

/** 手機要在使用者點擊時解鎖音效（iPhone 上暫停或被打斷 interrupted 時都要叫醒） */
export function unlockAudio() {
  if (AC && AC.state !== "running") void AC.resume().catch(() => {});
}
/** 目前音訊的狀態（running／suspended／interrupted；還沒建立是 none），預覽站的紀錄用 */
export const fxAudioState = () => AC?.state ?? "none";

// ---------------- 一次播放（Run）：所有動畫、計時器都登記在這裡 ----------------
class Run {
  p: Promise<unknown>[] = [];
  aborted = false;
  /** 這一則借走的池子圖片、加在名牌上的發光／抖動：收尾時只還自己的、只拿掉自己的 */
  imgs: [ImgKey, HTMLImageElement][] = [];
  marks: [Element, string][] = [];
  /** 這一則排進音訊時鐘的聲音（拍手會先排好之後才響的聲音）：中止時只停自己的，還沒到點的就不會響 */
  srcs: AudioScheduledSourceNode[] = [];
  // 計時器 → 時間到要做的事。中止時一樣要做（讓等它的 Promise 結束），不然 pump 會一直等下去
  private timers = new Map<ReturnType<typeof setTimeout>, () => void>();
  stats = { anims: 0, done: 0, imgs: 0, notReady: 0, sounds: 0 };
  /** layer：這一則自己的子圖層（掛在特效層底下）；同時播的幾則各有各的，收尾時只拿掉自己的 */
  constructor(public layer: HTMLElement, public muted: boolean) {}
  track<T>(p: Promise<T>): Promise<T> { this.p.push(p); return p; }
  timer(ms: number, done: () => void) {
    const t = setTimeout(() => { this.timers.delete(t); done(); }, ms);
    this.timers.set(t, done);
  }
  wait(ms: number) { return this.track(new Promise<void>((r) => this.timer(ms, r))); }
  later(ms: number, fn: () => void) {
    return this.track(new Promise<void>((r) => this.timer(ms, () => { try { if (!this.aborted) fn(); } finally { r(); } })));
  }
  /** 收尾：取消自己子圖層裡的動畫、拿掉子圖層、圖片還回池子、拿掉自己加的發光和抖動。不碰別則的東西 */
  cleanup() {
    this.layer.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    this.layer.remove();
    for (const [k, i] of this.imgs) {
      i.getAnimations().forEach((a) => a.cancel());
      i.remove();
      if (!POOL[k]!.includes(i)) POOL[k]!.push(i);
    }
    this.imgs = [];
    this.marks.forEach(([el, cls]) => el.classList.remove(cls));
    this.marks = [];
  }
  /** 中止：還沒到時間的計時器全部取消，但馬上收尾（later 的 fn 因為已中止不會執行），等它們的 Promise 都會結束；
   *  這一則排好的聲音也停掉（還沒到點的不會響） */
  stop() {
    this.aborted = true;
    this.srcs.forEach((s) => { try { s.stop(); } catch { /* 已經停了 */ } });
    this.srcs = [];
    const pending = [...this.timers.entries()];
    this.timers.clear();
    pending.forEach(([t, done]) => { clearTimeout(t); done(); });
  }
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// ---------------- 跟著螢幕調整大小 ----------------
// 規格的 px 是照手機 844×390 調的：以 844×390 為 1 倍，依畫面寬、高比例較小的那個縮放，限制在 0.75～1.6 倍
// （小手機不擠、大螢幕不誇張）。每次播放開始時重算，所以轉螢幕、改視窗大小後，下一次播放就用新的大小。
// 皇冠水花、裂紋、暗角本來就照螢幕算，不再乘。
export const FX_SCALE_MIN = 0.75, FX_SCALE_MAX = 1.6;
export function fxScale(w = innerWidth, h = innerHeight) {
  return Math.min(FX_SCALE_MAX, Math.max(FX_SCALE_MIN, Math.min(w / 844, h / 390)));
}
let SC = 1;
const z = (n: number) => n * SC;
const T = (x: number, y: number, s = 1, r = 0, w = 0, h = 0) => `translate(${x - w / 2}px,${y - h / 2}px) rotate(${r}deg) scale(${s})`;
type Pt = { x: number; y: number; el?: HTMLElement | null };

function plate(seat: number): Pt {
  const el = document.querySelector<HTMLElement>(`[data-fx-seat="${seat}"]`);
  const r = el?.getBoundingClientRect();
  if (!r) return { x: innerWidth / 2, y: innerHeight / 2, el: null };
  // 桌機左右家的名牌貼著螢幕邊：特效落點往內收，愛心、水花才不會被切掉一半；名牌本身照樣發光、抖動。
  // 手機橫向（高度 ≤ 500）照原型，不收（844×390 維持和定案一樣）
  const m = innerHeight > 500 ? z(48) : 0;
  const clamp = (v: number, max: number) => Math.min(max - m, Math.max(m, v));
  return { x: clamp(r.left + r.width / 2, innerWidth), y: clamp(r.top + r.height / 2, innerHeight), el };
}

function mk(run: Run, k: ImgKey, w: number, h?: number): HTMLImageElement {
  let i = POOL[k]?.pop();
  if (!i) { i = new Image(); i.src = URL_OF[k] ?? BASE + IMG[k]; } // 池子用完才臨時建（正常不會發生，會被記成 notReady）
  i.style.cssText = "";
  i.style.width = w + "px";
  if (h) i.style.height = h + "px";
  i.style.opacity = "0";
  i.dataset.k = k; // 哪一張素材（量大小、除錯用）
  run.layer.appendChild(i);
  if (MASTER[k]?.includes(i)) run.imgs.push([k, i]);
  // 池子裡的圖會重複使用：上一次留在圖上的動畫（已播完、停在最後一格）要先取消。
  // 圖離開畫面時瀏覽器列不出它的動畫，所以要放回畫面後才清得到
  i.getAnimations().forEach((a) => a.cancel());
  run.stats.imgs++;
  if (!(i.complete && i.naturalWidth > 0)) run.stats.notReady++;
  return i;
}

function tinted(run: Run, k: ImgKey, w: number, color: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = "tint";
  d.dataset.k = k;
  const url = URL_OF[k] ?? BASE + IMG[k];
  d.style.cssText = `width:${w}px;height:${w}px;background:${color};-webkit-mask-image:url(${url});mask-image:url(${url});opacity:0`;
  run.layer.appendChild(d);
  return d;
}

function anim(run: Run, el: HTMLElement, frames: Keyframe[], opt: KeyframeAnimationOptions) {
  const a = el.animate(frames, { fill: "forwards", ...opt });
  run.stats.anims++;
  return run.track(a.finished.then(() => { el.remove(); run.stats.done++; }, () => el.remove()));
}

function flyPath(run: Run, el: HTMLElement, a: Pt, b: Pt, o: { dur?: number; bend?: number; spin?: number; s0?: number; s1?: number; ease?: string; w: number; h: number }) {
  const { dur = 420, bend = 60, spin = 0, s0 = 0.7, s1 = 1, ease = "cubic-bezier(.35,.05,.55,1)", w, h } = o;
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, bd = z(bend);
  const c = { x: (a.x + b.x) / 2 + nx * bd, y: (a.y + b.y) / 2 + ny * bd - Math.abs(bd) * 0.4 };
  const fr: Keyframe[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, u = 1 - t;
    fr.push({ transform: T(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, s0 + (s1 - s0) * t, spin * t, w, h), opacity: 1 });
  }
  run.stats.anims++;
  return run.track(el.animate(fr, { duration: dur, easing: ease, fill: "forwards" }).finished.then(() => { run.stats.done++; }, () => {}));
}

function burst(run: Run, k: ImgKey, p: Pt, px: number, color: string, dur = 380) {
  const size = z(px);
  const d = tinted(run, k, size, color);
  return anim(run, d, [
    { transform: T(p.x, p.y, 0.2, 0, size, size), opacity: 1 },
    { transform: T(p.x, p.y, 1.15, 40, size, size), opacity: 0.9, offset: 0.5 },
    { transform: T(p.x, p.y, 1.35, 60, size, size), opacity: 0 },
  ], { duration: dur, easing: "ease-out" });
}

function glow(run: Run, el: HTMLElement | null | undefined, cls: string, ms: number) {
  if (!el) return;
  el.classList.add(cls);
  run.marks.push([el, cls]);
  run.later(ms, () => el.classList.remove(cls));
}
function shake(run: Run, el: Element | null | undefined, cls = "mjfx-shk") {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  run.marks.push([el, cls]);
  run.later(400, () => el.classList.remove(cls));
}
function vignette(run: Run, color: string, dur = 1200) {
  const d = document.createElement("div");
  d.className = "p";
  d.dataset.k = "vignette";
  d.style.cssText = `width:100vw;height:100vh;background:radial-gradient(ellipse at center,transparent 45%,${color} 100%);opacity:0`;
  run.layer.appendChild(d);
  return anim(run, d, [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: dur });
}
function snd(run: Run, n: SoundKey, rate = 1, vol = 0.8, delay = 0) {
  if (run.muted || run.aborted || !AC || !BUF[n] || masterGain === 0) return; // 互動音效靜音：不開始播（動畫照播）
  try {
    const s = AC.createBufferSource(), g = AC.createGain();
    s.buffer = BUF[n]!;
    s.playbackRate.value = rate;
    g.gain.value = vol / Math.sqrt(Math.max(1, playing())); // 同時播 n 則：每則音量 ÷ √n，再經過壓縮器
    s.connect(g).connect(MIX ?? AC.destination);
    s.start(AC.currentTime + delay / 1000);
    run.srcs.push(s);
    run.stats.sounds++;
  } catch { /* 安靜 */ }
}

// ---------------- 6 種特效（尺寸、秒數、音效照定案規格） ----------------
type Ctx = { run: Run; A: Pt; B: Pt; view: FxView };

/** 愛心的節奏（老闆 2026-12-07：叮聲要對上愛心到達）：每顆飛一樣久、照固定間隔發射，所以照順序、等間隔到達；
 *  第 i 顆在 LOVE_FLY + i × LOVE_GAP 到達、響一聲 pluck（音高照順序往上爬），最後一顆之後 LOVE_CHIME 再接 chime。
 *  發射聲只給第一顆到達前就發射的幾顆，前段發射聲和後段到達聲不疊在一起 */
export const LOVE_N = 9, LOVE_FLY = 500, LOVE_GAP = 80, LOVE_CHIME = 80;
export const lovePluckAt = (i: number) => LOVE_FLY + i * LOVE_GAP;
export const lovePluckRate = (i: number) => 1 + i * 0.07;

async function stream(c: Ctx) {
  const { run, A, B } = c;
  if (c.view === "victim") vignette(run, "rgba(255,80,150,.38)", 1700);
  const n = LOVE_N, baseW = z(46);
  const hits: Promise<unknown>[] = [];
  const t0 = performance.now(); // 發射、叮聲都從這裡算絕對時間，計時器誤差不會一顆一顆累積
  for (let i = 0; i < n; i++) {
    if (i > 0) await run.wait(Math.max(0, t0 + i * LOVE_GAP - performance.now()));
    if (run.aborted) return;
    const w = baseW * rand(0.85, 1.15), h = w * 0.88;
    const el = mk(run, "heart", w, h);
    el.style.opacity = "1";
    const a = { x: A.x + rand(-8, 8), y: A.y + rand(-6, 6) }, b = { x: B.x + rand(-14, 14), y: B.y + rand(-10, 10) };
    if (i * LOVE_GAP < LOVE_FLY - LOVE_GAP / 2) snd(run, "heart-tick", 1.4 + i * 0.05, 0.18);
    // 到達那一聲排在音訊時鐘上（同拍手）：不受計時器、動畫結束事件的延遲影響，間隔一樣、順序不會顛倒
    snd(run, i % 2 ? "heart-pluck2" : "heart-pluck1", lovePluckRate(i), 0.55, Math.max(0, t0 + lovePluckAt(i) - performance.now()));
    hits.push(flyPath(run, el, a, b, { dur: LOVE_FLY, bend: rand(-90, 90), spin: rand(-25, 25), s0: 0.45, s1: 1.05, w, h, ease: "cubic-bezier(.3,.1,.4,1)" }).then(() => {
      if (run.aborted) return;
      burst(run, "star6", b, 46, "radial-gradient(circle,#fff,#ff8fb8 55%,#ff3d7f)");
      anim(run, el, [{ transform: T(b.x, b.y, 1.05, 0, w, h), opacity: 1 }, { transform: T(b.x, b.y - 18, 1.5, 0, w, h), opacity: 0 }], { duration: 320, easing: "ease-out" });
      if (i === 0) glow(run, B.el, "mjfx-glow-love", 1500);
    }));
  }
  await Promise.all(hits);
  if (run.aborted) return;
  snd(run, "heart-chime", 1, 0.6, Math.max(0, t0 + lovePluckAt(n - 1) + LOVE_CHIME - performance.now()));
  const bw = z(96), bh = z(84), big = mk(run, "heart", bw);
  anim(run, big, [
    { transform: T(B.x, B.y - z(4), 0.2, 0, bw, bh), opacity: 0 }, { transform: T(B.x, B.y - z(8), 1.35, 0, bw, bh), opacity: 1, offset: 0.3 },
    { transform: T(B.x, B.y - z(10), 1.1, 0, bw, bh), opacity: 1, offset: 0.55 }, { transform: T(B.x, B.y - z(30), 1.25, 0, bw, bh), opacity: 0 },
  ], { duration: 900, easing: "ease-out" });
  burst(run, "light1", B, 140, "radial-gradient(circle,rgba(255,220,235,.9),rgba(255,90,150,.4) 60%,transparent)", 700);
}

// ===================== 預覽對照用：砸錢「目前版」（5bf3337 原樣，老闆 2026-12-07 要並排比） =====================
// 只有預覽頁 /mahjong/preview/fx 會呼叫 setPreviewCashV1(true)，正式遊戲一律播下面的新版 cash()。
// 定案後一刀刪：刪掉這兩條 ===== 線中間整段，和 play() 裡的 cashV1On 判斷、預覽頁的版本切換
let cashV1On = false;
/** 預覽頁專用：砸錢改播目前版（5bf3337）的動作 */
export function setPreviewCashV1(on: boolean) { cashV1On = on; }
// 鈔票 7 張（平的、捲的輪流）和金幣 3 枚混著、轉著飛過去；鈔票打到名牌散開飄落，金幣彈開「叮」；
// 最後金幣迸出「碰」，鈔票堆在名牌下方留約 1.5 秒再淡出。被丟的人多一圈名牌金光（加上金色暗角）。
// 整段約 3.1 秒：動畫慢 1.2 倍（約 3.8 秒）也在播放的 4 秒保險內
/** CASH_V1_PILE_MS：鈔票堆出現（200ms）後停多久才淡出 */
export const CASH_V1_GAP = 110, CASH_V1_PILE_MS = 1300;
async function cashV1(c: Ctx) {
  const { run, A, B } = c;
  const me = c.view === "victim";
  if (me) vignette(run, "rgba(255,200,60,.32)", 1700);
  const hits: Promise<unknown>[] = [];
  let bills = 0;
  for (let i = 0; i < CASH_SEQ.length; i++) {
    if (i > 0) await run.wait(CASH_V1_GAP); // 間隔 110ms（老闆 2026-10-20：整段加長）
    if (run.aborted) return;
    const coin = CASH_SEQ[i] === "c";
    const k: ImgKey = coin ? "coin" : bills++ % 2 ? "billCurl" : "billFlat";
    const w = coin ? z(30) * rand(0.9, 1.1) : z(62) * rand(0.85, 1.15), h = w * arOf(k, coin ? 256 / 235 : 216 / 440);
    const el = mk(run, k, w, h);
    el.style.opacity = "1";
    const a = { x: A.x + rand(-8, 8), y: A.y + rand(-6, 6) }, b = { x: B.x + rand(-14, 14), y: B.y + rand(-10, 10) };
    if (!coin) snd(run, "bill-swish", rand(1.1, 1.4), 0.25);
    hits.push(flyPath(run, el, a, b, { dur: rand(300, 340), bend: rand(-40, 40), spin: rand(-540, 540), s0: 0.6, s1: 1, w, h, ease: "cubic-bezier(.5,0,.7,1)" }).then(() => {
      if (run.aborted) return;
      const vx = z(rand(-70, 70)), r0 = rand(-30, 30);
      if (coin) {
        // 金幣：「叮」一聲彈開、轉著掉下去
        snd(run, (["coin-1", "coin-2", "coin-3"] as const)[(i / 3) | 0], rand(0.95, 1.3), 0.6);
        burst(run, "spark5", b, 42, "radial-gradient(circle,#fff,#ffe27a 50%,#e0a100)", 300);
        anim(run, el, [
          { transform: T(b.x, b.y, 1, r0, w, h), opacity: 1, easing: "cubic-bezier(.2,.7,.4,1)" },
          { transform: T(b.x + vx * 0.6, b.y - z(rand(30, 46)), 1, r0 + 240, w, h), opacity: 1, offset: 0.35, easing: "cubic-bezier(.5,0,.9,.6)" },
          { transform: T(b.x + vx * 1.2, b.y + z(rand(50, 80)), 0.9, r0 + 600, w, h), opacity: 0 },
        ], { duration: 620 });
      } else {
        // 鈔票：散開、左右飄著落下
        const sway = z(rand(10, 18)) * (Math.random() < 0.5 ? -1 : 1);
        anim(run, el, [
          { transform: T(b.x, b.y, 1, r0, w, h), opacity: 1, easing: "ease-out" },
          { transform: T(b.x + vx * 0.4, b.y - z(rand(12, 24)), 0.95, r0 + rand(-60, 60), w, h), opacity: 1, offset: 0.2 },
          { transform: T(b.x + vx * 0.7 + sway, b.y + z(rand(20, 30)), 0.9, r0 + rand(-120, 120), w, h), opacity: 1, offset: 0.55 },
          { transform: T(b.x + vx - sway, b.y + z(rand(55, 75)), 0.85, r0 + rand(-180, 180), w, h), opacity: 0 },
        ], { duration: 950, easing: "linear" });
      }
      if (i === 0) {
        glow(run, B.el, "mjfx-glow-cash", 1500);
        if (me) cashRing(run, B);
      }
      if (i % 3 === 0) shake(run, B.el, "mjfx-shk-s");
    }));
  }
  await hits[hits.length - 1];
  if (run.aborted) return;
  // 金幣迸出「碰」
  snd(run, "thud", 1, 0.8);
  const bw = z(110), bh = bw * arOf("coinBurst", 430 / 512), bu = mk(run, "coinBurst", bw, bh);
  anim(run, bu, [
    { transform: T(B.x, B.y - z(6), 0.3, 0, bw, bh), opacity: 0, easing: "cubic-bezier(.2,.9,.3,1.2)" },
    { transform: T(B.x, B.y - z(14), 1.15, 0, bw, bh), opacity: 1, offset: 0.25 },
    { transform: T(B.x, B.y - z(20), 1, 0, bw, bh), opacity: 1, offset: 0.6 },
    { transform: T(B.x, B.y - z(34), 1.05, 0, bw, bh), opacity: 0 },
  ], { duration: 900, easing: "ease-out" });
  burst(run, "star7", B, 150, "radial-gradient(circle,#fff,#ffd34d 45%,rgba(224,161,0,.2))", 600);
  // 鈔票堆：名牌下方，出現到開始淡出約 1.5 秒
  const r = B.el?.getBoundingClientRect(), pw = z(120), ph = pw * arOf("cashPile", 203 / 640);
  const py = Math.min(innerHeight - ph * 0.5, B.y + (r && r.height ? r.height / 2 : z(14)) + ph * 0.3);
  const pile = mk(run, "cashPile", pw, ph), total = 200 + CASH_V1_PILE_MS + 300;
  anim(run, pile, [
    { transform: T(B.x, py - z(10), 0.6, 0, pw, ph), opacity: 0, easing: "cubic-bezier(.2,.9,.3,1.2)" },
    { transform: T(B.x, py, 1, 0, pw, ph), opacity: 1, offset: 200 / total },
    { transform: T(B.x, py, 1, 0, pw, ph), opacity: 1, offset: (200 + CASH_V1_PILE_MS) / total },
    { transform: T(B.x, py + z(4), 1, 0, pw, ph), opacity: 0 },
  ], { duration: total });
}
// ===================== 預覽對照用：砸錢「目前版」到這裡為止 =====================

// ---------------- 砸錢（老闆 2026-12-07 新素材；12-07 第二版重做動作曲線：原本「很生硬的跳動感」） ----------------
// 每個物件的位置、角度都照物理逐格算（重力拋物線、空氣阻力、彈跳），每格約 1/30 秒、等速播放，不是幾個點之間補間：
// ・鈔票：重力拋物線飛過去、邊飛邊翻面（3D 翻轉），打中名牌後減速，像紙一樣左右飄著落下，慢慢淡出
// ・金幣：飛得快、弧度小、邊飛邊旋轉，打中名牌「叮」彈起再落下、彈一兩下
// ・金幣迸出「碰」時名牌微震；鈔票堆在第一張鈔票落下後由下往上堆起來、微彈，最後慢慢淡出
// 發射間隔、飛行時間、弧度、轉速、飄落都各自隨機。整段 CASH_END（3 秒）內播完：動畫慢 1.2 倍也在播放的 4 秒保險內
/** 飛出去的順序：b＝鈔票、c＝金幣 */
export const CASH_SEQ = "bbcbbcbbcb";
/** CASH_SPAN：第一個到最後一個發射的總間隔（中間的間隔隨機）；CASH_END：整段結束（鈔票堆淡出完）；CASH_PILE_FADE：鈔票堆淡出多久 */
export const CASH_SPAN = 820, CASH_END = 3000, CASH_PILE_FADE = 550;
/** 每格多長：照這個間隔取樣成關鍵格、等速播放 */
const FRAME_MS = 33;
/** 照時間函式逐格取樣成關鍵格（t 是毫秒） */
function sampled(dur: number, at: (t: number) => Keyframe): Keyframe[] {
  const n = Math.max(2, Math.ceil(dur / FRAME_MS));
  return Array.from({ length: n + 1 }, (_, i) => ({ ...at((i / n) * dur), offset: i / n }));
}
/** 平滑的 0→1（淡入淡出用，沒有突然開始、突然停住） */
const smooth = (t: number) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
/** 有 3D 翻轉的位置：rx 繞橫軸翻（鈔票翻面）、ry 繞直軸轉（金幣旋轉） */
const T3 = (x: number, y: number, s: number, r: number, rx: number, ry: number, w: number, h: number) =>
  `translate(${x - w / 2}px,${y - h / 2}px) perspective(${Math.round(w * 6)}px) rotate(${r}deg) rotateX(${rx}deg) rotateY(${ry}deg) scale(${s})`;
/** 從 a 到 b、花 fly 毫秒、比直線高 arc 的重力拋物線：回傳某一刻的位置和到達時的速度（px/ms） */
function arcPath(a: Pt, b: Pt, fly: number, arc: number) {
  const g = (8 * arc) / (fly * fly), vx = (b.x - a.x) / fly, vy = (b.y - a.y) / fly - (g * fly) / 2;
  return { at: (t: number) => ({ x: a.x + vx * t, y: a.y + vy * t + 0.5 * g * t * t }), vx, vy: vy + g * fly };
}
/** 角度收到 -180～180（落下時從飛行的翻轉角度接續，不會轉一大圈） */
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** 一張鈔票：飛過去＋飄落是同一段動畫（打中那一刻不換動畫，不會頓一下）；回傳打中的時間 */
function cashBill(run: Run, k: ImgKey, a: Pt, b: Pt, w: number, h: number) {
  const fly = rand(360, 440), fall = rand(1100, 1500), path = arcPath(a, b, fly, z(rand(40, 70)));
  const r0 = rand(-30, 30), spin = rand(0.2, 0.45) * (Math.random() < 0.5 ? -1 : 1), flip = rand(0.6, 1.1) * (Math.random() < 0.5 ? -1 : 1);
  const rHit = r0 + spin * fly, rxHit = wrap(flip * fly);
  // 打中後：水平速度大多被吃掉、往上彈一點，接著空氣阻力讓它慢慢落（接近終端速度），一邊左右飄、一邊搖
  const vx0 = path.vx * 0.12 + z(rand(-0.05, 0.05)), vy0 = -z(rand(0.06, 0.1)), vt = z(rand(0.06, 0.085));
  const swA = z(rand(10, 20)), swP = rand(650, 950), swF = rand(0, Math.PI * 2), flP = rand(420, 600), rotA = rand(15, 30);
  const el = mk(run, k, w, h);
  anim(run, el, sampled(fly + fall, (t) => {
    if (t <= fly) {
      const p = path.at(t);
      return { transform: T3(p.x, p.y, 0.6 + 0.4 * (t / fly), r0 + spin * t, flip * t, 0, w, h), opacity: smooth(t / 120) };
    }
    const u = t - fly, e = 1 - Math.exp(-u / 220), ph = (2 * Math.PI * u) / swP + swF;
    const x = b.x + vx0 * 350 * (1 - Math.exp(-u / 350)) + swA * (Math.sin(ph) - Math.sin(swF));
    const y = b.y + vt * u + (vy0 - vt) * 200 * (1 - Math.exp(-u / 200));
    const rx = rxHit * (1 - e) + 35 * Math.sin((2 * Math.PI * u) / flP) * e;
    return { transform: T3(x, y, 1 - 0.12 * (u / fall), rHit + rotA * Math.cos(ph) * e, rx, 0, w, h), opacity: 1 - smooth((u / fall - 0.6) / 0.4) };
  }), { duration: fly + fall, easing: "linear" });
  return fly;
}

/** 一枚金幣：快、弧度小、邊飛邊旋轉；打中後彈起、落到名牌下方再彈一兩下；回傳打中的時間 */
function cashCoin(run: Run, a: Pt, b: Pt, w: number, h: number) {
  const fly = rand(250, 310), after = rand(850, 1050), path = arcPath(a, b, fly, z(rand(10, 22)));
  const ry0 = rand(0, 360), spinY = rand(1.0, 1.6), r0 = rand(-20, 20);
  // 打中後的彈跳：模擬重力和地面（名牌下方），每次彈起剩 4 成速度
  const g = z(0.0016), floor = b.y + z(rand(40, 58)), dt = 4, pts: Pt[] = [];
  let x = b.x, y = b.y, vx = -path.vx * 0.04 + z(rand(-0.06, 0.06)), vy = -z(rand(0.32, 0.42)), hits = 0; // 往回彈一點、左右散開，不會飛遠
  for (let t = 0; t <= after + dt; t += dt) {
    pts.push({ x, y });
    vy += g * dt; x += vx * dt; y += vy * dt;
    if (y > floor && vy > 0) { y = floor; vy = hits++ < 2 ? -vy * 0.4 : 0; vx *= 0.5; }
    vx *= 0.998; // 空氣阻力
  }
  const el = mk(run, "coin", w, h);
  anim(run, el, sampled(fly + after, (t) => {
    if (t <= fly) {
      const p = path.at(t);
      return { transform: T3(p.x, p.y, 0.7 + 0.3 * (t / fly), r0, 0, ry0 + spinY * t, w, h), opacity: smooth(t / 100) };
    }
    const u = t - fly, p = pts[Math.min(pts.length - 1, Math.round(u / dt))];
    return { transform: T3(p.x, p.y, 1, r0 + u * 0.05, 0, ry0 + spinY * fly + spinY * 0.6 * u, w, h), opacity: 1 - smooth((u / after - 0.7) / 0.3) };
  }), { duration: fly + after, easing: "linear" });
  return fly;
}

async function cash(c: Ctx) {
  const { run, A, B } = c;
  const me = c.view === "victim";
  if (me) vignette(run, "rgba(255,200,60,.32)", 1700);
  // 時間都照這一則自己的時間軸算（計時器的相對等待，和其他特效一樣），不用畫面時鐘：砸錢不需要對拍子
  // 發射時間：間隔隨機（0.6～1.4 倍），總長固定 CASH_SPAN
  const gaps = Array.from({ length: CASH_SEQ.length - 1 }, () => rand(0.6, 1.4)), sum = gaps.reduce((x, y) => x + y, 0);
  let acc = 0;
  const launch = [0, ...gaps.map((g) => (acc += (g / sum) * CASH_SPAN))];
  let bills = 0, lastHit = 0;
  for (let i = 0; i < CASH_SEQ.length; i++) {
    if (i > 0) await run.wait(launch[i] - launch[i - 1]);
    if (run.aborted) return;
    const coin = CASH_SEQ[i] === "c";
    const k: ImgKey = coin ? "coin" : bills++ % 2 ? "billCurl" : "billFlat";
    const w = coin ? z(30) * rand(0.9, 1.1) : z(62) * rand(0.85, 1.15), h = w * arOf(k, coin ? 256 / 235 : 216 / 440);
    const a = { x: A.x + rand(-8, 8), y: A.y + rand(-6, 6) }, b = { x: B.x + rand(-16, 16), y: B.y + rand(-10, 10) };
    const fly = coin ? cashCoin(run, a, b, w, h) : cashBill(run, k, a, b, w, h);
    lastHit = Math.max(lastHit, launch[i] + fly);
    if (coin) {
      // 「叮」排在音訊時鐘上、對準打中那一刻（中止時會被停掉）
      snd(run, (["coin-1", "coin-2", "coin-3"] as const)[(i / 3) | 0], rand(0.95, 1.3), 0.6, fly);
      run.later(fly, () => burst(run, "spark5", b, 42, "radial-gradient(circle,#fff,#ffe27a 50%,#e0a100)", 300));
    } else snd(run, "bill-swish", rand(1.1, 1.4), 0.25);
    if (i === 0) {
      run.later(fly, () => { glow(run, B.el, "mjfx-glow-cash", 1500); if (me) cashRing(run, B); });
      // 鈔票堆：第一張鈔票落下後由下往上堆起來
      run.later(fly + 250, () => cashPile(run, B, CASH_END - fly - 250));
    }
  }
  await run.wait(lastHit + 60 - launch[launch.length - 1]);
  if (run.aborted) return;
  // 金幣迸出「碰」、名牌微震
  snd(run, "thud", 1, 0.8);
  shake(run, B.el, "mjfx-shk-s");
  const bw = z(110), bh = bw * arOf("coinBurst", 430 / 512), bu = mk(run, "coinBurst", bw, bh), bd = 1000;
  anim(run, bu, sampled(bd, (t) => ({
    transform: T(B.x, B.y - z(10) - z(14) * (1 - Math.exp(-t / 250)), 1 - 0.6 * Math.exp(-t / 90) * Math.cos((2 * Math.PI * t) / 260), 0, bw, bh),
    opacity: smooth(t / 80) * (1 - smooth((t / bd - 0.55) / 0.45)),
  })), { duration: bd, easing: "linear" });
  burst(run, "star7", B, 150, "radial-gradient(circle,#fff,#ffd34d 45%,rgba(224,161,0,.2))", 600);
}

/** 鈔票堆：名牌下方由下往上長出來（600ms）、落定微彈，停住，最後 CASH_PILE_FADE 慢慢淡出、往下沉一點 */
function cashPile(run: Run, B: Pt, total: number) {
  const r = B.el?.getBoundingClientRect(), pw = z(120), ph = pw * arOf("cashPile", 203 / 640);
  const py = Math.min(innerHeight - ph * 0.5, B.y + (r && r.height ? r.height / 2 : z(14)) + ph * 0.3);
  const grow = 600, d = Math.max(grow + CASH_PILE_FADE, total);
  const pile = mk(run, "cashPile", pw, ph);
  anim(run, pile, sampled(d, (t) => {
    const g = Math.min(1, t / grow), up = 1 - (1 - g) ** 3, v = Math.max(0, t - grow * 0.7);
    const sy = t < grow * 0.7 ? 0.9 + 0.1 * up : 1 + 0.05 * Math.exp(-v / 120) * Math.sin((2 * Math.PI * v) / 240);
    const f = smooth((t - (d - CASH_PILE_FADE)) / CASH_PILE_FADE);
    return {
      transform: `translate(${B.x - pw / 2}px,${py - ph / 2 + z(4) * (1 - up) + z(4) * f}px) scale(${2 - sy},${sy})`,
      clipPath: `inset(${((1 - up) * 100).toFixed(1)}% 0 0 0)`, opacity: 1 - f,
    };
  }), { duration: d, easing: "linear" });
}

/** 被丟的人：名牌外面一圈金光往外擴散兩次 */
function cashRing(run: Run, B: Pt) {
  const r = B.el?.getBoundingClientRect(), s = Math.max(r?.width ?? 0, r?.height ?? 0, z(60)) + z(24);
  for (let n = 0; n < 2; n++) {
    const d = document.createElement("div");
    d.className = "p";
    d.dataset.k = "cashRing";
    d.style.cssText = `width:${s}px;height:${s}px;border-radius:50%;border:${z(3)}px solid #ffd34d;box-shadow:0 0 ${z(18)}px #ffc93c,inset 0 0 ${z(12)}px rgba(255,201,60,.6);opacity:0`;
    run.layer.appendChild(d);
    anim(run, d, [
      { transform: T(B.x, B.y, 0.55, 0, s, s), opacity: 0 },
      { transform: T(B.x, B.y, 0.9, 0, s, s), opacity: 1, offset: 0.3 },
      { transform: T(B.x, B.y, 1.35, 0, s, s), opacity: 0 },
    ], { duration: 1000, delay: n * 450, easing: "ease-out" });
  }
}

// ---------------- 丟雞蛋（老闆 2026-12-07 新素材、新動畫） ----------------
// 蛋轉著飛過去 → 砸中「啪」出現蛋液 → 旁觀：蛋殼彈出落下、短流痕從蛋液下緣由上往下露出（約 1.2 秒）、蛋黃沿流痕往下滑一小段、愈滑愈慢；
// 被丟的人：蛋朝鏡頭飛來愈飛愈大、蛋液放大貼在螢幕中間、好幾條長流痕由上往下露出到螢幕底部（約 2 秒）、蛋黃跟著往下滑。最後全部淡出。
// 流痕的圖本身幾乎不透明，整張設 EGG_DRIP_OP（不用 screen 疊亮）。時間都從砸中那一刻算（毫秒）；加上飛行要在播放的保險 4 秒內播完（動畫慢 1.2 倍也要來得及，所以被丟的人整段約 3.2 秒）
export const EGG_DRIP_OP = 0.88, EGG_STREAKS = 3;
/** 旁觀／發送者：短流痕露出多久、整段多長；被丟的人：長流痕露出多久、整段多長；最後淡出多久 */
export const EGG_REVEAL = 1200, EGG_END = 2600, EGG_ME_REVEAL = 2000, EGG_ME_END = 2700, EGG_FADE = 500;
const SHELLS = ["shell1", "shell2", "shell3", "shell4", "shell5", "shell6"] as const;

/** 由上往下露出的圖（流痕、蛋黃）：上緣在 top；露出時可以一起往下滑 slide（ease-out＝愈滑愈慢）；露完停住，end 前 EGG_FADE 淡出 */
function eggDrip(run: Run, k: ImgKey, x: number, top: number, w: number, h: number, o: { delay: number; reveal: number; end: number; slide?: number; clip?: boolean }) {
  const el = mk(run, k, w, h);
  el.style.zIndex = "1"; // 壓在蛋液底下：上緣藏在蛋液裡
  const total = o.end - o.delay, r = Math.min(1, o.reveal / total), f = Math.max(r, (o.end - EGG_FADE - o.delay) / total);
  const at = (dy: number) => T(x, top + h / 2 + dy, 1, 0, w, h), s = o.slide ?? 0;
  const clip = (p: number) => (o.clip === false ? {} : { clipPath: `inset(0 0 ${p}% 0)` });
  return anim(run, el, [
    { transform: at(0), opacity: EGG_DRIP_OP, ...clip(100), easing: "cubic-bezier(.25,.6,.35,1)" },
    { transform: at(s), opacity: EGG_DRIP_OP, ...clip(0), offset: r },
    { transform: at(s), opacity: EGG_DRIP_OP, ...clip(0), offset: f },
    { transform: at(s), opacity: 0, ...clip(0) },
  ], { duration: total, delay: o.delay });
}

/** 蛋液「啪」一下貼上：放大彈一下、停住、end 前淡出 */
function eggSplat(run: Run, P: Pt, w: number, end: number) {
  const k: ImgKey = Math.random() < 0.5 ? "splatA" : "splatB", h = w * arOf(k, 590 / 768), r = rand(-12, 12);
  const el = mk(run, k, w, h);
  el.style.zIndex = "2";
  const f = (end - EGG_FADE) / end;
  anim(run, el, [
    { transform: T(P.x, P.y, 0.3, r, w, h), opacity: 1, easing: "cubic-bezier(.2,.9,.3,1.2)" },
    { transform: T(P.x, P.y, 1, r, w, h), opacity: 1, offset: 160 / end },
    { transform: T(P.x, P.y, 1, r, w, h), opacity: 1, offset: f },
    { transform: T(P.x, P.y + z(4), 1.02, r, w, h), opacity: 0 },
  ], { duration: end });
  return h;
}

/** 蛋殼 1～6 往四周彈出、往下掉 */
function eggShells(run: Run, P: Pt, px: number) {
  SHELLS.forEach((k, i) => {
    const w = z(px) * rand(0.8, 1.2), h = w * arOf(k, 1), side = i % 2 ? 1 : -1;
    const vx = side * z(rand(25, 75)), up = z(rand(18, 42)), fall = z(rand(55, 90)), spin = side * rand(200, 480);
    const el = mk(run, k, w, h);
    el.style.zIndex = "3";
    anim(run, el, [
      { transform: T(P.x, P.y, 0.6, 0, w, h), opacity: 1, easing: "cubic-bezier(.2,.7,.4,1)" },
      { transform: T(P.x + vx * 0.45, P.y - up, 1, spin * 0.35, w, h), opacity: 1, offset: 0.3, easing: "cubic-bezier(.5,0,.9,.6)" },
      { transform: T(P.x + vx * 0.85, P.y + fall * 0.7, 1, spin * 0.8, w, h), opacity: 1, offset: 0.8 },
      { transform: T(P.x + vx, P.y + fall, 1, spin, w, h), opacity: 0 },
    ], { duration: rand(750, 950) });
  });
}

async function egg(c: Ctx) {
  const { run, A, B } = c;
  const me = c.view === "victim";
  const P = me ? { x: innerWidth / 2, y: innerHeight * 0.42 } : { x: B.x, y: B.y };
  const ew = z(me ? 40 : 26), eh = ew * arOf("eggWhole", 360 / 277);
  // 被丟的人：蛋液放大貼在螢幕中間（寬不超過畫面 62%、手機直向 90%；高不超過 80%）
  const SW = me ? Math.min(innerWidth * (innerHeight > innerWidth ? 0.9 : 0.62), (innerHeight * 0.8) / (590 / 768)) : z(110);
  const e = mk(run, "eggWhole", ew, eh);
  e.style.opacity = "1";
  e.style.zIndex = "4";
  await flyPath(run, e, A, P, me
    ? { dur: 520, bend: -40, spin: 540, s0: 0.45, s1: (SW * 0.3) / ew, w: ew, h: eh, ease: "cubic-bezier(.55,0,.9,.6)" }
    : { dur: 480, bend: -60, spin: 540, s0: 0.8, s1: 1, w: ew, h: eh, ease: "cubic-bezier(.3,0,.75,.9)" });
  e.remove();
  if (run.aborted) return;
  snd(run, "egg-crack1", 1, me ? 1 : 0.9);
  if (me) {
    const SH = eggSplat(run, P, SW, EGG_ME_END);
    // 長流痕好幾條：上緣藏在蛋液下半，往下露出到螢幕底部（直向畫面很高：寬度不超過蛋液 4 成，往下拉長）
    const ar = arOf("dripLong", 1280 / 645), xs = [-0.2, 0.01, 0.21];
    let mid = { x: P.x, top: P.y, w: 0, h: 0 };
    for (let i = 0; i < EGG_STREAKS; i++) {
      const top = P.y + SH * rand(0.12, 0.24), h = (innerHeight - top) * rand(1.02, 1.12), w = Math.min(h / ar, SW * 0.4), x = P.x + SW * (xs[i] ?? 0) + rand(-8, 8);
      eggDrip(run, "dripLong", x, top, w, h, { delay: i * 100, reveal: EGG_ME_REVEAL, end: EGG_ME_END });
      if (i === 1) mid = { x, top, w, h };
    }
    // 蛋黃：從蛋液底下沿中間那條往下滑
    // 起點：蛋黃（圖的下端）剛好在蛋液下緣裡面，往下滑出來
    const yw = Math.min(mid.w * 0.6, SW * 0.22), yh = yw * arOf("yolk", 768 / 321);
    eggDrip(run, "yolk", mid.x, P.y + SH * 0.32 - yh, yw, yh, { delay: 150, reveal: EGG_ME_REVEAL, end: EGG_ME_END, slide: mid.h * 0.45, clip: false });
    return;
  }
  glow(run, B.el, "mjfx-glow-hit", 1500);
  shake(run, B.el, "mjfx-shk-s");
  const SH = eggSplat(run, P, SW, EGG_END);
  eggShells(run, P, 18);
  const dw = z(44), dh = dw * arOf("dripShort", 768 / 497), dx = P.x + rand(-0.1, 0.1) * SW;
  eggDrip(run, "dripShort", dx, P.y + SH * 0.2, dw, dh, { delay: 120, reveal: EGG_REVEAL, end: EGG_END });
  const yw = z(18), yh = yw * arOf("yolk", 768 / 321);
  eggDrip(run, "yolk", dx + rand(-6, 6), P.y + SH * 0.4 - yh, yw, yh, { delay: 250, reveal: EGG_REVEAL + 200, end: EGG_END, slide: z(30), clip: false });
}

async function water(c: Ctx) {
  const { run, A, B } = c;
  if (c.view === "victim") {
    const C = { x: innerWidth / 2, y: innerHeight * 0.48 };
    const kk = 0.36, M = { x: A.x + (C.x - A.x) * kk, y: A.y + (C.y - A.y) * kk - z(30) }, bw = z(120), bh = bw * BUCKET_AR, dir = C.x >= A.x ? 1 : -1;
    const bk = mk(run, "bucket", bw, bh);
    bk.style.opacity = "1";
    bk.style.filter = "drop-shadow(0 6px 8px rgba(0,0,0,.45))";
    run.stats.anims++;
    await run.track(bk.animate([{ transform: T(A.x, A.y, 0.3, 0, bw, bh) }, { transform: T(M.x, M.y, 1, -dir * 12, bw, bh) }], { duration: 280, easing: "ease-out", fill: "forwards" }).finished.then(() => { run.stats.done++; }, () => {}));
    if (run.aborted) return;
    snd(run, "splash2", 1, 0.85);
    anim(run, bk, [
      { transform: T(M.x, M.y, 1, -dir * 12, bw, bh), opacity: 1 }, { transform: T(M.x, M.y, 1, dir * 112, bw, bh), opacity: 1, offset: 0.3 },
      { transform: T(M.x - dir * z(12), M.y + z(8), 0.95, dir * 124, bw, bh), opacity: 0 },
    ], { duration: 900 });
    await run.wait(160);
    if (run.aborted) return;
    snd(run, "splash1", 0.9, 0.95);
    // 鋪滿畫面的寫實水花飛濺（中間的冰藍水花皇冠拿掉了，老闆 2026-10-21）
    const OW = Math.max(innerWidth, innerHeight / OVERLAY_AR) * 1.08, OH = OW * OVERLAY_AR;
    const ov = mk(run, "overlay", OW, OH);
    anim(run, ov, [
      { transform: T(C.x, C.y, 0.6, 0, OW, OH), opacity: 0 }, { transform: T(C.x, C.y, 1, 0, OW, OH), opacity: 0.9, offset: 0.16 },
      { transform: T(C.x, C.y + 20, 1.04, 0, OW, OH), opacity: 0.8, offset: 0.6 }, { transform: T(C.x, C.y + 50, 1.08, 0, OW, OH), opacity: 0 },
    ], { duration: 1700, easing: "cubic-bezier(.2,.6,.4,1)" });
    return;
  }
  // 發送者、旁觀者：W3 整桶砸過去（木桶 67px＝縮小 20%）
  // 木桶和砸中名牌的水花都縮小 50%（老闆 2026-10-21）
  const Tg = { x: B.x, y: B.y }, dir = Tg.x >= A.x ? 1 : -1, bw = z(67 * 0.5), bh = bw * BUCKET_AR;
  const bk = mk(run, "bucket", bw, bh);
  bk.style.opacity = "1";
  bk.style.filter = "drop-shadow(0 6px 8px rgba(0,0,0,.45))";
  await flyPath(run, bk, A, Tg, { dur: 480, bend: -70, spin: dir * 720, s0: 0.5, s1: 1, w: bw, h: bh, ease: "cubic-bezier(.3,0,.75,.9)" });
  if (run.aborted) return;
  snd(run, "thud", 0.8, 0.9);
  snd(run, "splash1", 1, 0.8);
  const S = z(200 * 0.5), SH = S * CROWN_AR;
  const sp = mk(run, "burst", S, SH);
  anim(run, sp, [
    { transform: T(Tg.x, Tg.y, 0.3, -20 * dir, S, SH), opacity: 0.95 }, { transform: T(Tg.x, Tg.y, 1, -20 * dir, S, SH), opacity: 0.92, offset: 0.25 },
    { transform: T(Tg.x, Tg.y + z(8), 1.1, -20 * dir, S, SH), opacity: 0.75, offset: 0.65 }, { transform: T(Tg.x, Tg.y + z(14), 1.15, -20 * dir, S, SH), opacity: 0 },
  ], { duration: 1100, easing: "ease-out" });
  glow(run, B.el, "mjfx-glow-hit", 1400);
  shake(run, B.el, "mjfx-shk-s");
  anim(run, bk, [
    { transform: T(Tg.x, Tg.y, 1, dir * 720, bw, bh), opacity: 1 }, { transform: T(Tg.x - dir * z(40), Tg.y - z(50), 0.95, dir * 800, bw, bh), opacity: 1, offset: 0.35 },
    { transform: T(Tg.x - dir * z(70), Tg.y + z(60), 0.9, dir * 900, bw, bh), opacity: 0 },
  ], { duration: 800, easing: "cubic-bezier(.2,.6,.5,1)" });
}

/** 拳頭朝右的側面拳套：轉到飛行方向；整趟往左打時左右翻（拳頭朝左、不會上下顛倒）。
 *  翻不翻整趟固定（left），不能逐格判斷：否則接近直上直下時會在兩格之間從 -1 縮放到 1，拳套被壓扁 */
function sideT(x: number, y: number, ang: number, s: number, w: number, h: number, left: boolean) {
  const deg = ((((left ? ang - Math.PI : ang) * 180) / Math.PI + 540) % 360) - 180; // 角度維持連續，不會繞一圈
  return `translate(${x - w / 2}px,${y - h / 2}px) rotate(${deg}deg) scale(${left ? -s : s},${s})`;
}
async function punchFly(run: Run, A: Pt, B: Pt) {
  const w = z(99), h = w * arOf("gloveSide", 172 / 220); // 和原本直立的拳套（81×99）差不多大
  const g = mk(run, "gloveSide", w, h);
  g.style.opacity = "1";
  g.style.filter = "drop-shadow(0 6px 10px rgba(0,0,0,.55))";
  const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, bd = z(-24);
  const c = { x: (A.x + B.x) / 2 + nx * bd, y: (A.y + B.y) / 2 + ny * bd - Math.abs(bd) * 0.4 };
  // 沿弧線飛到名牌前一點，每一格都轉到當下的飛行方向
  const stop = 0.86, fr: Keyframe[] = [], left = B.x < A.x;
  let ang = 0;
  for (let i = 0; i <= 12; i++) {
    const t = (i / 12) * stop, u = 1 - t;
    const x = u * u * A.x + 2 * u * t * c.x + t * t * B.x, y = u * u * A.y + 2 * u * t * c.y + t * t * B.y;
    ang = Math.atan2(2 * u * (c.y - A.y) + 2 * t * (B.y - c.y), 2 * u * (c.x - A.x) + 2 * t * (B.x - c.x));
    fr.push({ transform: sideT(x, y, ang, 0.6 + 0.4 * (i / 12), w, h, left), opacity: 1 });
  }
  run.stats.anims++;
  await run.track(g.animate(fr, { duration: 340, easing: "cubic-bezier(.5,0,.85,.7)", fill: "forwards" }).finished.then(() => { run.stats.done++; }, () => {}));
  if (run.aborted) return;
  // 出拳：往後收一點 → 用力往前打到名牌 → 回彈、淡出
  // 對準的是「拳面」：拳面（側面圖前緣，約寬度的 4 成）打在名牌正中間，不是拳套中心
  const face = w * 0.42, ux = Math.cos(ang), uy = Math.sin(ang), at = (k: number) => ({ x: B.x - ux * k, y: B.y - uy * k });
  const back = at(face + z(32)), hit = at(face), reb = at(face + z(20));
  run.stats.anims++;
  const thrust = g.animate([
    { transform: sideT(back.x, back.y, ang, 0.95, w, h, left), opacity: 1 },
    { transform: sideT(hit.x, hit.y, ang, 1.12, w, h, left), opacity: 1, offset: 0.22 },
    { transform: sideT(hit.x, hit.y, ang, 1.08, w, h, left), opacity: 1, offset: 0.4 },
    { transform: sideT(reb.x, reb.y, ang, 0.95, w, h, left), opacity: 0 },
  ], { duration: 520, easing: "ease-out", fill: "forwards" });
  // 拳面打到名牌那一刻：音效、星芒、名牌紅框和抖動
  run.later(115, () => {
    snd(run, "punch1", 1, 0.9);
    burst(run, "star6", B, 110, "radial-gradient(circle,#fff,#ffe066 45%,#ff7a00)", 420);
    glow(run, B.el, "mjfx-glow-hit", 1300);
    shake(run, B.el);
  });
  await run.track(thrust.finished.then(() => { g.remove(); run.stats.done++; }, () => g.remove()));
}

async function punch(c: Ctx, crackOn: boolean) {
  const { run, A, B } = c;
  if (c.view === "victim") {
    const gw = z(66), gh = gw; // 正面拳套是正方形圖，高度和原本直立拳套（54×66）一樣
    const g = mk(run, "gloveFront", gw, gh);
    g.style.opacity = "1";
    g.style.filter = "drop-shadow(0 6px 10px rgba(0,0,0,.55))";
    const C = { x: innerWidth / 2, y: innerHeight * 0.5 };
    await flyPath(run, g, A, C, { dur: 380, bend: -30, spin: -12, s0: 0.5, s1: 3.4, w: gw, h: gh, ease: "cubic-bezier(.55,0,.9,.6)" });
    if (run.aborted) return;
    anim(run, g, [
      { transform: T(C.x, C.y, 3.4, -12, gw, gh), opacity: 1 }, { transform: T(C.x, C.y, 3.1, -8, gw, gh), opacity: 1, offset: 0.3 },
      { transform: T(C.x, C.y + z(30), 2.6, 0, gw, gh), opacity: 0 },
    ], { duration: 380 });
    snd(run, "punch2", 1, 1);
    const fl = document.createElement("div");
    fl.className = "p";
    fl.dataset.k = "flash";
    fl.style.cssText = "width:100vw;height:100vh;background:#fff";
    run.layer.appendChild(fl);
    anim(run, fl, [{ opacity: 0.85 }, { opacity: 0 }], { duration: 260 });
    shake(run, document.querySelector("[data-mj-shake]"));
    if (!crackOn) return;
    snd(run, "shatter1", 1, 0.9, 40);
    snd(run, "glass-heavy", 0.9, 0.6, 20);
    const S = Math.max(innerWidth, innerHeight) * 1.05;
    const cr = document.createElement("div");
    cr.className = "p";
    cr.dataset.k = "crackWrap";
    cr.style.cssText = "width:100vw;height:100vh;opacity:0";
    const ci = mk(run, "crack", S, S);
    ci.style.cssText += `;position:absolute;left:${C.x - S / 2}px;top:${C.y - S / 2}px;transform:rotate(${rand(-30, 30)}deg);opacity:.85`;
    cr.appendChild(ci);
    run.layer.appendChild(cr);
    anim(run, cr, [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], { duration: 2000 });
    return;
  }
  // 發送者／旁觀者：拳頭朝向目標名牌飛過去（左家、右家、對家都對），打中時往前出拳一下再收回
  await punchFly(run, A, B);
}

// 拍手（老闆 2026-10-22 定案預覽站的「D-五下」）：Fluent 靜態拍手圖飛到名牌 → 換成拍手動圖拍 5 下，一拍一聲 → 往上飄、淡出。
// 動圖 clap-anim.webp 是 Microsoft 官方動畫（28 格×42ms、10 格拍一下）的第 0～19 格，後面接第 10～19 格重複，
// 所以 5 下間隔都是 420ms，拍合在動圖開始後 336／756／1176／1596／2016ms。
export const CLAP_HITS = [336, 756, 1176, 1596, 2016];
const CLAP_SND = ["clap-hit-1", "clap-hit-2", "clap-hit-3", "clap-hit-4", "clap-hit-5"] as const; // 5 聲各自一段單拍（Mixkit 480 ClappingFast 剪出來）
const CLAP_RATE = [1, 0.95, 1.05, 0.97, 1.02]; // 每聲音高稍微不同，聽起來不像同一聲重複
const CLAP_VOL = [0.6, 0.55, 0.62, 0.42, 0.24]; // 第 4、5 下漸弱（約 71%、41%）
// 收尾照原始拍手 D：1970ms 起一邊往上飄 22px、放大到 1.1 倍、一邊淡出，546ms 收完、越後面越慢（下面是每 1/8 時間走到的進度）
const CLAP_END = 2516, CLAP_FADE_AT = 1970, CLAP_FADE = [0, 0.211, 0.402, 0.571, 0.716, 0.834, 0.923, 0.98, 1];

async function clap(c: Ctx) {
  const { run, A, B } = c;
  if (c.view === "victim") vignette(run, "rgba(255,210,90,.30)", 1700);
  const fw = z(56), bw = z(96); // 飛的時候和飛行中的愛心差不多大，到了和愛心最後那顆大愛心一樣大
  const f = mk(run, "clap", fw, fw);
  f.style.opacity = "1";
  snd(run, "heart-tick", 1.2, 0.2);
  await flyPath(run, f, A, B, { dur: 520, bend: 50, spin: -12, s0: 0.5, s1: 1, w: fw, h: fw, ease: "cubic-bezier(.3,.1,.4,1)" });
  if (run.aborted) return;
  glow(run, B.el, "mjfx-glow-cash", 1800);
  burst(run, "light1", B, 150, "radial-gradient(circle,rgba(255,240,200,.9),rgba(255,200,80,.35) 60%,transparent)", 700);
  // 名牌貼著畫面邊（手機對家在最上面、自己在左下）：拍手整個收進畫面內，不被切掉
  const lim = (v: number, max: number) => Math.min(max - bw / 2 - 4, Math.max(bw / 2 + 4, v));
  const x = lim(B.x, innerWidth), y = lim(B.y - z(8), innerHeight);
  // 換成動圖：每次用新的 blob 網址，從第一格開始播
  const url = URL.createObjectURL(clapAnim!);
  const d = new Image();
  d.src = url;
  d.dataset.k = "clapAnim";
  d.style.cssText = `width:${bw}px;height:${bw}px`;
  await d.decode().catch(() => {});
  if (run.aborted) { URL.revokeObjectURL(url); return; }
  run.layer.appendChild(d);
  f.remove();
  const a = d.animate([
    { transform: T(x, y, 0.6, 0, bw, bw), opacity: 1, offset: 0, easing: "ease-out" },
    { transform: T(x, y, 1, 0, bw, bw), opacity: 1, offset: 124 / CLAP_END },
    ...CLAP_FADE.map((q, k) => ({ transform: T(x, y - z(22) * q, 1 + 0.1 * q, 0, bw, bw), opacity: 1 - q, offset: (CLAP_FADE_AT + (546 * k) / 8) / CLAP_END })),
  ], { duration: CLAP_END, easing: "linear", fill: "forwards" });
  run.stats.anims++;
  const done = run.track(a.finished.then(() => { d.remove(); run.stats.done++; }, () => d.remove()));
  // 從動圖真正畫上畫面那一格起算（加進畫面到第一次畫出來可能差到 0.1 秒），拍合時閃金星、響一聲（音效用音訊時鐘排程）
  await a.ready.catch(() => {});
  const lag = Number(document.timeline.currentTime ?? 0) - Number(a.startTime ?? document.timeline.currentTime ?? 0);
  CLAP_HITS.forEach((t, i) => {
    void run.later(t - lag, () => burst(run, "star6", { x: x + rand(-z(26), z(26)), y: y - z(20) - rand(0, z(14)) }, 34, "radial-gradient(circle,#fff,#ffe27a 50%,#e0a100)", 320));
    snd(run, CLAP_SND[i], CLAP_RATE[i], CLAP_VOL[i], t - lag);
  });
  await done;
  URL.revokeObjectURL(url);
}

// ---------------- 播放：重組一次只播一個、排隊；輕組馬上播、可以同時好幾則；切到背景就收掉 ----------------
/** fromId：丟的人（十三支關閉互動時，用來找出他還在排隊的） */
export interface FxJob { kind: FxKind; from: number; to: number; mySeat: number; crack: boolean; muted: boolean; fromId?: string }
// lane：light＝輕組（同時播）、heavy＝重組（排隊）；at：開始播的時間（performance.now）；
// dropped：沒播就丟掉的原因（重組排太多、輕組同時太多、分頁在背景、素材還沒好）
export interface FxRunLog {
  kind: FxKind; view: FxView; lane: "light" | "heavy"; at: number; ms: number; anims: number; done: number; imgs: number; notReady: number; sounds: number; left: number; aborted: boolean;
  dropped?: "queue_full" | "light_full" | "hidden" | "not_ready";
  gain?: number; // 播放時的互動音效總音量（0＝靜音）
}
// 重組排隊上限 20（照舊）：超過的新來那則不播、記在 fxLog。
export const QUEUE_MAX = 20;
// 輕組同時最多 4 則：一桌 4 個人、輕組發送冷卻 5 秒、一則播不到 2 秒，所以正常同一時間最多 4 則；超過的不播、記在 fxLog
export const LIGHT_MAX = 4;
let layerEl: HTMLElement | null = null;
let queue: FxJob[] = [];
let current: Run | null = null;
const lights = new Set<Run>();
let pumping = false;
export const fxLog: FxRunLog[] = [];
function logRun(r: FxRunLog) {
  fxLog.push(r);
  if (fxLog.length > 200) fxLog.shift();
}
const listeners = new Set<() => void>();
export function onFxState(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
const emit = () => listeners.forEach((l) => l());
export const isFxBusy = () => current != null || queue.length > 0 || lights.size > 0;
/** 現在同時在播幾則（音量用） */
const playing = () => lights.size + (current ? 1 : 0);

export function setFxLayer(el: HTMLElement | null) { layerEl = el; }

const GLOW = ["mjfx-glow-love", "mjfx-glow-cash", "mjfx-glow-hit", "mjfx-shk", "mjfx-shk-s"];
/** 全部清乾淨（只在中止時用）：取消所有動畫、清空特效層、拿掉名牌上的發光和抖動、池子補滿 */
export function clearFx() {
  if (layerEl) {
    layerEl.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    layerEl.replaceChildren();
  }
  document.querySelectorAll("." + GLOW.join(",.")).forEach((e) => e.classList.remove(...GLOW));
  for (const k of Object.keys(MASTER) as ImgKey[]) {
    MASTER[k]!.forEach((i) => { i.getAnimations().forEach((a) => a.cancel()); i.remove(); });
    POOL[k] = MASTER[k]!.slice();
  }
}

/** 收掉正在播的（重組和所有輕組）、丟掉排隊的（切到背景、結算畫面出現時） */
export function abortFx() {
  queue = [];
  current?.stop();
  lights.forEach((r) => r.stop());
  clearFx();
  emit();
}

export function viewOf(job: FxJob): FxView {
  return job.to === job.mySeat ? "victim" : job.from === job.mySeat ? "sender" : "bystander";
}

/** 現在排這一種會不會被丟掉（原因）；null＝有空位 */
function dropReason(kind: FxKind): FxRunLog["dropped"] | null {
  return !ready || !layerEl ? "not_ready" : document.hidden ? "hidden"
    : isLightFx(kind) ? (lights.size >= LIGHT_MAX ? "light_full" : null) : queue.length >= QUEUE_MAX ? "queue_full" : null;
}
/** 現在排得進去嗎（補播用：沒空位先留著，不要交給引擎被丟掉） */
export const hasFxRoom = (kind: FxKind) => dropReason(kind) === null;
/** 丟掉還在排隊、還沒開始播的重組（換局、關閉某人的互動時）；正在播的照播完 */
export function dropQueuedFx(drop: (job: FxJob) => boolean) {
  queue = queue.filter((j) => !drop(j));
  emit();
}

/** 排一個特效；回傳 false＝沒播（素材還沒好、分頁在背景、重組排太多、輕組同時太多），會記在 fxLog（dropped） */
export function enqueueFx(job: FxJob): boolean {
  const light = isLightFx(job.kind);
  const drop = dropReason(job.kind);
  if (drop) {
    logRun({ kind: job.kind, view: viewOf(job), lane: light ? "light" : "heavy", at: Math.round(performance.now()), ms: 0, anims: 0, done: 0, imgs: 0, notReady: 0, sounds: 0, left: 0, aborted: false, dropped: drop });
    return false;
  }
  retrySounds();
  if (light) {
    void play(job, (run) => lights.add(run), (run) => lights.delete(run)); // 輕組：馬上播，疊在正在播的上面
    return true;
  }
  queue.push(job);
  emit();
  void pump();
  return true;
}

/** 播一則：自己的子圖層、自己的計時器；全部結束（含之後才加進來的）才收尾，收尾只清自己的東西 */
async function play(job: FxJob, start: (r: Run) => void, end: (r: Run) => void) {
  const sub = document.createElement("div");
  sub.style.cssText = "position:absolute;inset:0;pointer-events:none";
  layerEl!.appendChild(sub);
  const run = new Run(sub, job.muted);
  start(run);
  emit();
  const t0 = performance.now();
  const view = viewOf(job);
  SC = fxScale(); // 每次播放開始時照當下的畫面大小重算
  const c: Ctx = { run, A: plate(job.from), B: plate(job.to), view };
  const work = job.kind === "love" ? stream(c) : job.kind === "cash" ? (cashV1On ? cashV1(c) : cash(c))
    : job.kind === "egg" ? egg(c) : job.kind === "water" ? water(c) : job.kind === "clap" ? clap(c) : punch(c, job.crack);
  run.p.push(work.catch(() => {}));
  // 保險：任何情況 4 秒內一定收尾
  const guard = setTimeout(() => run.stop(), 4000);
  let seen = 0;
  while (seen < run.p.length) { seen = run.p.length; await Promise.allSettled(run.p.slice()); }
  clearTimeout(guard);
  const left = sub.children.length;
  run.cleanup();
  logRun({ kind: job.kind, view, lane: isLightFx(job.kind) ? "light" : "heavy", at: Math.round(t0), ms: Math.round(performance.now() - t0), ...run.stats, left, aborted: run.aborted, gain: masterGain });
  end(run);
  emit();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length && layerEl) {
      const job = queue.shift()!;
      await play(job, (r) => { current = r; }, () => { current = null; });
    }
  } finally {
    pumping = false;
    current = null;
    emit();
  }
}

// 預覽站的自動驗收讀這份播放紀錄（每次播放的動畫數、完成數、沒準備好的圖、殘留節點）
if (typeof window !== "undefined" && process.env.NEXT_PUBLIC_MJ_PREVIEW === "1") (window as unknown as { __mjFxLog: FxRunLog[] }).__mjFxLog = fxLog;

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.hidden) abortFx(); });
}
