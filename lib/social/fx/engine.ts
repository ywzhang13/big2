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

export type FxKind = "love" | "cash" | "egg" | "slipper" | "punch" | "clap" | "dog" | "stamp";
export type FxView = "sender" | "victim" | "bystander";
export const FX_KINDS: FxKind[] = ["love", "cash", "egg", "slipper", "punch", "clap", "dog", "stamp"];
export const FX_LABEL: Record<FxKind, string> = { love: "愛心", cash: "砸錢", egg: "丟雞蛋", slipper: "飛拖鞋", punch: "拳擊", clap: "拍手", dog: "狗叫", stamp: "蓋章" };
/** 認得的種類（舊版／新版混著開時，收到不認得的就安靜略過） */
export const isFxKind = (k: unknown): k is FxKind => typeof k === "string" && (FX_KINDS as string[]).includes(k);
// 分兩組（老闆 2026-10-21）：輕組（愛心、砸錢、拍手）可以同時播、也能疊在重組上；重組（雞蛋、飛拖鞋（取代潑水，2026-12-07）、拳擊）一次只播一個、排隊。
// 發送冷卻每組共用：輕組 3.5 秒、重組 5 秒（決策 325、329；伺服器擋，畫面倒數只是提示）。拍手是第 6 種（老闆 2026-10-22 定案「D-五下」），歸輕組
// 狗叫（輕組）、蓋章（重組）是第 7、8 種（老闆 2026-12-26，小宜〈互動-狗叫-蓋章-設計規格〉）
export const FX_LIGHT: readonly FxKind[] = ["love", "cash", "clap", "dog"];
export const isLightFx = (k: FxKind) => FX_LIGHT.includes(k);
export const FX_COOLDOWN: Record<FxKind, number> = { love: 3500, cash: 3500, egg: 5000, slipper: 5000, punch: 5000, clap: 3500, dog: 3500, stamp: 5000 };

const BASE = "/mahjong-fx/";
const IMG = {
  heart: "heart-glossy.png",
  // 砸錢：老闆用 AI 生成、小宜去背的透明 WebP（2026-12-07）；舊的兩張鈔票、金幣堆不再使用
  billFlat: "cash-bill-flat.webp", billCurl: "cash-bill-curl.webp", coin: "cash-coin.webp",
  // 別人丟我：老闆給的正面拳套（拳套.png 依透明邊界裁切後置中成正方形，2026-10-21）
  gloveFront: "glove-front.webp",
  // 發送者／旁觀者飛過去的拳套：以「拳頭朝右的側面圖」為準，程式依飛行方向轉向／左右翻（換成老闆的圖只要換這個檔）
  gloveSide: "glove-side.png", crack: "glass-crack-thin.webp", star6: "star_06.png", star7: "star_07.png", spark5: "spark_05.png",
  light1: "light_01.png",
  // 丟雞蛋：飛過去的蛋（老闆用 AI 生成、小宜去背，2026-12-07），砸中後播影片（EGG_VIDEO）；
  // 影片播不起來時退回正式站原本的 Lottie 破蛋，飛過去用 egg-lottie-whole
  eggWhole: "egg-whole.webp", eggLottieWhole: "egg-lottie-whole.webp",
  // 飛拖鞋（取代潑水，老闆 2026-12-07）：老闆用 AI 生成、小宜去背的透明 WebP。俯視拖鞋（飛過去打名牌）、鞋底（拍向被打的人）、
  // 灰塵鞋印（被打的人畫面上留一下）、單顆星星（名牌上排成一圈轉）。潑水的舊圖不再載，檔案先留著給還開著舊版的人（過渡期後再退役）
  slipperTop: "slipper-top.webp", slipperSole: "slipper-sole.webp", slipperPrint: "slipper-print.webp", star: "slipper-star.webp",
  // 拍手：飛過去用 Microsoft Fluent Emoji 的立體拍手靜態圖（MIT，授權文字在 public/mahjong-fx/LICENSE-MIT-Microsoft.txt）
  clap: "clap-fluent.png",
  // 狗叫（小宜〈互動-狗叫-蓋章-設計規格〉v3 2-5、v4 第 9 節）：吉娃娃連續圖，橫排一列、每格等寬、臉朝右、腳底在格子下緣
  dogRun: "dog-run.webp", dogBarkSide: "dog-bark-side.webp", dogBarkFront: "dog-bark-front.webp",
  // 蓋章（小宜〈互動-狗叫-蓋章-設計規格〉v4）：被蓋的人看印章底面朝自己飛來、留下滿版印痕；其他人看玉獅側面蓋在名牌上、留下小章
  stampBottom: "stamp-bottom.webp", stampPrint: "stamp-print.webp", stampBody: "stamp-body.webp", stampPrintS: "stamp-print-s.webp",
} as const;
type ImgKey = keyof typeof IMG;
// 選配的圖：不進「互動準備好了沒」的任何一批（載不到、卡住都不連累原本 6 款），只有那一款退回只亮名牌
const OPTIONAL_IMG: readonly ImgKey[] = ["dogRun", "dogBarkSide", "dogBarkFront", "stampBottom", "stampPrint", "stampBody", "stampPrintS"];
const NEEDED_IMG = (Object.keys(IMG) as ImgKey[]).filter((k) => !OPTIONAL_IMG.includes(k));
/** 選配的圖另外在背景載、不等（同雞蛋影片 kickEggVideo）：同一張同時只抓一次，失敗了下次預載或播放再試 */
const optLoading = new Set<ImgKey>();
function kickOptionalImgs() {
  for (const k of OPTIONAL_IMG) {
    if (MASTER[k] || optLoading.has(k)) continue;
    optLoading.add(k);
    void loadImg(k).catch(() => {}).finally(() => optLoading.delete(k));
  }
  if (!optSndLoading && OPT_SOUNDS.some((n) => !BUF[n])) { optSndLoading = true; void loadSounds(OPT_SOUNDS).finally(() => { optSndLoading = false; }); }
}
let optSndLoading = false;
// 圖檔的高寬比（畫的時候照比例，不拉變形）
const SLIPPER_TOP_AR = 384 / 172, SLIPPER_SOLE_AR = 1280 / 690, STAR_AR = 121 / 128;
/** 圖的高寬比，從預載好的圖讀（換圖不用改程式） */
const arOf = (k: ImgKey, fallback: number) => { const i = MASTER[k]?.[0]; return i && i.naturalWidth ? i.naturalHeight / i.naturalWidth : fallback; };
/** 飛拖鞋打中名牌時繞圈的星星數 */
export const SLIPPER_STARS = 5;
// 每張圖預先建幾份：輕組最多 4 則同時播（LIGHT_MAX），愛心一則用 9 顆、砸錢一則用鈔票 14 張（平、捲各 7）＋金幣 3 枚，所以備 4 則的量
const COPIES: Partial<Record<ImgKey, number>> = { heart: 44, billFlat: 28, billCurl: 28, coin: 12, clap: 4, star: SLIPPER_STARS };
const SOUNDS = ["heart-tick", "heart-pluck1", "heart-pluck2", "heart-chime", "bill-swish", "coin-1", "coin-2", "coin-3",
  "egg-crack1", "punch1", "punch2", "shatter1", "glass-heavy",
  "clap-hit-1", "clap-hit-2", "clap-hit-3", "clap-hit-4", "clap-hit-5",
  "tile", "turn-remind"] as const;
/** 選配的音效：同選配的圖，背景載、不等，載不到那一款就沒聲音（狗叫 7 聲亂吠，一個檔，v4 9-1） */
const OPT_SOUNDS = ["dog-bark-frenzy"] as const;
type SoundKey = (typeof SOUNDS)[number] | (typeof OPT_SOUNDS)[number];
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
let eggLottie: { txt: string; w: number; h: number; fr: number; op: number } | null = null;
type LottieAnim = { addEventListener: (e: string, f: () => void) => void; setSpeed: (n: number) => void; playSegments: (s: number[], f: boolean) => void; goToAndStop: (f: number, isFrame: boolean) => void; destroy: () => void };
type LottieLib = { loadAnimation: (o: Record<string, unknown>) => LottieAnim };
let lottie: LottieLib | null = null;
/** 丟雞蛋的影片：一個 <video> 重複用（丟雞蛋是重組、一次只播一則）；ok＝載好了，fail＝這台播不了（走 Lottie 退回版） */
/** 丟雞蛋的影片兩組：a＝名牌用（旁觀、發送者）、b＝被丟的人全螢幕用。各一個 <video> 重複用（丟雞蛋是重組、一次只播一則），
 *  still＝最後一格靜止圖（播完換上去停留、淡出）；ok＝載好了，fail＝這台播不了（走 Lottie 退回版） */
type EggSet = "a" | "b";
const EGG_V: Record<EggSet, { v: HTMLVideoElement | null; still: HTMLImageElement | null; state: "pending" | "ok" | "fail"; busy: boolean }> = {
  a: { v: null, still: null, state: "pending", busy: false }, b: { v: null, still: null, state: "pending", busy: false },
};
let clapAnim: Blob | null = null; // 拍手的動態 WebP（每次播用新的 blob 網址，動畫才會從第一格開始）
let readyPromise: Promise<boolean> | null = null;
let ready = false;
export const isFxReady = () => ready;

function loadScript(src: string): Promise<void> {
  return new Promise((ok, bad) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => ok();
    s.onerror = () => bad(new Error(src));
    document.head.appendChild(s);
  });
}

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

async function loadEgg(w?: Watch) {
  if (eggLottie) return;
  if (!(window as unknown as { lottie?: LottieLib }).lottie) await loadScript(BASE + "lottie_light.min.js");
  lottie = (window as unknown as { lottie: LottieLib }).lottie;
  loaded(w);
  const txt = await fetch(BASE + "lottie-egg-broken.json", { signal: w?.signal }).then((r) => received(r, w)).then((r) => r.text());
  const j = JSON.parse(txt) as { w: number; h: number; fr: number; op: number };
  // 先在畫面外跑一次，讓動畫裡內嵌的圖先解碼
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-9999px;top:0;width:40px;height:40px";
  document.body.appendChild(box);
  const a = lottie.loadAnimation({ container: box, renderer: "svg", loop: false, autoplay: false, animationData: JSON.parse(txt) });
  await new Promise<void>((r) => { a.addEventListener("DOMLoaded", () => r()); setTimeout(r, 3000); });
  a.goToAndStop(80, true);
  await new Promise((r) => setTimeout(r, 200));
  a.destroy();
  box.remove();
  eggLottie ??= { txt, w: j.w, h: j.h, fr: j.fr, op: j.op };
  loaded(w);
}

