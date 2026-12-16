// 大牌特效在手機上只播一下下（老闆 2026-12-17：不是沒播，是載入沒完全所以只播一下下）。
// 原因：頁面最多等素材 1.5 秒就開播（hooks/useWinShow.tsx，老闆 2026-10-25 不讓玩家多等），圖晚到時只在後段出現。
// 修法（components/mahjong/BigWin8Fx.tsx）：照樣準時開播；開播時圖還沒好，圖一到就從頭再播一次完整的才結束；
// 原本長度到了圖還沒到就停在最後一格等，最多等 ART_WAIT_MAX_MS；圖載不到、等太久照原本結束，不卡住。
// 實際時間在瀏覽器量（.tmp/fx/real.mjs SLOW=2500／FAIL=1）；這裡比對原始碼，並用假時鐘真的跑 lateArtPlay（審伯 R1：清掉後不再有作用）。
import { readFileSync } from "node:fs";

let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };
const src = readFileSync(new URL("../components/mahjong/BigWin8Fx.tsx", import.meta.url), "utf8");
const play = src.slice(src.indexOf("export function lateArtPlay"), src.indexOf("function useReducedMotion"));
const fx = src.slice(src.indexOf("const sound = () =>"), src.indexOf("// 一次播放只排一次時間軸"));

check(/artReady\.set\(theme, art\)/.test(src) && /artDone\.add\(theme\)/.test(src), "預載：圖另外有一個「全部解碼好了沒」的結果，好了記下來");
check(/artDone\.delete\(theme\)/.test(src), "觸控裝置播完放掉圖時，「圖好了」的記號一起清掉（下次重新等）");
check(/artIn: artDone\.has\(theme\)/.test(fx), "開播那一刻判斷圖好了沒");
check(/setTimer\(\(\) => \{ if \(artIn \|\| artFail\) finish\(\); else holding = true; \}, o\.T\)/.test(play), "原本長度到了：圖好了（或確定載不到）才結束，不然停住等圖");
check(/a\.currentTime = 0; a\.play\(\)/.test(fx) && /o\.restart\(\);\s*t = setTimer\(finish, o\.T\)/.test(play.slice(play.indexOf("artIn = true"))), "圖晚到：整條時間軸從頭再播一次，播滿原本長度才結束");
check(/if \(!ok\) \{ artFail = true; if \(holding\) finish\(\); return; \}/.test(play), "圖載不到：不重播，照原本結束（停住中的話馬上結束）");
check(/setTimer\(\(\) => \{ artFail = true; if \(holding\) finish\(\); \}, ART_WAIT_MAX_MS\)/.test(play), "等圖有上限：時間到就照原本結束，不會卡住");
const wait = Number(/const ART_WAIT_MAX_MS = (\d+)/.exec(src)?.[1]);
check(wait > 0 && wait < 15000, `等圖上限 ${wait}ms 小於結算點擊保護的 15 秒上限`);
check(/return \(\) => \{ live = false; clearTimer\(t\); clearTimer\(w\); \}/.test(play) && /live = false;\s*disposePlay\(\);/.test(src), "卸載時連等圖的計時器一起清");
// 開播前的等待不變：頁面照舊最多等 1.5 秒（不讓玩家多等）
const ws = readFileSync(new URL("../hooks/useWinShow.tsx", import.meta.url), "utf8");
check(/new Promise\(\(r\) => setTimeout\(r, 1500\)\)/.test(ws), "開播前最多等 1.5 秒（useWinShow 沒改）");

// ---- 審伯 R1：每次播放有自己的存活標記，清掉後等圖的結果、聲音都不再有作用；下一次播放照常完成一次 ----
// 真的呼叫 lateArtPlay（假時鐘、假計時器、手動決定圖什麼時候到／失敗）
const { lateArtPlay } = await import("../components/mahjong/BigWin8Fx");
type Fn = () => void;
let clock = 0, made = 0; const timers = new Map<number, { at: number; fn: Fn }>(); let seq = 0;
const setTimer = ((fn: Fn, ms: number) => { made++; const id = ++seq; timers.set(id, { at: clock + ms, fn }); return id; }) as unknown as (fn: Fn, ms: number) => ReturnType<typeof setTimeout>;
const clearTimer = ((id: number | undefined) => { if (id != null) timers.delete(id); }) as unknown as (t: ReturnType<typeof setTimeout> | undefined) => void;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const advance = async (ms: number) => { const end = clock + ms; for (;;) { const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!due) break; timers.delete(due[0]); clock = due[1].at; due[1].fn(); await flush(); } clock = end; await flush(); };
const defer = () => { let r!: (ok: boolean) => void; const p = new Promise<boolean>((ok) => { r = ok; }); return { p, r }; };
const T = 2180;
const start = (art: Promise<boolean>) => { const c = { restart: 0, finish: 0 }; const dispose = lateArtPlay({ T, artIn: false, art, now: () => clock, setTimer, clearTimer, restart: () => { c.restart++; }, finish: () => { c.finish++; } }); return { c, dispose }; };
const reset = () => { clock = 0; made = 0; timers.clear(); };

