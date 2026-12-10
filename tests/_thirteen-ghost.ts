// 十三支鬼牌模式（老闆 2026-12-10 決策 85、12-10 更正決策 86；規則見 .tmp/thirteen-ghost-2026-12-10/鬼牌模式-規則定案-2026-12-10.md）
//   G1 發牌：鬼牌房 68 張、每人 17 張剛好發完、rest 空（沒有彩金牌）；三張鬼 id JK1／JK2／JK3 都不一樣、各對應一個顏色；彩金房照舊 65／16／1
//   G2 鬼衝三（頭墩三張都是鬼）是最大的衝三、贏 AAA；每贏一家收 5、贏三家共 15（決策 86）；明細名稱「鬼衝三」；四家合計 0
//   G3 頭墩用 1～2 張鬼湊成三條＝一般衝三（+1），和同點數的真三條平手
//   G4 大小：正五龍 > 鬼五龍 > 非黑桃同花順 > 黑桃同花順；正五龍 2 也贏鬼五龍 A
//   G5 中墩鬼五龍 +4、尾墩鬼五龍 +2；明細名稱「中墩鬼五龍」「尾墩鬼五龍」
//   G6 用鬼的鐵支、同花順、黑桃同花順、葫蘆和同點數的真牌平手（那一墩 winner null）
//   G7 倒水用鬼算完的牌型判斷
//   G8 隨機 300 局鬼牌房：四家自動排牌都不倒水、都是本人 13 張不重複、留 4 張；scoreRound 合計 0、彩金分全 0
//   G9 自動排牌最好：13、14 張含 1～3 鬼的手和窮舉所有排法一樣；17 張含 1～3 鬼的手和原本的列舉做法（autoArrangeByEnumeration）一樣
//   G10 有機會就留鬼衝三：三張鬼＋中尾墩排得出順子以上，頭墩就是三張鬼
//   G11 速度：17 選 13 含 3 張鬼（和 1、2 張鬼）的最慢手，單次 CPU 時間 < 1 秒（量 CPU 時間，平行跑測試也不受影響）
//   G12 彩金房結果和改之前完全一樣：300 局固定種子的排牌、v5／舊規則計分、明細、亮牌長度，逐局雜湊等於 origin/main 74108e8（tests/fixtures/thirteen-lucky-golden-2026-12-10.json）
//   G13 鬼牌房尾墩同花順一律 +1（決策 112）：非黑桃、黑桃、用 1 張鬼湊成的同花順，贏一家 +1、贏三家 +3；同一副牌在一般 v5 房非黑桃同花順仍 +2、黑桃 +1
//   G14 鬼牌房中墩非黑桃同花順仍 +3（每贏一家），尾墩同花順同時 +1
//   G15 實際亮牌結算（revealIfReady）：鬼牌房尾墩同花順存進結果是 +1、明細「尾墩同花順」3；彩金 v5 房同一副牌是 +2、明細 6
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildDeck, deal, GHOST_COLOR, isGhost, parseCards, shuffle, type Card } from "../lib/thirteen/cards";
import { autoArrange, autoArrangeByEnumeration, checkArrangement, type Arrangement } from "../lib/thirteen/arrange";
import { CAT, CAT_NAME, compareValue, evalFive, evalThree, GHOST_CAT, V4_NO_LUCKY } from "../lib/thirteen/hand";
import { bonusOf, scoreRound } from "../lib/thirteen/score";
import { handStats, revealDurationMs, revealIfReady, seatPlayers, startHand } from "../lib/thirteen/flow";
import { newRoomState } from "../lib/thirteen/db";
import { bestTripleByBruteForce, cmpBonusTriple, type Triple } from "./support/thirteen-best-ref";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const f5 = (t: string) => evalFive(parseCards(t));
const f3 = (t: string) => evalThree(parseCards(t));
/** 一家的三墩（每家自己一組 used，第二張黑桃、第幾張鬼各自算） */
const A = (front: string, middle: string, back: string): Arrangement => { const u = new Set<string>(); return { front: parseCards(front, u), middle: parseCards(middle, u), back: parseCards(back, u) }; };
const tripleOf = (a: Arrangement): Triple => { const c = checkArrangement(a); if (!c.ok) throw new Error(c.message); return c.values; };
const sum = (xs: number[]) => xs.reduce((x, y) => x + y, 0);