/** 這台播哪一種影片：蘋果的 WebKit 播 HEVC＋alpha（true）、Chrome 系播 WebM（false）；Firefox（VP9 透明不可靠）回 null＝走退回版 */
function eggUsesHevc(): boolean | null {
  const ua = navigator.userAgent;
  if (/Firefox|FxiOS/.test(ua) && !/iPhone|iPad|iPod/.test(ua)) return null;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|Android/.test(ua);
  return ios || safari;
}
/** 雞蛋影片 a、b 兩組在背景下載：不等它、不算進「準備好了沒」（審伯 R1：影片卡住不能擋住其他特效，也不能擋住雞蛋的 Lottie 退回版）。
 *  還沒載好的那幾則先播 Lottie 退回版；正在抓的不重抓（不中斷，晚到照樣用）；失敗留著 pending，下次預載、下次丟雞蛋再抓 */
function kickEggVideo() {
  for (const k of ["a", "b"] as const) {
    const S = EGG_V[k];
    if (S.state !== "pending" || S.busy) continue;
    S.busy = true;
    void loadEggSet(k).catch(() => {}).finally(() => { S.busy = false; });
  }
}
/** 一組影片和最後一格靜止圖整檔抓成 blob（播的時候不用再等網路），影片掛到 <video>、靜止圖先解碼。
 *  瀏覽器說解不開就記成 fail（走 Lottie 退回版）；不等 loadeddata（iPhone 不會先解碼，等不到），真的播不起來在播放時退回 Lottie */