for (const ok of [true, false]) {
  const word = ok ? "載好" : "失敗";
  // 情境一：圖還沒到就卸載（離房、換局）
  reset(); const d = defer(); const a = start(d.p);
  await advance(1000); a.dispose();
  const madeAt = made; d.r(ok); await flush(); await advance(20000);
  check(a.c.restart === 0 && a.c.finish === 0 && made === madeAt && timers.size === 0, `卸載後圖才${word}：不重播、不放聲音、不建新計時器、不呼叫結束（重播 ${a.c.restart}、結束 ${a.c.finish}、新計時器 ${made - madeAt}、剩 ${timers.size}）`);
  // 情境二：圖還沒到就換下一次播放；舊的圖之後才好，新的照常完成一次
  reset(); const d1 = defer(), d2 = defer(); const p1 = start(d1.p);
  await advance(500); p1.dispose(); const p2 = start(d2.p);
  await advance(500); d1.r(ok); await flush();
  await advance(500); d2.r(true); await flush(); await advance(T + 20000);
  check(p1.c.restart === 0 && p1.c.finish === 0, `換下一次播放後舊的圖才${word}：舊的不重播、不呼叫結束（重播 ${p1.c.restart}、結束 ${p1.c.finish}）`);
  check(p2.c.restart === 1 && p2.c.finish === 1 && timers.size === 0, `新的播放照常：圖晚到重播 1 次、結束 1 次（重播 ${p2.c.restart}、結束 ${p2.c.finish}）`);
}
// 對照：沒有清掉時照原本的規則
{ reset(); const d = defer(); const a = start(d.p); await advance(1000); d.r(true); await flush(); const at = clock; let endAt = -1;
  const f0 = a.c.finish; for (let i = 0; i < 400 && a.c.finish === f0; i++) { await advance(10); endAt = clock; }
  check(a.c.restart === 1 && a.c.finish === 1 && endAt - at >= T && endAt - at < T + 20, `圖晚到：從頭重播 1 次，再播滿 ${T}ms 才結束（${endAt - at}ms）`); }
{ reset(); const d = defer(); const a = start(d.p); await advance(T + 100); check(a.c.finish === 0, "原本長度到了圖還沒到：停住等"); d.r(false); await flush(); check(a.c.restart === 0 && a.c.finish === 1, "停住中圖載不到：不重播，馬上結束"); }
{ reset(); const a = start(new Promise<boolean>(() => {})); await advance(7999); const f = a.c.finish; await advance(2); check(f === 0 && a.c.finish === 1, "圖一直沒到：開播後 8 秒結束，不卡住"); }
{ reset(); const a = start(Promise.resolve(true)); await flush(); await advance(T + 10); check(a.c.restart === 0 && a.c.finish === 1, "一開播就到：不重播，照原本長度結束 1 次"); }
// 元件接線：聲音的非同步回呼也看這次播放還活著沒；清理時先標記死掉再清計時器
check(/let live = true;\s*const sound = /.test(src) && /if \(live && !ended\.current\) stopRef\.current = playBigWin8Sound/.test(fx), "聲音等時鐘就緒後，這次播放已經清掉就不放");
check(/return \(\) => \{\s*live = false;\s*disposePlay\(\);/.test(src), "清理：這次播放標記死掉、等圖流程作廢");
check(/restart: \(\) => \{ stopRef\.current\(\); \[\.\.\.anims, \.\.\.shakes\]\.forEach\(\(a\) => \{ a\.currentTime = 0; a\.play\(\); \}\); sound\(\); \}/.test(fx), "重播（動畫歸零＋聲音）只由 lateArtPlay 在這次播放還活著時呼叫");

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