// G11（最先跑）：先量固定的最慢手（新行程、鬼牌牌型記憶表是空的＝伺服器剛啟動），再量隨機 300 手 3 鬼
{
  const slow = [
    "JK1 JK2 JK3 SJ2 D71 H61 C41 S61 H71 SK1 S51 H41 CJ1 ST2 SQ1 ST1 SA2",   // 3 鬼最慢（老柯 12-10 掃 3,000 手）
    "JK1 JK2 JK3 ST2 HT1 SK1 S21 SA2 D21 C91 S61 HQ1 S71 S52 D51 H81 S22",
    "JK1 JK2 ST2 HT1 SK1 S21 SA2 D21 C91 S61 HQ1 S71 S52 D51 H81 S22 D81",   // 2 鬼最慢
    "JK1 ST1 D41 C31 H91 D61 C71 H41 S81 H71 S62 S31 DQ1 DA1 SJ1 H81 CK1",   // 1 鬼最慢（改上界前 170 毫秒）
  ];
  const byId = new Map([...buildDeck("ghost")].map((c) => [c.id, c]));
  const cpuMs = (h: Card[]) => { const c0 = process.cpuUsage(); autoArrange(h); const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; };
  const fixed = slow.map((s) => cpuMs(s.split(" ").map((id) => byId.get(id)!)));
  const r = rng(11), gh = buildDeck("ghost").filter(isGhost), reals = buildDeck();
  const rand: number[] = [];
  for (let i = 0; i < 300; i++) rand.push(cpuMs([...gh, ...shuffle(reals, r).slice(0, 14)]));
  const worst = Math.max(...fixed, ...rand);
  console.log(`G11 量測（CPU 毫秒）：固定最慢手 ${fixed.map((x) => x.toFixed(1)).join("／")}；隨機 300 手 3 鬼 平均 ${(sum(rand) / rand.length).toFixed(1)}、最慢 ${Math.max(...rand).toFixed(1)}`);
  eq(worst < 1000, true, `G11 17 選 13 含鬼的最慢手單次 CPU < 1 秒（這次最慢 ${worst.toFixed(1)} 毫秒）`);
}

// G1
{
  const r = rng(1210);
  let bad = 0;
  for (let i = 0; i < 2000; i++) {
    const { hands, rest } = deal(r, "ghost");
    const all = hands.flat().map((c) => c.id);
    const ghosts = hands.flat().filter(isGhost).map((c) => c.id).sort();
    if (hands.some((h) => h.length !== 17) || rest.length !== 0 || all.length !== 68 || new Set(all).size !== 68 || JSON.stringify(ghosts) !== '["JK1","JK2","JK3"]') bad++;
  }
  const deck = buildDeck("ghost"), lucky = deal(rng(1));
  const gh = deck.filter(isGhost);
  eq([deck.length, new Set(deck.map((c) => c.id)).size, gh.map((c) => c.id), gh.map((c) => GHOST_COLOR[c.id as keyof typeof GHOST_COLOR]), gh.map((c) => c.deck), bad,
    lucky.hands.map((h) => h.length), lucky.rest.length, buildDeck().some(isGhost)],
    [68, 68, ["JK1", "JK2", "JK3"], ["red", "purple", "green"], [1, 2, 3], 0, [16, 16, 16, 16], 1, false],
    "G1 鬼牌房 68 張 id 不重複；三張鬼 JK1 紅、JK2 藍紫、JK3 綠；固定種子 2000 次都是每人 17 張、68 張發完不重複、rest 空、三張鬼都在；彩金房照舊 16 張、剩 1 張、沒有鬼");
}

