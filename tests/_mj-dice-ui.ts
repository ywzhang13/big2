// 決策 334 第一批前端（老馬 2026-12-23；小宜 v2 §1、§6＋v2.1 §3）：
//   L 開房：右欄「公開／私人」下面一列三顆玩法開關（骰規、美國麻將、嚦咕嚦咕；預設關、關、開），建房只送 true／false
//   D 結算：settlement.diceRule 有才多骰型名、「骰規・X　N 台」、「豹子　×2」；沒有就跟原本一樣
//   T 聽牌提示：打牌畫面兩種牌桌、觀戰頁都把 roomSettings 交給牌桌，tingView 帶 ligu
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import type { MjPlayer, MjWinner, MjHandReveal } from "../hooks/useMahjong";
import type { Settlement } from "../lib/mahjong/gameState";
import type { Tile } from "../lib/mahjong/tiles";
import { CreateRoomShell } from "../components/gameLobby/GameLobby";
import { MJ_SECTIONS, MJ_TOGGLES } from "../components/mahjong/mjLobbySections";
import { discardTingOptions } from "../lib/mahjong/tingInfo";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const src = (p: string) => readFileSync(p, "utf8");
const clean = (h: string) => h.replace(/<!-- -->/g, "");
const MjResultMobile = (await import("../components/mahjong/MjResultMobile")).default;

// ---- L 開房 ----
{
  const shell = (p: Record<string, unknown>) => renderToStaticMarkup(createElement(CreateRoomShell, { brand: null, sections: MJ_SECTIONS, initialName: { name: "阿華", fromLine: false }, busy: false, error: "", onCreate: () => {}, onBack: () => {}, ...p }));
  const h = shell({ toggles: MJ_TOGGLES });
  const grp = h.slice(h.indexOf('class="gl-opts dz-toggles"'), h.indexOf('data-gl-go="create"'));
  ok(/class="gl-opts dz-toggles" role="group" aria-label="玩法"/.test(h), "L1 容器 .gl-opts.dz-toggles、role=group、aria-label=玩法");
  ok(/>骰規<.*>美國麻將<.*>嚦咕嚦咕</.test(grp), "L2 順序：骰規、美國麻將、嚦咕嚦咕");
  ok(/class="gl-opt" data-gl-tgl="diceRule" aria-pressed="false"/.test(grp) && /class="gl-opt" data-gl-tgl="americanMahjong" aria-pressed="false"/.test(grp) && /class="gl-opt on" data-gl-tgl="liguLigu" aria-pressed="true"/.test(grp),
    "L3 預設：骰規關、美國麻將關、嚦咕嚦咕開（.on＋aria-pressed）");
  ok(h.indexOf("gl-pub") < h.indexOf("dz-toggles") && h.indexOf("dz-toggles") < h.indexOf('data-gl-go="create"') && h.indexOf("gl-col") < h.indexOf("dz-toggles"),
    "L4 在右欄：「公開／私人」後面、「建立房間」前面");
  ok(!shell({}).includes("dz-toggles"), "L5 不給 toggles（十三支、撿紅點、大老二）就沒有這一列");
  const css = src("components/gameLobby/gameLobby.css");
  ok(/\.dz-toggles \{ grid-template-columns: 5fr 8fr 8fr; gap: 6px; \}/.test(css) && /\.dz-toggles > \.gl-opt \{ padding: 0 4px; white-space: nowrap; \}/.test(css) && css.includes(".gl.has-set .dz-toggles { order: 3; }"),
    "L6 樣式：5fr 8fr 8fr、gap 6、內距 0 4、不換行；直拿／電腦跟公開私人同一組 order 3");
  const page = src("app/mahjong/page.tsx");
  ok(/toggles=\{MJ_TOGGLES\}/.test(page) && /diceRule: flags\.diceRule === true, americanMahjong: flags\.americanMahjong === true, liguLigu: flags\.liguLigu !== false/.test(page),
    "L7 麻將開房傳 MJ_TOGGLES；建房 body 帶 diceRule／americanMahjong／liguLigu，只會是 true／false");
}

