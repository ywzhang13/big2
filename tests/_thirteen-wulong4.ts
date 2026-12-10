// 十三支第四版正五龍／鬼五龍墩上演出＋鬼牌配音（老馬 2026-12-10，小宜規格〈十三支五龍-第四版-墩上演出〉§3，決策 88～90）
//   W1 時間：演出長度＝MS.fx 1.5 秒（CSS 每層都是 1.5s）；中墩五龍、尾墩最後一家五龍且沒打槍、同一墩連續兩家五龍（含鬼五龍）：
//      整段播的時候都還在畫面上（active）、結算前播完；前端時間軸長度和伺服器 revealDurationMs 一樣（時間軸、伺服器都沒改）
//   W2 載好才播：新五龍、鬼五龍的圖全部下載＋解碼好才播第四版；沒開始載、載一半、其中一張失敗、解碼失敗 → 照舊五龍大字（不會空白、半張圖）
//   W3 位置和大小：W＝大字基準寬（fxBaseWidth：自己 270、其他家 210，規格 §2）；左右家往外推照整體寬（正五龍 1.15W、鬼五龍 1.18W）；那一墩外框發光；不是滿版
//   W4 實驗頁：「正五龍（新版）」「鬼五龍」「鬼衝三」按鈕，鬼衝三在頭墩、正五龍在中墩、鬼五龍在尾墩；按了照正式牌局同一條路唸配音（cat17／cat16）
//   W3b 字：0 秒開始掉、0.3 秒內落定（決策 91）
//   W3c 正五龍不往右歪：龍圈落定後 0 度、爆光不轉（決策 93）
//   W5 素材：圖 .d／.m 都在、登記長期快取
//   W6 鬼五龍第六版（決策 92）：左金龍＋右金龍＋鬼龍＋鬼火爆光＋字；K5 鬼火龍（dragon-ghost）和第五版暫代圖（finale.v0）不能回來
import { existsSync, readFileSync, readdirSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 最小瀏覽器：Image 照 behavior 決定這張圖怎麼結束（ok＝載好、解碼好；err＝下載失敗；bad＝下載好但解碼失敗；hold＝一直沒載完）
const behavior = new Map<string, "ok" | "err" | "bad" | "hold">();
const g = globalThis as unknown as Record<string, unknown>;
g.window = { matchMedia: () => ({ matches: false }), innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.document = { images: [], addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { style: { setProperty() {} }, dataset: {} } };
g.Image = class {
  onload: (() => void) | null = null; onerror: (() => void) | null = null; private s = "";
  decode = async () => { if (behavior.get(this.s) === "bad") throw new Error("decode"); };
  set src(v: string) {
    this.s = v;
    const b = behavior.get(v) ?? "ok";
    if (b !== "hold") setTimeout(() => (b === "err" ? this.onerror?.() : this.onload?.()), 5);
  }
};

const L = await import("../lib/thirteen");
const { revealDurationMs } = await import("../lib/thirteen/flow");
const T = await import("../components/thirteen/revealTimeline");
const F = await import("../components/thirteen/ThRevealFx");
const S = await import("../components/thirteen/sfx");
const LAY = await import("../components/thirteen/fanLayout");
const LAB = await import("../components/thirteen/ThFxLab");
type Arr = { front: ReturnType<typeof L.parseCards>; middle: ReturnType<typeof L.parseCards>; back: ReturnType<typeof L.parseCards> };
const arr = (f: string, m: string, b: string): Arr => ({ front: L.parseCards(f, new Set()), middle: L.parseCards(m, new Set()), back: L.parseCards(b, new Set()) });
const withGhost = (n: 1 | 2 | 3, rest: string) => [L.makeGhost(n), ...L.parseCards(rest, new Set())];

// ---- W1 時間 ----
{
  const css = readFileSync("components/thirteen/thReveal.css", "utf8");
  const th5 = css.slice(css.indexOf("第四版正五龍／鬼五龍"));
  ok(T.MS.fx === 1500 && /\.th5-at > div, \.th5-row \{[^}]*animation-duration: 1\.5s;/.test(th5) && !/animation-delay/.test(th5) && !/animation-duration: (?!1\.5s)/.test(th5),
    "W1 每一層都是 1.5 秒（＝MS.fx，和衝三、鐵支一樣長），CSS 沒有另外的延遲");
  // 其他三家：沒打槍、彼此也沒有三墩全贏（頭墩都比 0 號大，中尾墩比 0 號小）
  const others = [arr("AS KH 3C", "3C 3D 6S 8H JD", "4C 4D 4H KS QS"), arr("AH QH 4C", "7C 7D 2S 9H TD", "6C 6D 6H 2D 3S"), arr("AD JH 6C", "5C 5D 8S TH JC", "8C 8D 8H 5S 7S")];
  const cases: { name: string; arrs: Arr[]; want: (tl: ReturnType<typeof T.buildTimeline>) => boolean; pre: string }[] = [
    { name: "中墩五龍", arrs: [arr("2C 3D 5H", "9S 9S 9H 9D 9C", "TS TS TH TD TC"), ...others],
      want: (tl) => tl.steps.some((s) => s.kind === "fx" && s.row === "middle" && s.fx === "wulong"), pre: "中墩有五龍" },
    { name: "尾墩最後一家鬼五龍、沒打槍", arrs: [arr("2C 3D 5H", "2S 2H 7C 9D JS", "9S 9S 9H 9D 9C"), ...others],
      want: (tl) => { const last = tl.steps.filter((s) => s.kind === "flip").at(-1)!; const fx = tl.steps.filter((s) => s.kind === "fx").at(-1)!;
        return last.kind === "flip" && fx.kind === "fx" && fx.row === "back" && last.seats[0] === fx.seat && fx.fx === "ghostwulong" && !tl.steps.some((s) => s.kind === "gun" || s.kind === "homerun"); },
      pre: "尾墩最後出的那一家是鬼五龍、沒有打槍和全壘打" },
    { name: "尾墩連續兩家五龍", arrs: [arr("2C 3D 5H", "2S 2H 7C 9D JS", "9S 9S 9H 9D 9C"), arr("AS KH 3C", "3C 3D 6S 8H JD", "TS TS TH TD TC"), others[1], others[2]],
      want: (tl) => { const fx = tl.steps.filter((s) => s.kind === "fx" && s.row === "back"); return fx.length === 2 && fx[1].t0 - fx[0].t0 === T.MS.play + T.MS.special; },
      pre: "尾墩兩家五龍緊接著出（隔 1.8 秒）" },
  ];
  for (const c of cases) {
    // 鬼五龍那一家的尾墩：parseCards 不認 JK，直接放鬼牌
    if (c.name.startsWith("尾墩最後一家鬼五龍")) c.arrs[0] = { ...c.arrs[0], back: withGhost(1, "9S 9H 9D 9C") };
    const result = L.scoreRound(c.arrs, "v4", null), order = L.revealOrder(c.arrs, "v4", null);
    const tl = T.buildTimeline({ order, result });
    ok(c.want(tl), `W1 ${c.name} 前提：${c.pre}`);
    const fxs = tl.steps.filter((s): s is Extract<typeof s, { kind: "fx" }> => s.kind === "fx" && (s.fx === "wulong" || s.fx === "ghostwulong"));
    let alive = fxs.length > 0;
    for (const s of fxs) for (let t = s.t0; t < s.t0 + s.dur; t += 25) {
      const f = T.frameAt(tl, t);
      if (!f.active.includes(s) || f.done) alive = false;
    }
    ok(alive && fxs.every((s) => s.dur === T.MS.fx && s.t0 + s.dur <= tl.end), `W1 ${c.name}：${fxs.length} 段五龍演出從頭到尾都在畫面上，結算（${tl.end}ms）前播完，不會被下一段或結算切掉`);
    ok(tl.end === revealDurationMs(result), `W1 ${c.name}：前端亮牌長度＝伺服器 revealDurationMs（${tl.end}／${revealDurationMs(result)}），結算時機不變`);
  }
}

// ---- W2 載好才播 ----
{
  const parts = (k: "wulong" | "ghostwulong") => Object.values(F.V4_PARTS[k]).map((n) => F.fxSrc(n, "m"));
  F.__resetGhostFx(); behavior.clear();
  ok(F.fxToPlay("wulong") === "wulong" && F.fxToPlay("ghostwulong") === "wulong" && F.fxToPlay("tiezhi") === "tiezhi", "W2 還沒開始載：正五龍、鬼五龍都照舊五龍大字；其他牌型不受影響");
  for (const s of parts("wulong")) behavior.set(s, "hold");
  void F.preloadFxSet("wulong"); await sleep(30);
  ok(F.fxToPlay("wulong") === "wulong", "W2 載到一半：照舊五龍");
  F.__resetGhostFx(); behavior.clear(); behavior.set(parts("wulong")[1], "err");
  ok(!(await F.preloadFxSet("wulong")) && F.fxToPlay("wulong") === "wulong", "W2 三張裡一張下載失敗：照舊五龍（不會少一層、留空白）");
  F.__resetGhostFx(); behavior.clear(); behavior.set(parts("ghostwulong")[0], "bad");
  ok(!(await F.preloadFxSet("ghostwulong")) && F.fxToPlay("ghostwulong") === "wulong", "W2 鬼五龍的龍下載好但解碼失敗：照舊五龍");
  behavior.clear();
  ok(await F.preloadFxSet("ghostwulong") && F.fxToPlay("ghostwulong") === "ghostwulong4" && F.fxToPlay("wulong") === "wulong", "W2 失敗後再叫會重試；鬼五龍全好 → 第四版鬼五龍（正五龍還沒載，照舊）");
  ok(await F.preloadFxSet("wulong") && F.fxToPlay("wulong") === "wulong4", "W2 正五龍三張都下載＋解碼好 → 第四版正五龍");
  const src = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
  ok(/const \[fx\] = useState\(\(\) => fxToPlay\(step\.fx\)\);/.test(src) && /fx === "wulong4" \|\| fx === "ghostwulong4"\) return <Wulong4Fx/.test(src),
    "W2 掛上去那一刻決定播哪一種（useState），整段不換；第四版才走 Wulong4Fx，其他照一張大字圖");
  ok(/void all\.then\(\(\) => preloadFxSet\("wulong"\)\)/.test(src) && /void preloadFxSet\("ghostwulong"\)/.test(src) && !F.FX_NAMES.some((n) => /finale|dragon-ghost|ghostwulong/.test(n)),
    "W2 正五龍的圖排在亮牌圖、彈孔後面載（每一房）；鬼五龍的圖只有鬼牌房載（preloadGhostFx）");
}

// ---- W3 位置和大小 ----
{
  const W = LAY.fxBaseWidth("bottom"), Wr = LAY.fxBaseWidth("right");
  ok(W === 270 && Wr === 210 && LAY.fxBaseWidth("left") === 210 && LAY.fxBaseWidth("top") === 210 && /w0 = fxBaseWidth\(pos\)/.test(readFileSync("components/thirteen/ThRevealFx.tsx", "utf8")),
    `W3 W＝大字基準寬：自己 ${W}、其他家 ${Wr}（規格 270／210），乘牌桌倍數`);
  const [x0] = LAY.fxCenter("right", "wulong"), [x1] = LAY.fxCenter("right", "wulong", Wr * 1.15), [x2] = LAY.fxCenter("right", "wulong", Wr * 1.18);
  const [l1] = LAY.fxCenter("left", "wulong", Wr * 1.15), [l2] = LAY.fxCenter("left", "wulong", Wr * 1.18);
  const board = LAY.BOARD_RECT;
  ok(x1 - (Wr * 1.15 * LAY.FX_PEAK) / 2 >= board[0] + board[2] + 4 - 0.01 && l1 + (Wr * 1.15 * LAY.FX_PEAK) / 2 <= board[0] - 4 + 0.01 && x1 >= x0
    && x2 - (Wr * 1.18 * LAY.FX_PEAK) / 2 >= board[0] + board[2] + 4 - 0.01 && l2 + (Wr * 1.18 * LAY.FX_PEAK) / 2 <= board[0] - 4 + 0.01 && /w0 \* \(ghost \? 1\.18 : 1\.15\)/.test(readFileSync("components/thirteen/ThRevealFx.tsx", "utf8")),
    "W3 左右家往外推照整體寬（正五龍 1.15W、鬼五龍 1.18W）：最大的時候也離中央看板 4px");
  ok(JSON.stringify(LAY.fxCenter("bottom", "wulong", W * 1.15)) === JSON.stringify(LAY.fxCenter("bottom", "wulong")), "W3 自己那一家位置和其他大字同一點（中墩中間那張牌）");
  const css = readFileSync("components/thirteen/thReveal.css", "utf8");
  ok(/\.th5-ring \{ left: calc\(var\(--W\) \* -\.575\);[^}]*width: calc\(var\(--W\) \* 1\.15\)/.test(css) && /\.th5-gl, \.th5-gr, \.th5-sp \{ left: calc\(var\(--W\) \* -\.59\); top: calc\(var\(--W\) \* -\.433\); width: calc\(var\(--W\) \* 1\.18\)/.test(css)
    && !/\.th5-[a-z]+ \{[^}]*(100vw|100vh|inset: 0)/.test(css),
    "W3 每一層都用 W 的倍數（龍圈 1.15W、鬼五龍三層龍 1.18W），沒有滿版的層");
  const src = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
  ok(/\[data-th-pos="\$\{pos\}"\] \[data-th-row="\$\{step\.row\}"\] img/.test(src) && /className=\{`th5-row \$\{kind\}`\}/.test(src) && /\.th5-row\.th5-wulong \{ box-shadow: 0 0 0 2px #ffd666/.test(css) && /\.th5-row\.th5-ghost \{ box-shadow: 0 0 0 2px #5ef2c8/.test(css),
    "W3 那一墩五張牌外框發光（量那一家那一墩牌的實際外框；正五龍金、鬼五龍青綠）");
  ok(/@media \(prefers-reduced-motion: reduce\)[^@]*\.th5-at > div:not\(\.th5-word\), \.th5-row \{ display: none; \}/.test(css), "W3 減少動態效果：只留字");
}

// ---- W3b 字落下的時間（決策 91：老闆說字下來太晚）----
{
  const css = readFileSync("components/thirteen/thReveal.css", "utf8");
  const kf = css.slice(css.indexOf("@keyframes th5-word {"), css.indexOf("}\n}", css.indexOf("@keyframes th5-word {")) + 3);
  const frames = [...kf.matchAll(/([\d.]+)% \{([^}]*)\}/g)].map((m) => ({ at: (parseFloat(m[1]) / 100) * T.MS.fx, body: m[2] }));
  const land = frames.find((f) => /translateY\(0\) scale\(1\)/.test(f.body));
  const firstMove = frames[0];
  ok(!!land && land.at <= 300 && firstMove.at === 0 && /cubic-bezier\(\.34, 1\.56/.test(firstMove.body) && frames.at(-1)!.at === T.MS.fx,
    `W3b 「五龍／鬼五龍」字從 0 秒開始彈下來、${land?.at.toFixed(0)}ms 落定（要 0.3 秒內），總長仍 1.5 秒`);
}

// ---- W3c 正五龍不往右歪（決策 93：龍圈落定後還往右轉 2 度、爆光一路轉到 16 度，看起來整個往右斜）----
{
  const css = readFileSync("components/thirteen/thReveal.css", "utf8");
  const frames = (name: string) => {
    const i = css.indexOf(`@keyframes ${name} {`), kf = css.slice(i, css.indexOf("}\n}", i) + 3);
    return [...kf.matchAll(/([\d.%, ]+?) \{([^}]*)\}/g)].flatMap((m) => m[1].split(",").map((p) => ({ pct: parseFloat(p), body: m[2] })));
  };
  const deg = (body: string) => { const m = /rotate\((-?[\d.]+)deg\)/.exec(body); return m ? parseFloat(m[1]) : 0; };
  const ring = frames("th5-ring").filter((f) => /transform:/.test(f.body)), settled = ring.filter((f) => f.pct >= 30);
  ok(settled.length >= 3 && settled.some((f) => f.pct === 30) && settled.some((f) => f.pct === 100) && settled.every((f) => deg(f.body) === 0),
    `W3c 龍圈落定（30%）到結束都是 0 度：${settled.map((f) => `${f.pct}%→${deg(f.body)}°`).join("、")}`);
  const burst = frames("th5-burst").filter((f) => /transform:/.test(f.body));
  ok(burst.length >= 3 && burst.every((f) => deg(f.body) === 0), `W3c 正五龍爆光不轉（兩側雲朵不會跟著歪）：${burst.map((f) => `${f.pct}%→${deg(f.body)}°`).join("、")}`);
}

// ---- W4 實驗頁 ----
{
  const lab = readFileSync("components/thirteen/ThFxLab.tsx", "utf8");
  ok(/\{ key: "wulong", name: "正五龍（新版）" \}/.test(lab) && /\{ key: "ghostwulong", name: "鬼五龍" \}/.test(lab) && /\{ key: "ghostchongsan", name: "鬼衝三" \}/.test(lab),
    "W4 實驗頁有「正五龍（新版）」「鬼五龍」「鬼衝三」三個按鈕");
  const row = (fx: "wulong" | "ghostwulong" | "ghostchongsan") => { const s = LAB.labSteps(fx, 0)[0]; return s.kind === "fx" ? s.row : null; };
  ok(row("ghostchongsan") === "front" && row("wulong") === "middle" && row("ghostwulong") === "back", "W4 鬼衝三在頭墩、正五龍在中墩、鬼五龍在尾墩（外框發光的那一墩）");
  const base = [0, 1, 2, 3].map(() => ({ front: { cat: 0 }, middle: { cat: 0 }, back: { cat: 0 } })) as unknown as Parameters<typeof LAB.labValues>[0];
  const voiceOf = (fx: "wulong" | "ghostwulong" | "ghostchongsan", seat: number) => {
    const steps = LAB.labSteps(fx, seat);
    return S.sfxEvents(steps, 0, null, LAB.labValues(base, steps)).filter((e) => e.k === "voice").map((e) => e.src).join();
  };
  ok(voiceOf("ghostchongsan", 0) === "/tiles/thirteen/voice/th-voice-cat17.v1.mp3" && voiceOf("ghostwulong", 1) === "/tiles/thirteen/voice/th-voice-cat16.v2.mp3" && voiceOf("wulong", 2) === "/tiles/thirteen/voice/th-voice-cat11.v1.mp3",
    "W4 按了同時唸配音（和正式牌局同一條路）：鬼衝三 cat17、鬼五龍 cat16、正五龍 cat11");
  ok(/for \(const src of voiceList\(\)\) void loadBuffer\(src\)/.test(lab) && /void preloadGhostFx\(\)/.test(readFileSync("components/thirteen/ThFxLab.tsx", "utf8")), "W4 實驗頁一打開就先載配音（含鬼牌兩段）和新圖：第一次按就有");
}

// ---- W5 素材 ----
{
  const reg = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, unknown>;
  const keys = JSON.stringify(reg);
  const names = [...Object.values(F.V4_PARTS.wulong), ...Object.values(F.V4_PARTS.ghostwulong)];
  const files = names.flatMap((n) => [F.fxSrc(n, "m"), F.fxSrc(n, "d")]);
  ok(files.every((u) => existsSync(`public${u}`) && keys.includes(u)), `W5 正五龍、鬼五龍的圖 .m／.d 都在、都登記長期快取（${files.length} 個檔）`);
  ok(["/tiles/thirteen/voice/th-voice-cat16.v2.mp3", "/tiles/thirteen/voice/th-voice-cat17.v1.mp3", "/tiles/thirteen/voice/SOURCE-ghost.txt"].every((u) => existsSync(`public${u}`) && keys.includes(u)),
    "W5 鬼五龍、鬼衝三配音和來源說明都在、都登記長期快取");
  ok(names.every((n) => Array.isArray(F.FX_AR[n])) && F.fxSrc("wulong-word", "m") === "/tiles/thirteen/fx/th-fx-wulong-word.v4.m.webp", "W5 每張都有長寬比（圖還沒畫出來也不跳）；五龍字用 v4");
}

// ---- W6 鬼五龍第六版，不能退回 K5／暫代圖 ----
{
  const g = F.V4_PARTS.ghostwulong as Record<string, string>;
  ok(JSON.stringify(g) === JSON.stringify({ gl: "ghostwulong-gold-l", gr: "ghostwulong-gold-r", sp: "ghostwulong-spirit", burst: "ghostwulong-burst", word: "ghostwulong-word" }),
    "W6 鬼五龍那一組是左金龍、右金龍、鬼龍、鬼火爆光、字（整組載好才播）");
  const src = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8"), css = readFileSync("components/thirteen/thReveal.css", "utf8");
  ok(["gl", "gr", "sp", "burst", "word"].every((k) => src.includes(`<Pic name={V4_PARTS.ghostwulong.${k}} />`)) && /className="th5-gshade"/.test(src)
    && ["th5-gshade", "th5-gburst", "th5-gl", "th5-gr", "th5-sp", "th5-wisp"].every((k) => new RegExp(`@keyframes ${k} \\{`).test(css)),
    "W6 鬼五龍畫面有暗紫底、鬼火爆光、左右金龍、鬼龍、鬼火、字（每層都有動畫）");
  const fxDir = readdirSync("public/tiles/thirteen/fx"), reg = readFileSync("scripts/immutable-assets.json", "utf8");
  const bad = /dragon-ghost|ghostwulong-finale|th5-dragon/;
  const hits = [...fxDir.filter((n) => bad.test(n)), ...(bad.test(src) ? ["ThRevealFx.tsx"] : []), ...(bad.test(css) ? ["thReveal.css"] : []), ...(bad.test(reg) ? ["immutable-assets.json"] : [])];
  ok(hits.length === 0, `W6 K5 鬼火龍（dragon-ghost）和暫代圖（ghostwulong-finale）沒有留在會上線的路徑${hits.length ? "：" + hits.join("、") : ""}`);
  const retired = readFileSync("scripts/retired-assets.json", "utf8");
  ok(retired.includes("/tiles/thirteen/fx/th-fx-dragon-ghost.v1.d.webp") && retired.includes("/tiles/thirteen/fx/th-fx-dragon-ghost.v1.m.webp"), "W6 K5 的檔名記進退休清單（以後不能再用同名放別的內容）");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
