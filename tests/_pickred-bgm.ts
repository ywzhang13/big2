// 撿紅點背景音樂（老闆決策 77：大廳和牌桌都要有，和麻將、十三支同一套 lib/bgm.ts：點一下畫面才開始、設定裡的開關和音量共用）
//   G1 頁面那層：牌桌（PrRoom）沒掛的時候播大廳 A；牌桌掛著時交給牌桌（null），條件和 page.tsx 畫 PrRoom 的條件一樣
//   G2 牌桌那層：牌局 B、最後一局 C、整場結算（含解散）D
//   G3 兩層同時登記時，實際播的是牌桌那層（wantedScene 取最後一個不是 null 的）
import { readFileSync } from "node:fs";
import { wantedScene, type BgmScene } from "../lib/bgm";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const page = src("app/pickred/page.tsx");
ok(/import \{ useBgm \} from "@\/lib\/bgm";/.test(page) && (page.match(/useBgm\(/g) ?? []).length === 1, "G1 撿紅點頁有接背景音樂（useBgm 一個）");
ok(/useBgm\(inTable \? null : "lobby"\);/.test(page), "G1 牌桌以外（登入、大廳、開房、等人）播大廳 A，牌桌交給 PrRoom");
const cond = /const inTable = auth\.status === "in" && !!auth\.user && !!join && \(\(!!room\.view && room\.view\.status !== "waiting"\) \|\| !!room\.closed\);/.test(page);
const render = /if \(join && \(\(view && view\.status !== "waiting"\) \|\| room\.closed\)\) \{\n\s*return <PrRoom /.test(page) && /const view = room\.view;/.test(page);
ok(cond && render, "G1 交給牌桌的條件＝畫 PrRoom 的條件（已登入、已入座、開局後或已關房），不會兩層都沒播或都在搶");

const prRoom = src("components/pickred/PrRoom.tsx");
ok(/import \{ useBgm \} from "@\/lib\/bgm";/.test(prRoom) && /useBgm\(finalOn \? "end" : last \? "final" : "game"\);/.test(prRoom), "G2 牌桌：牌局 B、最後一局 C、整場結算 D");
const first = prRoom.indexOf("useBgm(finalOn"), ret = prRoom.indexOf("if (finalOn) {");
ok(first > 0 && ret > first, "G2 useBgm 在第一個 return 之前（hook 每次都會呼叫）");

const scene = (o: { inTable: boolean; finalOn: boolean; last: boolean }): BgmScene | null =>
  wantedScene([o.inTable ? null : "lobby", ...(o.inTable ? [o.finalOn ? "end" : o.last ? "final" : "game"] as BgmScene[] : [])]);
ok(scene({ inTable: false, finalOn: false, last: false }) === "lobby", "G3 大廳、等人：A");
ok(scene({ inTable: true, finalOn: false, last: false }) === "game", "G3 牌局：B");
ok(scene({ inTable: true, finalOn: false, last: true }) === "final", "G3 最後一局：C");
ok(scene({ inTable: true, finalOn: true, last: true }) === "end", "G3 整場結算：D");

for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
