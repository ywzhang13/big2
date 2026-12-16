// 大老二順子（決策 126，老闆 2026-12-13）：J-Q-K-A-2 不算順子、同花色也不算同花順；其他順子的大小不變。
// 前端選牌（components/big2/Big2Table.tsx）和伺服器出牌（app/api/game/play）用同一個 detectCombo，所以判斷一致。
import { readFileSync } from "node:fs";
import { detectCombo } from "../lib/big2/combo";
import { beats } from "../lib/big2/compare";
import type { Card } from "../lib/big2/constants";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const MIXED = ["C", "D", "H", "S", "C"];
const hand = (ranks: string, suits = MIXED) => ranks.split("-").map((r, i) => `${r}${suits[i]}`) as Card[];
const flush = (ranks: string, s: string) => hand(ranks, Array(5).fill(s));

eq([detectCombo(hand("J-Q-K-A-2")), detectCombo([...hand("J-Q-K-A-2")].reverse())], [null, null], "C1 J-Q-K-A-2 不同花：不是牌型（和選牌順序無關）");
eq(["C", "D", "H", "S"].map((s) => detectCombo(flush("J-Q-K-A-2", s))), [null, null, null, null], "C2 J-Q-K-A-2 四種同花色：也不是同花順");
eq(["Q-K-A-2-3", "K-A-2-3-4"].map((r) => detectCombo(hand(r))), [null, null], "C3 Q-K-A-2-3、K-A-2-3-4 照舊不是順子");

// 由小到大：A2345 最小、23456 最大、10JQKA 第二大
const ORDER = ["A-2-3-4-5", "3-4-5-6-7", "4-5-6-7-8", "5-6-7-8-9", "6-7-8-9-10", "7-8-9-10-J", "8-9-10-J-Q", "9-10-J-Q-K", "10-J-Q-K-A", "2-3-4-5-6"];
for (const [name, type, make] of [["順子", "straight", (r: string) => hand(r)], ["同花順", "straightFlush", (r: string) => flush(r, "H")]] as const) {
  const combos = ORDER.map((r) => detectCombo(make(r)));
  eq(combos.map((c) => c?.type), ORDER.map(() => type), `C4 十種${name}都認得`);
  const wrong: string[] = [];
  combos.forEach((a, i) => combos.forEach((b, j) => { if (a && b && i !== j && beats(a, b) !== j > i) wrong.push(`${ORDER[i]} vs ${ORDER[j]}`); }));
  eq(wrong, [], `C5 ${name}大小：A-2-3-4-5 最小 → 10-J-Q-K-A → 2-3-4-5-6 最大（兩兩比過）`);
}
const s1 = detectCombo(hand("10-J-Q-K-A", ["C", "D", "H", "S", "H"]))!, s2 = detectCombo(hand("10-J-Q-K-A", ["D", "C", "S", "H", "S"]))!;
eq([beats(s1, s2), beats(s2, s1)], [true, false], "C6 一樣的順子照舊比最大那張的花色（A♠ 壓 A♥）");
eq([/detectCombo\(selectedCards\)/.test(readFileSync("components/big2/Big2Table.tsx", "utf8")), /detectCombo\(cards as Card\[\]\)/.test(readFileSync("app/api/game/play/route.ts", "utf8"))], [true, true], "C7 前端選牌和伺服器出牌都用同一個 detectCombo");

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