// G2：座位 0 頭墩鬼衝三贏三家；座位 1 頭墩真 AAA
{
  const arrs = [
    A("JK JK JK", "2H 3D 4C 5H 6D", "7H 9H JH KH AH"),   // 鬼衝三、順子、同花
    A("AH AD AC", "8C 9D TC JD QC", "2S 4S 6S 8S TS"),   // 衝三 A、順子、同花
    A("2C 3C 5D", "4D 4H 9C TD KC", "5C 5S 7D 7C 9S"),   // 烏龍、一對、兩對
    A("3H 4S 6C", "7S 7H QD JC 2D", "8D 8H KD KS 3S"),   // 烏龍、一對、兩對
  ];
  const res = scoreRound(arrs, "v5", null);
  const st = handStats(res, "v5");
  const p = (a: number, b: number) => res.pairs.find((x) => x.a === a && x.b === b)!;
  eq([f3("JK JK JK").cat, CAT_NAME[GHOST_CAT.GHOST_THREE], compareValue(f3("JK JK JK"), f3("AH AD AC")) > 0, bonusOf("front", f3("JK JK JK"), "v5"),
    [p(0, 1), p(0, 2), p(0, 3)].map((x) => [x.rows.front.winner, x.rows.front.bonus]),
    st.map((s) => s.bonuses), res.totals, sum(res.totals), res.luckyPoints],
    [17, "鬼衝三", true, 5, [[0, 5], [0, 5], [0, 5]],
      [[{ name: "鬼衝三", points: 15 }], [{ name: "鬼衝三", points: -5 }, { name: "衝三", points: 2 }], [{ name: "鬼衝三", points: -5 }, { name: "衝三", points: -1 }], [{ name: "鬼衝三", points: -5 }, { name: "衝三", points: -1 }]],
      [17, -1, -9, -7], 0, [0, 0, 0, 0]],
    "G2 鬼衝三贏 AAA；每贏一家 +5（三組各 5）、贏三家共 +15（決策 86）；明細名稱「鬼衝三」；加打槍：+17／−1／−9／−7，合計 0、沒有彩金分");
}

// G3
{
  const arrs = [
    A("JK JK 5H", "8C 9D TC JD QC", "2S 4S 6S 8S TS"),
    A("5D 5C 5S", "8D 9C TD JC QD", "2S 4S 6S 8S TS"),
    A("2C 3C 6D", "4D 4H 9C TD KC", "5C 5S 7D 7C 9S"),
    A("3H 4S 6C", "7S 7H QD JC 2D", "8D 8H KD KS 3S"),
  ];
  const res = scoreRound(arrs, "v5", null);
  const st = handStats(res, "v5");
  eq([f3("JK JK 5H"), f3("JK 5H 5D"), f3("JK 9H 5D"), compareValue(f3("JK JK 5H"), f3("5D 5C 5S")), res.pairs[0].rows.front, st[0].bonuses],
    [{ cat: CAT.THREE_KIND, keys: [5] }, { cat: CAT.THREE_KIND, keys: [5] }, { cat: CAT.PAIR, keys: [9, 5] }, 0, { winner: null, bonus: 0 }, [{ name: "衝三", points: 2 }]],
    "G3 頭墩 2 鬼＋5、1 鬼＋一對 5 都是一般三條 5（衝三 +1）；和真的 555 平手；1 鬼配散牌是一對");
}

// G4
{
  const nat5A = f5("AS AH AD AC AS"), nat52 = f5("2S 2H 2D 2C 2S"), g5A = f5("AH AD JK JK JK"), g52 = f5("2H 2D 2C 2S JK");
  const sf = f5("TH JH QH KH AH"), ssf = f5("TS JS QS KS AS"), gsf = f5("TH JH JK KH AH");
  eq([g5A.cat, CAT_NAME[g5A.cat], compareValue(nat5A, g5A) > 0, compareValue(nat52, g5A) > 0, compareValue(g5A, g52) > 0, compareValue(g52, sf) > 0, compareValue(g52, gsf) > 0, compareValue(sf, ssf) > 0],
    [16, "鬼五龍", true, true, true, true, true, true],
    "G4 正五龍 A、正五龍 2 都贏鬼五龍 A；鬼五龍 A 贏鬼五龍 2；鬼五龍 2 贏非黑桃同花順（真的、用鬼的都是）；非黑桃同花順贏黑桃同花順");
}

