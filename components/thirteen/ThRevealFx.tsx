"use client";
// 十三支亮牌特效層（小宜 v5 §1、§3，v4 §4～5）：開始比牌、衝三／鐵支／同花順／五龍、打槍、全壘打、場內全壘打。
// 只用老闆的素材（public/tiles/thirteen/fx），程式只做移動、縮放、旋轉、透明度；不做晃動、震動（老闆 2026-11-18）。
// 小宜 v7（老闆 2026-11-18）：大字（開始比牌、衝三、鐵支、同花順、五龍、全壘打）和棒球改用 v2——素材整理時已去黑底、四邊羽化成實心透明圖，
//   一般疊加、畫在牌上面（screen 疊在象牙白牌面會被洗掉）；衝三等四種出現在那一家那副牌上；全壘打 2.8 秒全螢幕（爆發、煙火用 screen 鋪滿）
// 每段特效掛上去時記下「已經播了幾毫秒」當負的 animation-delay：重新整理、晚一點才看到也從對的那一刻接著播。
// 位置照牌桌上四家那組牌的實際中心算（DOM 量），手機、桌機一樣。
import { useLayoutEffect, useState } from "react";
import type { PatternFx, Step } from "./revealTimeline";
import { POS_BY_OFFSET, type Pos } from "./ThTable";
import { CARD_BACK_SRC } from "../gameTable/cardArt";
import { whenScreenImagesLoaded } from "@/lib/perf/tableFirst";
import { stageScale } from "./stageScale";
import { fxBaseWidth, fxCenter, fxWidth } from "../gameTable/fanLayout";
import { ghostVoiceList, preloadList, voiceList } from "./sfx";
import { loadBuffer } from "../gameTable/thAudio";

const FX = "/tiles/thirteen/fx";
const DESKTOP = "(min-width: 1100px) and (min-height: 700px)";

/** 素材版本：去黑底實心的是 v2，其他 v1；大牌大字 v3＝老闆 2026-11-20 新圖（去背、四邊羽化，彩金三種是新增的；彩金牌外框 8-jp-frame 試過不加） */
const VER: Record<string, string> = { start: "v2", chongsan: "v3", tiezhi: "v3", tonghuashun: "v3", wulong: "v3", jpchongsan: "v3", jphulu: "v3", jptiezhi: "v3", "ghostchongsan-red": "v1", "ghostchongsan-purple": "v1", "ghostchongsan-green": "v1", "ghostchongsan-word": "v1", "ghostchongsan-burst": "v1", "ghostwulong-green": "v2", "ghostwulong-purple": "v2", "ghostwulong-red": "v2", "ghostwulong-jester": "v2", "wulong-word": "v4", homerun: "v2", ball: "v2", hrbatter: "v2", gun: "v2" }; // hrbatter v2＝老闆第 12 輪新揮棒圖（腳清楚）；gun v2＝老闆 2026-11-28 漫畫風黑手套握左輪（去背）；hrfield、hrstar、hrready 是 v1
export const fxSrc = (name: string, size: "m" | "d") => `${FX}/th-fx-${name}.${VER[name] ?? "v1"}.${size}.webp`;
/** 每張特效圖的長寬比（.m 的像素；.d 同比例，差不到 1%）。老馬 2026-11-22 修「大字只出現一半、偏到下半部」：
 *  特效的 CSS 只給寬、高跟著圖，動畫用 translate(-50%,-50%) 置中。圖還沒載完時高度是 0，iPhone Safari 在動畫開始那一刻
 *  就把 -50% 換成固定的 0px（圖載完也不重算），整張圖的上緣就停在正中線、往下長——第一次播、特效圖還沒載完時就會發生。
 *  先給長寬比，圖還沒載完就有正確的高度。換素材時要一起改這裡（tests/_thirteen-fx-aspect.ts 會比對實際檔案） */
export const FX_AR: Record<string, [number, number]> = {
  start: [1400, 515], chongsan: [990, 622], tiezhi: [1000, 551], tonghuashun: [1000, 372], wulong: [1000, 516],
  jpchongsan: [1000, 529], jphulu: [1000, 532], jptiezhi: [1000, 490], gun: [440, 200], muzzle: [336, 232], bullet: [1024, 191],
  hrready: [458, 640], ball: [1200, 450], homerun: [1500, 562],
  burst: [1600, 893], fireworks: [1600, 893], hrfield: [1376, 768], hrbatter: [980, 1080], hrstar: [360, 360],
  ihrfield: [1376, 768], ihrstand: [640, 894], ihrkneel: [900, 1012], ihrword: [1500, 556],
  "wulong-center": [720, 445], "wulong-inner": [620, 432], "wulong-outer": [660, 383], "wulong-word": [500, 319], "ghostwulong-word": [700, 294],
  "ghostchongsan-red": [360, 494], "ghostchongsan-purple": [380, 498], "ghostchongsan-green": [360, 501], "ghostchongsan-word": [760, 339], "ghostchongsan-burst": [720, 366],
  "ghostwulong-green": [800, 453], "ghostwulong-purple": [800, 453], "ghostwulong-red": [800, 453], "ghostwulong-jester": [800, 453],
};
/** 第四版五龍墩上演出（小宜規格 2026-12-10 §3，決策 88～90）用的圖。正五龍是第九版「五龍聚首」（決策 104～108）：老闆的三張長身金龍（中間、內側、外側；內外側左邊那條是同一張翻面），五條各自一層，加字；鬼五龍是第七版（決策 94）：
 *  老闆的「鬼面丑角馭五龍」原圖拆成青綠龍、藍紫龍、紅龍、丑角四層（畫布一樣大，疊起來就是原圖），加字 */
