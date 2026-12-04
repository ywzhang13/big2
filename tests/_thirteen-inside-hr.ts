// 十三支「場內全壘打」（老闆 2026-11-28：某一家被另外三家都打槍，播悲情版全壘打 5.0 秒——老闆「可以久一點」從 3.2 拉長；全壘打後來也拉到 5.0；只加動畫、不改計分）
//   I1 誰是場內全壘打：被三家打槍才算；只被兩家打不算；一局最多一家
//   I2 時間軸：有場內全壘打才有 insidehr 這一段（5.0 秒、座位對）；同一局也有全壘打時先場內全壘打、再全壘打（老闆 2026-11-28）
//   I3 揭牌總長：伺服器 revealDurationMs 多 5.0 秒，前端時間軸的結束時間跟伺服器一樣（隨機 3000 局逐局比）；最長等待 NEXT_HAND_MAX_MS 也算進去
//   I4 計分不變：有沒有場內全壘打，每家的分數都只是兩兩比牌＋打槍＋全壘打（scoreRound 沒有新加分）
//   I5 畫面：特效層有場內全壘打這一段、四張新圖有長寬比、登記長期快取；測試頁有「場內全壘打」按鈕
//   I6 音效（老闆「要配聲音」）：0.55 悶雷、1.85 咚；小號 2026-11-28 老闆最後說「拿掉好了」＝正式不播（測試頁可試聽）；預設悶雷 A、咚 B、可換候選；檔案都在、登記長期快取、來源有寫；原本選好的音效沒動
//   I8 全壘打 5.0 秒：集氣縮短、1.0 揮棒；1.05 球從打者頭的右上方直線飛出去（老闆「球太慢，提早一點」，原本 1.25）（老闆第二輪：弧線不要、回到直線）；打者靠中間 10vw；擊球後音效預設不播（測試頁可試 A／B／C）
import { readFileSync, existsSync } from "node:fs";
import { autoArrange, deal, revealOrder, scoreRound, type RoundResult } from "../lib/thirteen";
import { insideHomeRunOf, REVEAL_TIMING, revealDurationMs, NEXT_HAND_MAX_MS, SETTLE_WAIT_MS } from "../lib/thirteen/flow";
import * as T from "../components/thirteen/revealTimeline";
import { buildCase } from "../app/thirteen/preview/reveal/cases";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const must = (n: string) => { const rv = buildCase(n); if (!rv) throw new Error(`預覽牌局 ${n} 找不到`); return rv; };
type Pair = RoundResult["pairs"][number];
/** 只有打槍資訊的假結果：guns＝[打的人, 被打的人] */
const fake = (guns: [number, number][]): Pick<RoundResult, "pairs"> => {
  const pairs: Pair[] = [];
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
    const g = guns.find(([x, y]) => (x === a && y === b) || (x === b && y === a));
    pairs.push({ a, b, gunner: g ? g[0] : null } as Pair);
  }
  return { pairs };
};

// ---- I1 ----
ok(insideHomeRunOf(fake([[1, 0], [2, 0], [3, 0]])) === 0, "I1 0 號被 1、2、3 號都打槍 → 場內全壘打是 0 號");
ok(insideHomeRunOf(fake([[0, 2], [1, 2], [3, 2], [0, 1]])) === 2, "I1 2 號被三家打槍（另外還有別的槍）→ 2 號");
ok(insideHomeRunOf(fake([[1, 0], [2, 0]])) === null, "I1 只被兩家打槍 → 沒有場內全壘打");
ok(insideHomeRunOf(fake([[0, 1], [0, 2], [0, 3]])) === null, "I1 一家打三家（全壘打）但沒有人被三家打 → 沒有場內全壘打");
ok(insideHomeRunOf(fake([])) === null, "I1 沒有打槍 → 沒有");