// G5
{
  const arrs = [
    A("3C 4D 6H", "KH KD JK JK JK", "2S 2H 2D 2C 2S"),   // 中墩鬼五龍 K、尾墩正五龍 2
    A("4C 6D 8H", "9C TD JC QD 3S", "AH AD AC 4D 4H"),
    A("2D 7C 9H", "3C 3H 8C TC QH", "6S 6H 6D KC KS"),
    A("4S 7D TH", "5C 5D 8D JH KD", "9S 9D 9C 3D 3H"),
  ];
  const r1 = scoreRound(arrs, "v5", null);
  const back = [
    A("2C 4D 6H", "QS QH QD 3C 3D", "AS AH AD AC JK"),   // 尾墩鬼五龍 A
    A("3C 5D 8H", "9C TD JC QD 3S", "KH KD KC 4D 4H"),
    A("2D 7C 9H", "3H 3S 8C TC QC", "6S 6H 6D 5C 5S"),
    A("4S 7D TH", "5D 5H 8D JH KS", "9S 9D 9C 2H 2S"),
  ];
  const r2 = scoreRound(back, "v5", null);
  const names = (r: ReturnType<typeof scoreRound>) => handStats(r, "v5")[0].bonuses;
  eq([bonusOf("middle", f5("KH KD JK JK JK"), "v5"), bonusOf("back", f5("KH KD JK JK JK"), "v5"), r1.pairs[0].rows.middle, names(r1), sum(r1.totals), r2.pairs[0].rows.back, names(r2), sum(r2.totals)],
    [4, 2, { winner: 0, bonus: 4 }, [{ name: "中墩鬼五龍", points: 12 }, { name: "尾墩五龍", points: 15 }], 0, { winner: 0, bonus: 2 }, [{ name: "尾墩鬼五龍", points: 6 }], 0],
    "G5 中墩鬼五龍每贏一家 +4、尾墩鬼五龍 +2（正五龍照 v5 尾墩 5）；明細「中墩鬼五龍」「尾墩鬼五龍」；合計 0");
}

// G6
{
  const pairs: [string, string][] = [
    ["9S 9H 9D JK 2C", "9S 9H 9D 9C 2D"],       // 鐵支
    ["9H TH JK QH KH", "9D TD JD QD KD"],       // 非黑桃同花順
    ["9S TS JK QS KS", "9S TS JS QS KS"],       // 黑桃同花順
    ["KH KD JK 4C 4D", "KH KD KC 4S 4H"],       // 葫蘆
    ["JK JK 9H 5D 2C", "9S 9D 9C 5H 2D"],       // 三條
  ];
  const tie = scoreRound([
    A("3C 6D 5H", "4C 4D 8H 9C TD", "9S 9H 9D JK 2C"),
    A("3D 6H 5C", "4H 4S 8C JD TC", "9S 9H 9D 9C 2D"),
    A("6C 7D 8H", "QC QD 3H 3S 5S", "TH TD TS 4D 4H"),
    A("6D 7H 8C", "KC KD 3C 3D 5D", "JH JD JS 2H 2S"),
  ], "v5", null);
  eq([pairs.map(([a, b]) => [f5(a).cat === f5(b).cat, compareValue(f5(a), f5(b))]), tie.pairs[0].rows.back],
    [pairs.map(() => [true, 0]), { winner: null, bonus: 0 }],
    "G6 用鬼的鐵支、非黑桃同花順、黑桃同花順、葫蘆、三條，和同點數的真牌一樣大（平手）；計分時那一墩 winner null");
}

// G7
{
  const err = (a: Arrangement) => { const c = checkArrangement(a); return c.ok ? "ok" : c.error; };
  eq([
    err(A("JK 5H 5D", "AH AD KC QS 3H", "2S 4S 6S 8S TS")),     // 頭墩 1 鬼三條 5 > 中墩一對 A
    err(A("JK JK JK", "AH AD AC KD QS", "2S 4S 6S 8S TS")),     // 鬼衝三 > 中墩三條 A
    err(A("JK JK JK", "2H 3D 4C 5H 6D", "7H 9H JH KH AH")),     // 中墩順子以上就可以
    err(A("2C 3D 4H", "2H 5H 9H JK KH", "3C 4D 5S 6H 7C")),     // 中墩用鬼成同花一對 > 尾墩順子
    err(A("JK 2C 3D", "AH KD 9C 7S 3S", "QH QD QC 5S 5D")),     // 頭墩用鬼成一對 3 > 中墩烏龍
  ], ["foul_front_middle", "foul_front_middle", "ok", "foul_middle_back", "foul_front_middle"],
  "G7 倒水用鬼算完的牌型判斷：頭墩 1 鬼三條 > 中墩一對、鬼衝三 > 中墩三條 A 都倒水；鬼衝三配中墩順子不倒水；中墩用鬼成同花一對 > 尾墩順子倒水；頭墩用鬼成一對 > 中墩烏龍倒水");
}