export const V4_PARTS = {
  wulong: { center: "wulong-center", inner: "wulong-inner", outer: "wulong-outer", word: "wulong-word" },
  ghostwulong: { dg: "ghostwulong-green", dp: "ghostwulong-purple", dr: "ghostwulong-red", jk: "ghostwulong-jester", word: "ghostwulong-word" },
  /** 鬼衝三第三版（決策 118、122）：紅、綠、藍紫三個丑角各一層＋字＋三色鬼火爆光 */
  ghostchongsan: { r: "ghostchongsan-red", g: "ghostchongsan-green", p: "ghostchongsan-purple", word: "ghostchongsan-word", burst: "ghostchongsan-burst" },
} as const;
/** 手機用 .m、桌機用 .d（同一套 CSS 尺寸，桌機圖比較大）。aspect-ratio 用 auto：圖載完照圖本身的比例，載完前用 FX_AR */
function Pic({ name, className, style }: { name: string; className?: string; style?: React.CSSProperties }) {
  const ar = FX_AR[name];
  return (
    <picture>
      <source media={DESKTOP} srcSet={fxSrc(name, "d")} />
      <img src={fxSrc(name, "m")} alt="" draggable={false} className={className} style={ar ? { aspectRatio: `auto ${ar[0]} / ${ar[1]}`, ...style } : style} />
    </picture>
  );
}

export const FX_NAMES = ["start", "chongsan", "tiezhi", "tonghuashun", "wulong", "jpchongsan", "jphulu", "jptiezhi", "gun", "muzzle", "bullet", "hrready", "ball", "homerun", "burst", "fireworks", "hrfield", "hrbatter", "hrstar", "ihrfield", "ihrstand", "ihrkneel", "ihrword"];
/** 牌桌上的彈孔（ThTable HOLE_SRC、HOLE_BIG_SRC）和結算的小彈孔（ThResult HOLE）：檔名要跟那兩個檔一樣（tests/_thirteen-preload-early.ts 比對） */
export const EARLY_IMGS = ["/tiles/thirteen/fx/th-fx-hole.v2.d.webp", "/tiles/thirteen/fx/th-fx-hole.v2.m.webp", "/tiles/thirteen/fx/th-fx-hole1.v1.m.webp"];
/** 載一張圖；signal 中止時清掉 src（瀏覽器會取消還沒下載完的請求）並馬上結束。回傳有沒有載成功 */
const loadImg = (src: string, signal?: AbortSignal) => new Promise<boolean>((done) => {
  const img = new Image();
  const stop = () => { img.onload = img.onerror = null; img.src = ""; done(false); };
  signal?.addEventListener("abort", stop, { once: true });
  img.onload = () => { signal?.removeEventListener("abort", stop); img.decode().catch(() => {}).finally(() => done(true)); };
  img.onerror = () => { signal?.removeEventListener("abort", stop); done(false); }; // 載不到也不卡住牌局
  img.src = src;
});
const onAbort = (signal: AbortSignal) => new Promise<void>((r) => { if (signal.aborted) r(); else signal.addEventListener("abort", () => r(), { once: true }); });
/** 這一輪提早抓：ctl 只管這一輪（換房、重進是新的一輪，舊的中止不會動到新的） */
let early: { ctl: AbortController; p: Promise<void> } | null = null;
/** 還要提早抓的人數：等人房、理牌、牌桌（ThWaiting／ThArrange／ThTable 經 holdRevealEarly）各算一個，卸載就放手（審伯 R1 第二輪：不再有永久持有者） */
let earlyHolders = 0;
/** 已經載成功的彈孔圖：中止後重進不重抓（音效、配音由 thAudio 的快取去重） */
const earlyImgsOk = new Set<string>();
/** 理牌開始後換成「亮牌圖載完」：提早抓還沒抓完的，等亮牌圖好了才接著抓（慢速 4G 等人時間短時，不跟亮牌圖搶網路） */
let earlyGate: Promise<unknown> = Promise.resolve();
const EARLY_BATCH = 4;
/** 提早抓（阿妍〈預先載入素材〉卡 C）：正式會播的亮牌音效、全部牌型配音、彈孔圖（約 0.7MB）。
 *  等人房一打開就叫（ThWaiting 經 holdRevealEarly；一樣等牌面先載完），一次 4 個；第一批（開始比牌等短音效）馬上抓，之後每批先看 earlyGate：
 *  理牌開始了就等亮牌圖載完才繼續。理牌中才進來（重新整理、斷線回來）的人由 preloadRevealFx 補叫。
 *  中止（最後一位等人的人離房，審伯 R1）：不再開始下一批、取消還沒載完的彈孔圖，等的人馬上結束；下次再叫是新的一輪，只補沒載成功的 */
export function preloadRevealEarly(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (!early) {
    const ctl = new AbortController(), signal = ctl.signal, stopped = onAbort(signal);
    const run = async () => {
      await Promise.race([whenScreenImagesLoaded(), stopped]); // 牌優先：大廳先載的牌面好了才開始
      const jobs = [...preloadList().map((src) => () => loadBuffer(src)), ...voiceList().map((src) => () => loadBuffer(src)),
        ...EARLY_IMGS.filter((src) => !earlyImgsOk.has(src)).map((src) => () => loadImg(src, signal).then((ok) => { if (ok) earlyImgsOk.add(src); }))];
      for (let i = 0; i < jobs.length; i += EARLY_BATCH) {
        if (i) await Promise.race([earlyGate, stopped]);
        if (signal.aborted) return;
        await Promise.race([Promise.all(jobs.slice(i, i + EARLY_BATCH).map((j) => j())), stopped]);
      }
    };
    early = { ctl, p: run() };
  }
  return early.p;
}
/** 畫面持有提早抓（等人房、理牌、牌桌的 effect）：回傳放手函式。最後一位放手時中止這一輪。
 *  放手後等一個 microtask 才判斷：同一次畫面更新裡換畫面（等人房→理牌→牌桌、換房）由新畫面接手，不會中止 */
export function holdRevealEarly(): () => void {
  earlyHolders++;
  void preloadRevealEarly();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    earlyHolders--;
    queueMicrotask(() => {
      if (earlyHolders > 0 || !early) return;
      early.ctl.abort();
      early = null;
    });
  };
}
/** 要「載好才播」的新圖（審伯 23e5d7c R2 的標準）：鬼衝三、第四版正五龍、鬼五龍。一組圖全部下載完而且解碼成功才算好；
 *  播的那一刻還沒好（還在下載、下載失敗、解碼失敗）就整段照舊圖播（鬼衝三→衝三、新五龍／鬼五龍→舊五龍），不會空白、半張圖或中途換圖 */