// ---- I2 ----
{
  const ihr = must("insidehr"), both = must("ihrhr");
  const st = (rv: typeof ihr) => T.buildTimeline(rv).steps;
  const a = st(ihr).filter((s) => s.kind === "insidehr");
  ok(a.length === 1 && a[0].kind === "insidehr" && a[0].seat === 0 && a[0].dur === 5000, `I2 自己被三家打槍：時間軸有一段場內全壘打（座位 0、5.0 秒）：${JSON.stringify(a)}`);
  const lastGun = st(ihr).filter((s) => s.kind === "gun").pop()!;
  ok(a[0]?.t0 === lastGun.t0 + lastGun.dur, "I2 場內全壘打接在最後一槍後面");
  const b = st(both), h = b.find((s) => s.kind === "homerun"), i = b.find((s) => s.kind === "insidehr");
  const lg = b.filter((s) => s.kind === "gun").pop();
  ok(!!h && !!i && !!lg && i.t0 === lg.t0 + lg.dur && h.t0 === i.t0 + i.dur && h.dur === 5000 && b.indexOf(i) < b.indexOf(h), `I2 同局也有全壘打：最後一槍後先場內全壘打（${i?.t0}）、再全壘打（${h?.t0}，5.0 秒）`);
  // 播放中看板淡出（跟打槍、全壘打一樣）
  const tl = T.buildTimeline(ihr);
  const at = (a[0]?.t0 ?? tl.end) + 1000;
  ok(!T.frameAt(tl, at).board.show && T.frameAt(tl, at).active.some((s) => s.kind === "insidehr"), "I2 播場內全壘打時看板是收起來的、特效層拿得到這一段");
}

// ---- I3 ----
{
  ok(REVEAL_TIMING.INSIDE_HR_MS === 5000 && T.MS.insidehr === 5000 && REVEAL_TIMING.HOME_RUN_MS === 5000 && T.MS.homerun === 5000, "I3 場內全壘打、全壘打都是 5.0 秒（伺服器、前端同一個常數）");
  const ihr = must("insidehr"), both = must("ihrhr");
  for (const [n, rv] of [["insidehr", ihr], ["ihrhr", both]] as const) {
    const end = T.buildTimeline(rv).end, server = revealDurationMs(rv.result);
    const without = server - 5000, guns = rv.result.pairs.filter((p) => p.gunner !== null).length;
    ok(end === server && server - without === 5000 && T.revealDurationV8(0, guns, rv.result.homeRun !== null, true) - T.revealDurationV8(0, guns, rv.result.homeRun !== null) === 5000,
      `I3 ${n}：前端結束時間 ${end} ＝伺服器 ${server}，比沒有場內全壘打多 5.0 秒`);
  }
  ok(NEXT_HAND_MAX_MS === REVEAL_TIMING.LEAD_MS + REVEAL_TIMING.START_MS + 3 * REVEAL_TIMING.ROW_MS + 12 * REVEAL_TIMING.SPECIAL_MS + 6 * REVEAL_TIMING.GUN_MS
    + REVEAL_TIMING.HOME_RUN_MS + REVEAL_TIMING.INSIDE_HR_MS + REVEAL_TIMING.SETTLE_PAUSE_MS + SETTLE_WAIT_MS, `I3 最長等待算進場內全壘打（${NEXT_HAND_MAX_MS}）`);
  let seed = 7, bad = 0, seen = 0, seenBoth = 0, mismatch = 0, two = 0, twoBad = 0;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let k = 0; k < 3000; k++) {
    const { hands } = deal(rnd), a = hands.map((h) => autoArrange(h)), result = scoreRound(a);
    const tl = T.buildTimeline({ order: revealOrder(a), result });
    if (tl.end !== revealDurationMs(result)) bad++;
    const hit = [0, 0, 0, 0]; for (const p of result.pairs) if (p.gunner !== null) hit[p.gunner === p.a ? p.b : p.a]++;
    const want = hit.indexOf(3), got = tl.steps.find((s) => s.kind === "insidehr");
    if ((want >= 0) !== !!got || (got && got.kind === "insidehr" && got.seat !== want)) mismatch++;
    if (want >= 0) { seen++; if (result.homeRun !== null) seenBoth++; }
    if (Math.max(...hit) === 2) { two++; if (got) twoBad++; }
  }
  ok(two > 0 && twoBad === 0, `I2 只被兩家打槍（最多兩槍）的局：${two} 局，有播場內全壘打的 ${twoBad} 局`);
  ok(bad === 0 && mismatch === 0 && seen > 0, `I3 隨機 3000 局：前端≠伺服器 ${bad} 局、觸發判斷不對 ${mismatch} 局（樣本有場內全壘打 ${seen} 局，其中同局全壘打 ${seenBoth} 局）`);
}

// ---- I4 計分不變 ----
{
  const src = readFileSync("lib/thirteen/score.ts", "utf8");
  ok(!/insideHomeRun|INSIDE_HR/.test(src), "I4 計分引擎（score.ts）沒有任何場內全壘打的加減分");
  const rv = must("insidehr"), r = rv.result;
  ok(r.totals.reduce((x, y) => x + y, 0) === 0 && rv.stats.every((s) => !("insideHomeRun" in s)), "I4 場內全壘打那局四家總分仍是 0、明細沒有新項目");
}