// G8
{
  const r = rng(8);
  let bad = 0, nonZero = 0, rounds = 0;
  for (let i = 0; i < 300; i++) {
    const { hands } = deal(r, "ghost");
    const arrs = hands.map((h) => autoArrange(h));
    for (const [seat, a] of arrs.entries()) {
      const used = [...a.front, ...a.middle, ...a.back].map((c) => c.id);
      if (!checkArrangement(a).ok || used.length !== 13 || new Set(used).size !== 13 || used.some((id) => !hands[seat].some((c) => c.id === id))) bad++;
    }
    const res = scoreRound(arrs, "v5", null);
    if (sum(res.totals) !== 0 || res.luckyPoints.some((x) => x !== 0)) nonZero++;
    if (handStats(res, "v5").some((s, seat) => s.total !== res.totals[seat])) nonZero++;
    revealDurationMs(res);
    rounds++;
  }
  eq([rounds, bad, nonZero], [300, 0, 0], "G8 隨機 300 局鬼牌房：四家自動排牌都不倒水、都是本人 13 張不重複（留 4 張）；scoreRound 四家合計 0、彩金分全 0、明細 total 等於結算");
}

// G9
{
  const r = rng(9);
  const gh = buildDeck("ghost").filter(isGhost), reals = buildDeck();
  const same = (a: Arrangement, b: Triple) => cmpBonusTriple(tripleOf(a), b, V4_NO_LUCKY) === 0;
  let bf = 0, bfBad = 0, en = 0, enBad = 0;
  for (const [size, n] of [[13, 90], [14, 30]] as const) for (let i = 0; i < n; i++) {
    const h = shuffle([...gh.slice(0, 1 + (i % 3)), ...shuffle(reals, r).slice(0, size - 1 - (i % 3))], r);
    bf++; if (!same(autoArrange(h), bestTripleByBruteForce(h))) bfBad++;
  }
  for (let i = 0; i < 45; i++) {
    const h = shuffle([...gh.slice(0, 1 + (i % 3)), ...shuffle(reals, r).slice(0, 16 - (i % 3))], r);
    en++; if (!same(autoArrange(h), tripleOf(autoArrangeByEnumeration(h)))) enBad++;
  }
  eq([bf, bfBad, en, enBad], [120, 0, 45, 0], "G9 自動排牌：13、14 張含 1～3 鬼和窮舉所有排法的最好結果一樣（120 手）；17 張含 1～3 鬼和原本的列舉做法一樣（45 手）");
}

// G10
{
  const h = parseCards("JK JK JK 2H 3D 4C 5H 6D 7H 9H JH KH AH 8C 8D QS TS");
  const a = autoArrange(h);
  eq([a.front.every(isGhost), tripleOf(a).front.cat, bonusOf("front", tripleOf(a).front, "v5")], [true, 17, 5], "G10 三張鬼＋中尾墩排得出順子、同花：頭墩留鬼衝三");
}

// G12
{
  const golden = JSON.parse(readFileSync(new URL("./fixtures/thirteen-lucky-golden-2026-12-10.json", import.meta.url), "utf8")) as { hashes: string[] };
  const r = rng(20261210);
  const got: string[] = [];
  const ids = (a: Arrangement) => [a.front, a.middle, a.back].map((x) => x.map((c) => c.id));
  for (let i = 0; i < 300; i++) {
    const { hands, rest } = deal(r);
    const lucky = rest[0].rank;
    const v5 = hands.map((h) => autoArrange(h, { lucky })), legacy = hands.map((h) => autoArrange(h, "legacy"));
    const r5 = scoreRound(v5, "v5", lucky), r1 = scoreRound(legacy, "v1");
    const rec = { v5: v5.map(ids), legacy: legacy.map(ids), r5, s5: handStats(r5, "v5"), d5: revealDurationMs(r5), r1, s1: handStats(r1, "v1") };
    got.push(createHash("sha256").update(JSON.stringify(rec)).digest("hex").slice(0, 16));
  }
  const diff = got.map((h, i) => (h === golden.hashes[i] ? -1 : i)).filter((i) => i >= 0);
  eq([golden.hashes.length, diff], [300, []], "G12 彩金房 300 局（排牌、v5 和舊規則計分、明細、亮牌長度）逐局和 origin/main 74108e8 完全一樣");
}