type FxSet = "ghostchongsan" | "wulong" | "ghostwulong";
const SET_NAMES: Record<FxSet, string[]> = { ghostchongsan: Object.values(V4_PARTS.ghostchongsan), wulong: Object.values(V4_PARTS.wulong), ghostwulong: Object.values(V4_PARTS.ghostwulong) };
const fxDecoded = new Set<string>();
const fxLoading = new Map<string, Promise<boolean>>();
const loadDecoded = (src: string) => new Promise<boolean>((done) => {
  const img = new Image();
  img.onload = () => { img.decode().then(() => done(true), () => done(false)); };
  img.onerror = () => done(false);
  img.src = src;
});
const setSrcs = (set: FxSet) => SET_NAMES[set].map((n) => fxSrc(n, isDesktop() ? "d" : "m"));
/** 一張圖：已好直接回 true；失敗的下次再叫會重試 */
function loadOnce(src: string): Promise<boolean> {
  if (fxDecoded.has(src)) return Promise.resolve(true);
  let p = fxLoading.get(src);
  if (!p) {
    p = loadDecoded(src).then((ok) => { fxLoading.delete(src); if (ok) fxDecoded.add(src); return ok; });
    fxLoading.set(src, p);
  }
  return p;
}
/** 開始下載這台裝置尺寸的一組圖 */
export function preloadFxSet(set: FxSet): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  return Promise.all(setSrcs(set).map(loadOnce)).then((r) => r.every(Boolean));
}
/** 鬼牌房才載（不放進 FX_NAMES、voiceList：彩金房不多下載）：鬼衝三和鬼五龍的圖、兩段配音；回傳鬼衝三圖好了沒 */
export function preloadGhostFx(): Promise<boolean> {
  if (typeof window !== "undefined") for (const src of ghostVoiceList()) void loadBuffer(src);
  void preloadFxSet("ghostwulong");
  return preloadFxSet("ghostchongsan");
}
/** 這組圖這台裝置的尺寸已經載好、解碼好 */
export const fxSetReady = (set: FxSet) => typeof window !== "undefined" && setSrcs(set).every((s) => fxDecoded.has(s));
/** 實際要播哪一種：wulong4／ghostwulong4＝第四版墩上演出；ghostchongsan＝鬼衝三第三版分段彈出（Ghost3Fx）；其他是一張大字圖（PatternWordFx）。掛上去那一刻決定，整段不換 */
export type FxPlay = Exclude<PatternFx, "ghostwulong"> | "wulong4" | "ghostwulong4";
export const fxToPlay = (fx: PatternFx): FxPlay =>
  fx === "ghostchongsan" ? (fxSetReady("ghostchongsan") ? fx : "chongsan")
  : fx === "wulong" ? (fxSetReady("wulong") ? "wulong4" : "wulong")
  : fx === "ghostwulong" ? (fxSetReady("ghostwulong") ? "ghostwulong4" : "wulong")
  : fx;
/** 測試用：清掉新圖的載入狀態 */
export const __resetGhostFx = () => { fxDecoded.clear(); fxLoading.clear(); };

let preloaded: Promise<void> | null = null;
/** 先把特效圖和牌背載好（理牌畫面一打開就呼叫）：第一次播的時候圖才不會還沒下載完、整段看不到。只載這台裝置那一套（手機 .m／桌機 .d） */
export function preloadRevealFx(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const srcs = [CARD_BACK_SRC, ...FX_NAMES.map((n) => fxSrc(n, isDesktop() ? "d" : "m"))]; // 牌背也先載：理牌時只看得到牌面
  // 牌優先（老馬 2026-11-21）：等理牌畫面的牌面載完才開始下載（手機約 2.8MB），4G 下手牌才不會一張張冒出來
  // 理牌開始：提早抓還沒抓完的排到亮牌圖後面；理牌中才進來、沒經過等人房的人由理牌畫面的 holdRevealEarly 補抓（第一批短音效和亮牌圖一起發，其他等亮牌圖好了）
  // 提早抓只接上畫面持有中的那一輪、不自己開新的：離房後才跑到這裡也不會再開始下載（審伯 R1 第二輪）
  preloaded ??= whenScreenImagesLoaded().then(() => { const imgs = Promise.all(srcs.map((src) => loadImg(src))); earlyGate = imgs;
    const all = Promise.all([imgs, early?.p]);
    void all.then(() => preloadFxSet("wulong")); // 第四版五龍的圖排在亮牌圖、彈孔後面（不跟它們搶；沒載好前五龍照舊圖播）
    return all; }).then(() => undefined);
  return preloaded;
}

type Pt = { x: number; y: number };
function seatCenter(pos: Pos): Pt | null {
  const el = document.querySelector(`.th-table [data-th-pos="${pos}"] [data-th-mid]`); // 中墩中間那張牌的中心（扇形 v13）
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
const tableCenter = (): Pt => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
/** 全壘打、場內全壘打的試做選項（老闆 2026-11-28）：只有特效測試頁（ThFxLab）會用 trial 屬性傳進來；正式牌局（ThReveal）不傳＝FX_FINAL。
 *  審伯 2026-11-28 R2：試做選擇不能流進正式牌局 → 不再讀 <html> 屬性或 localStorage，一律從呼叫端明確傳入 */
export type FxTrial = { ready: "old" | "new"; size: "a" | "b"; dir: "mirror" | "none" };
/** 老闆定案：預備在球場上（新）、人物甲、鏡射（右家、對家） */
export const FX_FINAL: FxTrial = { ready: "new", size: "a", dir: "mirror" };
/** 全壘打、場內全壘打要不要左右鏡射（老闆 2026-11-28「對家跟右家翻轉怪怪的」）：鏡射版右家、對家翻（老闆 2026-11-28 第三輪「鏡射修好了就繼續用鏡射」＝維持原設計；1514b94 一度改成對家不翻，老闆在預覽站發現「對家改成在左邊打擊」，改回來）；
 *  特效測試頁切成「不翻轉」時四家都不翻＝打者在左、大字在右，只靠名牌分是誰 */
const mirrorFor = (pos: Pos, trial: FxTrial) => trial.dir !== "none" && (pos === "right" || pos === "top");
/** 全壘打、場內全壘打這一家要怎麼畫：鏡射、預備在球場上（新）、人物乙案。只看參數，不讀 <html>、localStorage（審伯 R2，tests/_thirteen-inside-hr I10 鎖住） */
export const fxOpts = (pos: Pos, trial: FxTrial = FX_FINAL) => ({ flip: mirrorFor(pos, trial), ready2: trial.ready === "new", sizeB: trial.size === "b" });
const isDesktop = () => window.matchMedia(DESKTOP).matches;

/** 一段特效：掛上去那一刻算好位置和「已播毫秒」 */
function useMount<T>(make: () => T): T | null {
  const [v, setV] = useState<T | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { setV(make()); }, []);
  return v;
}