// ---- D 結算 ----
const t = (id: number, suit: Tile["suit"], rank: number): Tile => ({ id, suit, rank, display: `${rank}` });
const names = ["阿美", "阿德", "老王", "小林"];
const players: MjPlayer[] = names.map((name, seat) => ({ id: `p${seat}`, name, seat, tileCount: 16, flowers: [], discards: [], revealed: [], isDealer: seat === 0 }));
const hands: MjHandReveal[] = names.map((name, seat) => ({ seat, name, hand: [t(seat * 10 + 1, "m", 1)], revealed: [], flowers: [] }));
const win = (seat: number, fans: [string, number][]): MjWinner & { allHands: MjHandReveal[] } => ({
  seat, name: names[seat], score: { fans: fans.map(([name, value]) => ({ name, value })), totalFan: fans.reduce((a, [, v]) => a + v, 0) } as MjWinner["score"], allHands: hands,
});
const common = { players, mySeat: 0, myId: "p0", hasRounds: true, onNextGame: async () => null, onLeave: () => {}, dealerSeat: 0, isZimo: false, fromName: "阿德" };
const R = (p: Record<string, unknown>) => clean(renderToStaticMarkup(createElement(MjResultMobile, { ...common, ...p } as Parameters<typeof MjResultMobile>[0])));
const st = (diceRule?: Settlement["diceRule"], fanTotal = 3): Settlement => ({ deltas: [10, -10, 0, 0], reason: "win", fanTotal, paymentPerPlayer: 10, ...(diceRule ? { diceRule } : {}) });
const items = (h: string) => h.slice(h.indexOf("gr-items"), h.indexOf("gr-r\""));
const one = win(0, [["門清", 1], ["莊家", 1], ["平胡", 1]]);
{
  const h = R({ winner: one, dice: [2, 3, 4], settlement: st({ kind: "straight", dice: [2, 3, 4], addFan: 1, multiplier: 1 }, 4) });
  ok(/class="mj-gr-dice">(<svg.*?<\/svg>){3}<span class="mj-gr-dk" data-mj-dice-kind="straight">順子<\/span><\/span>/.test(h), "D1a 順子：三顆骰子後面接「順子」（只有名字）");
  ok(/<span class="n">骰規・順子<\/span><b class="v plain">1 台<\/b><\/div><div class="gr-item tot"><span class="n">共<\/span><b class="v plain">4 台<\/b>/.test(items(h)) && !/×2/.test(h), "D1b 明細最後一行「骰規・順子 1 台」，共 4 台（3＋1），沒有 ×2");
}
{
  const h = R({ winner: one, dice: [1, 4, 4], settlement: st({ kind: "all_red", dice: [1, 4, 4], addFan: 2, multiplier: 1 }, 5) });
  ok(/data-mj-dice-kind="all_red">全紅</.test(h) && /骰規・全紅<\/span><b class="v plain">2 台<\/b>/.test(h) && /共<\/span><b class="v plain">5 台</.test(h) && !/×2/.test(h), "D2 全紅：名字「全紅」、明細 2 台、共 5 台");
}
{
  const h = R({ winner: one, dice: [5, 5, 5], settlement: st({ kind: "triple", dice: [5, 5, 5], addFan: 0, multiplier: 2 }, 3) });
  ok(/data-mj-dice-kind="triple">豹子</.test(h) && !/骰規・/.test(h) && /共<\/span><b class="v plain">3 台<\/b><\/div><div class="gr-item note" data-mj-dice-mul=""><span class="n">豹子<\/span><b class="v plain">×2<\/b>/.test(h),
    "D3 豹子：不加台（沒有骰規那行）、共 3 台下面「豹子 ×2」");
}
{
  const h = R({ winner: one, dice: [4, 4, 4], settlement: st({ kind: "red_triple", dice: [4, 4, 4], addFan: 2, multiplier: 2 }, 5) });
  ok(/data-mj-dice-kind="red_triple">紅豹子</.test(h) && /骰規・紅豹子<\/span><b class="v plain">2 台<\/b>/.test(h) && /共<\/span><b class="v plain">5 台<\/b><\/div><div class="gr-item note"[^>]*><span class="n">紅豹子<\/span><b class="v plain">×2</.test(h),
    "D4 紅豹子：「骰規・紅豹子 2 台」、共 5 台、「紅豹子 ×2」");
}
{
  const h = R({ winner: one, dice: [2, 5, 6], settlement: st(undefined, 3) });
  ok(!/mj-gr-dk|骰規|×2|gr-item note/.test(h) && /共<\/span><b class="v plain">3 台</.test(h), "D5 沒中（沒有 diceRule）：跟原本一樣只有三顆骰子、共 3 台");
  const d = R({ winner: { seat: -1, name: "", score: { fans: [], totalFan: 0 }, allHands: hands }, dice: [5, 5, 5], settlement: { deltas: [0, 0, 0, 0], reason: "draw", fanTotal: 0, paymentPerPlayer: 0, diceRule: { kind: "triple", dice: [5, 5, 5], addFan: 0, multiplier: 2 } } });
  ok(!/mj-gr-dk|骰規|×2/.test(d), "D6 流局：就算帶了 diceRule 也不顯示");
}
{
  const w1 = win(1, [["門清", 1], ["花牌", 1]]), w2 = win(3, [["平胡", 1]]);
  const h = R({ winner: w1, winners: [w1, w2], dice: [1, 1, 1], fromName: "老王", settlement: { deltas: [0, 40, -60, 20], reason: "win", fanTotal: 7, paymentPerPlayer: 30, diceRule: { kind: "red_triple", dice: [1, 1, 1], addFan: 2, multiplier: 2 } } });
  ok(/class="ln">胡 4 台：門清、花牌、骰規・紅豹子、紅豹子 ×2</.test(h) && /class="ln">胡 3 台：平胡、骰規・紅豹子、紅豹子 ×2</.test(h) && !/gr-items/.test(h),
    "D7 一炮多響：每個人那一行接「骰規・紅豹子、紅豹子 ×2」，台數含加台");
  const s = R({ winner: w1, winners: [w1, w2], dice: [6, 6, 6], fromName: "老王", settlement: { deltas: [0, 40, -60, 20], reason: "win", fanTotal: 3, paymentPerPlayer: 30, diceRule: { kind: "triple", dice: [6, 6, 6], addFan: 0, multiplier: 2 } } });
  ok(/class="ln">胡 2 台：門清、花牌、豹子 ×2</.test(s) && !/骰規・/.test(s), "D8 一炮多響豹子：只接「豹子 ×2」");
}
{
  const css = src("app/globals.css");
  ok(/\.mj-gr-dk \{[^}]*height: 16px;[^}]*margin-left: 3px;[^}]*padding: 0 5px;[^}]*border: 1px solid rgba\(240,214,138,\.7\);[^}]*background: rgba\(240,214,138,\.12\);\s*color: #f0d68a;[^}]*font: 800 11px/.test(css),
    "D9 骰型名樣式和看板同一款（金字、金線框、淡金底），高 16、字 11（class 是 mj-gr-dk，不是 .gr）");
}