// ---- I5 畫面、素材 ----
{
  const { FX_AR, FX_NAMES, fxSrc } = await import("../components/thirteen/ThRevealFx");
  const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8"), css = readFileSync("components/thirteen/thReveal.css", "utf8");
  const reg = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, string>;
  const names = ["ihrfield", "ihrstand", "ihrkneel", "ihrword"];
  ok(names.every((n) => FX_NAMES.includes(n) && !!(FX_AR as Record<string, unknown>)[n]), "I5 四張新圖都在預載清單、都有長寬比");
  const files = names.flatMap((n) => (["m", "d"] as const).map((z) => fxSrc(n, z)));
  ok(files.every((f) => /\.v1\.[md]\.webp$/.test(f) && existsSync(`public${f}`) && !!reg[f]), `I5 8 個檔名有版本號、檔案存在、登記長期快取：${files.filter((f) => !reg[f]).join("、") || "全部"}`);
  ok(/s\.kind === "insidehr"\) return <InsideHrFx/.test(tsx) && /data-th-insidehr=/.test(tsx), "I5 特效層會畫場內全壘打");
  ok(/\.th-ihr\.is-flip \.th-ihr-figs \{ transform: scaleX\(-1\); \}/.test(css) && /return fxOpts\(pos, trial\);/.test(tsx.slice(tsx.indexOf("function InsideHrFx"))), "I5 鏡射跟全壘打用同一個判斷（mirrorFor）");
  ok(/@keyframes th-ihr-out \{.*90% \{ opacity: 1; \} 100% \{ opacity: 0; \} \}/.test(css) && /\.th-ihr \{[^}]*animation: th-ihr-out 5s/.test(css), "I5 整段 5 秒、4.5～5.0 秒淡出");
  ok(/key: "insidehr", name: "場內全壘打"/.test(readFileSync("components/thirteen/ThFxLab.tsx", "utf8")), "I5 特效測試頁有「場內全壘打」按鈕");
}

// ---- I6 音效 ----
{
  const S = await import("../components/thirteen/sfx");
  const reg = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, string>;
  const steps = T.buildTimeline(must("insidehr")).steps, ihr = steps.find((s) => s.kind === "insidehr")!;
  const ev = S.sfxEvents(steps, 0).filter((e) => e.t >= ihr.t0 && e.t < ihr.t0 + ihr.dur).map((e) => `${e.t - ihr.t0}:${e.k}:${(e.src ?? "").split("/").pop()}`);
  ok(JSON.stringify(ev) === JSON.stringify(["550:ihrthunder:th-sfx-ihrthunder-a.v1.mp3", "1850:ihrthud:th-sfx-ihrthud-b.v1.mp3"]) && S.IHR_DEFAULT.ihrtrumpet === "none",
    `I6 場內全壘打的聲音：0.55 悶雷 A、1.85 咚 B；小號老闆說拿掉，正式不播：${ev.join("、")}`);
  const pre = S.preloadList(); // 正式牌局 preloadSfx 載的清單
  ok(!pre.some((f) => /trumpet|hrafter/.test(f)) && pre.includes("/tiles/thirteen/sfx/th-sfx-ihrthunder-a.v1.mp3") && pre.includes("/tiles/thirteen/sfx/th-sfx-ihrthud-b.v1.mp3"),
    "I6 正式牌局預載悶雷 A、咚 B，不預載小號和擊球後音檔");
  const ev2 = S.sfxEvents(steps, 2, null, undefined, { ihrtrumpet: "b", ihrthud: "a" }).filter((e) => e.t >= ihr.t0 && e.t < ihr.t0 + ihr.dur).map((e) => (e.src ?? "").split("/").pop());
  ok(ev2.includes("th-sfx-ihrthud-a.v1.mp3") && ev2.includes("th-sfx-ihrtrumpet-b.v2.mp3") && ev2.includes("th-sfx-ihrthunder-a.v1.mp3") && ev2.length === 3, "I6 測試頁換候選（咚 A、小號 B）照選的播，沒選的維持預設；不管自己坐哪都一樣");
  const files = S.IHR_SFX.flatMap((x) => x.options.map((o) => S.sfxSrc(x.key, o.v)));
  const lic = readFileSync("public/tiles/thirteen/sfx/LICENSE-insidehr.v2.txt", "utf8");
  ok(files.length === 7 && files.every((f) => existsSync(`public${f}`) && !!reg[f] && lic.includes(f.split("/").pop()!)) && !!reg["/tiles/thirteen/sfx/LICENSE-insidehr.v2.txt"],
    `I6 7 個候選音檔都在、登記長期快取、來源寫在 LICENSE-insidehr.v2.txt`);
  const PICK = S.SFX_PICK as Record<string, unknown>;
  ok(JSON.stringify(["start", "play", "score", "chongsan", "tiezhi", "tonghuashun", "wulong", "gunshot", "hit", "charge", "bat", "homerun", "fireworks"].map((k) => PICK[k]))
    === JSON.stringify(["a", "a", "a", "a", "a", "a", "b", 1, 3, "a", "a", "a", "a"]), "I6 原本選好的音效（SFX_PICK）都沒變");
  const hrEv = S.sfxEvents(T.buildTimeline(must("homerun")).steps, 0, "r3-a").filter((e) => e.k === "bat").length;
  ok(hrEv === 1, "I6 全壘打的揮棒聲照舊");
  ok(/data-th-lab-ihr=/.test(readFileSync("components/thirteen/ThFxLab.tsx", "utf8")), "I6 特效測試頁可以試聽、切換場內全壘打的候選");
}