function StartFx({ elapsed: elapsed0 }: { elapsed: number }) {
  const [elapsed] = useState(elapsed0); // 掛上去那一刻就固定（之後每次重畫都改 delay 會讓動畫跳格）
  const m = useMount(() => true);
  if (!m) return null;
  return (
    <div className="th-fx-at th-fx-start-at" data-th-fx="start">
      <Pic name="start" className="th-fx th-fx-start" style={{ animationDelay: `${-elapsed}ms` }} />
    </div>
  );
}

/** 牌型特效：第四版五龍／鬼五龍（圖都載好才播）走 Wulong4Fx，其他（含沒載好的退回）是一張大字圖 */
function PatternFxView({ step, elapsed, mySeat }: { step: Extract<Step, { kind: "fx" }>; elapsed: number; mySeat: number }) {
  const [fx] = useState(() => fxToPlay(step.fx)); // 鬼衝三、新五龍、鬼五龍的圖沒載好就整段照舊圖播（掛上去那一刻決定）
  if (fx === "wulong4" || fx === "ghostwulong4") return <Wulong4Fx step={step} elapsed={elapsed} mySeat={mySeat} ghost={fx === "ghostwulong4"} />;
  if (fx === "ghostchongsan") return <Ghost3Fx step={step} elapsed={elapsed} mySeat={mySeat} />;
  return <PatternWordFx step={step} elapsed={elapsed} mySeat={mySeat} fx={fx} />;
}

/** 大字（小宜 v14 §3 分級）：五龍寬當 100%（他家 210、自己 270），同花順 90%、鐵支 80% 照寬，衝三照面積 70%（拿掉舊的框高放寬 1.5 倍）；
 *  中心＝那一家中墩中間那張牌，左右家往外移到最大瞬間也離看板 4px（fanLayout.fxCenter）。牌桌座標照 .th-table 的實際位置和倍數換成畫面座標 */
function PatternWordFx({ step, elapsed: elapsed0, mySeat, fx }: { step: Extract<Step, { kind: "fx" }>; elapsed: number; mySeat: number; fx: Exclude<FxPlay, "wulong4" | "ghostwulong4" | "ghostchongsan"> }) {
  const [elapsed] = useState(elapsed0); // 掛上去那一刻就固定（之後每次重畫都改 delay 會讓動畫跳格）
  const pos = POS_BY_OFFSET[(step.seat - mySeat + 4) % 4];
  const at = useMount(() => {
    const s = stageScale(); // v8-A：特效尺寸跟著牌桌倍數放大
    const w = fxWidth(pos, fx) * s;
    const t = document.querySelector(".th-table")?.getBoundingClientRect();
    if (!t) { const c = seatCenter(pos) ?? tableCenter(); return { x: c.x, y: c.y, w }; }
    const [cx, cy] = fxCenter(pos, fx), k = t.width / 844;
    return { x: t.left + cx * k, y: t.top + cy * k, w };
  });
  if (!at) return null;
  return (
    <div className="th-fx-at th-fx-pat-at" style={{ left: at.x, top: at.y }} data-th-fx={fx} data-th-fx-want={step.fx} data-th-fx-seat={step.seat} data-th-fx-pos={pos}>
      <Pic name={fx} className="th-fx th-fx-pat" style={{ animationDelay: `${-elapsed}ms`, width: at.w }} />
    </div>
  );
}

/** 鬼火：龍兩側三對（小宜第七版 §3 ⑧） */
const WISPS = [[-0.5, -0.05], [0.5, -0.05], [-0.3, -0.33], [0.3, -0.33], [-0.14, -0.47], [0.14, -0.47]].map(([wx, wy]) => ({ wx, wy }));
/** 鬼五龍第七版四層圖的頂端離中心點多遠（W 的倍數）：.th5-dg 等 top −0.408W（決策 95 縮成 0.96W），紅龍最後往上飄、放大約 1.07 倍，留到 0.44W */
export const GHOST_TOP = 0.44;
/** 正五龍第九版的中間龍頂端在 −0.498W，重拍、淡出放大約 1.05 倍再浮 1%，最多到 −0.53W：對家中心至少放在 0.54W＋4px（小宜第九版規格 §5） */
export const WULONG_TOP = 0.54;
/** 第四版五龍／鬼五龍（小宜 2026-12-10 §3）：位置、長度和其他大字一樣（fxCenter、1.5 秒），W＝大字基準寬（fxBaseWidth：自己 270、其他家 210）×牌桌倍數；
 *  左右家往外推照整體寬（正五龍 1.46W、鬼五龍 1.2W）；那一墩不畫外框（決策 96 老闆：不用方框） */