// ---- T 聽牌提示 ----
{
  const tv = /tingView = \{[^\n]*ligu: roomSettings\?\.liguLigu !== false \}/;
  ok(tv.test(src("components/mahjong/MjBoardMobile.tsx")) && tv.test(src("components/mahjong/MjBoard.tsx")), "T1 兩種牌桌的 tingView 都帶 ligu（roomSettings.liguLigu 不是 false 就算）");
  ok(/const boardProps = \{[^}]*roomSettings: state\.roomSettings,/.test(src("app/mahjong/page.tsx")) && /const props = v \? \{\s*roomSettings: v\.roomSettings,/.test(src("app/mahjong/watch/page.tsx")),
    "T2 打牌頁和觀戰頁都把 roomSettings 交給牌桌（觀戰的牌桌也是同一段 tingView）");
  // 八對＋一張單張（17 張）：打掉一張後只有嚦咕嚦咕（七對＋一刻）聽得到，一般胡型聽不到
  const m = (r: number, i: number) => t(100 + r * 10 + i, "m", r);
  const p = (r: number, i: number) => t(200 + r * 10 + i, "p", r);
  const hand = [m(1, 0), m(1, 1), m(2, 0), m(2, 1), m(3, 0), m(3, 1), m(5, 0), m(5, 1), m(7, 0), m(7, 1), m(9, 0), m(9, 1), p(2, 0), p(2, 1), p(5, 0), p(5, 1), p(8, 0)];
  const view = (ligu?: boolean) => ({ hand, players: [0, 1, 2, 3].map((seat) => ({ seat, revealed: [], discards: [] })), ...(ligu === undefined ? {} : { ligu }) });
  const on = discardTingOptions(view(true), 0), off = discardTingOptions(view(false), 0), dflt = discardTingOptions(view(), 0);
  ok(on.length > 0 && off.length === 0 && JSON.stringify(dflt) === JSON.stringify(on), "T3 只靠嚦咕聽的手牌：ligu 開有提示、關沒有、沒帶＝開");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
