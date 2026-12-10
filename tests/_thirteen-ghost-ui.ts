// 十三支鬼牌模式的畫面（老馬 2026-12-10，老闆決策 85～87；後端老柯 d8cce9c，lib/thirteen/API.md「鬼牌模式」）
//   U1 牌面：JK1／JK2／JK3 照 GHOST_COLOR 用紅、藍紫（檔名 blue）、綠 v2；手機 .m、桌機原圖都在；不拿 suit／rank 拼檔名；鬼牌不會變金卡
//   U2 跨過桌機斷點：鬼牌網址也會換尺寸
//   U3 開房選項：設定卡最後一張「模式」，彩金模式（預設）／鬼牌模式；只有鬼牌房才送 mode: "ghost"
//   U4 牌型名稱、大字、配音：頭墩三鬼＝「鬼衝三」播鬼衝三大字、唸鬼衝三（cat17）；鬼五龍（cat 16）播鬼五龍、唸鬼五龍（cat16）；1～2 鬼湊的衝三唸衝三；都是大牌（多佔 0.3 秒，和伺服器一樣）
//   （第四版五龍、鬼五龍的墩上演出見 tests/_thirteen-wulong4.ts）
//   U5 鬼衝三圖沒載好就整段播一般衝三：沒開始載、載到一半、下載失敗、解碼失敗 → 衝三；下載＋解碼成功 → 鬼衝三；失敗後再叫會重試
//   U6 快捷鈕：用到鬼的五龍、鬼衝三也找得到
//   U7 理牌墩標籤（決策 112）：鬼牌房尾墩同花順、黑桃同花順、用鬼湊的同花順都標「+1」；中墩同花順照舊 +3；彩金房尾墩照舊非黑桃 +2、黑桃 +1；鬼牌房旗標由 view.mode 帶進理牌、觀戰看牌
import { existsSync, readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 最小瀏覽器：Image 照 behavior 決定這張圖怎麼結束（ok＝載好、解碼好；err＝下載失敗；bad＝下載好但解碼失敗；hold＝一直沒載完）
const behavior = new Map<string, "ok" | "err" | "bad" | "hold">();
const requested: string[] = [];
const g = globalThis as unknown as Record<string, unknown>;
g.window = { matchMedia: () => ({ matches: false }), innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.document = { images: [], addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { style: { setProperty() {} }, dataset: {} } };
g.Image = class {
  onload: (() => void) | null = null; onerror: (() => void) | null = null; private s = "";
  decode = async () => { if (behavior.get(this.s) === "bad") throw new Error("decode"); };
  set src(v: string) {
    this.s = v; requested.push(v);
    const b = behavior.get(v) ?? "ok";
    if (b !== "hold") setTimeout(() => (b === "err" ? this.onerror?.() : this.onload?.()), 5);
  }
};

const L = await import("../lib/thirteen");
const Art = await import("../components/thirteen/cardArt");
const Lobby = await import("../components/thirteen/ThLobby");
const T = await import("../components/thirteen/revealTimeline");
const A = await import("../components/thirteen/arrangeState");
const S = await import("../components/thirteen/sfx");
const F = await import("../components/thirteen/ThRevealFx");
const Sc = await import("../components/thirteen/shortcuts");
const LAY = await import("../components/thirteen/fanLayout");

// ---- U1、U2 牌面 ----
{
  const [j1, j2, j3] = ([1, 2, 3] as const).map((n) => L.makeGhost(n));
  const srcs = [j1, j2, j3].map((c) => Art.cardSrc(c));
  ok(JSON.stringify(srcs) === JSON.stringify(["red", "blue", "green"].map((c) => `/tiles/thirteen/card-front-joker-${c}.v2.m.webp`)),
    `U1 JK1／JK2／JK3 → ${srcs.map((s) => s.split("/").pop()).join("、")}（照 GHOST_COLOR 紅、藍紫、綠）`);
  ok(["red", "blue", "green"].every((c) => existsSync(`public/tiles/thirteen/card-front-joker-${c}.v2.webp`) && existsSync(`public/tiles/thirteen/card-front-joker-${c}.v2.m.webp`)),
    "U1 三張鬼牌的桌機原圖和手機 .m 都在 public/tiles/thirteen");
  const weird = { ...j1, suit: "H" as const, rank: 14 };
  ok(Art.cardSrc(weird) === srcs[0] && Art.cardSrc(j1, 0) === srcs[0] && !Art.isGold(j1, 0) && !Art.isGold(j1, 14),
    "U1 鬼牌不看 suit／rank 拼檔名；彩金點數是什麼都不會變金卡");
  ok(Art.cardSrc(L.makeCard("S", 14, 1)) === "/tiles/thirteen/card-front-spade-a.v4.m.webp" && Art.cardSrc(L.makeCard("H", 13, 1), 13) === "/tiles/thirteen/card-front-heart-k.gold.v2.m.webp",
    "U1 一般牌、金卡網址和改之前一樣");
  ok(Art.sizedCardUrl(srcs[1], true) === "/tiles/thirteen/card-front-joker-blue.v2.webp" && Art.sizedCardUrl("/tiles/thirteen/card-front-joker-blue.v2.webp", false) === srcs[1],
    "U2 跨過桌機斷點時鬼牌網址也換成那個尺寸");
  ok(JSON.stringify(Art.ghostSrcs()) === JSON.stringify(srcs), "U1 ghostSrcs（鬼牌房先在背景載）＝三張鬼牌");
}

// ---- U3 開房選項 ----
{
  const sec = Lobby.TH_SECTIONS[Lobby.TH_SECTIONS.length - 1];
  ok(sec.kind === "single" && sec.key === "mode" && sec.title === "模式" && sec.value === 0 && JSON.stringify(sec.options) === "[0,1]"
    && sec.labels?.[0] === "彩金模式" && sec.labels?.[1] === "鬼牌模式",
    "U3 開房設定卡最後一張「模式」：彩金模式（預設）／鬼牌模式");
  ok(Lobby.modeOf(0) === "lucky" && Lobby.modeOf(1) === "ghost", "U3 選項 0／1 → lucky／ghost");
  const page = readFileSync("app/thirteen/page.tsx", "utf8"), lobby = readFileSync("components/thirteen/ThLobby.tsx", "utf8");
  ok(/totalHands, baseScore, \.\.\.\(mode === "ghost" \? \{ mode \} : \{\}\) \}/.test(page) && /onCreate\(v\.sec, v\.hands, v\.base, name, modeOf\(v\.mode\)\)/.test(lobby),
    "U3 只有鬼牌房才送 mode: \"ghost\"（彩金房送的內容和改之前一樣）");
}

// ---- U4 牌型名稱、大字、配音 ----
{
  const ghost3 = L.evalThree([L.makeGhost(1), L.makeGhost(2), L.makeGhost(3)]);
  const ghost5 = L.evalFive(L.parseCards("JK 9S 9H 9D 9C"));
  const real5 = L.evalFive(L.parseCards("9S 9S 9H 9D 9C"));
  ok(ghost3.cat === L.GHOST_CAT.GHOST_THREE && ghost5.cat === L.GHOST_CAT.GHOST_FIVE && real5.cat === L.CAT.FIVE_KIND, "U4 前提：三鬼＝cat 17、9999＋鬼＝cat 16、真五龍 cat 11");
  ok(A.rowCatName("front", ghost3.cat) === "鬼衝三" && A.rowCatName("middle", ghost5.cat) === "鬼五龍" && A.rowCatName("back", ghost5.cat) === "鬼五龍",
    "U4 牌型名稱：頭墩「鬼衝三」、中尾墩「鬼五龍」");
  ok(T.patternFx("front", ghost3) === "ghostchongsan" && T.patternFx("middle", ghost5) === "ghostwulong" && T.patternFx("back", ghost5) === "ghostwulong" && T.patternFx("middle", real5) === "wulong",
    "U4 大字：鬼衝三播鬼衝三；鬼五龍播鬼五龍（第四版，決策 89）、真五龍播五龍");
  ok(T.isBigPattern("front", ghost3) && T.isBigPattern("middle", ghost5) && T.isBigPattern("back", ghost5), "U4 鬼衝三、鬼五龍都是大牌（多佔 0.3 秒，和伺服器 revealDurationMs 同一個判斷）");
  const g1 = L.evalThree([L.makeGhost(1), ...L.parseCards("9S 9H")]), g2 = L.evalThree([L.makeGhost(1), L.makeGhost(2), ...L.parseCards("9S")]);
  ok(S.voiceSrc("front", ghost3) === "/tiles/thirteen/voice/th-voice-cat17.v1.mp3" && S.voiceSrc("middle", ghost5) === "/tiles/thirteen/voice/th-voice-cat16.v2.mp3"
    && S.voiceSrc("back", ghost5) === "/tiles/thirteen/voice/th-voice-cat16.v2.mp3" && S.voiceSrc("middle", real5) === "/tiles/thirteen/voice/th-voice-cat11.v1.mp3"
    && existsSync("public/tiles/thirteen/voice/th-voice-cat16.v2.mp3") && existsSync("public/tiles/thirteen/voice/th-voice-cat17.v1.mp3"),
    "U4 配音：鬼衝三唸 cat17、鬼五龍唸 cat16（老闆 2026-12-10 另錄，決策 90）、真五龍照舊 cat11；檔案都在");
  ok(g1.cat === L.CAT.THREE_KIND && g2.cat === L.CAT.THREE_KIND && S.voiceSrc("front", g1) === "/tiles/thirteen/voice/th-voice-chongsan.v1.mp3" && S.voiceSrc("front", g2) === S.voiceSrc("front", g1)
    && T.patternFx("front", g1) === "chongsan", "U4 頭墩 1～2 張鬼湊的三條＝一般衝三：播衝三大字、唸「衝三」");
  ok(!S.voiceList().some((u) => /cat1[67]/.test(u)) && S.ghostVoiceList().join() === "/tiles/thirteen/voice/th-voice-cat16.v2.mp3,/tiles/thirteen/voice/th-voice-cat17.v1.mp3",
    "U4 鬼牌兩段配音不在全部房間都載的 voiceList（彩金房不多下載），鬼牌房由 preloadGhostFx 載");
  ok(T.badgeOf("front", ghost3).label === "鬼衝三" && T.badgeOf("front", ghost3).bonus, "U4 看板徽章：鬼衝三、紅金（大牌）");
  const wG = LAY.fxWidth("top", "ghostchongsan"), wC = LAY.fxWidth("top", "chongsan");
  ok(Math.abs(wG / wC - 1.3) < 0.005 && JSON.stringify(F.FX_AR.ghostchongsan) === "[660,358]" && F.fxSrc("ghostchongsan", "m") === "/tiles/thirteen/fx/th-fx-ghostchongsan.v2.m.webp"
    && existsSync("public/tiles/thirteen/fx/th-fx-ghostchongsan.v2.m.webp") && existsSync("public/tiles/thirteen/fx/th-fx-ghostchongsan.v2.d.webp"),
    `U4 鬼衝三大字寬＝衝三的 ${(wG / wC).toFixed(3)} 倍（小宜 1.3）、用 v2 圖、長寬比照手機圖 660×358`);
  ok(!F.FX_NAMES.includes("ghostchongsan"), "U4 鬼衝三圖不在彩金房的預載清單（彩金房不多下載）");
}

// ---- U5 鬼衝三圖沒載好就播一般衝三 ----
{
  const m = F.fxSrc("ghostchongsan", "m");
  F.__resetGhostFx();
  ok(F.fxToPlay("ghostchongsan") === "chongsan" && F.fxToPlay("tiezhi") === "tiezhi" && F.fxToPlay("chongsan") === "chongsan", "U5 還沒開始載：鬼衝三 → 一般衝三；其他牌型不受影響");
  behavior.set(m, "hold");
  void F.preloadGhostFx();
  await sleep(30);
  ok(F.fxToPlay("ghostchongsan") === "chongsan", "U5 載到一半（圖還沒下載完）→ 一般衝三");
  F.__resetGhostFx();
  behavior.set(m, "err");
  const e = await F.preloadGhostFx();
  ok(!e && F.fxToPlay("ghostchongsan") === "chongsan", "U5 下載失敗 → 一般衝三");
  F.__resetGhostFx();
  behavior.set(m, "bad");
  const d = await F.preloadGhostFx();
  ok(!d && F.fxToPlay("ghostchongsan") === "chongsan", "U5 下載好但解碼失敗 → 一般衝三");
  behavior.set(m, "ok");
  const n0 = requested.filter((s) => s === m).length;
  const y = await F.preloadGhostFx();
  ok(y && F.fxToPlay("ghostchongsan") === "ghostchongsan" && requested.filter((s) => s === m).length === n0 + 1, "U5 失敗後再叫會重試；下載＋解碼成功 → 鬼衝三");
  await F.preloadGhostFx();
  ok(requested.filter((s) => s === m).length === n0 + 1, "U5 已經好了再叫不會重抓");
  const src = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
  ok(/const \[fx\] = useState\(\(\) => fxToPlay\(step\.fx\)\);/.test(src) && /fxWidth\(pos, fx\)/.test(src) && /fxCenter\(pos, fx\)/.test(src) && /<Pic name=\{fx\} className="th-fx th-fx-pat"/.test(src),
    "U5 掛上去那一刻決定播哪張，整段不換（大小、位置、圖都用同一個）");
}

// ---- U6 快捷鈕 ----
{
  const hand = L.parseCards("JK JK JK 9S 9H 9D 9C 2S 3S 4D 5C 6H 7S KD QH JC 8D");
  const five = Sc.findCombos(hand, "fiveKind"), three = Sc.findCombos(hand, "threeKind");
  ok(five.length > 0 && five.every((c) => [L.CAT.FIVE_KIND, L.GHOST_CAT.GHOST_FIVE].includes(L.evalFive(c).cat as 11)), `U6 五龍鈕找得到用鬼湊的五龍（${five.length} 組）`);
  ok(three.some((c) => c.every(L.isGhost)), "U6 三條鈕找得到三張鬼（鬼衝三）");
}

// ---- U7 理牌墩標籤：鬼牌房尾墩同花順 +1（決策 112）----
{
  const { rowLabel } = await import("../components/thirteen/arrangeState");
  const { parseCards } = await import("../lib/thirteen/cards");
  const { handRuleOf } = await import("../lib/thirteen/score");
  const rule = handRuleOf("v5", null);
  const L = (row: "middle" | "back", cards: string, ghost: boolean) => rowLabel(row, parseCards(cards), rule, ghost);
  const ghostBack = [L("back", "9H TH JH QH KH", true), L("back", "9S TS JS QS KS", true), L("back", "JK TH JH QH KH", true)];
  const luckyBack = [L("back", "9H TH JH QH KH", false), L("back", "9S TS JS QS KS", false), L("back", "JK TH JH QH KH", false)];
  const mid = [L("middle", "9H TH JH QH KH", true), L("middle", "9H TH JH QH KH", false)];
  ok(ghostBack.every((x) => /同花順 \+1$/.test(x ?? "")) && ghostBack[0] === "同花順 +1" && ghostBack[1] === "黑桃同花順 +1" && ghostBack[2] === "同花順 +1",
    `U7 鬼牌房尾墩：非黑桃、黑桃、用鬼湊的同花順都標 +1（${ghostBack.join("／")}）`);
  ok(luckyBack[0] === "同花順 +2" && luckyBack[1] === "黑桃同花順 +1", `U7 彩金房（不是鬼牌房）尾墩照舊：非黑桃 +2、黑桃 +1（${luckyBack.join("／")}）`);
  ok(mid[0] === "同花順 +3" && mid[1] === "同花順 +3", `U7 中墩同花順鬼牌房、彩金房都照舊 +3（${mid.join("／")}）`);
  ok(L("back", "5S 5H 5D 5C 2H", true) === L("back", "5S 5H 5D 5C 2H", false) && rowLabel("back", parseCards("9H TH JH QH KH"), rule) === "同花順 +2",
    "U7 其他牌型鬼牌房、彩金房一樣；沒帶旗標＝不是鬼牌房");
  const page = readFileSync("app/thirteen/page.tsx", "utf8"), watch = readFileSync("app/thirteen/watch/page.tsx", "utf8");
  const arr = readFileSync("components/thirteen/ThArrange.tsx", "utf8"), wh = readFileSync("components/thirteen/ThWatchHand.tsx", "utf8");
  ok(/const ghostRoom = view\?\.mode === "ghost"/.test(page) && /<ThArrange [^>]*ghost=\{ghostRoom\}/.test(page) && /const ghostRoom = view\?\.mode === "ghost"/.test(watch) && /<ThWatchHand [^>]*ghost=\{ghostRoom\}/.test(watch)
    && /rowLabel\(r, arrangement\[r\], state\.rule, ghost\)/.test(arr) && /rowLabel\(r, arrangement\[r\], rule, ghost\)/.test(wh),
    "U7 理牌畫面、觀戰看牌都用 view.mode === \"ghost\" 帶鬼牌房旗標進墩標籤");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`_thirteen-ghost-ui：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