function Wulong4Fx({ step, elapsed: elapsed0, mySeat, ghost }: { step: Extract<Step, { kind: "fx" }>; elapsed: number; mySeat: number; ghost: boolean }) {
  const [elapsed] = useState(elapsed0);
  const pos = POS_BY_OFFSET[(step.seat - mySeat + 4) % 4];
  const at = useMount(() => {
    const s = stageScale(), w0 = fxBaseWidth(pos); // W：自己 270、其他家 210（規格 §2；舊五龍大字實際寬 fxWidth 是 229／178）
    const t = document.querySelector(".th-table")?.getBoundingClientRect();
    if (!t) { const c = seatCenter(pos) ?? tableCenter(); return { x: c.x, y: c.y, W: w0 * s }; }
    const [cx, cy] = fxCenter(pos, "wulong", w0 * (ghost ? 1.2 : 1.46)), k = t.width / 844, W = w0 * s;
    // 對家那一墩貼著畫面上緣，圖頂會被切掉，所以往下推到圖頂留 4px（其他家不會碰到）：鬼五龍圖頂 −0.408W×約 1.07、正五龍圖頂 −0.498W 最多到 −0.53W
    const y = t.top + cy * k;
    return { x: t.left + cx * k, y: Math.max(y, (ghost ? GHOST_TOP : WULONG_TOP) * W + 4), W };
  });
  if (!at) return null;
  const d = { animationDelay: `${-elapsed}ms` };
  const kind = ghost ? "th5-ghost" : "th5-wulong";
  return (
    <>
      <div className={`th-fx-at th5-at ${kind}`} style={{ left: at.x, top: at.y, "--W": `${at.W}px` } as React.CSSProperties} data-th-fx={ghost ? "ghostwulong4" : "wulong4"} data-th-fx-want={step.fx} data-th-fx-seat={step.seat} data-th-fx-pos={pos}>
        <div className="th5-halo" style={d} />
        {ghost ? (
          <>
            <div className="th5-gshade" style={d} />
            <div className="th5-dg" style={d}><Pic name={V4_PARTS.ghostwulong.dg} /></div>
            <div className="th5-dp" style={d}><Pic name={V4_PARTS.ghostwulong.dp} /></div>
            <div className="th5-dr" style={d}><Pic name={V4_PARTS.ghostwulong.dr} /></div>
            <div className="th5-jk" style={d}><Pic name={V4_PARTS.ghostwulong.jk} /></div>
            {WISPS.map((p, i) => <div key={i} className="th5-wisp" style={{ ...d, "--wx": p.wx, "--wy": p.wy } as React.CSSProperties} />)}
            <div className="th5-word" style={d}><Pic name={V4_PARTS.ghostwulong.word} /></div>
          </>
        ) : (
          <>
            <div className="th5-k th5-k-ol th5-k-flip" style={d}><Pic name={V4_PARTS.wulong.outer} /></div>
            <div className="th5-k th5-k-or" style={d}><Pic name={V4_PARTS.wulong.outer} /></div>
            <div className="th5-k th5-k-il th5-k-flip" style={d}><Pic name={V4_PARTS.wulong.inner} /></div>
            <div className="th5-k th5-k-ir" style={d}><Pic name={V4_PARTS.wulong.inner} /></div>
            <div className="th5-k th5-k-c" style={d}><Pic name={V4_PARTS.wulong.center} /></div>
            <div className="th5-flash" style={d} />
            <div className="th5-word" style={d}><Pic name={V4_PARTS.wulong.word} /></div>
          </>
        )}
      </div>
    </>
  );
}

/** 鬼衝三第三版：字從上方砸下途中（帶鬼火和煙）最高到 −0.62W，對家中心至少放在 0.62W＋4px（小宜第三版規格 §5） */
export const GHOST3_TOP = 0.62;
/** 鬼衝三第三版（小宜規格 2026-12-11，決策 118、122、123）：和第四版五龍一樣是 0×0 的點＋多層，W＝fxBaseWidth×牌桌倍數；左右家外推照整體寬 1.0W。
 *  三個丑角 0／60／120 彈出、字 300 砸到位，爆光同拍炸開、留到最後和丑角、字一起淡出（決策 123）；全程不轉 */
function Ghost3Fx({ step, elapsed: elapsed0, mySeat }: { step: Extract<Step, { kind: "fx" }>; elapsed: number; mySeat: number }) {
  const [elapsed] = useState(elapsed0);
  const pos = POS_BY_OFFSET[(step.seat - mySeat + 4) % 4];
  const at = useMount(() => {
    const s = stageScale(), w0 = fxBaseWidth(pos);
    const t = document.querySelector(".th-table")?.getBoundingClientRect();
    if (!t) { const c = seatCenter(pos) ?? tableCenter(); return { x: c.x, y: c.y, W: w0 * s }; }
    const [cx, cy] = fxCenter(pos, "chongsan", w0 * 1.0), k = t.width / 844, W = w0 * s;
    return { x: t.left + cx * k, y: Math.max(t.top + cy * k, GHOST3_TOP * W + 4), W };
  });
  if (!at) return null;
  const d = { animationDelay: `${-elapsed}ms` }, P = V4_PARTS.ghostchongsan;
  return (
    <div className="th-fx-at th5-at th3" style={{ left: at.x, top: at.y, "--W": `${at.W}px` } as React.CSSProperties} data-th-fx="ghostchongsan" data-th-fx-want={step.fx} data-th-fx-seat={step.seat} data-th-fx-pos={pos}>
      <div className="th3-shade" style={d} />
      <div className="th3-burst" style={d}><Pic name={P.burst} /></div>
      <div className="th3-j th3-j-r" style={d}><Pic name={P.r} /></div>
      <div className="th3-j th3-j-g" style={d}><Pic name={P.g} /></div>
      <div className="th3-j th3-j-p" style={d}><Pic name={P.p} /></div>
      <div className="th3-word" style={d}><Pic name={P.word} /></div>
    </div>
  );
}

/** 手拿槍 v2 上的兩個點（圖寬、圖高的比例，量自 th-fx-gun.v2）：轉輪中心＝轉向的支點；槍口＝火光、子彈出發的點 */
export const GUN_ANCHOR = [0.6757, 0.2727] as const;
export const GUN_MUZZLE = [0.9613, 0.1785] as const;
/** 手拿槍 v2 看得到的部分（去掉透明邊，量自 th-fx-gun.v2.d 840×382 的 alpha 範圍 4～809、31～351）：水平中心、下緣（圖寬、圖高的比例） */
export const GUN_VIS_CX = (4 + 809) / 2 / 840;
export const GUN_VIS_BOTTOM = 351 / 382;
/** 那一家尾墩所有牌（扇形、各自有角度）在畫面上的外框；還沒出尾墩就 null */
function tailBox(pos: Pos): { cx: number; bottom: number } | null {
  const els = document.querySelectorAll(`.th-table [data-th-pos="${pos}"] [data-th-row="back"] .th-fan-card`);
  if (!els.length) return null;
  let l = Infinity, r = -Infinity, bottom = -Infinity;
  els.forEach((el) => { const b = el.getBoundingClientRect(); l = Math.min(l, b.left); r = Math.max(r, b.right); bottom = Math.max(bottom, b.bottom); });
  return { cx: (l + r) / 2, bottom };
}
/** 手槍所有動畫（轉向、放大、翻面、後座）都繞轉輪：同一個開槍者打不同家，轉輪位置一樣、只有方向不同 */
export const GUN_ORIGIN = `${GUN_ANCHOR[0] * 100}% ${GUN_ANCHOR[1] * 100}%`;
/** 打槍一槍 0.8 秒（小宜 v8-B §7）：手槍（v2 手拿槍）出現在開槍那一家尾墩：槍口水平時，看得到的部分水平置中在尾墩、下緣切齊尾墩牌的下緣（老闆 2026-12-19 決策 296；
 *  原本轉輪放中墩正中間，手和手臂會垂到畫面外）、0～0.12 從水平轉向對方、槍口指向對方 → 0.18 火光＋後座 → 子彈光束 → 0.26 對方出牌區多一個彈孔（彈孔由 ThTable 畫，留到結算） */
