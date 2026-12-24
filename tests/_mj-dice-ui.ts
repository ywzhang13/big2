// 決策 334 第一批前端（老馬 2026-12-23；小宜 v1 §1、v2 §6＋v2.1 §3；阿哲派工卡：美國麻將這一批不放）：
//   L 開房：右欄「公開／私人」下面兩顆玩法開關（骰規關、嚦咕嚦咕開），建房只送 diceRule、liguLigu（true／false），不送 americanMahjong
//   S 房間玩法：等人畫面、牌桌選單、總積分榜、大廳／觀戰房間資訊都用 mjRuleTags（只列有開的骰規、關掉的嚦咕）
//   D 結算：settlement.diceRule 有才多骰型名、「骰規・X　N 台」、「豹子　×2」；沒有就跟原本一樣
//   T 聽牌提示：打牌畫面兩種牌桌、觀戰頁都把 roomSettings 交給牌桌，tingView 帶 ligu
//   G 玩法說明：骰規四種骰型（和伺服器 diceRuleBonus 核對）、嚦咕嚦咕開關
//   W 胡牌大字「共 N 台」＝結算明細「共 N 台」＝伺服器算法（基本台＋骰規加台），×2 不進大字（阿哲 2026-12-23 第三卡）
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import type { MjPlayer, MjWinner, MjHandReveal } from "../hooks/useMahjong";
import type { Settlement } from "../lib/mahjong/gameState";
import type { Tile } from "../lib/mahjong/tiles";
import { CreateRoomShell } from "../components/gameLobby/GameLobby";
import { MJ_SECTIONS, MJ_TOGGLES, mjRuleTags } from "../components/mahjong/mjLobbySections";
import MjTableMenu from "../components/mahjong/MjTableMenu";
import { settingsParts, type LobbyRoom } from "../components/lobby/lobbyRooms";
import { MJ_DICE_RULE, MJ_LIGU_SWITCH } from "../components/gameRules/rulesData";
import { diceRuleBonus } from "../lib/mahjong/gameLogic";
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
  ok(/>骰規<.*>美國麻將<.*>嚦咕嚦咕</.test(grp) && (grp.match(/data-gl-tgl=/g) ?? []).length === 3 && !/開局四家|互換|換三張|換 3 張/.test(h), "L2 三顆：骰規｜美國麻將｜嚦咕嚦咕，畫面上沒有「開局四家互換」這類說明字");
  ok(/class="gl-opt" data-gl-tgl="diceRule" aria-pressed="false"/.test(grp) && /class="gl-opt" data-gl-tgl="americanMahjong" aria-pressed="false"/.test(grp) && /class="gl-opt on" data-gl-tgl="liguLigu" aria-pressed="true"/.test(grp), "L3 預設：骰規關、美國麻將關、嚦咕嚦咕開（.on＋aria-pressed）");
  ok(h.indexOf("gl-pub") < h.indexOf("dz-toggles") && h.indexOf("dz-toggles") < h.indexOf('data-gl-go="create"') && h.indexOf("gl-col") < h.indexOf("dz-toggles"),
    "L4 在右欄：「公開／私人」後面、「建立房間」前面");
  ok(!shell({}).includes("dz-toggles"), "L5 不給 toggles（十三支、撿紅點、大老二）就沒有這一列");
  const css = src("components/gameLobby/gameLobby.css");
  ok(/\.dz-toggles \{ grid-template-columns: 5fr 8fr 8fr; gap: 6px; \}/.test(css) && /\.dz-toggles > \.gl-opt \{ padding: 0 4px; white-space: nowrap; \}/.test(css) && css.includes(".gl.has-set .dz-toggles { order: 3; }"),
    "L6 樣式：三顆 5fr 8fr 8fr、gap 6、內距 0 4、不換行；直拿跟公開私人同一組 order 3");
  const page = src("app/mahjong/page.tsx");
  ok(/toggles=\{MJ_TOGGLES\}/.test(page) && /fanPoints: values\.fan, isPublic,\s*diceRule: flags\.diceRule === true, americanMahjong: flags\.americanMahjong === true, liguLigu: flags\.liguLigu !== false \}\)/.test(page)
    && (page.match(/americanMahjong/g) ?? []).length === 3 && /return state\.roomSettings\?\.americanMahjong \? \(/.test(page),
    "L7 建房 body 帶 diceRule、americanMahjong、liguLigu（只會是 true／false；美國麻將沒按＝false）");
}