// ---- I7 試做切換（老闆 2026-11-28：全壘打預備新／舊、人物大小甲／乙）：只有特效測試頁會切；正式遊戲＝定案（新預備＋甲，審伯 R1） ----
{
  const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8"), css = readFileSync("components/thirteen/thReveal.css", "utf8"), lab = readFileSync("components/thirteen/ThFxLab.tsx", "utf8");
  const others = ["components/thirteen/ThReveal.tsx", "components/thirteen/ThTable.tsx", "app/thirteen/page.tsx"].filter((f) => existsSync(f)).some((f) => /th_lab_trial|trial=/.test(readFileSync(f, "utf8")));
  ok(/<ThRevealFx [^>]*trial=\{trial\}/.test(lab) && /th_lab_trial/.test(lab) && !others && /data-th-lab-ready=/.test(lab) && /data-th-lab-size=/.test(lab), "I7 切換只在特效測試頁（記在 th_lab_trial、用屬性傳給這一頁的特效層），正式牌局不傳");
  ok(/export const FX_FINAL: FxTrial = \{ ready: "new", size: "a", dir: "mirror" \};/.test(tsx) && /trial = FX_FINAL/.test(tsx) && /\{!h\.ready2 && \(/.test(tsx) && /\{h\.ready2 && <Pic name="hrready" className="th-hr9-ready"/.test(tsx),
    "I7 正式遊戲（不傳 trial）＝新預備：0.3 換景到球場、預備姿勢加集氣、1.0 揮棒；舊預備（牌桌上）只有測試頁選「舊」才畫");
  ok(/\.th-hr9-batter \{ left: 10vw; bottom: -2vh; height: min\(92vh, 44vw\)/.test(css) && /--hs: min\(62vh, 29\.6vw\)/.test(css), "I7 預設大小（甲）不變：打者 min(92vh, 44vw)（位置靠中間 10vw）、場內 min(62vh, 29.6vw)");
  ok(/\.th-hr9\.is-size-b \.th-hr9-batter \{ left: 2vw; height: min\(117vh, 56vw\); \}/.test(css) && /\.th-ihr\.is-size-b \{ --hs: min\(84vh, 40vw\); \}/.test(css), "I7 乙案：打者 min(117vh, 56vw)（852 寬人物約 320）、場內回到 min(84vh, 40vw)");
  ok(/\.th-hr9\.is-ready2 \.th-hr9-batter \{ animation-name: th-hr9-batter2; \}/.test(css) && /\.th-hr9\.is-flip\.is-ready2 \.th-hr9-batter \{ animation-name: th-hr9-batter2-r; \}/.test(css) && /\.th-hr9\.is-flip \.th-hr9-ready \{[^}]*th-hr9-ready2-r/.test(css), "I7 預備新版的交叉淡入在鏡射版也會鏡射");
}

// ---- I8 全壘打 5.0 秒加集氣（老闆 2026-11-28「全壘打一樣要集氣一下…整體動畫時間對齊場內全壘打」）----
{
  const S = await import("../components/thirteen/sfx");
  const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8"), css = readFileSync("components/thirteen/thReveal.css", "utf8");
  const kf = (n: string) => { const i = css.indexOf(`@keyframes ${n} {\n`); return i < 0 ? "" : css.slice(i, css.indexOf("\n}", i) + 2); }; // 多行的 keyframes 整段
  const steps = T.buildTimeline(must("homerun")).steps, hr = steps.find((s) => s.kind === "homerun")!;
  const bat = S.sfxEvents(steps, 0).filter((e) => e.k === "bat").map((e) => e.t - hr.t0);
  ok(hr.dur === 5000 && S.HR_SWING_MS === 1000 && JSON.stringify(bat) === "[1000]", `I8 全壘打 5.0 秒、揮棒擊球聲在 1.0 秒（老闆「集氣有點太久」從 1.4 提早）：${bat.join("、")}`);
  ok(/\.th-hr9 \{[^}]*animation: th-hr9-out 5s/.test(css) && /@keyframes th-hr9-out \{ 0%, 90% \{ opacity: 1; \} 100% \{ opacity: 0; \} \}/.test(css), "I8 打擊者畫面整段 5 秒，停到 4.5、4.5～5.0 淡出");
  ok(/@keyframes th-hr9-flash \{ 0%, 20% \{ opacity: 0; \} 22% \{ opacity: 1; \}/.test(css)
    && /@keyframes th-hr9-batter2 \{ 0%, 20% \{ transform: none; opacity: 0; \} 22%, 100% \{ transform: none; opacity: 1; \} \}/.test(css)
    && /@keyframes th-hr9-ready2 \{[^\n]*20% \{ transform: scale\(1\.03\); opacity: 1; \} 22%, 100% \{ transform: scale\(1\.03\); opacity: 0; \} \}/.test(css),
    "I8 舊預備 1.0 閃光換景；新預備 1.0～1.1 交叉淡入成揮棒（20%＝1.0 秒）");
  ok(/\.th-fx-charge \{[^}]*animation-duration: 5s/.test(css) && /20% \{ transform: translate\(-50%,-50%\) scale\(\.7\); opacity: 1; filter: brightness\(1\.5\); \}/.test(kf("th-charge")),
    "I8 舊預備：牌上集氣光 0～1.0 由 0.2 倍放大到 0.7 倍、越來越亮");
  ok(/\{h\.ready2 && <Pic name="burst" className="th-hr9-charge"/.test(tsx) && /is-quick/.test(tsx) && /9%, 100% \{[^}]*opacity: 0;/.test(kf("th-charge-q"))
    && /20% \{ transform: scale\(1\); opacity: 1; filter: brightness\(1\.6\); \}/.test(kf("th-hr9-charge")) && /mix-blend-mode: screen; animation-name: th-hr9-charge/.test(css),
    "I8 新預備：牌上集氣光只亮 0～0.3，換景後球場上預備姿勢背後有同一張集氣光（0.3～1.0 放大、變亮）");
  // 球（老闆第二輪「從打擊者的頭右上方直線飛出去，跟上一版類似」）：起點＝打擊者圖上頭的右上方，跟著打者的位置、大小算；1.05 起飛（擊中那一刻）、直線、1.7 變十字星
  ok(/\.th-hr9-ballpath \{ --hl: 10vw; --hb: min\(92vh, 44vw\); --bx: calc\(var\(--hl\) \+ var\(--hb\) \* \.9071 \* \.7263\); --by: calc\(102vh - var\(--hb\) \* \(1 - \.3059\)\);/.test(css)
    && /left: var\(--bx\); top: var\(--by\);/.test(css) && /\.th-hr9\.is-flip \.th-hr9-ballpath \{ left: calc\(100vw - var\(--bx\)\);/.test(css)
    && /\.th-hr9\.is-size-b \.th-hr9-ballpath \{ --hl: 2vw; --hb: min\(117vh, 56vw\); \}/.test(css),
    "I8 球的起點是打者頭的右上方（鏡射版左上方；甲、乙兩種大小都跟著打者走）");
  ok(/0%, 20\.99% \{[^}]*opacity: 0; \}\n  21% \{[^}]*opacity: 1;/.test(kf("th-hr9-ballpath")) && /30%, 100% \{ transform: translate\(calc\(64vw - var\(--bx\)\), calc\(18vh - var\(--by\)\)\) scale\(\.12\);/.test(kf("th-hr9-ballpath"))
    && /30%, 100% \{ transform: translate\(calc\(var\(--bx\) - 64vw\), calc\(18vh - var\(--by\)\)\) scale\(\.12\) scaleX\(-1\);/.test(kf("th-hr9-ballpath-r"))
    && kf("th-hr9-ballpath").split("transform:").length === 5 && !/rotate/.test(kf("th-hr9-ballpath") + kf("th-hr9-ballpath-r"))
    && /0%, 30% \{[^}]*scale\(0\)/.test(kf("th-hr9-star")) && /20\.6% \{ opacity: \.3; \} 22%, 100% \{ opacity: 0; \}/.test(kf("th-hr9-flash2") || css.slice(css.indexOf("@keyframes th-hr9-flash2"), css.indexOf("@keyframes th-hr9-flash2") + 200)),
    "I8 1.05 球直線飛出去（擊中那一刻；只有起點、終點兩格，沒有弧線中繼點、不轉向）、1.5 落到星星中心變十字星（鏡射版 x 反過來）；擊中的小閃光改淡（0.3）、1.1 就退掉，不蓋住球");
  // 擊球後音效（老闆「全壘打也幫忙找一個打出去後的音效」）：球飛出去那一刻播；預設 B；可選 A／B／C／無；4.5 秒前結束
  const reg = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, string>;
  const after = (p?: import("../components/thirteen/sfx").HrAfterPick) => S.sfxEvents(steps, 0, null, undefined, {}, p).filter((e) => e.k === "hrafter").map((e) => `${e.t - hr.t0}:${(e.src ?? "").split("/").pop()}`);
  ok(S.HR_LAUNCH_MS === 1050 && after().length === 0 && S.HR_AFTER_DEFAULT === "none" && JSON.stringify(after("b")) === JSON.stringify(["1050:th-sfx-hrafter-b.v1.mp3"]) && JSON.stringify(after("a")) === JSON.stringify(["1050:th-sfx-hrafter-a.v1.mp3"])
    && JSON.stringify(after(1)) === JSON.stringify(["1050:th-sfx-hrafter-r2-1.v1.mp3"]) && after("none").length === 0,
    "I8 擊球後音效預設不播（老闆試聽都不喜歡）；測試頁選了 A／B／C 才在 1.05 秒（球飛出去）播");
  const afterFiles = S.HR_AFTER.filter((o) => o.v !== "none").map((o) => S.sfxSrc("hrafter", o.v as import("../components/thirteen/sfx").SfxVariant));
  const lic2 = readFileSync("public/tiles/thirteen/sfx/LICENSE-hrafter.v1.txt", "utf8");
  ok(afterFiles.length === 3 && afterFiles.every((f) => existsSync(`public${f}`) && !!reg[f] && lic2.includes(f.split("/").pop()!)) && !!reg["/tiles/thirteen/sfx/LICENSE-hrafter.v1.txt"] && /CC0/.test(lic2),
    "I8 擊球後音效 3 個候選檔都在、登記長期快取、來源寫在 LICENSE-hrafter.v1.txt（CC0）");
  ok(/data-th-lab-hrafter=/.test(readFileSync("components/thirteen/ThFxLab.tsx", "utf8")) && S.HR_AFTER.map((o) => o.label).join("") === "ABC無", "I8 特效測試頁有「全壘打擊球後音效：A／B／C／無」");
  ok(S.SFX_PICK.bat === "a" && S.sfxEvents(steps, 0).filter((e) => e.k === "bat").length === 1, "I8 原本的揮棒擊球聲沒動");
  const both = T.buildTimeline(must("ihrhr")).steps, i = both.find((s) => s.kind === "insidehr")!, h = both.find((s) => s.kind === "homerun")!;
  ok(h.t0 === i.t0 + 5000 && h.dur === 5000, "I8 同局兩個都觸發：先場內全壘打 5 秒、再全壘打 5 秒");
}

// ---- I9 方向（老闆 2026-11-28「對家跟右家的全壘打翻轉怪怪的」）----
{
  const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8"), css = readFileSync("components/thirteen/thReveal.css", "utf8"), lab = readFileSync("components/thirteen/ThFxLab.tsx", "utf8");
  ok(/const mirrorFor = \(pos: Pos, trial: FxTrial\) => trial\.dir !== "none" && \(pos === "right" \|\| pos === "top"\);/.test(tsx) && /face = o\.flip \? -1 : 1;/.test(tsx),
    "I9 鏡射版右家、對家翻（老闆「繼續用鏡射」，維持原設計）、自己和左家不翻；不翻轉版四家都不翻；全壘打、場內全壘打同一個判斷");
  ok(/\.th-hr9\.is-flip \.th-hr9-field, \.th-hr9\.is-flip \.th-hr9-fw \{ scale: -1 1; \}/.test(css) && /\.th-ihr\.is-flip \.th-ihr-field \{ scale: -1 1; \}/.test(css), "I9 鏡射版的球場背景、煙火跟人一起翻（原本只翻人）");
  ok(/\.th-hr9\.is-flip \.th-hr9-word \{ transform-origin: 0 50%; \}/.test(css), "I9 鏡射版大字從左緣放大：砸下來那一下切掉的是「打」，不是「全」");
  ok(/data-th-lab-dir=/.test(lab) && /dir: r/.test(lab) && /"鏡射"/.test(lab) && /"不翻轉"/.test(lab), "I9 特效測試頁有「方向：鏡射／不翻轉」");
}

// ---- I10 試做隔離（審伯 2026-11-28 R2：試聽存過候選後，正式牌局播出已取消的歡呼、咚和小號也被換掉）----
//   重現審伯的步驟：本機先存各種候選（擊球後 A、咚 A、小號 B、th_lab_trial 乙＋不翻轉＋舊預備），<html> 也留著舊版會寫的試做屬性；
//   正式牌局那條路（revealSfxEvents 不傳 lab、fxOpts 不傳 trial）仍要是定案值。拿掉隔離（改回讀本機／<html>）這一段就會紅
{
  const S = await import("../components/thirteen/sfx");
  const F = await import("../components/thirteen/ThRevealFx");
  const store: Record<string, string> = {
    th_sfx_hrafter: JSON.stringify("a"), th_sfx_ihr: JSON.stringify({ ihrthud: "a", ihrtrumpet: "b", ihrthunder: "b" }),
    th_lab_trial: JSON.stringify({ ready: "old", size: "b", dir: "none" }),
  };
  const g = globalThis as unknown as { localStorage?: unknown; document?: unknown; window?: unknown };
  const saved = { localStorage: g.localStorage, document: g.document };
  g.localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
  g.document = { documentElement: { dataset: { thTrialReady: "old", thFxsize: "b", thTrialDir: "none" } } }; // 舊版測試頁會留在 <html> 的屬性
  try {
    ok(S.loadHrAfter() === "a" && S.loadIhrSfx().ihrthud === "a", "I10 前提：本機確實存著試聽候選（擊球後 A、咚 A、小號 B、悶雷 B）");
    const both = T.buildTimeline(must("ihrhr")).steps, h = both.find((s) => s.kind === "homerun")!, i = both.find((s) => s.kind === "insidehr")!;
    const ev = S.revealSfxEvents(both, 0).filter((e) => e.t >= i.t0 && e.t < h.t0 + h.dur).map((e) => `${e.t - i.t0}:${e.k}:${(e.src ?? "").split("/").pop()}`);
    ok(JSON.stringify(ev) === JSON.stringify(["550:ihrthunder:th-sfx-ihrthunder-a.v1.mp3", "1850:ihrthud:th-sfx-ihrthud-b.v1.mp3", "6000:bat:"]), // 揮棒聲走 SFX_PICK（不帶 src）
      `I10 正式牌局（不傳 lab）：場內全壘打悶雷 A、咚 B、沒有小號（本機存了小號 B 也不播），全壘打只有 1.0 揮棒聲、沒有擊球後音效：${ev.join("、")}`);
    const lab = S.revealSfxEvents(both, 0, undefined, { ihr: S.loadIhrSfx(), hrAfter: S.loadHrAfter() }).filter((e) => e.k === "hrafter" || e.k === "ihrthud").map((e) => (e.src ?? "").split("/").pop());
    ok(lab.includes("th-sfx-hrafter-a.v1.mp3") && lab.includes("th-sfx-ihrthud-a.v1.mp3"), "I10 測試頁（傳 lab）照試聽選擇播：擊球後 A、咚 A");
    const finals = (["bottom", "right", "top", "left"] as const).map((p) => F.fxOpts(p));
    ok(JSON.stringify(finals) === JSON.stringify([{ flip: false, ready2: true, sizeB: false }, { flip: true, ready2: true, sizeB: false }, { flip: true, ready2: true, sizeB: false }, { flip: false, ready2: true, sizeB: false }]),
      `I10 正式牌局（不傳 trial）不受本機 th_lab_trial、<html> 殘留屬性影響：新預備、人物甲、右家和對家鏡射、自己和左家不翻：${JSON.stringify(finals)}`);
    const t = F.fxOpts("right", { ready: "old", size: "b", dir: "none" });
    ok(!t.flip && !t.ready2 && t.sizeB, "I10 測試頁（傳 trial）照試做：舊預備、乙、不翻轉");
  } finally { g.localStorage = saved.localStorage; g.document = saved.document; }
  const css = readFileSync("components/thirteen/thReveal.css", "utf8"), tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8"), sfx = readFileSync("components/thirteen/sfx.ts", "utf8");
  const reveal = readFileSync("components/thirteen/ThReveal.tsx", "utf8");
  ok(!/:root\[data-th-/.test(css) && !/documentElement\.dataset/.test(tsx) && !/loadIhrSfx\(\)|loadHrAfter\(\)/.test(sfx.slice(sfx.indexOf("export function preloadSfx"), sfx.indexOf("/** 舊的十三支")))
    && /useRevealSfx\(tl\.steps, rv \? t : Infinity, view\.me\?\.seat \?\? \(watch \? -1 : 0\), rv\?\.result\.values\);/.test(reveal) && !/trial=/.test(reveal),
    "I10 試做樣式只用特效層上的 class（沒有掛在 <html> 的全域選擇器）；正式牌局的 ThReveal 不傳 trial、lab，預載也只載定案音檔");
}

// ---- I11 雨的方向（老闆 2026-11-28「雨的方向跳來跳去」）：四家、鏡射版都同一個風向，三層同方向 ----
{
  const css = readFileSync("components/thirteen/thReveal.css", "utf8");
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] })).filter((x) => /\.th-ihr-(rain|rl)\b/.test(x.sel));
  const tf = rules.filter((x) => /(^|[;\s])transform:/.test(x.body) && !/@keyframes|^\d|from|to/.test(x.sel));
  ok(rules.length > 0 && !rules.some((x) => /is-flip/.test(x.sel)) && tf.length === 1 && /rotate\(12deg\)/.test(tf[0].body),
    `I11 雨只有一個斜向（.th-ihr-rain rotate(12deg)），沒有任何鏡射版規則去翻雨：${tf.map((x) => x.sel).join("、")}`);
  const falls = ["far", "mid", "near"].map((k) => { const i = css.indexOf(`@keyframes th-ihr-fall-${k} {`); return css.slice(i, css.indexOf("}\n", css.indexOf("to {", i)) + 1); });
  ok(falls.every((f) => /from \{ transform: translateY\(0\); \} to \{ transform: translateY\(\d+px\); \}/.test(f)), "I11 三層都只往正下方移（外框轉 12°＝同一個斜向），只有速度、粗細不同");
}

// ---- I12 彈孔（老闆 2026-11-28「中三槍的人牌墩上有六個槍孔、最後三個一起跳出來」）：牌上的彈孔＝槍數，場內全壘打不另外加 ----
{
  const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
  const ihrSrc = tsx.slice(tsx.indexOf("function InsideHrFx"), tsx.indexOf("/** names："));
  ok(!/hole/i.test(ihrSrc.replace(/\/\/[^\n]*|\{\/\*[\s\S]*?\*\/\}/g, "")) && !/th-ihr-hole/.test(readFileSync("components/thirteen/thReveal.css", "utf8")), "I12 場內全壘打不再自己畫彈孔（程式和樣式都拿掉了）");
  const rv = must("insidehr"), tl = T.buildTimeline(rv), ihr = tl.steps.find((s) => s.kind === "insidehr")!;
  const guns = tl.steps.filter((s) => s.kind === "gun" && s.to === ihr.seat);
  const at = (t: number) => T.frameAt(tl, t).shot[ihr.seat];
  const hitTimes = guns.map((g) => g.t0 + 260);
  ok(guns.length === 3 && at(ihr.t0) === 3 && at(ihr.t0 + ihr.dur - 1) === 3 && at(tl.end) === 3, `I12 被三家打槍那一家：牌上的彈孔＝${guns.length} 槍，場內全壘打開始、結束、亮牌結束都是 ${at(tl.end)} 個（不會變六個）`);
  ok(hitTimes.every((h, i) => at(h - 1) === i && at(h) === i + 1), `I12 三個彈孔各自在中彈那一刻出現（${hitTimes.map((h) => (h / 1000).toFixed(2)).join("、")} 秒），不是一起跳出來`);
}

for (const r of results) console.log(r);
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - fail}、失敗 ${fail}`);
if (fail) process.exit(1);