function GunFx({ step, elapsed: elapsed0, mySeat }: { step: Extract<Step, { kind: "gun" }>; elapsed: number; mySeat: number }) {
  const [elapsed] = useState(elapsed0); // 掛上去那一刻就固定（之後每次重畫都改 delay 會讓動畫跳格）
  const from = POS_BY_OFFSET[(step.from - mySeat + 4) % 4], to = POS_BY_OFFSET[(step.to - mySeat + 4) % 4];
  const g = useMount(() => {
    const s = stageScale(); // v8-A：特效尺寸跟著牌桌倍數放大
    const b = seatCenter(to) ?? tableCenter();
    // v2 手拿槍（老闆 2026-11-28）：整張圖含手和手臂，寬 210（乘牌桌倍數），槍身約佔右邊 55%
    const gunW = 210 * s, gunH = gunW * FX_AR.gun[1] / FX_AR.gun[0];
    // 轉輪（轉向的支點）放哪裡（決策 296）：槍口水平時（朝右，朝左是左右鏡射）看得到的部分中心對準尾墩中心、下緣切齊尾墩牌下緣，之後繞轉輪轉向對方。
    //   朝右：看得到的中心在轉輪右邊 (GUN_VIS_CX − GUN_ANCHOR[0])×寬；朝左鏡射到左邊。下緣在轉輪下面 (GUN_VIS_BOTTOM − GUN_ANCHOR[1])×高，朝左右都一樣
    const tail = tailBox(from);
    const pivot = (f: number): Pt => tail
      ? { x: tail.cx - f * (GUN_VIS_CX - GUN_ANCHOR[0]) * gunW, y: tail.bottom - (GUN_VIS_BOTTOM - GUN_ANCHOR[1]) * gunH }
      : seatCenter(from) ?? tableCenter();
    const toward = (p: Pt) => Math.atan2(b.y - p.y, b.x - p.x);
    const flip = Math.abs(toward(pivot(1))) > Math.PI / 2 ? -1 : 1;     // 朝左打時上下翻回來，握把才會在下面（不會倒過來）
    const a = pivot(flip), ang = toward(a);
    const deg = (ang * 180) / Math.PI, turn = ((flip < 0 ? 180 : 0) - deg + 540) % 360 - 180; // 出現時槍口水平（朝左或朝右），轉這麼多度對準對方
    // 槍身中心（轉輪）對準中墩中間：圖的中心要往後、往下挪。
    // 轉向、放大、翻面、後座都繞轉輪做（transform-origin＝GUN_ANCHOR，老闆 2026-12-01「同一玩家打出去的槍位置要一樣，頂多方向不一樣」）：
    // 原本繞圖中心轉，0～0.12 秒出現、轉向的那段，轉輪會隨目標不同偏 50～145px；改繞轉輪後翻面不再移動轉輪，所以 lift 不用再乘 flip
    const push = (0.5 - GUN_ANCHOR[0]) * gunW, lift = (0.5 - GUN_ANCHOR[1]) * gunH;
    const muzzle = (GUN_MUZZLE[0] - GUN_ANCHOR[0]) * gunW; // 槍口：從槍身中心往前
    const muzzleY = (GUN_MUZZLE[1] - GUN_ANCHOR[1]) * gunH * flip;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const len = Math.max(20, dist - muzzle);
    return { a, deg, turn, flip, push, lift, gunW, gunH, muzzle, muzzleY, len, beamH: Math.max(40 * s, len / 3) };
  });
  if (!g) return null;
  const delay = { animationDelay: `${-elapsed}ms` };
  const rot = { left: g.a.x, top: g.a.y, transform: `rotate(${g.deg}deg)` };
  return (
    <>
      {/* 三層各自一個轉向的容器：黑底的 screen 要掛在最外層（容器有 transform 會自成一組，掛在裡面的圖只會跟透明的容器疊，黑底就露出來） */}
      <div className="th-fx-rot" style={rot} data-th-gun={`${step.from}-${step.to}`}>
        <div className="th-fx-gunbox" style={{ left: g.push, top: g.lift }}>
          {/* 寬高都寫明（高照素材 FX_AR）：圖還沒載完時 translate(-50%,-50%) 也照對的大小算（老馬 2026-11-22，同大字偏下的原因） */}
          <Pic name="gun" className="th-fx th-fx-gun" style={{ ...delay, width: g.gunW, height: g.gunH, transformOrigin: GUN_ORIGIN, ["--flip" as string]: g.flip, ["--turn" as string]: `${g.turn}deg` }} />
        </div>
      </div>
      <div className="th-fx-rot is-blend" style={rot}>
        <div className="th-fx-muzzle" style={{ left: g.muzzle, top: g.muzzleY }}>
          <Pic name="muzzle" className="th-fx th-fx-muzzle-img" style={delay} />
        </div>
      </div>
      <div className="th-fx-rot is-blend" style={rot}>
        <div className="th-fx-beam" style={{ left: g.muzzle, top: g.muzzleY, width: g.len, height: g.beamH }}>
          <Pic name="bullet" className="th-fx th-fx-bullet" style={delay} />
        </div>
      </div>
    </>
  );
}