async function loadEggSet(k: EggSet) {
  const S = EGG_V[k];
  if (S.state !== "pending") return;
  const hevc = eggUsesHevc();
  if (hevc === null) { S.state = "fail"; return; }
  const f = EGG_VIDEO[k][hevc ? "hevc" : "webm"];
  const get = (name: string) => fetch(BASE + name).then((r) => { if (!r.ok) throw new Error(name); return r.blob(); });
  let blobs: Blob[];
  try {
    blobs = await Promise.all([get(f), get(EGG_VIDEO[k].still)]);
  } catch {
    return; // 網路錯誤：留著 pending，之後再抓
  }
  if (S.state !== "pending") return; // 同時有另一次先載好了（逾時重試、舊的那次晚到）：不蓋掉
  try {
    const still = new Image();
    still.decoding = "sync";
    still.src = URL.createObjectURL(blobs[1]);
    await still.decode();
    const v = document.createElement("video");
    if (v.canPlayType?.(hevc ? 'video/quicktime; codecs="hvc1"' : 'video/webm; codecs="vp9"') === "") throw new Error("解不開 " + f);
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    v.addEventListener("error", () => { S.state = "fail"; S.v = null; }, { once: true }); // 之後才發現解不開：下一則直接走退回版
    v.src = URL.createObjectURL(blobs[0]);
    v.load();
    if (S.state !== "pending") return;
    Object.assign(S, { v, still, state: "ok" });
  } catch { S.state = "fail"; }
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

// ---------------- 牌桌音效：出牌聲、8 秒提醒聲（老闆 2026-10-22 選定；什麼時候響見 lib/gameTable/tableSound.ts） ----------------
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
  if (ready) { retrySounds(); kickEggVideo(); } // 上次影片沒抓到：再抓一次（背景、不等）
  if (readyPromise) return readyPromise;
  let mine: Promise<boolean> | null = null;
  mine = (async () => {
    const until = loadUntil();
    try {
      await whenScreenReady();
      const art = crossed ? loadAll(until) : Promise.all([...NEEDED_IMG.map((k) => loadImg(k)), loadEgg(), loadClap(), loadSounds()]);
      kickEggVideo(); // 圖先開始抓，雞蛋影片接在後面背景下載，不等
      kickOptionalImgs(); // 狗叫、蓋章的圖示：背景載、不等
      await art;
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
const hasArt = () => !!eggLottie && !!clapAnim && NEEDED_IMG.every((k) => MASTER[k]);
/** 還沒有的一次全載，有上限 */
async function loadAll(until: number) {
  const run = runSounds(() => loadBatch((w) => loadSounds(SOUNDS, w), until));
  const art = loadBatch((w) => Promise.all([...NEEDED_IMG.map((k) => loadImg(k, w)), loadEgg(w), loadClap(w)]), until);
  kickEggVideo(); // 雞蛋影片在背景抓，不等、不算進上限
  await art;
  await waitSounds(run, until);
}
let gentle: Promise<boolean> | null = null;
export function preloadFxGently(before: Promise<unknown>): Promise<boolean> {
  crossed = true;
  if (ready) { retrySounds(); kickEggVideo(); return Promise.resolve(true); }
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
        ...chunk(NEEDED_IMG, GENTLE_IMGS).map((ks) => (w: Watch) => Promise.all(ks.map((k) => loadImg(k, w)))),
        loadEgg, loadClap,
      ];
      while (batches.length) {
        if (!rush) await Promise.race([calm(), rushed]);
        if (rush) break;
        await loadBatch(batches.shift()!, until);
        if (!rush) until = loadUntil(); // 整批載完才重新算；切進麻將後不再延長
      }
      kickEggVideo(); // 圖都載好了才開始在背景抓雞蛋影片，不等（切進麻將的話 preloadFx 已經抓了，不會重抓）
      kickOptionalImgs(); // 狗叫、蓋章的圖示：背景載、不等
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

function mk(run: Run, k: ImgKey, w: number, h?: number, keep = false): HTMLImageElement {
  let i = POOL[k]?.pop();
  if (!i) { i = new Image(); i.src = URL_OF[k] ?? BASE + IMG[k]; } // 池子用完才臨時建（正常不會發生，會被記成 notReady）
  i.style.cssText = "";
  i.style.width = w + "px";
  if (h) i.style.height = h + "px";
  i.style.opacity = "0";
  i.dataset.k = k; // 哪一張素材（量大小、除錯用）
  // keep：放在最底層（underLayer），不跟這一則收尾，自己播完才還回池子（見 linger）
  (keep ? under() : run.layer).appendChild(i);
  if (!keep && MASTER[k]?.includes(i)) run.imgs.push([k, i]);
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

/** 不跟這一則收尾的動畫（放在 underEl 的圖）：播完或被取消（abortFx 清全部時）就拿掉、還回池子 */
function linger(k: ImgKey, el: HTMLImageElement, frames: Keyframe[], dur: number) {
  const back = () => {
    el.remove();
    if (MASTER[k]?.includes(el) && !POOL[k]!.includes(el)) POOL[k]!.push(el);
    if (underEl && !underEl.children.length) { underEl.remove(); underEl = null; } // 空了就拿掉，特效層回到沒有東西
  };
  el.animate(frames, { duration: dur, easing: "linear", fill: "forwards" }).finished.then(back, back);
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
/** 螢幕四邊白光閃一下（拍到螢幕那一下） */
function edgeFlash(run: Run) {
  const d = document.createElement("div");
  d.className = "p";
  d.dataset.k = "edgeFlash";
  d.style.cssText = `width:100vw;height:100vh;box-shadow:inset 0 0 ${z(48)}px ${z(10)}px rgba(255,255,255,.8);opacity:0`;
  run.layer.appendChild(d);
  return anim(run, d, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0 }], { duration: EDGE_FLASH_MS, easing: "ease-out" });
}
/** 手機短震一次：跟著互動音效開關（靜音或音量 0 就不震）；iPhone 沒有 vibrate，就不震、不報錯 */
function buzz(run: Run) {
  if (run.muted || run.aborted || masterGain === 0) return;
  try { if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(BUZZ_MS); } catch { /* 不支援就算了 */ }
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

// ---------------- 砸錢（老闆 2026-12-07 新素材；第三版：打中就貼在名牌上） ----------------
// 鈔票 14 張（平的、捲的輪流）和金幣 3 枚混著飛過去：鈔票走重力拋物線、邊飛邊翻面，金幣快、弧度小、邊飛邊旋轉（第二版的飛行）。
// 打中後不往下掉：貼在被丟者名牌上，彈一下才停住；每個的位置、角度隨機，可以互相疊、略超出名牌邊緣。
// 全部丟完後名牌上留著 17 樣東西，停約 1 秒再一起淡出。被丟的人多一圈名牌金光（加上金色暗角）。
// 聲音：鈔票發射 swish；貼上時鈔票是輕的「啪」（麻將牌聲調高、調小）、金幣是輕的「叮」，沒有「碰」。
// 每個物件從發射到整段結束是同一段逐格取樣、等速播放的動畫。整段 CASH_END（3 秒）內播完：動畫慢 1.2 倍也在播放的 4 秒保險內
/** 飛出去的順序：b＝鈔票、c＝金幣 */
export const CASH_SEQ = "bbbbcbbbbcbbbbcbb";
/** CASH_SPAN：第一個到最後一個發射的總間隔（中間的間隔隨機）；CASH_END：整段結束（淡出完）；CASH_FADE：最後一起淡出多久 */
export const CASH_SPAN = 820, CASH_END = 3000, CASH_FADE = 450;
/** 貼在名牌上的大小（老闆 2026-12-08：鋪在名牌上太大，縮 10%）：打中時照飛行的 1 倍，彈一下的同時縮到這個倍數；飛行過程不變 */
export const CASH_STUCK = 0.9;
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
/** 從 a 到 b、花 fly 毫秒、比直線高 arc 的重力拋物線：回傳某一刻的位置 */
function arcPath(a: Pt, b: Pt, fly: number, arc: number) {
  const g = (8 * arc) / (fly * fly), vx = (b.x - a.x) / fly, vy = (b.y - a.y) / fly - (g * fly) / 2;
  return (t: number) => ({ x: a.x + vx * t, y: a.y + vy * t + 0.5 * g * t * t });
}
/** 角度收到 -180～180（貼上時從飛行的角度接續，不會轉一大圈） */
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
/** 名牌上隨機一點（可略超出名牌邊緣）；名牌量不到就用落點附近 */
function stickPoint(B: Pt, w: number): Pt {
  const r = B.el?.getBoundingClientRect();
  const cx = r && r.width ? r.left + r.width / 2 : B.x, cy = r && r.height ? r.top + r.height / 2 : B.y;
  const rw = r && r.width ? r.width : z(90), rh = r && r.height ? r.height : z(34);
  const x = cx + rand(-0.55, 0.55) * rw, y = cy + rand(-0.6, 0.6) * rh;
  return { x: Math.min(innerWidth - w / 2, Math.max(w / 2, x)), y };
}

/** 一張鈔票或一枚金幣：飛過去 → 貼上彈一下停住 → 整段結束前一起淡出；回傳打中的時間 */
function cashPiece(run: Run, k: ImgKey, a: Pt, b: Pt, w: number, h: number, total: number) {
  const coin = k === "coin";
  const fly = coin ? rand(250, 310) : rand(360, 440), path = arcPath(a, b, fly, z(coin ? rand(10, 22) : rand(40, 70)));
  const r0 = rand(-30, 30);
  // 飛行中：鈔票繞 z 慢轉、繞橫軸翻面；金幣繞直軸旋轉
  const spin = coin ? 0 : rand(0.2, 0.45) * (Math.random() < 0.5 ? -1 : 1);
  const flip = coin ? 0 : rand(0.6, 1.1) * (Math.random() < 0.5 ? -1 : 1);
  const ry0 = coin ? rand(0, 360) : 0, spinY = coin ? rand(1.0, 1.6) : 0;
  const rHit = r0 + spin * fly, rxHit = wrap(flip * fly), ryHit = wrap(ry0 + spinY * fly);
  // 貼上：從打中的角度再扭一點停住；翻面、旋轉轉到最近的平貼角度（0 或 ±180，不會整個轉一圈）；
  // 彈一下：放大、壓回、小幅回彈，約 0.35 秒內停住
  const rEnd = rHit + rand(-20, 20), amp = rand(0.16, 0.24), per = rand(200, 260);
  const flat = (d: number) => (Math.abs(d) > 90 ? Math.sign(d) * 180 : 0), rxEnd = flat(rxHit), ryEnd = flat(ryHit);
  const fadeAt = total - CASH_FADE;
  const el = mk(run, k, w, h);
  anim(run, el, sampled(total, (t) => {
    const op = smooth(t / (coin ? 100 : 120)) * (1 - smooth((t - fadeAt) / CASH_FADE));
    if (t <= fly) {
      const p = path(t);
      return { transform: T3(p.x, p.y, (coin ? 0.7 : 0.6) + (coin ? 0.3 : 0.4) * (t / fly), r0 + spin * t, flip * t, ry0 + spinY * t, w, h), opacity: op };
    }
    const u = t - fly, d = Math.exp(-u / 85);
    const s = (CASH_STUCK + (1 - CASH_STUCK) * Math.exp(-u / 60)) * (1 + amp * d * Math.sin((2 * Math.PI * u) / per));
    const r = rEnd + (rHit - rEnd) * Math.exp(-u / 70);
    return { transform: T3(b.x, b.y, s, r, rxEnd + (rxHit - rxEnd) * Math.exp(-u / 45), ryEnd + (ryHit - ryEnd) * Math.exp(-u / 45), w, h), opacity: op };
  }), { duration: total, easing: "linear" });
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
  let bills = 0, coins = 0;
  for (let i = 0; i < CASH_SEQ.length; i++) {
    if (i > 0) await run.wait(launch[i] - launch[i - 1]);
    if (run.aborted) return;
    const coin = CASH_SEQ[i] === "c";
    const k: ImgKey = coin ? "coin" : bills++ % 2 ? "billCurl" : "billFlat";
    const w = coin ? z(30) * rand(0.9, 1.1) : z(62) * rand(0.85, 1.15), h = w * arOf(k, coin ? 256 / 235 : 216 / 440);
    const a = { x: A.x + rand(-8, 8), y: A.y + rand(-6, 6) }, b = stickPoint(B, w);
    // 每個都在同一刻（CASH_END）收完，所以最後是一起淡出
    const fly = cashPiece(run, k, a, b, w, h, CASH_END - launch[i]);
    // 貼上的聲音排在音訊時鐘上、對準打中那一刻（中止時會被停掉）；都是輕的
    if (coin) snd(run, (["coin-1", "coin-2", "coin-3"] as const)[coins++ % 3], rand(1.1, 1.35), 0.35, fly);
    else {
      snd(run, "bill-swish", rand(1.1, 1.4), 0.16); // 鈔票加倍到 14 張：每聲再小一點，整體不會變吵
      snd(run, "tile", rand(1.5, 1.8), 0.11, fly);
    }
    if (coin) run.later(fly, () => burst(run, "spark5", b, 30, "radial-gradient(circle,#fff,#ffe27a 50%,#e0a100)", 260));
    if (i === 0) run.later(fly, () => { glow(run, B.el, "mjfx-glow-cash", 1500); if (me) cashRing(run, B); });
    if (i % 3 === 0) run.later(fly, () => shake(run, B.el, "mjfx-shk-s"));
  }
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

// ---------------- 丟雞蛋（老闆 2026-12-07：砸中後改播 AI 影片，第二版 A／B 兩支） ----------------
// 蛋（egg-whole.webp）由程式從丟的人那邊轉著飛過去，飛到時的大小對上影片第一格；砸中那一刻接上小宜去背的透明影片
// （原速 1.5 秒：碎殼噴開、蛋液往下滴到停住），播完換成同一支的最後一格靜止圖（和最後一格一模一樣，不會跳），停 EGG_HOLD 再淡出 EGG_FADE。
// 被丟的人在畫面中間播 B 支（1280，噴得滿，蛋白半透明），砸中那一下畫面輕震；旁觀／發送者在被丟的人名牌上播 A 支（512）。
// 蘋果的 WebKit（iPhone／iPad 上所有瀏覽器、Mac Safari）播 HEVC＋alpha，Chrome 系播 WebM（VP9＋alpha）；Firefox 的 VP9 透明不可靠，直接用退回版。
// 影片播不起來（載入失敗、解不開、被擋自動播放）就退回正式站原本的 Lottie 破蛋（eggLottieFx），不會空白、黑底或卡住。
// 整段＝飛行約 0.5 秒＋影片 1.5 秒＋停 0.7 秒＋淡出 0.4 秒，約 3.1 秒：動畫慢 1.2 倍也在播放的 4 秒保險內
export const EGG_VIDEO = {
  a: { webm: "egg-v4-a.webm", hevc: "egg-v4c-a-hevc.mov", still: "egg-v4-a-last.webp" },
  b: { webm: "egg-v4-b.webm", hevc: "egg-v4c-b-hevc.mov", still: "egg-v4-b-last.webp" },
} as const;
/** EGG_VIDEO_MS：影片長度；EGG_VIDEO_START_MS：叫播放後等多久還沒開始就當成播不起來，改走退回版；EGG_HOLD／EGG_FADE：靜止圖停多久、淡出多久 */
export const EGG_VIDEO_MS = 1500, EGG_VIDEO_START_MS = 400, EGG_HOLD = 700, EGG_FADE = 400;
/** 影片是正方形；第一格那顆蛋約佔寬度 45%、在正中間 */
const EGG_VIDEO_EGG = 0.45;
/** B 支（被丟的人用）原圖邊長：畫在畫面上的寬度不超過這個（CSS px），大螢幕也只縮不放 */
const EGG_B_PX = 1280;

/** 播一次蛋液影片，播完換最後一格靜止圖停留、淡出；播不起來回傳 false（呼叫端改播 Lottie）。中止時馬上停、拿掉，回傳 true（不再退回） */
async function playEggVideo(run: Run, k: EggSet, P: Pt, W: number): Promise<boolean> {
  const { v, still } = EGG_V[k];
  if (!v || !still) return false;
  const rect = `left:${P.x - W / 2}px;top:${P.y - W / 2}px;width:${W}px;height:${W}px`;
  v.className = "p";
  v.dataset.k = "eggVideo";
  v.dataset.set = k;
  v.style.cssText = rect;
  try { v.currentTime = 0; } catch { /* 還沒有資料：從頭播本來就是 0 */ }
  run.layer.appendChild(v);
  const started = await Promise.race([
    Promise.resolve().then(() => v.play()).then(() => true, () => false),
    new Promise<boolean>((r) => run.timer(EGG_VIDEO_START_MS, () => r(false))),
  ]);
  if (!started || run.aborted) {
    v.pause();
    v.remove();
    return run.aborted;
  }
  run.stats.anims++;
  await run.track(new Promise<void>((res) => {
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      v.removeEventListener("ended", fin);
      if (!run.aborted) {
        // 先把靜止圖放在同一個位置、再拿掉影片：中間不會有空掉的一格
        still.className = "p";
        still.dataset.k = "eggStill";
        still.style.cssText = rect;
        run.layer.appendChild(still);
        still.getAnimations().forEach((a) => a.cancel()); // 上一次留下的淡出（停在透明）先取消
        anim(run, still, [{ opacity: 1 }, { opacity: 1, offset: EGG_HOLD / (EGG_HOLD + EGG_FADE) }, { opacity: 0 }], { duration: EGG_HOLD + EGG_FADE, easing: "linear" });
      }
      v.pause();
      v.remove();
      run.stats.done++;
      res();
    };
    v.addEventListener("ended", fin);
    run.timer(EGG_VIDEO_MS + 300, fin); // 保險：ended 沒來也一定接上靜止圖（中止時也會馬上收尾）
  }));
  return true;
}

async function egg(c: Ctx) {
  const me = c.view === "victim", set: EggSet = me ? "b" : "a";
  if (EGG_V[set].state !== "ok") { kickEggVideo(); return eggLottieFx(c); } // 還沒載好：這則播退回版，順便在背景再抓
  const { run, A, B } = c;
  const P = me ? { x: innerWidth / 2, y: innerHeight * 0.47 } : { x: B.x, y: B.y };
  // 被丟的人：B 支放在畫面中間（寬不超過畫面 95%、高約畫面 1.25 倍，影片四周本來就留邊）；旁觀／發送者：A 支縮小播在名牌上
  const W = me ? Math.min(innerWidth * 0.95, innerHeight * 1.25, EGG_B_PX) : z(150); // 不超過 B 支原圖 1280：只縮不放，不會再被拉糊
  const ew = z(me ? 40 : 26), eh = ew * arOf("eggWhole", 360 / 277);
  const e = mk(run, "eggWhole", ew, eh);
  e.style.opacity = "1";
  e.style.zIndex = "4";
  const s1 = (W * EGG_VIDEO_EGG) / ew; // 飛到時的大小＝影片第一格那顆蛋，接上影片不會跳
  await flyPath(run, e, A, P, me
    ? { dur: 520, bend: -40, spin: 540, s0: 0.45, s1, w: ew, h: eh, ease: "cubic-bezier(.55,0,.9,.6)" }
    : { dur: 480, bend: -60, spin: 540, s0: 0.8, s1, w: ew, h: eh, ease: "cubic-bezier(.3,0,.75,.9)" });
  e.remove();
  if (run.aborted) return;
  snd(run, "egg-crack1", 1, me ? 1 : 0.9);
  if (me) shake(run, document.querySelector("[data-mj-shake]"), "mjfx-shk-s"); // 砸中那一下畫面輕震（同拳擊的整個畫面抖動，輕的那種）
  else { glow(run, B.el, "mjfx-glow-hit", 1500); shake(run, B.el, "mjfx-shk-s"); }
  if (await playEggVideo(run, set, P, W)) return;
  if (run.aborted || !eggLottie) return;
  await playEggLottie(run, P, z(me ? 440 * 3 : 340), 1.5); // 影片播不起來：接正式站原本的破蛋（大小同 eggLottieFx）
}

// ---- 退回版＝正式站 0b0fb65 原本的丟雞蛋（Lottie 破蛋） ----
function playEggLottie(run: Run, P: Pt, W: number, speed: number) {
  const L = eggLottie!, H = (W * L.h) / L.w, ax = 366 / 700, ay = 240 / 525;
  const d = document.createElement("div");
  d.className = "p";
  d.dataset.k = "eggLottie";
  d.style.cssText = `left:${P.x - W * ax}px;top:${P.y - H * ay}px;width:${W}px;height:${H}px`;
  run.layer.appendChild(d);
  run.stats.anims++;
  return run.track(new Promise<void>((res) => {
    const an = lottie!.loadAnimation({ container: d, renderer: "svg", loop: false, autoplay: false, animationData: JSON.parse(L.txt) });
    let done = false;
    const fin = () => { if (done) return; done = true; an.destroy(); d.remove(); run.stats.done++; res(); };
    an.addEventListener("complete", fin);
    an.setSpeed(speed);
    an.playSegments([54, 121], true); // 從蛋破開那一格播到最後
    run.timer(((121 - 54) / L.fr / speed) * 1000 + 1500, fin); // 保險：事件沒來也一定收尾（中止時也會馬上收尾）
  }));
}

async function eggLottieFx(c: Ctx) {
  const { run, A, B } = c;
  const me = c.view === "victim";
  const P = me ? { x: innerWidth / 2, y: innerHeight * 0.47 } : { x: B.x, y: B.y };
  const W = z(me ? 440 * 3 : 340), k = W / 700; // 被丟的人 3 倍（老闆 2026-10-21）；發送者／旁觀者 2 倍
  const ew = Math.round(63 * k * 1.15), eh = Math.round((ew * 329) / 247); // 飛到時的大小＝第 54 格那顆蛋，接上破蛋不會跳
  const e = mk(run, "eggLottieWhole", ew, eh);
  e.style.opacity = "1";
  await flyPath(run, e, A, P, { dur: me ? 520 : 480, bend: -60, spin: 540, s0: me ? 0.45 : 0.8, s1: 1, w: ew, h: eh, ease: "cubic-bezier(.3,0,.75,.9)" });
  e.remove();
  if (run.aborted) return;
  snd(run, "egg-crack1", 1, 0.9);
  if (!me) glow(run, B.el, "mjfx-glow-hit", 1500);
  await playEggLottie(run, P, W, 1.5);
}

// ---------------- 飛拖鞋（取代潑水，老闆 2026-12-07） ----------------
// 我丟別人、別人丟別人：俯視拖鞋旋轉著走拋物線飛到名牌（和雞蛋、潑水一樣 480ms）→「啪」、名牌發光震一下、星星在名牌上繞圈約 1 秒，
//   拖鞋往回彈起再往下掉出畫面。
// 別人丟我（老闆 12-07 第二版）：鞋底從丟的人的名牌飛出來，一路旋轉、越飛越大（朝鏡頭丟過來）→ 拍在畫面中間「啪」、整個畫面輕震
//   （12-08 第三版）→ 停頓 0.1 秒、螢幕四邊閃一下、鞋底壓扁、支援的手機短震 → 黏住 → 往下滑掉出畫面；拍到的位置留一個淡鞋印，滑完淡掉。
//   鞋印角度＝拍到那一刻的角度，每次隨機（見 nextPrintTilt）。
const SLIPPER_FLY = 480, SLIPPER_STICK = 150, SLIPPER_STAR_MS = 1200, SLIPPER_DROP_MS = 1000, SLIPPER_GLOW = 1600;
const SLAP_MS = 420, SLAP_SPIN = 720;
// 拍到螢幕黏住、慢慢滑下去（老闆 2026-12-08「拍到螢幕上黏住、慢慢掉下去」；A／B 比過後選慢的）：黏 SLAP_STICK、滑 SLAP_SLIDE
export const SLAP_STICK = 800, SLAP_SLIDE = 1300;
/** SLIPPER_HITSTOP：拍到那一下的停頓；SLIDE_DRIFT／SLIDE_TILT：滑到底時往旁邊飄幾 px、多歪幾度；BUZZ_MS：手機短震多久 */
export const SLIPPER_HITSTOP = 100, SLIDE_DRIFT = 30, SLIDE_TILT = 8, BUZZ_MS = 30, EDGE_FLASH_MS = 260;
/** 鞋印只留拍到原位的一個（老闆 12-08）。12-17 老闆「鞋印深一點、停留久一點」（決策 258）：
 *  PRINT_OP 濃淡（0.6→0.85）；鞋底滑完後鞋印先全濃度留 PRINT_HOLD、再 PRINT_FADE 淡完（改前是滑的時候就開始淡、滑完 200ms 淡完）。
 *  鞋印放最底層、不跟這一則收尾：排隊照舊在鞋底滑完後 SLAP_RUN_TAIL 換下一則（和改前一樣），鞋印可以和下一則同時在畫面上 */
export const PRINT_OP = 0.85, PRINT_HOLD = 1500, PRINT_FADE = 800, SLAP_RUN_TAIL = 200;
/** 拖鞋放大（12-17 老闆「拖鞋可以大一點」）：丟別人／旁觀時飛向名牌的俯視拖鞋寬（844×390 下的 px，原本 26）；
 *  被丟時拍過來的鞋底高＝畫面高 SOLE_H（原本 0.82）×SOLE_GROW，但歪著的鞋底看得到的部分不能超出畫面高的 SOLE_FIT */
export const SLIPPER_TOP_W = 26 * 1.4, SOLE_H = 0.82, SOLE_GROW = 1.12, SOLE_FIT = 0.99;
/** 圖上看得到的部分（透明度 > 8 的範圍，PIL 量 slipper-sole.webp 690×1280、slipper-print.webp 683×1024）：
 *  寬、高佔整張圖的比例，和看得到部分的中心相對圖中心偏多少（佔整張圖的比例） */
export const SOLE_BOX = { w: 615 / 690, h: 1278 / 1280 };
export const PRINT_BOX = { w: 399 / 683, h: 927 / 1024, dx: (333.5 - 341.5) / 683, dy: (517.5 - 512) / 1024 };
/** 鞋印看得到的部分＝鞋底看得到部分的幾成（老闆 12-08：盡量跟拖鞋一樣大、不要超出去）；寬高分開算，鞋印圖比較瘦，寬度會稍微拉寬 */
export const PRINT_FIT = { w: 0.96, h: 0.97 };
/** 被丟時鞋底的高（px）：放大 SOLE_GROW 倍，但歪 tilt 度時看得到的部分（SOLE_BOX）要放得進畫面高 SOLE_FIT；寬也不超過畫面 0.9 */
export function soleHeight(tilt: number, w = innerWidth, h = innerHeight) {
  const r = (Math.abs(tilt) * Math.PI) / 180, ar = 1280 / 690;
  const tall = SOLE_BOX.h * Math.cos(r) + (SOLE_BOX.w / ar) * Math.sin(r); // 歪著時看得到的部分有多高（鞋底高的幾倍）
  return Math.min(h * SOLE_H * SOLE_GROW, (h * SOLE_FIT) / tall, w * 0.9 * ar);
}
/** 鞋印歪的角度分三段（小、中、大），每段裡再隨機；三段用洗過的一輪抽，所以連續 5 次一定三段都有 */
const TILT_BANDS: [number, number][] = [[5, 10], [16, 22], [28, 35]]; // 段和段之間至少差 6 度，才看得出不同
const tiltState = { bag: [] as number[], sides: [] as number[] };
/** 下一次鞋印的角度（度，負的往左歪、正的往右歪）。左右隨機，但同一邊最多連 2 次：連續 5 次一定左右都有 */
export function nextPrintTilt(rnd: () => number = Math.random): number {
  if (!tiltState.bag.length) {
    const b = [0, 1, 2];
    for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    tiltState.bag = b;
  }
  const [lo, hi] = TILT_BANDS[tiltState.bag.shift()!];
  const sd = tiltState.sides, forced = sd.length >= 2 && sd[sd.length - 1] === sd[sd.length - 2];
  const side = forced ? -sd[sd.length - 1] : rnd() < 0.5 ? -1 : 1;
  tiltState.sides = [...sd.slice(-1), side];
  return side * (lo + rnd() * (hi - lo));
}
async function slipper(c: Ctx) {
  const { run, A, B } = c;
  if (c.view === "victim") {
    const C = { x: innerWidth / 2, y: innerHeight * 0.5 };
    const tilt = nextPrintTilt();
    const sh = soleHeight(tilt), sw = sh / SLIPPER_SOLE_AR;
    // 起點：丟的人的名牌，大小和名牌上那隻拖鞋差不多；越接近越大（1/距離），一路轉 SLAP_SPIN 度，停在 tilt
    const s0 = Math.min(1, (z(26) * SLIPPER_TOP_AR) / sh), spin = (tilt >= 0 ? 1 : -1) * SLAP_SPIN;
    const so = mk(run, "slipperSole", sw, sh);
    so.style.opacity = "1";
    so.style.filter = "drop-shadow(0 12px 18px rgba(0,0,0,.5))";
    run.stats.anims++;
    await run.track(so.animate(sampled(SLAP_MS, (t) => {
      const e = t / SLAP_MS, s = s0 / (1 - (1 - s0) * e);
      const p = (s - s0) / (1 - s0 || 1); // 位置跟著大小走：遠的時候慢、靠近時快
      return { transform: T(A.x + (C.x - A.x) * p, A.y + (C.y - A.y) * p, s, tilt - spin * (1 - e), sw, sh) };
    }), { duration: SLAP_MS, easing: "linear", fill: "forwards" }).finished.then(() => { run.stats.done++; }, () => {}));
    if (run.aborted) return;
    snd(run, "punch2", 1.1, 1);
    shake(run, document.querySelector("[data-mj-shake]"), "mjfx-shk-s");
    edgeFlash(run);
    buzz(run);
    const t1 = SLIPPER_HITSTOP + SLAP_STICK, total = t1 + SLAP_SLIDE; // 拍到之後：停頓 → 黏住 → 滑下去
    // 滑下去：從畫面中間往下，先慢後快（像黏著被重力慢慢撕開），一邊往歪的那邊再多歪一點、微微往旁邊飄，整隻掉出下緣
    const side = tilt >= 0 ? 1 : -1, yEnd = innerHeight + Math.hypot(sw, sh) / 2 + 10;
    const at = (t: number) => {
      const e = Math.min(1, Math.max(0, (t - t1) / SLAP_SLIDE)) ** 2;
      return { x: C.x + side * z(SLIDE_DRIFT) * e, y: C.y + (yEnd - C.y) * e, r: tilt + side * SLIDE_TILT * e };
    };
    // 鞋印：拍到的位置一個（被鞋底蓋著），鞋底開始滑才露出來，滑完後全濃度再留 PRINT_HOLD、PRINT_FADE 淡完；放在最底層（鞋底下面）。
    // 大小：看得到的部分＝鞋底看得到部分的 PRINT_FIT；中心、角度對齊鞋底（圖裡的偏移照角度轉過去扣掉）
    const pw = (sw * SOLE_BOX.w * PRINT_FIT.w) / PRINT_BOX.w, ph = (sh * SOLE_BOX.h * PRINT_FIT.h) / PRINT_BOX.h;
    const rad = (tilt * Math.PI) / 180, ox = PRINT_BOX.dx * pw, oy = PRINT_BOX.dy * ph;
    const pk = T(C.x - (ox * Math.cos(rad) - oy * Math.sin(rad)), C.y - (ox * Math.sin(rad) + oy * Math.cos(rad)), 1, tilt, pw, ph);
    const pr = mk(run, "slipperPrint", pw, ph, true), pdur = total + PRINT_HOLD + PRINT_FADE;
    linger("slipperPrint", pr, [
      { transform: pk, opacity: PRINT_OP }, { transform: pk, opacity: PRINT_OP, offset: (total + PRINT_HOLD) / pdur }, { transform: pk, opacity: 0 },
    ], pdur);
    void run.wait(total + SLAP_RUN_TAIL); // 排隊：和改前一樣在鞋底滑完後 200ms 換下一則（鞋印另外留著）
    run.layer.appendChild(so); // 鞋底移回最上層（蓋過四邊閃光，和改前一樣）
    // 拍扁：停頓那 0.1 秒壓扁定住（寬一點、矮一點），黏住時彈回原狀，再滑下去
    anim(run, so, sampled(total, (t) => {
      const sq = t < SLIPPER_HITSTOP ? 1 : Math.max(0, 1 - (t - SLIPPER_HITSTOP) / 140), P = at(t);
      return { transform: `${T(P.x, P.y, 1, P.r, sw, sh).replace(/scale\([^)]*\)$/, "")}scale(${1 + 0.06 * sq},${1 - 0.09 * sq})`, opacity: 1 };
    }), { duration: total, easing: "linear" });
    return;
  }
  const dir = B.x >= A.x ? 1 : -1, w = z(SLIPPER_TOP_W), h = w * SLIPPER_TOP_AR;
  const sl = mk(run, "slipperTop", w, h);
  sl.style.opacity = "1";
  sl.style.filter = "drop-shadow(0 6px 8px rgba(0,0,0,.45))";
  const spin = dir * 900;
  await flyPath(run, sl, A, B, { dur: SLIPPER_FLY, bend: -70, spin, s0: 0.6, s1: 1, w, h, ease: "cubic-bezier(.3,0,.75,.9)" });
  if (run.aborted) return;
  snd(run, "punch1", 1.15, 0.95);
  glow(run, B.el, "mjfx-glow-hit", SLIPPER_GLOW);
  shake(run, B.el, "mjfx-shk-s");
  burst(run, "star", B, 70, "radial-gradient(circle,#fff,#fff1a0 50%,rgba(255,200,40,.2))", 320);
  slipperStars(run, B);
  // 貼在名牌上壓扁一下（SLIPPER_STICK），再彈開：往回、往上彈起，照重力往下掉出畫面（一路繼續轉）
  const vx = -dir * z(140), up = z(70), bottom = innerHeight + h, fall = bottom - B.y, all = SLIPPER_STICK + SLIPPER_DROP_MS;
  anim(run, sl, sampled(all, (t) => {
    if (t <= SLIPPER_STICK) { const q = Math.sin((t / SLIPPER_STICK) * Math.PI); return { transform: T(B.x, B.y, 1 - 0.12 * q, spin, w, h), opacity: 1 }; }
    const u = (t - SLIPPER_STICK) / SLIPPER_DROP_MS, y = B.y - up * 4 * u * (1 - u) * 0.5 + (fall + up) * u * u;
    return { transform: T(B.x + vx * u, y, 1 - 0.1 * u, spin + dir * 540 * u, w, h), opacity: u > 0.9 ? (1 - u) * 10 : 1 };
  }), { duration: all, easing: "linear" });
}
/** 名牌上星星繞一圈（飛拖鞋、拳擊打中名牌共用） */
function slipperStars(run: Run, B: Pt) {
  dizzyStars(run, B.x, B.y - z(22), z(18), z(40), z(11));
}
/** 星星繞一圈：SLIPPER_STARS 顆排成橢圓（中心 cx,cy、半徑 rx／ry、每顆寬 s），一起轉約 1 圈；後面的小、淡一點，前面的大，看起來是立體的一圈 */
function dizzyStars(run: Run, cx: number, cy: number, s: number, rx: number, ry: number) {
  const sh = s * STAR_AR;
  for (let i = 0; i < SLIPPER_STARS; i++) {
    const st = mk(run, "star", s, sh), a0 = (i / SLIPPER_STARS) * Math.PI * 2;
    anim(run, st, sampled(SLIPPER_STAR_MS, (t) => {
      const u = t / SLIPPER_STAR_MS, a = a0 + u * Math.PI * 2 * 1.1, depth = (Math.sin(a) + 1) / 2; // 1＝前面
      const fade = Math.min(1, u / 0.12, (1 - u) / 0.2);
      return { transform: T(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, 0.75 + 0.35 * depth, u * 200, s, sh), opacity: fade * (0.55 + 0.45 * depth) };
    }), { duration: SLIPPER_STAR_MS, easing: "linear" });
  }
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
    slipperStars(run, B); // 被打昏：名牌上星星繞圈（老闆 2026-12-07，和飛拖鞋同一圈）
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

// ---------------- 狗叫（小宜〈互動-狗叫-蓋章-設計規格〉v3 2-2～2-5、v4 第 9 節） ----------------
// 吉娃娃從丟的人的名牌衝到目標旁邊、狂吠 7 聲、退後淡出（全長 2.6 秒）。
// 被叫的人（和看他的觀戰者）看正面：狗停在自己名牌朝畫面中央那一側、腳踩在手牌上緣上面 4，轉成正面對著螢幕吠；
// 丟的人和其他人看側面：狗站在目標名牌朝畫面中央那一側、臉朝名牌吠。素材臉朝右，朝左就水平翻面
/** 時間表（毫秒，2-5）：跑 0～600（前 120 從 0.6 倍長大）、煞車／轉身 600～700、吠 700～2100、喘 2100～2200、退後淡出 2200～2600 */
export const DOG_T = { pop: 120, run: 600, turn: 100, bark: 1400, rest: 100, out: 400 };
export const DOG_END = DOG_T.run + DOG_T.turn + DOG_T.bark + DOG_T.rest + DOG_T.out;
/** 7 聲的時間點（間隔故意不一樣才像亂叫）；叫聲檔（7 聲疊成一個）在第一聲那一刻播 */
export const DOG_BARKS = [700, 880, 1040, 1260, 1400, 1620, 1840];
/** 每一聲撲出去再回來多久 */
export const DOG_LUNGE_MS = 140;
/** 連續圖每格多久（v4 9-1：跑步 1.9 倍速、瘋吠 1.25 倍速）和格數 */
export const DOG_FRAME = { dogRun: 35, dogBarkSide: 33, dogBarkFront: 33 } as const;
export const DOG_CELLS = { dogRun: 8, dogBarkSide: 9, dogBarkFront: 10 } as const;
/** 狗的大小（× 縮放）：側面 64、正面 112 */
export const DOG_SIDE = 64, DOG_FRONT = 112;
/** 正面狗同時最多放幾隻：3 個固定位置，往畫面中央每格差 0.5 個狗寬；新來的佔第一個空位、播完（或中止）只還自己那格；都滿了就退回側面 */
export const DOG_FRONT_MAX = 3;
const dogSlots: boolean[] = Array(DOG_FRONT_MAX).fill(false);
type DogKey = keyof typeof DOG_CELLS;
/** 畫面下方那一家（自己；觀戰時是看的那一家）的手牌，正面狗的腳踩在這排上緣上面。只認那一家的標記，別家的牌不算：
 *  麻將＝[data-mj-myhand] 裡的牌（換三張時手牌換成 [data-dz-hand]）；大老二＝[data-b2-hand]（只有自己的手牌有）；
 *  十三支＝沒轉向（rotate 0）的那一家座位裡的牌背（四家座位都有 [data-th-hand]，只有下方那家不轉）；
 *  撿紅點＝自己的手牌（z-index 20、抬起 26；海底 10～11、飛行中 40 起、底牌 5） */
const qa = (sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<HTMLElement>(sel));
const MY_HAND: Record<StampGame, () => HTMLElement[]> = {
  mahjong: () => { const sw = qa("[data-dz-hand]"); if (sw.length) return sw; const t = qa("[data-mj-myhand] .main > div, [data-mj-myhand] .drawn > div"); return t.length ? t : qa("[data-mj-myhand]"); },
  big2: () => qa("[data-b2-hand]"),
  thirteen: () => qa(".th-seat2").filter((e) => e.style.transform === "rotate(0deg)").flatMap((e) => qa("[data-th-hand] img", e)),
  pickred: () => qa(".pr-card[data-card]").filter((e) => e.style.zIndex === "20" || e.style.zIndex === "26"),
};
/** 那一排的上緣；沒有手牌（例如十三支牌都出完了）回 null，改用名牌下緣當備援 */
export function myHandTop(g: StampGame = stampGame()): number | null {
  const rs = MY_HAND[g]().map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  return rs.length ? Math.min(...rs.map((r) => r.top)) : null;
}
/** 狗的位置：腳底中點在 (x, y)、橫向 sx（負＝翻面）、縱向 sy、歪 r 度（transform-origin 50% 100%） */
const DT = (x: number, y: number, sx: number, sy: number, r: number, w: number) => `translate(${x - w / 2}px,${y - w}px) rotate(${r}deg) scale(${sx},${sy})`;
/** 連續圖：一個 div 用圖當背景，換格＝移背景位置 */
function sheet(run: Run, k: DogKey, w: number): HTMLDivElement {
  const d = document.createElement("div");
  d.className = "p";
  d.dataset.k = k;
  d.style.cssText = `width:${w}px;height:${w}px;background:url(${URL_OF[k] ?? BASE + IMG[k]}) 0 0/${DOG_CELLS[k] * 100}% 100% no-repeat;transform-origin:50% 100%;opacity:0`;
  run.layer.appendChild(d);
  run.stats.imgs++;
  return d;
}
/** 連續圖從第一格起循環 dur 毫秒（delay 之前停在第一格） */
function cycle(run: Run, d: HTMLElement, k: DogKey, dur: number, delay = 0) {
  const n = DOG_CELLS[k], one = n * DOG_FRAME[k];
  return step(run, d, [{ backgroundPosition: "0% 0" }, { backgroundPosition: `${(n / (n - 1)) * 100}% 0` }], { duration: one, iterations: dur / one, delay, easing: `steps(${n}, end)`, fill: "none" });
}
/** 名牌朝畫面中央那一側：狗寬 w、離名牌 gap 時狗的中心 x */
function dogBeside(B: Pt, w: number, gap: number) {
  const r = B.el?.getBoundingClientRect?.() ?? { left: B.x - z(44), right: B.x + z(44), top: B.y - z(22), bottom: B.y + z(22) };
  const toRight = (r.left + r.right) / 2 < innerWidth / 2;
  return { x: toRight ? r.right + gap + w / 2 : r.left - gap - w / 2, r, toRight };
}
/** 腳底點收進畫面（整隻離邊 4） */
const dogFit = (x: number, y: number, w: number): Pt => ({
  x: Math.min(innerWidth - w / 2 - 4, Math.max(w / 2 + 4, x)), y: Math.min(innerHeight - 4, Math.max(w + 4, y)),
});
/** 每一聲撲出去的量（0～1）：聲音那一刻起 DOG_LUNGE_MS 內出去再回來 */
const lunge = (ms: number) => DOG_BARKS.reduce((v, b) => (ms >= b && ms < b + DOG_LUNGE_MS ? Math.sin((Math.PI * (ms - b)) / DOG_LUNGE_MS) : v), 0);
/** 叫聲線：從嘴 m 朝 base 度散開，每道 0.6 → 1.15 倍、往外推 6、淡出（220） */
function barkLines(run: Run, m: Pt, base: number, angles: number[], len: number, thick: number, from: number) {
  for (const a of angles) {
    const d = document.createElement("div");
    d.className = "p";
    d.dataset.k = "barkLine";
    d.style.cssText = `width:${len}px;height:${thick}px;border-radius:${thick}px;background:#fff3c4;box-shadow:0 0 0 1px rgba(60,30,0,.7);opacity:0`;
    run.layer.appendChild(d);
    const rad = ((base + a) * Math.PI) / 180, at = (k: number, s: number) => T(m.x + Math.cos(rad) * (k + len / 2), m.y + Math.sin(rad) * (k + len / 2), s, base + a, len, thick);
    anim(run, d, [{ transform: at(from, 0.6), opacity: 1 }, { transform: at(from + z(6), 1.15), opacity: 0 }], { duration: 220, easing: "ease-out" });
  }
}
/** 名牌往遠離狗的方向被頂開 3 再回來（120）：用 translate 疊在名牌原本的 transform 上 */
function nudge(run: Run, el: HTMLElement | null | undefined, dx: number) {
  if (!el?.animate) return;
  run.stats.anims++;
  run.track(el.animate([{ translate: "0 0" }, { translate: `${dx}px 0`, offset: 0.4 }, { translate: "0 0" }], { duration: 120, easing: "ease-out" }).finished.then(() => { run.stats.done++; }, () => {}));
}

async function dog(c: Ctx) {
  const { run, A, B } = c;
  const slot = c.view === "victim" ? dogSlots.indexOf(false) : -1, front = slot >= 0;
  if (!MASTER.dogRun || !MASTER[front ? "dogBarkFront" : "dogBarkSide"]) { kickOptionalImgs(); glow(run, B.el, "mjfx-glow-cash", 1200); return; }
  if (OPT_SOUNDS.some((n) => !BUF[n])) kickOptionalImgs(); // 圖都有了但叫聲上次沒載到：背景補載（正在載的不重抓），這次先沒聲音
  const t0 = performance.now(), at = (ms: number) => Math.max(0, t0 + ms - performance.now()), t = DOG_T;
  const ws = z(DOG_SIDE), wf = z(DOG_FRONT);
  let end: Pt, face = 1;
  if (front) {
    const f = dogBeside(B, wf, z(8));
    end = dogFit(f.x + (f.toRight ? 1 : -1) * slot * wf * 0.5, (myHandTop() ?? f.r.bottom) - z(4), wf);
  } else {
    const s = dogBeside(B, ws, z(4));
    face = s.toRight ? -1 : 1; // 站在名牌右邊就臉朝左
    end = dogFit(s.x, s.r.bottom + z(4), ws);
  }
  if (front) dogSlots[slot] = true; // 佔住這格，finally 一定還（播完、中止都一樣）
  try {
    snd(run, "dog-bark-frenzy", 1, 0.7, at(DOG_BARKS[0]));
    // 跑：側面跑步連續圖，直線從丟的人的名牌到終點，每一步上下 4；往左跑整隻翻面（不會倒退跑）
    const start = { x: A.x, y: A.y + ws / 2 }, rf = end.x < start.x ? -1 : 1;
    const r = sheet(run, "dogRun", ws);
    r.style.opacity = "1";
    cycle(run, r, "dogRun", t.run);
    await step(run, r, sampled(t.run, (ms) => {
      const u = ms / t.run, s = 0.6 + 0.4 * smooth(ms / t.pop);
      return { transform: DT(start.x + (end.x - start.x) * u, start.y + (end.y - start.y) * u - z(4) * Math.abs(Math.sin((Math.PI * ms) / 140)), rf * s, s, 0, ws) };
    }), { duration: t.run, easing: "linear" });
    if (run.aborted) return;
    if (front) await dogFront(c, r, end, rf, wf, at); else await dogSide(c, r, end, rf, face, ws, at);
  } finally {
    if (front) dogSlots[slot] = false;
  }
}
/** 側面：煞車衝過頭 6 再彈回、轉成臉朝名牌，吠 7 聲（每聲撲向名牌 5、叫聲線 3 道、名牌被頂開 3），喘一下，退後 6 淡出 */
async function dogSide(c: Ctx, r: HTMLElement, end: Pt, rf: number, face: number, w: number, at: (ms: number) => number) {
  const { run, B } = c, t = DOG_T, from = t.run, len = DOG_END - from;
  const d = sheet(run, "dogBarkSide", w);
  d.style.opacity = "1";
  r.remove();
  cycle(run, d, "dogBarkSide", t.bark + t.rest, t.turn);
  const mouth = { x: end.x + face * (0.96 - 0.5) * w + face * z(4), y: end.y - w + 0.38 * w };
  DOG_BARKS.forEach((b) => void run.later(at(b), () => { barkLines(run, mouth, face > 0 ? 0 : 180, [-28, 0, 28], z(11), z(3), 0); nudge(run, B.el, face * z(3)); }));
  await anim(run, d, sampled(len, (ms) => {
    const abs = from + ms, outAt = DOG_END - t.out;
    let dx = 0, o = 1;
    if (abs < from + t.turn) dx = rf * z(6) * Math.sin((Math.PI * (abs - from)) / t.turn);
    else if (abs < outAt) dx = face * z(5) * lunge(abs);
    else { const u = (abs - outAt) / t.out; dx = -face * z(6) * u; o = 1 - u; }
    return { transform: DT(end.x + dx, end.y, abs < from + t.turn / 2 ? rf : face, 1, 0, w), opacity: o };
  }), { duration: len, easing: "linear" });
}
/** 正面：側面狗橫向壓扁到 0（50），換成正面狗從 0.5 倍彈到 1.1 再回 1（50＋80）；
 *  吠 7 聲（每聲放大到 1.14 倍、隨機歪 −8～＋8 度、叫聲線 5 道，第 3、6 聲畫面震一下），喘一下，縮到 0.8 倍淡出 */
async function dogFront(c: Ctx, r: HTMLElement, end: Pt, rf: number, w: number, at: (ms: number) => number) {
  const { run } = c, t = DOG_T, from = t.run + 50, len = DOG_END - from, ws = z(DOG_SIDE);
  anim(run, r, [{ transform: DT(end.x, end.y, rf, 1, 0, ws) }, { transform: DT(end.x, end.y, 0, 1, 0, ws) }], { duration: 50, easing: "ease-in" });
  await run.wait(at(from));
  if (run.aborted) return;
  const d = sheet(run, "dogBarkFront", w);
  d.style.filter = "drop-shadow(0 5px 7px rgba(0,0,0,.55))";
  d.style.opacity = "1";
  cycle(run, d, "dogBarkFront", t.bark + t.rest, t.run + t.turn - from);
  const tilt = DOG_BARKS.map(() => rand(-8, 8));
  const mouth = { x: end.x, y: end.y - w + 0.45 * w };
  DOG_BARKS.forEach((b, i) => void run.later(at(b), () => {
    barkLines(run, mouth, -90, [-50, -25, 0, 25, 50], z(16), z(4), w * 0.32);
    if (i === 2 || i === 5) shake(run, document.querySelector("[data-mj-shake]"));
  }));
  await anim(run, d, sampled(len, (ms) => {
    const abs = from + ms, outAt = DOG_END - t.out;
    let s = 1, rot = 0, o = 1;
    if (abs < from + 50) s = 0.5 + 0.6 * ((abs - from) / 50);
    else if (abs < from + 130) s = 1.1 - 0.1 * ((abs - from - 50) / 80);
    else if (abs < outAt) { const L = lunge(abs), i = DOG_BARKS.findIndex((b) => abs >= b && abs < b + DOG_LUNGE_MS); s = 1 + 0.14 * L; rot = i >= 0 ? tilt[i] * L : 0; }
    else { const u = (abs - outAt) / t.out; s = 1 - 0.2 * u; o = 1 - u; }
    return { transform: DT(end.x, end.y, s, s, rot, w), opacity: o };
  }), { duration: len, easing: "linear" });
}
// ---------------- 蓋章（小宜〈互動-狗叫-蓋章-設計規格〉v4：3-2、3-3、3-4、9-2、9-3） ----------------
/** 滿版印痕：邊長（紅框外緣）＝min(畫面高 × 該款比例, 畫面寬 × 50%)，中心在畫面寬 50%、高 cy（3-3 v3；各款數字 v5 第 10 節，讓停留的印痕壓手牌 ≤ 1/3） */
export type StampGame = "mahjong" | "big2" | "thirteen" | "pickred";
export const STAMP_GAME: Record<StampGame, { h: number; cy: number }> = {
  mahjong: { h: 0.76, cy: 0.44 },
  big2: { h: 0.6, cy: 0.36 },
  thirteen: { h: 0.72, cy: 0.42 },
  pickred: { h: 0.64, cy: 0.37 },
};
export const STAMP_SIDE_W = 0.5;
/** 看網址第一段是哪一款（/big2、/thirteen、/pickred…，觀戰頁、試玩頁也在各自底下）；認不出來照麻將 */
export function stampGame(path = globalThis.location?.pathname ?? ""): StampGame {
  const g = path.split("/")[1];
  return g === "big2" || g === "thirteen" || g === "pickred" ? g : "mahjong";
}
export const stampSide = (w = innerWidth, h = innerHeight, g: StampGame = "mahjong") => Math.min(h * STAMP_GAME[g].h, w * STAMP_SIDE_W);
/** 印痕圖顯示＝邊長 × 1.098（圖四周有白邊和暈，紅框在正中、邊長＝顯示寬 / 1.098） */
export const STAMP_PRINT_IMG = 1.098;
/** 印章底面圖：寬＝印痕邊長 × 1.134；錨點（圖裡印痕方框的中心）在圖寬 50%、圖高 60.38%；方框在圖裡左上 (35.8, 196.3)、邊長 534.8（606×768 圖，9-2） */
export const STAMP_BOTTOM_W = 1.134, STAMP_BOTTOM_OY = 0.6038, STAMP_BOTTOM_BOX = { x: 35.8 / 606, y: 196.3 / 768, s: 534.8 / 606 };
/** 名牌小章邊長、玉獅寬（×縮放，3-3、3-4） */
export const STAMP_SMALL = 72, STAMP_BODY_W = 56;
/** 滿版時間表（毫秒，9-3）：飛來、砸中、壓住、彈開；印痕在「飛來＋砸中」那一刻出現、停 HOLD、淡出 FADE。
 *  飛來比照飛拖鞋被丟視角（SLAP_MS 420、越近越快）——老闆 2026-12-26 嫌原本 380 直線太匆忙 */
export const STAMP_T = { fly: 420, slam: 90, press: 60, pop: 220, hold: 1500, fade: 400 };
/** 名牌小章時間表（毫秒，3-2）：飛到名牌上方、砸下、玉獅抬起淡出；小章停 HOLD、淡出 FADE。飛比照飛拖鞋其他人視角（SLIPPER_FLY 480） */
export const STAMP_ST = { fly: 480, slam: 90, lift: 200, hold: 1500, fade: 400 };
/** 飛行弧高（× 縮放，照飛拖鞋 flyPath 的 bend 70）、飛行中最多往前傾幾度（不轉圈） */
export const STAMP_BEND = 70, STAMP_LEAN = 8;
/** 弧線控制點：和 flyPath 同一種算法（垂直方向 bend＋往上 0.4 bend），但一律往上拱（像丟過來的拋物線，不會往下兜） */
function stampArc(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, bd = z(STAMP_BEND);
  let nx = -dy / len, ny = dx / len;
  if (ny > 0) { nx = -nx; ny = -ny; }
  return { x: (a.x + b.x) / 2 + nx * bd, y: (a.y + b.y) / 2 + ny * bd - bd * 0.4 };
}
const bez = (a: number, k: number, b: number, u: number) => (1 - u) * (1 - u) * a + 2 * (1 - u) * u * k + u * u * b;
const STAMP_SHADOW = "drop-shadow(0 0 2.5px rgba(255,236,190,.6)) drop-shadow(0 8px 10px rgba(0,0,0,.5))";
/** 這一次印痕歪幾度（負往左、正往右，不會剛好正的）：滿版 3～6 度、小章 4～10 度 */
export function nextStampTilt(big: boolean, rnd: () => number = Math.random): number {
  const [lo, hi] = big ? [3, 6] : [4, 10];
  return (rnd() < 0.5 ? -1 : 1) * (lo + rnd() * (hi - lo));
}
/** 把圖裡 (50%, oy) 那一點放在 (x, y)，繞它轉 r 度、縮放 s（圖要設 transform-origin: 50% oy） */
const AT = (x: number, y: number, s: number, r: number, w: number, h: number, oy: number) =>
  `translate(${x - w / 2}px,${y - h * oy}px) rotate(${r}deg) scale(${s})`;
/** 同一個元素接著播下一段（不拿掉；最後一段用 anim 拿掉） */
function step(run: Run, el: HTMLElement, frames: Keyframe[], opt: KeyframeAnimationOptions) {
  run.stats.anims++;
  return run.track(el.animate(frames, { fill: "forwards", ...opt }).finished.then(() => { run.stats.done++; }, () => {}));
}
/** 印痕和墨點停留、淡出（從出現那一刻算） */
const holdFade = (hold: number, fade: number): [Keyframe[], KeyframeAnimationOptions] =>
  [[{ opacity: 1 }, { opacity: 1, offset: hold / (hold + fade) }, { opacity: 0 }], { duration: hold + fade, easing: "linear" }];
/** 素材沒載到：只亮目標名牌（不連累別的互動），背景補載下次用 */
function stampMissing(c: Ctx, keys: ImgKey[]) {
  if (keys.every((k) => MASTER[k])) return false;
  kickOptionalImgs();
  glow(c.run, c.B.el, "mjfx-glow-hit", 1000);
  return true;
}

/** 被蓋的人（和看他的觀戰者）：底面朝自己飛來、放大 → 砸中疊齊印痕 → 壓住（震動、墨點）→ 彈開露出印痕，印痕停 1.5 秒 */
async function stampFull(c: Ctx) {
  const { run, A } = c;
  if (stampMissing(c, ["stampBottom", "stampPrint"])) return;
  const g = stampGame(), S = stampSide(innerWidth, innerHeight, g), C = { x: innerWidth / 2, y: innerHeight * STAMP_GAME[g].cy }, tilt = nextStampTilt(true), t = STAMP_T;
  // 印痕先建＝排在底面下面；砸中後才出現（被底面蓋著），彈開時露出來，位置不動
  const pw = S * STAMP_PRINT_IMG;
  const pr = mk(run, "stampPrint", pw, pw);
  pr.style.transform = T(C.x, C.y, 1, tilt, pw, pw);
  const bw = S * STAMP_BOTTOM_W, bh = bw * (768 / 606); // 對齊數字是照這張 606×768 的圖算的，高寬比固定（換圖要一起重算 STAMP_BOTTOM_*）
  const b = mk(run, "stampBottom", bw, bh);
  b.style.transformOrigin = `50% ${STAMP_BOTTOM_OY * 100}%`;
  b.style.filter = STAMP_SHADOW;
  const at = (x: number, y: number, s: number, r: number) => AT(x, y, s, r, bw, bh, STAMP_BOTTOM_OY);
  snd(run, "bill-swish", 0.8, 0.7); // 破風（還沒有專用音效，先用現有的）
  // 飛來（比照飛拖鞋）：錨點從丟的人的名牌沿往上拱的弧線到印痕中心；0.12 → 1.35 倍，大小照 1/距離長（遠的時候慢、靠近才快＝蓄力），
  // 位置跟著大小走；不轉圈，只往飛的方向前傾 STAMP_LEAN°、越近越正，到了剛好是歪斜角度；前 80 淡入
  const k = stampArc(A, C), s0 = 0.12, s1 = 1.35, lean = (C.x >= A.x ? 1 : -1) * STAMP_LEAN;
  step(run, b, [{ opacity: 0 }, { opacity: 1 }], { duration: 80 });
  await step(run, b, sampled(t.fly, (ms) => {
    const e = ms / t.fly, s = 1 / (1 / s0 + (1 / s1 - 1 / s0) * e), p = (s - s0) / (s1 - s0);
    return { transform: at(bez(A.x, k.x, C.x, p), bez(A.y, k.y, C.y, p), s, tilt + lean * (1 - p)) };
  }), { duration: t.fly, easing: "linear" });
  if (run.aborted) return;
  snd(run, "punch2", 0.8, 1); // 重擊
  await step(run, b, [{ transform: at(C.x, C.y, 1.35, tilt) }, { transform: at(C.x, C.y, 1, tilt) }], { duration: t.slam, easing: "cubic-bezier(.6,0,1,1)" });
  if (run.aborted) return;
  // 壓住：印痕出現（被底面蓋著）、畫面震動、墨點噴出
  pr.style.opacity = "1";
  anim(run, pr, ...holdFade(t.hold, t.fade));
  shake(run, document.querySelector("[data-mj-shake]"));
  inkDots(run, C, S);
  await step(run, b, [{ transform: at(C.x, C.y, 1, tilt) }, { transform: at(C.x, C.y, 0.97, tilt), offset: 0.5 }, { transform: at(C.x, C.y, 1, tilt) }], { duration: t.press });
  if (run.aborted) return;
  // 彈開：往觀眾方向放大、淡出，再多轉 8°、錨點往上 20
  await anim(run, b, [{ transform: at(C.x, C.y, 1, tilt), opacity: 1 }, { transform: at(C.x, C.y - z(20), 1.45, tilt + 8), opacity: 0 }], { duration: t.pop, easing: "ease-out" });
}
/** 6～8 顆紅墨點從印痕四周噴出去、250 內停住，跟印痕一起停留、淡出 */
function inkDots(run: Run, C: Pt, S: number) {
  const n = 6 + Math.floor(Math.random() * 3), t = STAMP_T, all = t.hold + t.fade;
  for (let i = 0; i < n; i++) {
    const a = ((i + rand(-0.3, 0.3)) / n) * Math.PI * 2, r1 = S * rand(0.6, 0.75), d = z(rand(5, 11));
    const dot = document.createElement("div");
    dot.className = "p";
    dot.dataset.k = "inkDot";
    dot.style.cssText = `width:${d}px;height:${d}px;border-radius:50%;background:rgba(209,50,31,.92);box-shadow:0 0 0 1.5px rgba(255,243,214,.9)`;
    run.layer.appendChild(dot);
    const p = (r: number, s: number) => T(C.x + Math.cos(a) * r, C.y + Math.sin(a) * r, s, 0, d, d);
    anim(run, dot, [
      { transform: p(S * 0.45, 0.4), opacity: 1 }, { transform: p(r1, 1), opacity: 1, offset: 250 / all },
      { transform: p(r1, 1), opacity: 1, offset: t.hold / all }, { transform: p(r1, 1), opacity: 0 },
    ], { duration: all, easing: "linear" });
  }
}

/** 丟的人和其他人：玉獅側面沿弧線飛到目標名牌上方 → 砸下 → 名牌抖、紅框亮、留下小章 → 玉獅抬起淡出，小章停 1.5 秒 */
async function stampSmall(c: Ctx) {
  const { run, A, B } = c;
  if (stampMissing(c, ["stampBody", "stampPrintS"])) return;
  const side = z(STAMP_SMALL), pw = side * STAMP_PRINT_IMG, tilt = nextStampTilt(false), t = STAMP_ST;
  // 小章在目標名牌正中；會超出畫面時整顆收進畫面、離邊 2（照歪著時看得到的白邊外框算）
  const rad = (Math.abs(tilt) * Math.PI) / 180, half = (side * 1.036 * (Math.cos(rad) + Math.sin(rad))) / 2 + 2;
  const fit = (v: number, max: number) => Math.min(max - half, Math.max(half, v));
  const P = { x: fit(B.x, innerWidth), y: fit(B.y, innerHeight) };
  const pr = mk(run, "stampPrintS", pw, pw);
  pr.style.transform = T(P.x, P.y, 1, tilt, pw, pw);
  // 玉獅：下緣中點當錨點，砸下時下緣對齊小章下緣、和小章同角度
  const bw = z(STAMP_BODY_W), bh = bw * arOf("stampBody", 1024 / 738);
  const b = mk(run, "stampBody", bw, bh);
  b.style.transformOrigin = "50% 100%";
  b.style.filter = STAMP_SHADOW;
  b.style.opacity = "1";
  const at = (x: number, y: number, s: number, r: number) => AT(x, y, s, r, bw, bh, 1);
  const land = { x: P.x, y: P.y + side / 2 }, top = { x: land.x, y: land.y - z(34) };
  snd(run, "bill-swish", 0.9, 0.35);
  // 沿往上拱的弧線飛到名牌上方（時間、弧高、緩動比照飛拖鞋其他人視角），不轉圈：一路慢慢傾到小章的角度
  const k = stampArc(A, top);
  const fr: Keyframe[] = [];
  for (let i = 0; i <= 12; i++) {
    const u = i / 12;
    fr.push({ transform: at(bez(A.x, k.x, top.x, u), bez(A.y, k.y, top.y, u), 0.6 + 0.4 * u, tilt * u) });
  }
  await step(run, b, fr, { duration: t.fly, easing: "cubic-bezier(.3,0,.75,.9)" });
  if (run.aborted) return;
  snd(run, "punch1", 0.85, 0.6); // 比滿版小聲
  await step(run, b, [{ transform: at(top.x, top.y, 1, tilt) }, { transform: at(land.x, land.y, 1, tilt) }], { duration: t.slam, easing: "cubic-bezier(.6,0,1,1)" });
  if (run.aborted) return;
  pr.style.opacity = "1";
  anim(run, pr, ...holdFade(t.hold, t.fade));
  glow(run, B.el, "mjfx-glow-hit", 1300);
  shake(run, B.el);
  await anim(run, b, [{ transform: at(land.x, land.y, 1, tilt), opacity: 1 }, { transform: at(land.x, land.y - z(30), 1, tilt), opacity: 0 }], { duration: t.lift, easing: "ease-out" });
}

/** 每一種明寫播哪一支；不認得的（舊版、新版混著開）回 null＝不播 */
function workOf(kind: FxKind, c: Ctx, crack: boolean): Promise<unknown> | null {
  switch (kind) {
    case "love": return stream(c);
    case "cash": return cash(c);
    case "egg": return egg(c);
    case "slipper": return slipper(c);
    case "punch": return punch(c, crack);
    case "clap": return clap(c);
    case "dog": return dog(c);
    case "stamp": return c.view === "victim" ? stampFull(c) : stampSmall(c);
    default: return null;
  }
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
// 輕組同時最多 4 則：一桌 4 個人、輕組發送冷卻 3.5 秒（決策 329），比每則播放時間長（愛心約 2 秒、砸錢 3 秒、拍手約 2.5 秒，
// 實際含收尾約 3.05 秒內），同一人上一則播完才會來下一則，所以正常同一時間最多 4 則；超過的不播、記在 fxLog（light_full）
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
const emit = () => listeners.forEach((l) => l());
export const isFxBusy = () => current != null || queue.length > 0 || lights.size > 0;
/** 現在同時在播幾則（音量用） */
const playing = () => lights.size + (current ? 1 : 0);

/** 最底層：留得比一則特效久的東西（被拖鞋打的鞋印）放這裡，壓在所有特效下面，排隊換下一則時不會被收掉。
 *  要用時才建（放在特效層最前面＝最下面），裡面空了就拿掉；平常特效層裡只有各則自己的子圖層 */
let underEl: HTMLElement | null = null;
function under(): HTMLElement {
  if (!underEl) {
    underEl = document.createElement("div");
    underEl.style.cssText = "position:absolute;inset:0;pointer-events:none";
    const l = layerEl as HTMLElement & { prepend?: HTMLElement["prepend"] };
    if (l.prepend) l.prepend(underEl); else l.appendChild(underEl); // 測試的假 DOM 沒有 prepend
  }
  return underEl;
}
export function setFxLayer(el: HTMLElement | null) { layerEl = el; underEl = null; }

const GLOW = ["mjfx-glow-love", "mjfx-glow-cash", "mjfx-glow-hit", "mjfx-shk", "mjfx-shk-s"];
/** 全部清乾淨（只在中止時用）：取消所有動畫、清空特效層、拿掉名牌上的發光和抖動、池子補滿 */
export function clearFx() {
  if (layerEl) {
    layerEl.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    layerEl.replaceChildren();
  }
  underEl = null;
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
  if (!isFxKind(job.kind)) return false; // 不認得的種類：安靜略過（不記 fxLog、不排隊）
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
  const work = workOf(job.kind, c, job.crack);
  if (work) run.p.push(work.catch(() => {}));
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
