// 十三支鬼牌房整場總結算多一格「鬼牌 N」（老闆 2026-12-24／決策 389）：只照伺服器 stats[seat].ghosts，
// 是數字才顯示（0 也顯示）；null（有局沒紀錄）或沒有這欄（彩金房）不顯示、也不寫成 0。玩家打完、中途解散、觀戰三處都用 ThFinalResult。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const { ThFinalResult } = await import("../components/thirteen/ThResult");
type Stat = { guns: number; gunned: number; homeRuns: number; homeRunned: number; total: number; ghosts?: number | null };
const base = (seat: number): Stat => ({ guns: seat, gunned: 0, homeRuns: 0, homeRunned: 0, total: 0 });
const render = (stats: Stat[] | null, watching = false) => renderToStaticMarkup(createElement(ThFinalResult, {
  players: [0, 1, 2, 3].map((seat) => ({ seat, playerName: `P${seat}`, totalScore: 40 - seat * 10 })), mySeat: 0, hands: 3, stats, onLobby: () => {}, watching,
})).replace(/<!-- -->/g, "");
/** 依座位：那一列的格子文字 */
const cells = (h: string) => [0, 1, 2, 3].map((seat) => {
  const row = h.slice(h.indexOf(`data-th-fin-seat="${seat}"`)), end = row.indexOf("data-th-fin-seat=", 20);
  return [...(end > 0 ? row.slice(0, end) : row).matchAll(/class="gr-stat"[^>]*>(.*?)<b>(\d+)<\/b>/g)].map((m) => `${m[1]}${m[2]}`);
});

{
  const h = render([0, 1, 2, 3].map((s) => ({ ...base(s), ghosts: [2, 0, 1, 3][s] })));
  const c = cells(h);
  ok(c.every((x, s) => x.length === 4 && x[3] === `鬼牌${[2, 0, 1, 3][s]}`), `G1 鬼牌房資料完整：四家都是 4 格，最後一格「鬼牌 N」照座位（實際 ${JSON.stringify(c)}）`);
  ok(/data-th-fin-ghosts="0">鬼牌<b>0<\/b>/.test(h), "G2 拿 0 張也顯示「鬼牌 0」（是數字就顯示）");
  ok(c.every((x) => /^打槍\d,被打槍\d,全壘打\d$/.test(x.slice(0, 3).join())), "G3 原本三格（打槍、被打槍、全壘打）照舊在前面");
  const w = cells(render([0, 1, 2, 3].map((s) => ({ ...base(s), ghosts: [2, 0, 1, 3][s] })), true));
  ok(JSON.stringify(w) === JSON.stringify(c), "G4 觀戰總結算一樣有「鬼牌 N」");
}
{
  const h = render([0, 1, 2, 3].map((s) => ({ ...base(s), ghosts: null })));
  ok(cells(h).every((x) => x.length === 3) && !/鬼牌|data-th-fin-ghosts/.test(h), "G5 null（有局沒紀錄）：不顯示，也不寫成 0");
  const l = render([0, 1, 2, 3].map(base));
  ok(cells(l).every((x) => x.length === 3) && !/鬼牌|data-th-fin-ghosts/.test(l), "G6 彩金房（沒有這欄）：不顯示");
  const n = render(null);
  ok(!/gr-stat/.test(n), "G7 沒有 stats（舊紀錄）：照舊只顯示總分");
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