/** 全壘打 5.0 秒（小宜 v9；老闆 2026-11-28 預備也要集氣、總長對齊場內全壘打，原本 3.2 秒、0.55 揮棒）：0～1.0 在打者那組牌上集氣（老闆「集氣有點太久」從 1.4 縮短）——老闆 2026-11-18 第 10 輪：只有球棒的圖換成打擊者準備姿勢圖
 * （人一直是正的，只左右鏡射面向球飛的方向：鏡射版右家、對家面向左（mirrorFor）；1.0 秒後的打擊者畫面跟著同一個方向）；
 * 1.0 擊中 → 全螢幕亮光換景成打擊者畫面（球場背景、打擊者背影在左、1.05 球從打者頭的右上方直線飛上天、1.5 變十字星、壓暗、「全壘打」大字在右、打出全壘打那一家的名牌、煙火）→ 停到 4.5 → 4.5～5.0 一起淡出（時間在 thReveal.css）。位置、大小都是畫面寬高的比例（thReveal.css .th-hr9），不跟牌桌倍數走 */
function HomeRunFx({ step, elapsed: elapsed0, mySeat, name, trial }: { step: Extract<Step, { kind: "homerun" }>; elapsed: number; mySeat: number; name: string; trial: FxTrial }) {
  const [elapsed] = useState(elapsed0); // 掛上去那一刻就固定（之後每次重畫都改 delay 會讓動畫跳格）
  const pos = POS_BY_OFFSET[(step.seat - mySeat + 4) % 4];
  const h = useMount(() => {
    const s = stageScale(); // v8-A：特效尺寸跟著牌桌倍數放大
    const a = seatCenter(pos) ?? tableCenter();
    const o = fxOpts(pos, trial), face = o.flip ? -1 : 1;
    const readyH = 200 * s, half = readyH * 0.6; // 最大放到 1.12 倍：上下各留 0.6 倍高，對家（牌在上緣）頭頂才不會出畫面
    // 預備新版（老闆 2026-11-28 定案，正式牌局固定用；審伯 R1）：預備姿勢不在牌桌上，0.3 先換景到球場、出現在揮棒打者同一個位置、集氣，1.0 交叉淡入成揮棒。
    // 舊預備（牌桌上集氣到 1.0）只剩特效測試頁選「舊」才看得到
    const ready2 = o.ready2;
    return { a, face, readyH, readyY: Math.min(Math.max(a.y, half), window.innerHeight - half), ready2, sizeB: o.sizeB };
  });
  if (!h) return null;
  const delay = { animationDelay: `${-elapsed}ms` };
  const shown = Array.from(name).length > 10 ? `${Array.from(name).slice(0, 10).join("")}…` : name; // 名字最多 10 個字（同麻將自摸）
  return (
    <>
      {/* 集氣的光（開場的全螢幕爆發圖縮小）：舊預備 0～1.0 在牌上的預備姿勢後面由小放大、越來越亮；新預備只在牌上亮 0～0.3，換景後由球場上的 th-hr9-charge 接手 */}
      <div className="th-fx-at is-blend" style={{ left: h.a.x, top: h.a.y }}>
        <Pic name="burst" className={`th-fx th-fx-charge${h.ready2 ? " is-quick" : ""}`} style={delay} />
      </div>
      {/* 打擊者準備姿勢：中心對齊那一家整組牌的中心（上下超出畫面才往內收） */}
      {/* 鏡射放在外層、固定不動（老闆第 10 輪：準備姿勢要定住）；動畫只做放大和透明度，沒有旋轉和水平位移 */}
      {!h.ready2 && (
      <div className="th-fx-at" style={{ left: h.a.x, top: h.readyY, transform: h.face < 0 ? "scaleX(-1)" : undefined }} data-th-hr-ready={pos}>
        <Pic name="hrready" className="th-fx th-fx-ready" style={{ ...delay, height: h.readyH, width: (h.readyH * FX_AR.hrready[0]) / FX_AR.hrready[1] }} />{/* 寬也寫明（照素材比例），圖沒載完也不偏 */}
      </div>
      )}
      {/* 打擊者畫面（v9 §3 圖層由下到上）：背景、壓暗、煙火（screen）、打擊者、球、星星、大字、名牌、換景亮光 */}
      {/* 集氣人物朝左（鏡射版的右家）→ 打擊者畫面也左右對調（打擊者在右、大字和名字在左），方向一致（老闆第 10 輪） */}
      <div className={`th-hr9${h.face < 0 ? " is-flip" : ""}${h.ready2 ? " is-ready2" : ""}${h.sizeB ? " is-size-b" : ""}`} data-th-homerun={step.seat} data-th-hr-flip={h.face < 0 ? 1 : 0} style={delay}>
        <Pic name="hrfield" className="th-hr9-field" style={delay} />
        <div className="th-hr9-dim" style={delay} />
        <Pic name="fireworks" className="th-hr9-fw" style={delay} />
        {h.ready2 && <Pic name="burst" className="th-hr9-charge" style={delay} />}
        {h.ready2 && <Pic name="hrready" className="th-hr9-ready" style={delay} />}
        <Pic name="hrbatter" className="th-hr9-batter" style={delay} />
        <div className="th-hr9-ballpath" style={delay}><Pic name="ball" className="th-hr9-ball" /></div>
        <Pic name="hrstar" className="th-hr9-star" style={delay} />
        <div className="th-hr9-title">
          <Pic name="homerun" className="th-hr9-word" style={delay} />
          <p className="th-hr9-name" data-th-hr-name style={delay}>{shown}</p>
        </div>
        <div className="th-hr9-flash" style={delay} />
      </div>
    </>
  );
}

/** 場內全壘打 5.0 秒（老闆 2026-11-28「被三家打槍＝場內全壘打，悲情版、風格跟全壘打一樣」；阿哲分鏡；老闆「可以久一點」從 3.2 拉長到 5.0）：
 *  0～0.55 被打那一家整組牌變灰（彈孔是打槍時留下的三個，這裡不另外畫）→ 0.55 冷白閃光換景到雨夜球場（悶雷）→ 0.55～1.6 打者站著、快跪下去 →
 *  1.6～1.85 交叉淡入跪姿、往下沉 → 1.85～2.05「場內全壘打」大字從上方重重落下（不彈跳，「咚」）→ 2.3 遠處一盞燈熄掉、畫面暗一階（小號 C），
 *  跪姿肩膀一直微微起伏 → 2.25 被打那一家的名字（灰白）→ 停到 4.5 → 4.5～5.0 淡出。方向照全壘打（mirrorFor）：鏡射版右家、對家觸發時整個畫面左右鏡射（人在右、大字在左），不翻轉版四家都人在左。
 *  位置、大小都是畫面寬高的比例（thReveal.css .th-ihr），四家看到同一個畫面（只差鏡射，跟全壘打一樣） */