// ---- S 房間玩法 ----
{
  ok(JSON.stringify([mjRuleTags(undefined), mjRuleTags({}), mjRuleTags({ diceRule: false, liguLigu: true }), mjRuleTags({ diceRule: true }), mjRuleTags({ liguLigu: false }), mjRuleTags({ diceRule: true, liguLigu: false }), mjRuleTags({ americanMahjong: true }), mjRuleTags({ americanMahjong: false }), mjRuleTags({ diceRule: true, americanMahjong: true, liguLigu: false })])
    === JSON.stringify([[], [], [], ["骰規"], ["無嚦咕"], ["骰規", "無嚦咕"], ["美麻"], [], ["骰規", "美麻", "無嚦咕"]]), "S1 mjRuleTags：舊房／預設＝空；只列開的骰規、美麻、關掉的嚦咕；順序固定 骰規・美麻・無嚦咕");
  const menu = (p: Record<string, unknown>) => renderToStaticMarkup(createElement(MjTableMenu, { roomCode: "1234", basePoints: 100, fanPoints: 20, onLeave: () => {}, ...p }));
  ok(!menu({}).includes("data-mj-rules") && !menu({ ruleTags: [] }).includes("data-mj-rules"), "S2 牌桌選單：沒有玩法就沒有那一行（舊房一樣）");
  const page = src("app/mahjong/page.tsx"), watch = src("app/mahjong/watch/page.tsx"), board = src("components/mahjong/MjBoardMobile.tsx");
  ok(/summary=\{rs \? \[`\$\{rs\.totalRounds\}圈`, `底\$\{rs\.basePoints\}`, `台\$\{rs\.fanPoints\}`, \.\.\.mjRuleTags\(rs\)\] : \[\]\}/.test(page), "S3 等人畫面的設定小標接在圈、底、台後面");
  ok(/<MjTableMenu desk [^\n]*ruleTags=\{mjRuleTags\(state\.roomSettings\)\}/.test(page) && /<MjTableMenu desk [^\n]*ruleTags=\{mjRuleTags\(v\?\.roomSettings\)\}/.test(watch) && /<MjTableMenu [^\n]*ruleTags=\{mjRuleTags\(roomSettings\)\}/.test(board),
    "S4 牌桌選單：打牌頁（電腦版）、觀戰頁（電腦版）、手機牌桌（打牌和觀戰共用）都帶玩法");
  const line = /roomLine=\{(state|v)\.roomSettings \? \[`\$\{\1\.roomSettings\.totalRounds\} 圈`, `底 \$\{\1\.roomSettings\.basePoints\} 台 \$\{\1\.roomSettings\.fanPoints\}`, \.\.\.mjRuleTags\(\1\.roomSettings\)\]\.join\("・"\)/;
  ok(line.test(page) && line.test(watch), "S5 總積分榜那一行：玩家和觀戰同一串（「4 圈・底 100 台 20・骰規・無嚦咕」）");
  const room = (settings: Record<string, unknown> | null) => settingsParts({ game: "mahjong", code: "1", status: "waiting", seats: [], settings, progress: null, viewers: [] } as unknown as LobbyRoom);
  ok(JSON.stringify([room({ totalRounds: 4, basePoints: 100, fanPoints: 20 }), room({ totalRounds: 4, basePoints: 100, fanPoints: 20, diceRule: true, liguLigu: false })])
    === JSON.stringify([["底 100", "台 20", "4 圈"], ["底 100", "台 20", "4 圈", "骰規", "無嚦咕"]]), "S6 大廳列表／觀戰房間資訊：伺服器有給這兩個欄位才多「骰規」「無嚦咕」，沒給和原本一樣");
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
  ok(/data-mj-dice-kind="red_triple">全紅豹子</.test(h) && /骰規・全紅豹子<\/span><b class="v plain">2 台<\/b>/.test(h) && /共<\/span><b class="v plain">5 台<\/b><\/div><div class="gr-item note"[^>]*><span class="n">全紅豹子<\/span><b class="v plain">×2</.test(h),
    "D4 全紅豹子：「骰規・全紅豹子 2 台」、共 5 台、「全紅豹子 ×2」");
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
  ok(/class="ln">胡 4 台：門清、花牌、骰規・全紅豹子、全紅豹子 ×2</.test(h) && /class="ln">胡 3 台：平胡、骰規・全紅豹子、全紅豹子 ×2</.test(h) && !/gr-items/.test(h),
    "D7 一炮多響：每個人那一行接「骰規・全紅豹子、全紅豹子 ×2」，台數含加台");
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

// ---- W 胡牌大字台數＝明細台數 ----
{
  const { WinShowLayer } = await import("../hooks/useWinShow");
  const ws = { celebrationMode: "ron", flowerWinName: undefined, winShowLive: null, winStage: null, handKey: "", endWinShow: () => {}, nextWinStage: () => {}, zfxToCele: () => {} } as unknown as Parameters<typeof WinShowLayer>[0]["ws"];
  const big = (s: Settlement | undefined, w = one) => clean(renderToStaticMarkup(createElement(WinShowLayer, { ws, winner: w, settlement: s, mySeat: 0, mobile: true }))).match(/共 (\d+) 台/)?.[1];
  const detail = (s: Settlement | undefined) => clean(R({ winner: one, settlement: s })).match(/共<\/span><b class="v plain">(\d+) 台/)?.[1];
  const cases: [string, [number, number, number]][] = [["順子", [2, 3, 4]], ["全紅", [1, 1, 4]], ["豹子", [3, 3, 3]], ["全紅豹子", [4, 4, 4]], ["沒中", [1, 3, 6]]];
  const rows = cases.map(([n, d]) => { const b = diceRuleBonus(d) ?? undefined; const s = st(b, 3 + (b?.addFan ?? 0)); return { n, big: big(s), det: detail(s), srv: String(s.fanTotal), html: clean(renderToStaticMarkup(createElement(WinShowLayer, { ws, winner: one, settlement: s, mySeat: 0, mobile: true }))) }; });
  ok(rows.every((r) => r.big && r.big === r.det && r.big === r.srv), `W1 大字＝明細＝伺服器 fanTotal：${rows.map((r) => `${r.n} ${r.big}/${r.det}/${r.srv}`).join("、")}`);
  ok(rows.every((r) => !/×2/.test(r.html)), "W2 豹子、全紅豹子的 ×2 不進胡牌大字");
  ok(big(undefined) === "3" && big(st()) === "3", "W3 骰規關、舊房（沒有 diceRule）：大字照基本台數，和原本一樣");
  const two = [win(0, [["門清", 1], ["花牌", 1]]), win(2, [["平胡", 1]])];
  const rt = diceRuleBonus([1, 1, 1])!;
  const s2: Settlement = { ...st(rt, 0), fanTotal: two.reduce((n, w) => n + w.score.totalFan + rt.addFan, 0) };
  const mh = clean(R({ winner: two[0], winners: two, settlement: s2 }));
  ok(two.every((w) => mh.includes(`class="ln">胡 ${big(s2, w)} 台：`)) && big(s2, two[0]) === "4" && big(s2, two[1]) === "3", "W4 一炮多響：每位胡家的大字台數和自己那一行「胡 N 台」一樣（全紅豹子 4、3）");
  const lay = src("hooks/useWinShow.tsx");
  ok(/totalFan=\{winFanTotal\(winner\.score\.totalFan, settlement\)\}/.test(lay) && /<WinShowLayer ws=\{ws\} winner=\{state\.winner\} settlement=\{state\.settlement\}/.test(src("app/mahjong/page.tsx"))
    && /<WinShowLayer ws=\{ws\} winner=\{v\.winner\} settlement=\{v\.settlement\}/.test(src("app/mahjong/watch/page.tsx")), "W5 打牌頁、觀戰頁都把這局 settlement 交給胡牌大字，用和結算同一個 winFanTotal");
}

// ---- G 玩法說明 ----
{
  const all: [number, number, number][] = [];
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) all.push([a, b, c]);
  const hit = all.filter((d) => diceRuleBonus(d));
  ok(MJ_DICE_RULE.every((r) => r.examples.every((d) => { const x = diceRuleBonus(d); return x?.kind === r.kind && x.addFan === r.addFan && x.multiplier === r.multiplier; }))
    && hit.every((d) => MJ_DICE_RULE.some((r) => r.examples.some((e) => [...e].sort().join() === [...d].sort().join()))),
    "G1 說明列的四種骰型、例子、加台、倍數和伺服器 diceRuleBonus 一致；伺服器有效果的骰型說明都有列到");
  ok(JSON.stringify(MJ_DICE_RULE.map((r) => [r.name, r.value])) === JSON.stringify([["順子", "＋1 台"], ["全紅", "＋2 台"], ["豹子", "×2"], ["全紅豹子", "＋2 台再 ×2"]]) && MJ_LIGU_SWITCH.name === "嚦咕嚦咕關掉",
    "G2 名稱和數值牌：順子＋1 台、全紅＋2 台、豹子 ×2、全紅豹子＋2 台再 ×2；嚦咕嚦咕關掉那一列");
  const panel = src("components/gameRules/GameRulesPanel.tsx");
  ok(/<Sec title="不重複算的情況">[^]*<Sec title="骰規">[^]*data-grp-mj-dice[^]*<Sec title="美國麻將（換三張）">[^]*data-grp-mj-swap[^]*<Sec title="嚦咕嚦咕開關">[^]*data-grp-mj-ligu[^]*<Sec title="離開房間">/.test(panel), "G3 麻將玩法說明：「不重複算的情況」後面多「骰規」「美國麻將（換三張）」「嚦咕嚦咕開關」三節");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