// G13、G14（決策 112）：只看座位 0 從那一墩收到多少（同墩平手不算贏）
{
  const L = () => A("4C 6D 9S", "8C 8D 3S 5H 7C", "2H 3D 4S 5C 6H");   // 尾墩順子：輸給同花順
  const recv = (r: ReturnType<typeof scoreRound>, row: "middle" | "back") => sum(r.pairs.filter((p) => p.a === 0 && p.rows[row].winner === 0).map((p) => p.rows[row].bonus));
  const cases: [string, string, string][] = [   // [名稱, 座位 0 尾墩, 和它一樣大的尾墩（平手）]
    ["非黑桃同花順", "9H TH JH QH KH", "9D TD JD QD KD"],
    ["黑桃同花順", "9S TS JS QS KS", "JK 9S TS JS QS"],
    ["用 1 張鬼湊成的同花順", "JK TH JH QH KH", "TD JD QD KD AD"],
  ];
  const got: number[][] = [];
  for (const [, back, tie] of cases) {
    const me = A("3C 4D 6S", "2C 2D 5S 7H 9C", back);
    const three = scoreRound([me, L(), L(), L()], "v5", null, true);
    const one = scoreRound([me, L(), A("4C 6D 9S", "8C 8D 3S 5H 7C", tie), A("4C 6D 9S", "8C 8D 3S 5H 7C", tie)], "v5", null, true);
    const plain = scoreRound([me, L(), L(), L()], "v5", null);
    got.push([recv(one, "back"), recv(three, "back"), sum(three.totals), recv(plain, "back")]);
  }
  eq(got, [[1, 3, 0, 6], [1, 3, 0, 3], [1, 3, 0, 6]],
    "G13 鬼牌房尾墩同花順（非黑桃／黑桃／含鬼）贏一家 +1、贏三家 +3、合計 0；一般 v5 房同一副牌：非黑桃 2×3＝6、黑桃 1×3＝3");
  const me = A("3C 4D 6S", "9H TH JH QH KH", "TD JD QD KD AD");
  const r = scoreRound([me, L(), L(), L()], "v5", null, true);
  eq([recv(r, "middle"), recv(r, "back"), handStats(r, "v5")[0].bonuses, bonusOf("middle", f5("9H TH JH QH KH"), "v5", true), bonusOf("back", f5("9S TS JS QS KS"), "v5", true)],
    [9, 3, [{ name: "中墩同花順", points: 9 }, { name: "尾墩同花順", points: 3 }], 3, 1],
    "G14 鬼牌房中墩非黑桃同花順仍每贏一家 +3（三家 9）、尾墩同花順 +1（三家 3）；明細名稱照舊");
}

// G15
{
  const L = () => A("4C 6D 9S", "8C 8D 3S 5H 7C", "2H 3D 4S 5C 6H");
  const run = (mode?: "ghost") => {
    const s = newRoomState({ arrangeSec: 30, totalHands: 8, scoreRule: "v5", ...(mode ? { mode } : {}) });
    seatPlayers(s, [0, 1, 2, 3].map((seat) => ({ id: `s${seat}`, room_id: "r", player_id: `p${seat}`, name: `p${seat}`, seat, user_id: null })));
    startHand(s, 1_000_000);
    s.rest = [];   // 不看彩金牌（只比尾墩同花順加分）
    const arrs = [A("3C 4D 6S", "2C 2D 5S 7H 9C", "9H TH JH QH KH"), L(), L(), L()];
    s.players.forEach((p, i) => { p.arrangement = arrs[i]; });
    revealIfReady(s, 1_010_000);
    const h = s.hands[0];
    return [h.result.pairs[0].rows.back.bonus, h.stats?.[0].bonuses];
  };
  eq([run("ghost"), run()], [[1, [{ name: "尾墩同花順", points: 3 }]], [2, [{ name: "尾墩同花順", points: 6 }]]],
    "G15 實際亮牌結算：鬼牌房尾墩同花順每家 +1（明細 3）；彩金 v5 房同一副牌 +2（明細 6）");
}

console.log(results.join("\n"));
const failed = results.filter((x) => x.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
process.exit(failed ? 1 : 0);