/** 雨的地面水花（老闆 2026-11-28「雨有點假」重做）：x%、y%（地面 76～97%）、週期秒、起點秒、大小 px；固定亂數（.tmp/rain/gen.py），不用每一格算 */
const IHR_SPLASH: [number, number, number, number, number][] = [[33.8, 79.2, 0.88, -0.07, 16],  [37.6, 77.2, 0.8, -0.04, 15],  [10.4, 77.9, 0.76, -0.83, 11],  [24.5, 89.2, 1.02, -0.58, 15],  [93.8, 77.0, 0.98, -0.29, 12],  [14.8, 82.5, 0.96, -0.18, 17],  [62.8, 83.8, 0.82, -0.06, 11],  [22.9, 90.3, 0.76, -0.31, 17],  [45.7, 82.3, 0.95, -0.7, 13],  [56.8, 87.0, 0.99, -0.73, 13],  [94.2, 78.5, 0.76, -0.76, 12],  [49.0, 76.8, 0.88, -0.76, 17],  [84.5, 82.6, 0.9, -0.59, 17],  [46.0, 93.6, 1.02, -0.47, 18],  [9.6, 90.7, 0.87, -0.99, 20],  [30.2, 84.1, 0.88, -0.02, 16],  [19.5, 78.5, 0.58, -0.77, 12],  [26.8, 84.2, 0.99, -0.08, 15]];
function InsideHrFx({ step, elapsed: elapsed0, mySeat, name, trial }: { step: Extract<Step, { kind: "insidehr" }>; elapsed: number; mySeat: number; name: string; trial: FxTrial }) {
  const [elapsed] = useState(elapsed0); // 掛上去那一刻就固定（之後每次重畫都改 delay 會讓動畫跳格）
  const pos = POS_BY_OFFSET[(step.seat - mySeat + 4) % 4];
  const h = useMount(() => {
    // 彈孔不另外畫（老闆 2026-11-28「中三槍的人牌墩上有六個槍孔、最後三個一起跳出來」）：打槍時每一槍已經在那一家的牌上留了一個（ThTable），留到結算
    return fxOpts(pos, trial);
  });
  if (!h) return null;
  const delay = { animationDelay: `${-elapsed}ms` };
  const shown = Array.from(name).length > 10 ? `${Array.from(name).slice(0, 10).join("")}…` : name; // 名字最多 10 個字（同全壘打）
  return (
    <>
      {/* 整組牌變灰：只套在被打那一家的牌上（不畫灰色方塊，牌和牌之間的桌布不變色）；4.5～5.0 跟著淡出變回原色 */}
      <style>{`.th-table [data-th-pos="${pos}"] [data-th-card]{animation:th-ihr-gray 5s linear both;animation-delay:${-elapsed}ms}`}</style>
      <div className={`th-ihr${h.flip ? " is-flip" : ""}${h.sizeB ? " is-size-b" : ""}`} data-th-insidehr={step.seat} data-th-ihr-flip={h.flip ? 1 : 0} style={delay}>
        <div className="th-ihr-stage" style={delay}>
          <Pic name="ihrfield" className="th-ihr-field" />
          <div className="th-ihr-lamp" style={delay} />
        </div>
        {/* 雨：遠、中兩層在人物後面，近層在人物前面（大字、名字後面）；水花在地面 */}
        <div className="th-ihr-rain"><i className="th-ihr-rl is-far" style={delay} /><i className="th-ihr-rl is-mid" style={delay} /></div>
        <div className="th-ihr-dim" style={delay} />
        <div className="th-ihr-splash" style={delay}>{/* 壓暗層上面：被壓暗就幾乎看不到 */}
          {IHR_SPLASH.map(([x, y, d, dl, sz], i) => <i key={i} className="th-ihr-sp" style={{ left: `${x}%`, top: `${y}%`, ["--d" as string]: `${d}s`, ["--dl" as string]: `${dl}s`, ["--s" as string]: `${sz}px` }} />)}
        </div>
        <div className="th-ihr-figs">
          <Pic name="ihrstand" className="th-ihr-stand" style={delay} />
          <Pic name="ihrkneel" className="th-ihr-kneel" style={delay} />
        </div>
        <div className="th-ihr-rain"><i className="th-ihr-rl is-near" style={delay} /></div>
        <div className="th-ihr-title">
          <Pic name="ihrword" className="th-ihr-word" style={delay} />
          <p className="th-ihr-name" data-th-ihr-name style={delay}>{shown}</p>
        </div>
        <div className="th-ihr-flash" style={delay} />
      </div>
    </>
  );
}

/** names：每個座位的名字（全壘打畫面的名牌用）；trial：只有特效測試頁傳，正式牌局不傳＝定案（FX_FINAL） */
export default function ThRevealFx({ active, t, mySeat, names = [], trial = FX_FINAL }: { active: Step[]; t: number; mySeat: number; names?: string[]; trial?: FxTrial }) {
  return (
    <div className="th-fx-layer" aria-hidden>
      {active.map((s) => {
        const key = `${s.kind}-${s.t0}-${"seat" in s ? s.seat : ""}`;
        const elapsed = Math.max(0, t - s.t0);
        if (s.kind === "start") return <StartFx key={key} elapsed={elapsed} />;
        if (s.kind === "fx") return <PatternFxView key={key} step={s} elapsed={elapsed} mySeat={mySeat} />;
        if (s.kind === "gun") return <GunFx key={key} step={s} elapsed={elapsed} mySeat={mySeat} />;
        if (s.kind === "homerun") return <HomeRunFx key={key} step={s} elapsed={elapsed} mySeat={mySeat} name={names[s.seat] ?? ""} trial={trial} />;
        if (s.kind === "insidehr") return <InsideHrFx key={key} step={s} elapsed={elapsed} mySeat={mySeat} name={names[s.seat] ?? ""} trial={trial} />;
        return null;
      })}
    </div>
  );
}
