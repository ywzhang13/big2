// 玩法說明（老闆 2026-12-08，components/gameRules）：說明裡的數字要和遊戲實際的算法一致。
//   M 麻將：讀算分程式的原始碼（lib/mahjong/scoring.ts 的 fans.push、gameLogic.ts），每一種台的台數和說明一樣；算分程式有的台，說明都有列
//   T 十三支：牌型大小、加墩表、打槍／全壘打／彩金數字（照規則常數算出來；另外和阿妍〈三款遊戲實際規則地圖〉的 v5 表逐格核對）
//   B 大老二：點數、花色大小；結算的倍數用 calculateScore 實算核對（1～13 張 × 0～4 張 2）
//   H 大老二整場：局數、底分選項、加倍門檻、每局扣幾張房卡，畫面上的數字和規則常數一樣，改常數這裡會紅；沒有舊規則的說法
//   P 面板：牌桌打開停在那一款、大廳打開停在第一個（大老二 2026-12-13 接回）；有關閉鈕
//   U 外觀改版（小宜〈賭坊暗木金色改版規格〉）：畫面上的規則文字和 6e921dd 一字不差（指紋）；大牌金底、注意紅印章、三墩小牌、橫式兩欄、沒有綠底、老闆底圖九宮格；麻將不寫「門風＝圈風」
//   L 遊戲大廳入口：大老二、麻將、十三支的大廳首頁左上角有「玩法說明」，打開停在那一款；建立／加入／等人畫面沒有
//   A 美國麻將（換三張）一節 11 列、骰規全紅／全紅豹子兩列：畫面逐列和小宜文字稿一字不差
//   C 小宜稿標「待確認」的三處：八仙過海三家都付、一砲多響放槍的人付每一家、彩金每一墩分開算
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

const { MJ_TAI_GROUPS, MJ_MONEY, TH_RANKING, TH_BONUS, TH_BONUS_CATS, TH_EXTRA, TH_GHOST, BIG2_RANKS, BIG2_SUITS, big2Penalty, rulesShown, RULES_SHOWN, RULES_GAMES } = await import("../components/gameRules/rulesData");
const { CAT } = await import("../lib/thirteen/hand");
const { SCORING } = await import("../lib/thirteen/score");
const { IDLE_VOTE_MS } = await import("../lib/mahjong/leave/rules");
const { IDLE_VOTE_MS: TH_IDLE_VOTE_MS } = await import("../lib/thirteen/flow");
const { GameRulesCard } = await import("../components/gameRules/GameRulesPanel");
const { calculateScore } = await import("../lib/big2/scoring");
const { detectCombo } = await import("../lib/big2/combo");

// ── M 麻將 ──
const scoringSrc = readFileSync(new URL("../lib/mahjong/scoring.ts", import.meta.url), "utf8");
const logicSrc = readFileSync(new URL("../lib/mahjong/gameLogic.ts", import.meta.url), "utf8");
const pushed = new Map<string, Set<string>>(); // 台名 → 程式裡寫的 value（數字或變數名）
for (const m of scoringSrc.matchAll(/fans\.push\(\{\s*name:\s*"([^"]+)",\s*value:\s*([^\s}]+)\s*\}\)/g)) {
  if (!pushed.has(m[1])) pushed.set(m[1], new Set());
  pushed.get(m[1])!.add(m[2]);
}
const items = MJ_TAI_GROUPS.flatMap((g) => g.items);
const flowerWin = Number(/export const FLOWER_WIN_FAN = (\d+);/.exec(logicSrc)?.[1]);
for (const t of items) {
  if (t.name === "七搶一") {
    ok(t.tai === flowerWin && logicSrc.includes('"七搶一"'), `M 七搶一 ${t.tai} 台＝gameLogic FLOWER_WIN_FAN ${flowerWin}`);
  } else if (t.name === "連 N 拉 N") {
    ok(/name: `連\$\{consecutive\}`, value: consecutive/.test(logicSrc) && /name: `拉\$\{consecutive\}`, value: consecutive/.test(logicSrc), "M 連 N 拉 N：gameLogic 加「連 N」「拉 N」各 N 台");
  } else if (t.name === "正花") {
    ok(pushed.get("正花")?.has("matchingFlowers") === true, "M 正花：每張同號的花 1 台（value＝matchingFlowers）");
  } else {
    const code = t.code ?? t.name;
    const vals = [...(pushed.get(code) ?? [])];
    ok(vals.length > 0 && vals.every((v) => Number(v) === t.tai), `M ${t.name}（程式台名 ${code}）：說明 ${t.tai} 台、scoring.ts ${vals.join("／") || "沒有"}`);
  }
}
ok(/name: seat === s\.dealerSeat \? "莊家" : "莊家\(斷\)", value: 1/.test(logicSrc) && /name: "莊家\(斷\)", value: 1/.test(logicSrc), "M 莊家(斷)：閒家胡時莊家另付 1 台（gameLogic）");
const listed = new Set(items.map((t) => t.code ?? t.name));
const missing = [...pushed.keys()].filter((n) => !listed.has(n));
ok(missing.length === 0, `M 算分程式有的台，說明都有列（缺：${missing.join("、") || "無"}）`);
ok(items.find((t) => t.name === "嚦咕嚦咕")?.tai === 8, "M 嚦咕嚦咕 8 台（老闆 2026-12-08）");

// ── T 十三支 ──
const RANK_EXPECT = ["五龍", "彩金鐵支", "同花順（不是黑桃）", "黑桃同花順", "鐵支", "彩金葫蘆", "葫蘆", "同花兩對", "同花一對", "同花", "順子", "彩金三條", "三條", "兩對", "一對", "烏龍"];
ok(TH_RANKING.map((r) => r.name).join() === RANK_EXPECT.join(), `T 牌型由大到小（${TH_RANKING.map((r) => r.name).join(" > ")}）`);
const BONUS_EXPECT: [string, number | null, number | null, number | null][] = [
  ["三條（衝三）", 1, null, null], ["彩金葫蘆", null, 1, null], ["鐵支", null, 2, 1],
  ["黑桃同花順", null, 2, 1], ["同花順（不是黑桃）", null, 3, 2], ["彩金鐵支", null, 9, 4], ["五龍", null, 10, 5],
];
const got = TH_BONUS.map((r) => [r.name, r.front, r.middle, r.back]);
ok(JSON.stringify(got) === JSON.stringify(BONUS_EXPECT), `T 加墩表和小宜稿／v5 表逐格一樣（${JSON.stringify(got)}）`);
// 加墩表沒列的牌型：v5 都是 0，只有頭墩彩金衝三例外，它和衝三一樣（併在衝三那列）
const v5 = SCORING.BONUS_V5;
const unlisted = Object.values(CAT).filter((c) => !TH_BONUS_CATS.includes(c)).flatMap((c) => (["front", "middle", "back"] as const).map((r) => [c, r, v5[r][c] ?? 0] as const)).filter(([, , n]) => n > 0);
ok(unlisted.length === 1 && unlisted[0][0] === CAT.LUCKY_THREE && unlisted[0][1] === "front" && unlisted[0][2] === v5.front[CAT.THREE_KIND],
  `T 沒列的加墩只有頭墩彩金衝三，且和衝三一樣（${JSON.stringify(unlisted)}）`);
ok(TH_EXTRA.gun === 1 && TH_EXTRA.homeRun === 2 && TH_EXTRA.luckyRowMin === 3 && TH_EXTRA.luckyPoint === 1, `T 打槍 1、全壘打 2、彩金 3 張以上各付 1（${JSON.stringify(TH_EXTRA)}）`);

// ── B 大老二 ──
ok(BIG2_RANKS.join() === "2,A,K,Q,J,10,9,8,7,6,5,4,3", `B 點數大到小（${BIG2_RANKS.join(" > ")}）`);
ok(BIG2_SUITS.join() === "黑桃,紅心,方塊,梅花", `B 花色大到小（${BIG2_SUITS.join(" > ")}）`);
const others = ["3C", "4C", "5C", "6C", "7C", "8C", "9C", "10C", "JC", "QC", "KC", "AC", "3D"];
let bad = "";
for (let n = 1; n <= 13; n++) {
  for (let twos = 0; twos <= Math.min(4, n); twos++) {
    const hand = [...["2C", "2D", "2H", "2S"].slice(0, twos), ...others.slice(0, n - twos)];
    const said = -big2Penalty(n, twos);
    if (said !== calculateScore(hand)) bad += ` ${n}張${twos}個2:說明${said}/實算${calculateScore(hand)}`;
    if (-big2Penalty(n, twos, 37) !== calculateScore(hand, 37)) bad += ` 底分37 ${n}張${twos}個2`;
  }
}
ok(bad === "", `B 結算倍數和 calculateScore 一樣（底分 5、37 × 1～13 張 × 0～4 張 2）${bad}`);

// ── P 面板 ──
const draw = (game?: "mahjong" | "thirteen" | "big2" | "pickred") => renderToStaticMarkup(createElement(GameRulesCard, { onClose: () => {}, ...(game ? { game } : {}) }));
const mj = draw("mahjong"), th = draw("thirteen"), b2 = draw("big2"), lobby = draw();
const tabOn = (h: string, g: string) => new RegExp(`aria-selected="true"[^>]*data-grp-tab-btn="${g}"`).test(h);
ok(tabOn(mj, "mahjong") && mj.includes('data-grp-row="嚦咕嚦咕"') && mj.includes("MIGI"), "P 麻將牌桌打開：停在麻將分頁，有台數表、MIGI");
ok(tabOn(th, "thirteen") && th.includes("data-grp-th-bonus") && th.includes("＋10"), "P 十三支牌桌打開：停在十三支分頁，有加墩表");
ok(tabOn(b2, "big2") && b2.includes("手上每留一張 2") && b2.includes("剩 10 張以上"), "P 大老二牌桌打開：停在大老二分頁，有扣分倍數");
ok(b2.includes("J-Q-K-A-2 不算順子") && detectCombo(["JC", "QD", "KS", "AH", "2S"]) === null && detectCombo(["JS", "QS", "KS", "AS", "2S"]) === null, "P 大老二寫 J-Q-K-A-2 不算順子，和程式一致（同花色也不行）");
ok(RULES_GAMES.map((g) => g.id).join() === "big2,mahjong,thirteen,pickred", "P 分頁定義順序跟大廳一樣：大老二→麻將→十三支→撿紅點");
ok(RULES_SHOWN.map((g) => g.id).join() === "big2,mahjong,thirteen,pickred" && rulesShown("big2") && rulesShown("thirteen") && rulesShown("mahjong") && rulesShown("pickred"), "P 看得到的分頁是大老二、麻將、十三支、撿紅點（照這個順序）");
const tabOrder = (h: string) => [...h.matchAll(/data-grp-tab-btn="(\w+)"/g)].map((m) => m[1]).join();
ok([mj, th, lobby].every((h) => tabOrder(h) === "big2,mahjong,thirteen,pickred"), "P 畫面上分頁從左到右是「大老二｜麻將｜十三支｜撿紅點」");
ok(lobby.includes('data-grp="lobby"') && tabOn(lobby, "big2"), "P 大廳打開：停在第一個（大老二）");
ok([mj, th, b2, lobby].every((h) => h.includes("data-grp-close")), "P 都有關閉鈕");
ok((th.match(/data-grp-warn/g) ?? []).length + (mj.match(/data-grp-warn/g) ?? []).length === 2 && (b2.match(/data-grp-warn/g) ?? []).length === 1, "P 注意區塊：十三支 2 處、大老二 1 處");
ok(mj.includes("輪到他超過 3 分鐘沒動作的人不計票") && IDLE_VOTE_MS === 180_000, "P 麻將寫離開房間不計票的規則，和 lib/mahjong/leave/rules.ts 的 3 分鐘一致（決策 157）");
// GameMenu：只有看得到的遊戲才有「玩法說明」那一列
const menuSrc = readFileSync(new URL("../components/gamePrefs/GameMenu.tsx", import.meta.url), "utf8");
ok(/const rulesGame: RulesGame \| null = rulesShown\(game\) \? game : null;/.test(menuSrc) && /\{rulesGame && <button[^>]*data-menu-rules/.test(menuSrc), "P GameMenu 的玩法說明列給看得到的遊戲（大老二接回）");

// ── H 大老二整場（決策 135、136、139；老闆 2026-12-14） ──
{
  const { BIG2_PENALTY, BIG2_MATCH } = await import("../components/gameRules/rulesData");
  const val = (name: string) => new RegExp(`data-grp-row="${name}"><dt><b>[^<]*</b><span[^>]*>([^<]*)</span>`).exec(b2)?.[1];
  const note = (name: string) => new RegExp(`data-grp-row="${name}">.*?<dd>([^<]*)</dd>`).exec(b2)?.[1] ?? "";
  const same = (got: unknown, want: unknown, m: string) => ok(JSON.stringify(got) === JSON.stringify(want), `${m}（${JSON.stringify(got)}）`);
  same([val("局數"), note("局數"), val("第幾局"), note("第幾局")],
    ["4／8／16 局", "開房時選，預設 8 局。打完選的局數，整場就結束", "1/8", "牌桌左上角的數字。1/8 就是 8 局裡的第 1 局"], "H1 局數 4／8／16、預設 8，左上角 1/8 的意思");
  same([note("底分"), BIG2_MATCH.bases], ["開房時選 1、5、10，或自己輸入 1 到 100", [1, 5, 10]], "H2 底分 1／5／10 或自訂 1～100");
  same([val("手上每留一張 2"), BIG2_PENALTY.steps, val("剩 7 張以上"), val("剩 10 張以上"), note("剩 10 張以上")],
    ["×2", [{ at: 7, times: 2 }, { at: 10, times: 2 }], "×2", "再 ×2", "合計 ×4"], "H3 加倍：每張 2 ×2、剩 7 張以上 ×2、剩 10 張以上再 ×2");
  ok(b2.includes("沒出完的人：扣分＝剩牌張數 × 底分。") && b2.includes("8 × 5 × 2 × 2＝扣 ") && -calculateScore(["2C", ...others.slice(0, 7)]) === 160 && />160<\/span> 分/.test(b2), "H3 扣分＝剩牌張數 × 底分；例子 8 張留一張 2＝160，和 calculateScore 一樣");
  // 扣幾張寫在資料庫函式裡：讀現行版本（最後一支重寫 room_card_charge 的 migration）
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const sql = readdirSync(dir).filter((f) => f.endsWith(".sql") && !f.includes("rollback")).sort().map((f) => readFileSync(new URL(f, dir), "utf8"))
    .filter((s) => /create or replace function public\.room_card_charge\(/.test(s)).pop() ?? "";
  const charged = [...sql.matchAll(/balance = balance - (\d+)/g)].map((m) => Number(m[1]));
  same([charged, /'charge', -(\d+)/.exec(sql)?.[1], sql.includes("'big2'")], [[BIG2_MATCH.cardsPerHand], String(BIG2_MATCH.cardsPerHand), true], "H4 每局扣的張數和 room_card_charge 一樣");
  same([val("扣房卡"), note("扣房卡"), note("房卡不夠")], ["每局 1 張", "每打一局，每人扣 1 張房卡", "一樣可以玩，張數會變成負的"], "H4 每打一局每人扣 1 張，不夠也能玩、會變負的");
  same([note("怎麼解散"), note("誰要同意"), note("解散之後"), note("整場結算")], [
    "開局以後不能直接離開。要提早結束，從左上角選單的「解散房間」發起", "其他三家都同意才會解散。有一家不同意，就繼續打",
    "照已經打完的局算總分，打到一半的那一局不算。還沒發牌的局不扣房卡", "把每一局的分數加起來就是總分，照總分排名次。總分一樣就是同一名"], "H5 解散和整場結算");
  ok(!/底分在建立房間時選|不扣房卡。|免費|一直打|無限/.test(b2.replace("還沒發牌的局不扣房卡", "")), "H6 大老二說明沒有舊規則的說法");
}

// ── L 遊戲大廳入口 ──
const { default: LobbyStage } = await import("../components/lobby/LobbyStage");
const stage = (game: "mahjong" | "thirteen" | "big2" | "pickred", shade?: "game" | "task") => renderToStaticMarkup(createElement(LobbyStage, { game, ...(shade ? { shade } : {}) }));
// v5（決策 306）：入口從左上角浮動鈕搬進列表上方那一條（LobbyBarActions 第一顆），樣式同歷史紀錄
const { LobbyBarActions } = await import("../components/lobby/LobbyBar");
const barOf = (rules: "mahjong" | "thirteen" | "big2" | "pickred") => renderToStaticMarkup(createElement(LobbyBarActions, { rules, suspended: false, onJoin: () => {}, onCreate: () => {}, records: { href: "/records" } }));
const entry = (h: string) => [...h.matchAll(/<button type="button" class="btn-line rl-nav quiet" aria-label="玩法說明" data-lobby-rules="(\w+)">玩法說明<\/button>/g)].map((m) => m[1]).join();
const sMj = barOf("mahjong"), sTh = barOf("thirteen"), sB2 = barOf("big2");
ok(entry(sMj) === "mahjong" && entry(sTh) === "thirteen" && /^<button[^>]*data-lobby-rules="mahjong">玩法說明<\/button><a [^>]*>歷史紀錄<\/a>/.test(sMj), "L 麻將、十三支大廳：玩法說明是上方那一條第一顆（歷史紀錄前面、同款淡色按鈕）");
ok(entry(sB2) === "big2", "L 大老二大廳也有玩法說明入口，打開停在大老二");
ok((["mahjong", "thirteen", "big2", "pickred"] as const).every((g) => !stage(g).includes("grp-entry") && !stage(g, "task").includes("grp-entry")), "L 大廳背景（LobbyStage）不再掛左上角浮動入口");
const entrySrc = readFileSync(new URL("../components/gameRules/LobbyRulesEntry.tsx", import.meta.url), "utf8");
ok(/if \(!rulesShown\(game\)\) return null;/.test(entrySrc) && /<GameRulesPanel open=\{open\} onClose=\{\(\) => setOpen\(false\)\} game=\{game\} \/>/.test(entrySrc), "L 入口打開的面板帶這一款的 game");
const lMj = renderToStaticMarkup(createElement(GameRulesCard, { onClose: () => {}, game: "mahjong" }));
const lTh = renderToStaticMarkup(createElement(GameRulesCard, { onClose: () => {}, game: "thirteen" }));
ok(tabOn(lMj, "mahjong") && !tabOn(lMj, "thirteen") && tabOn(lTh, "thirteen") && !tabOn(lTh, "mahjong"), "L 麻將大廳打開停在麻將、十三支大廳打開停在十三支");

// ── R 撿紅點（小宜〈玩法說明-撿紅點-文字稿〉；數字照 lib/pickred 常數與 points() 算）──
const { PR, PR_POINTS } = await import("../components/gameRules/rulesData");
const { points, makeCard } = await import("../lib/pickred/cards");
const pr = draw("pickred");
ok(tabOn(pr, "pickred") && !tabOn(pr, "mahjong") && tabOrder(pr) === "big2,mahjong,thirteen,pickred", "R 撿紅點牌桌選單打開：停在撿紅點分頁，分頁「大老二｜麻將｜十三支｜撿紅點」");
ok(entry(barOf("pickred")) === "pickred", "R 撿紅點大廳上方那一條有玩法說明入口");
const prLobbySrc = readFileSync(new URL("../components/pickred/PrLobby.tsx", import.meta.url), "utf8");
const prMenuSrc = readFileSync(new URL("../components/pickred/PrFeltMenu.tsx", import.meta.url), "utf8");
// 共用合併 C8：撿紅點大廳交給共用 GameLobbyHome（game="pickred"），背景在那裡用 LobbyStage game={game}
ok(/<GameLobbyHome game="pickred"/.test(prLobbySrc) && /<LobbyStage game=\{game\} \/>/.test(readFileSync(new URL("../components/gameLobby/GameLobbyHome.tsx", import.meta.url), "utf8")) && /game="pickred"/.test(prMenuSrc), "R 撿紅點大廳用 LobbyStage game=pickred、牌桌選單 GameMenu game=pickred");
const cv = (suit: "C" | "S" | "H" | "D", rank: number) => points(makeCard(suit, rank));
const want: [string, string][] = [["梅花 A", `${cv("C", 14)}`], ["黑桃 A", `${cv("S", 14)}`], ["紅心 A、方塊 A", `各 ${cv("H", 14)}`],
  ["紅色的 9、10、J、Q、K", `各 ${cv("D", 13)}`], ["黑色的 2 到 K", `${cv("C", 13)}`], ["紅色的 2 到 8", "幾點就是幾分"]];
ok(want.every(([n, v]) => PR_POINTS.find((r) => r.name === n)?.value === v) && want.every(([n]) => pr.includes(n)), `R 牌的分數照 points()：${want.map(([n, v]) => `${n} ${v}`).join("、")}`);
ok([2, 5, 8].every((r) => cv("H", r) === r && cv("D", r) === r) && cv("H", 9) === cv("H", 13) && cv("S", 2) === cv("S", 13), "R 紅色 2～8 幾點就是幾分、紅 9～K 同分、黑 2～K 同分");
ok(PR.total === 280 && PR.par === 70 && PR.tongshaAt === 250 && PR.doubleAt === 130 && PR.handsPerRound === 4 && pr.includes(`${PR.doubleAt} 分加倍`),
  `R 常數照 score.ts／match.ts：總分 ${PR.total}、基準 ${PR.par}、通殺 ${PR.tongshaAt}、加倍 ${PR.doubleAt}、每輪 ${PR.handsPerRound} 局`);
ok(pr.includes("data-grp-pr-points") && pr.includes("出牌、翻牌都算") && pr.includes("解散房間"), "R 和程式核對後改的兩處：紅五「出牌、翻牌都算」、解散寫「解散房間」");
// R1（審伯 31acb38）：「一定重洗」照 forcedRedeal——紅 5 一對、黑 5 一對是兩個獨立條件，任一對就重洗；一紅 5＋一黑 5 不重洗
const { forcedRedeal } = await import("../lib/pickred/redeal");
const sea = (...xs: [("C" | "S" | "H" | "D"), number][]) => xs.map(([su, r]) => makeCard(su, r));
const forcedNote = /data-grp-row="一定重洗"[\s\S]*?<\/div>/.exec(pr)?.[0] ?? "";
const twoConds = forcedNote.includes("海底同時有紅心 5 和方塊 5，或同時有黑桃 5 和梅花 5") && forcedNote.includes("三張以上一樣的 5、10、J、Q、K") && !forcedNote.includes("兩張紅 5、兩張黑 5");
ok(twoConds, "R1 說明把紅 5 一對、黑 5 一對寫成兩個獨立條件（「…或同時有黑桃 5 和梅花 5」），三張同點條件保留");
ok(forcedRedeal(sea(["H", 5], ["D", 5], ["S", 2], ["C", 9])) === "seaRedFives", "R1-a 海底只有紅心 5＋方塊 5（沒有黑 5）→ 一定重洗");
ok(forcedRedeal(sea(["S", 5], ["C", 5], ["H", 2], ["D", 9])) === "seaBlackFives", "R1-b 海底只有黑桃 5＋梅花 5（沒有紅 5）→ 一定重洗");
ok([["H", "S"], ["H", "C"], ["D", "S"], ["D", "C"]].every(([r, k]) => forcedRedeal(sea([r as "H", 5], [k as "S", 5], ["H", 2], ["D", 9])) === null),
  "R1-c 一張紅 5＋一張黑 5、沒有其他強制條件 → 不重洗（四種組合）");
ok(!pr.includes("⚠️") && pr.includes('class="grp-card bg"') && pr.includes("data-grp-close"), "R 外觀和十三支同一套：底圖、關閉鈕、沒有 ⚠️");

// ── U 外觀改版 ──
// 畫面上的文字（拿掉標籤、空白，以及純裝飾的名次數字和牌圖 data-grp-deco）要和 6e921dd 一字不差。
// 6e921dd 到這版只有兩處是規格要的樣式差異，已經算進指紋：「⚠️ 注意：」→ 紅印章「注意」；牌型清單名稱後的「：」改成換行
const bodyText = (h: string) => h.slice(h.indexOf("data-grp-body"))
  .replace(/<[^>]*data-grp-deco[^>]*>[\s\S]*?<\/span>/g, "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, "");
const finger = (h: string, cut = "") => { const t = bodyText(h).replace(cut, ""); return `${t.length}:${createHash("sha256").update(t).digest("hex").slice(0, 16)}`; };
// 麻將：老闆 12-08 說「門風＝圈風」不用寫，整條拿掉（1273 字的指紋扣掉「門風＝圈風共2台座位風和這一圈的風剛好是同一個，那一組算2台」30 字）
// 決策 157（12-14）最後多「離開房間」一段：扣掉以後其他文字照舊
const MJ_LEAVE = "離開房間誰要同意其他玩家都同意才能離開，這場就結束。有一家不同意，就繼續打不計票輪到他超過3分鐘沒動作的人不計票";
// 決策 236（12-17）「槓上開花」那條加上明槓例外：換回原句後其他文字照舊
const MJ_KONG = "暗槓、加槓補到自摸才算。明槓別人的牌補到能胡也不能胡（過水），打出不是聽的牌解除";
// 決策 334（12-23）「不重複算的情況」後面多「骰規」「美國麻將（換三張）」「嚦咕嚦咕開關」三節：整節拿掉以後其他文字照舊（內容由 tests/_mj-dice-ui.ts 和下面 A 核對）
const MJ_334 = /<section class="grp-sec"><h3>骰規<\/h3>[\s\S]*?<\/section><section class="grp-sec"><h3>美國麻將（換三張）<\/h3>[\s\S]*?<\/section><section class="grp-sec"><h3>嚦咕嚦咕開關<\/h3>[\s\S]*?<\/section>/;
ok(MJ_334.test(mj), "U 麻將多了「骰規」「美國麻將（換三張）」「嚦咕嚦咕開關」三節（決策 334），順序照文字稿：骰規後面、嚦咕嚦咕前面");

// ── A 美國麻將（換三張）一節＋骰規全紅、全紅豹子（小宜〈麻將-美國麻將-介面文字稿-2026-12-24〉§1、§2）：畫面上逐列和文字稿一字不差 ──
const unesc = (t: string) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
/** 畫面上一節裡的每一列 → [名稱, 數值, 說明]（數值沒有＝""） */
const rowsOf = (html: string, title: string) => {
  const sec = new RegExp(`<section class="grp-sec"><h3>${title.replace(/[()（）]/g, "\\$&")}</h3>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? "";
  return [...sec.matchAll(/<div class="grp-row" data-grp-row="[^"]*"><dt><b>([^<]*)<\/b>(?:<span[^>]*>([^<]*)<\/span>)?<\/dt><dd>([^<]*)<\/dd><\/div>/g)].map((m) => [unesc(m[1]), unesc(m[2] ?? ""), unesc(m[3])]);
};
// 文字稿原文（§1 程式區塊、§2 兩列）；文字稿檔案在的話也直接讀檔比對，確認這裡抄的和檔案一樣
const SPEC_SWAP: [string, string, string][] = [
  ["什麼時候換", "", "每局大家補完花之後、莊家出第一張牌之前"],
  ["蓋 3 張", "限 20 秒", "四家各選 3 張手牌，蓋在自己面前。時間到還沒選，系統隨機選 3 張"],
  ["輪流拿牌", "每次限 10 秒", "從莊家開始照出牌順序，向另外三家各拿 1 張。看不到牌面，只能選第幾張；時間到隨機拿"],
  ["最後一家", "", "輪到莊家的上家時，每家面前剛好剩 1 張，直接拿走"],
  ["張數", "", "每人給 3 張、拿 3 張，手牌張數不變"],
  ["再換一次", "限 10 秒", "換完一次，莊家決定要不要再換。莊家要換，四家都一定要換；時間到就是不換"],
  ["最多幾次", "2 次", "換完第二次就開始打，沒有第三次"],
  ["開局大牌", "", "天胡、MIGI、開局眼牌都看全部換完之後的手牌。一拿到牌就能胡，也要先換"],
  ["七搶一、八仙過海", "", "補完花就湊成，馬上結束，這一局不換牌"],
  ["斷線或離開", "", "照時間到處理，不會卡住整桌"],
  ["觀戰", "", "看到的和被看的那一家一樣"],
];
const SPEC_RED: [string, string, string][] = [
  ["全紅", "＋2 台", "1 和 4 混著出（114、144）"],
  ["全紅豹子", "＋2 台再 ×2", "三顆都是 1 或都是 4（111、444）。全紅加上豹子：先加 2 台，這局每一筆再 ×2"],
];
const SPEC_FILE = new URL("../../.tmp/mj-dice-american-2026-12-23/design/麻將-美國麻將-介面文字稿-2026-12-24.md", import.meta.url);
let specTxt = ""; try { specTxt = readFileSync(SPEC_FILE, "utf8"); } catch { /* 別的機器沒有文字稿：只比抄下來的 */ }
if (specTxt) {
  const fromFile = [...specTxt.matchAll(/\{ name: "([^"]+)",(?: value: "([^"]+)",)? note: "([^"]+)" \}/g)].map((m) => [m[1], m[2] ?? "", m[3]]);
  const redFile = [...specTxt.matchAll(/\{ kind: "(?:all_red|red_triple)",\s*name: "([^"]+)",\s*value: "([^"]+)",\s*note: "([^"]+)"/g)].map((m) => [m[1], m[2], m[3]]);
  ok(JSON.stringify(fromFile) === JSON.stringify(SPEC_SWAP) && JSON.stringify(redFile) === JSON.stringify(SPEC_RED), `A0 測試裡抄的 13 列和文字稿檔案一字不差（讀到 ${fromFile.length}＋${redFile.length} 列）`);
}
const swapRows = rowsOf(mj, "美國麻將（換三張）");
const swapBad = swapRows.map((r, i) => (JSON.stringify(r) === JSON.stringify(SPEC_SWAP[i]) ? null : { i, got: r, want: SPEC_SWAP[i] })).filter(Boolean);
ok(swapRows.length === 11 && swapBad.length === 0, `A1 玩法說明「美國麻將（換三張）」一節 ${swapRows.length} 列，逐列名稱／數值／說明和文字稿一致${bad.length ? " " + JSON.stringify(bad).slice(0, 300) : ""}`);
const diceRows = rowsOf(mj, "骰規");
const red = diceRows.filter((r) => r[0] === "全紅" || r[0] === "全紅豹子");
ok(JSON.stringify(red) === JSON.stringify(SPEC_RED) && JSON.stringify(diceRows.slice(0, 4).map((r) => r[0])) === JSON.stringify(["順子", "全紅", "豹子", "全紅豹子"]),
  `A2 骰規「全紅」「全紅豹子」兩列和文字稿新寫法一致，四列順序仍是 順子、全紅、豹子、全紅豹子${JSON.stringify(red) === JSON.stringify(SPEC_RED) ? "" : " " + JSON.stringify(red)}`);
ok(!/三顆只有 1 和 4/.test(mj), "A3 舊寫法「三顆只有 1 和 4」已經拿掉");
const mjOld = mj.replace(MJ_334, "").replace(MJ_KONG, "槓完補牌，補到的牌剛好自摸");
ok(mj.includes(MJ_KONG) && bodyText(mj).includes(MJ_LEAVE) && finger(mjOld, MJ_LEAVE) === "1243:a29bb63c90447dda", `U 麻將文字和 9955439 一字不差，只少「門風＝圈風」那一條、多「離開房間」一段、槓上開花補明槓例外（${finger(mjOld, MJ_LEAVE)}）`);
ok(!mj.includes("門風＝圈風") && !items.some((t) => t.name.includes("門風＝圈風")), "U 麻將說明裡沒有「門風＝圈風」（老闆 12-08）");
ok(["門風", "圈風", "小四喜", "大四喜"].join() === MJ_TAI_GROUPS.find((g) => g.title.startsWith("風牌"))?.items.map((t) => t.name).join(), "U 風牌小節只剩門風、圈風、小四喜、大四喜");
// 鬼牌模式（決策 113）是加在最後的新段落：拿掉那一段，一般房／彩金房的文字仍和 6e921dd 一字不差
// 決策 157、158（12-14）多「解散房間」一段：扣掉以後其他文字照舊
const TH_LEAVE = "解散房間怎麼解散開局以後不能直接離開。要提早結束，從左上角選單的「解散房間」發起誰要同意其他三家都同意才會解散。有一家不同意，就繼續打投票的時候理牌時間照樣倒數，時間到一樣會送出不計票超過3分鐘沒有自己送出牌、也沒有按「確認」的人不計票解散之後照已經打完的局算總分，打到一半的那一局不算";
ok(bodyText(th).includes(TH_LEAVE) && TH_IDLE_VOTE_MS === 180_000, "U 十三支寫解散房間的規則，3 分鐘和 lib/thirteen/flow.ts 一致");
const thNoGhost = th.replace(/<section class="grp-sec"><h3>鬼牌模式<\/h3>[\s\S]*?<\/section>/, "");
ok(thNoGhost !== th && finger(thNoGhost, TH_LEAVE) === "931:fda0b10b76779408", `U 十三支文字（不含新加的鬼牌模式、解散房間段落）和 6e921dd 一字不差（${finger(thNoGhost, TH_LEAVE)}）`);
// 大老二補整場規則（2026-12-14）時，其他三款不能變：撿紅點、十三支（含鬼牌模式）和 ed20e65 一字不差，麻將見上面
ok(finger(pr) === "1279:9b52a746a581f1a1" && finger(th, TH_LEAVE) === "1255:651de316fcee1449", `U 撿紅點、十三支（不含解散房間段落）文字和 ed20e65 一字不差（${finger(pr)}、${finger(th, TH_LEAVE)}）`);
const vOf = (h: string, name: string) => new RegExp(`data-grp-row="${name}"><dt><b>[^<]*</b><span class="([^"]*)" data-grp-v`).exec(h)?.[1];
const hiWrong = items.filter((t) => (vOf(mj, t.name)?.split(" ").includes("hi") ?? false) !== (t.tai >= 8)).map((t) => t.name);
ok(hiWrong.length === 0 && vOf(mj, "天胡") === "v hi" && vOf(mj, "自摸") === "v", `U 麻將 8 台以上金底、其他線框（錯：${hiWrong.join("、") || "無"}）`);
ok(vOf(th, "全壘打") === "v txt" && vOf(th, "打槍") === "v" && vOf(th, "彩金") === "v", "U 十三支全壘打長文字不加框、打槍和彩金線框");
const ranks = [...th.matchAll(/<li( class="top")?><span class="n" aria-hidden="true" data-grp-deco="true">(\d+)<\/span><b>([^<]+)<\/b>/g)];
ok(ranks.length === 16 && ranks.every((m, i) => Number(m[2]) === i + 1 && m[3] === TH_RANKING[i].name && !!m[1] === i < 5), "U 牌型清單 16 列有名次圓，前 5 名金底");
const warns = [...th.matchAll(/data-grp-warn="true"><i>注意<\/i><span>/g)].length;
ok(warns === 2 && ![mj, th, lobby].some((h) => h.includes("⚠️")), "U 注意改成紅印章，沒有 ⚠️");
ok(/data-grp-duns="true">(<div class="d" data-grp-row="[頭中尾]墩"><b>[頭中尾]墩<\/b><span class="c" aria-hidden="true" data-grp-deco="true">(<i><\/i>)+<\/span><span class="v" data-grp-v="true">\d 張<\/span><\/div>){3}<\/div>/.test(th)
  && (th.match(/<i><\/i>/g) ?? []).length === 13, "U 十三支三墩畫成小牌（3＋5＋5 張），文字照舊");
ok((th.match(/class="grp-two"/g) ?? []).length === 2 && (th.match(/class="grp-rows one"/g) ?? []).length === 2, "U 左右並排兩處：牌＋發牌｜三墩、大牌加墩｜其他加墩");
const css = readFileSync(new URL("../components/gameRules/gameRules.css", import.meta.url), "utf8");
const panelCss = css.slice(0, css.indexOf("/* 大廳左上角的入口 */"));
ok(!/#20321f|#101c14|#1d2e1c|#142219|#0f2a1a/i.test(panelCss) && panelCss.includes("background: var(--wood-bg); border: var(--wood-line);") && /\.grp-card::after \{[^}]*inset: 4px; border: 1px solid rgba\(201,169,110,\.28\)/.test(panelCss), "U 面板是暗木漸層＋內框細金線，沒有綠底");
ok(/@media \(max-height: 500px\) \{[\s\S]*\.grp-rows, \.grp-rank \{ grid-template-columns: 1fr 1fr; \}/.test(panelCss), "U 橫式（高 ≤ 500）規則兩欄");
const panelSrc = readFileSync(new URL("../components/gameRules/GameRulesPanel.tsx", import.meta.url), "utf8");
ok([mj, th, lobby].every((h) => h.includes('class="grp-card bg"')) && /border-image: url\("\/lobby\/rules-bg\.v1\.webp"\) 310 464 400 430 fill/.test(panelCss) && /\.grp-card\.bg::after \{ display: none; \}/.test(panelCss)
  && !/RULES_BG_READY|rules-bg-(tl|tr|bl|br|wood)/.test(panelSrc + panelCss), "U 老闆底圖：單張九宮格 rules-bg.v1.webp＋.grp-card.bg，拿掉內框細線；預留的五張切片已拿掉");
const bgFile = readFileSync(new URL("../public/lobby/rules-bg.v1.webp", import.meta.url));
ok(bgFile.subarray(0, 4).toString() === "RIFF" && bgFile.subarray(8, 12).toString() === "WEBP" && bgFile.length < 250_000, `U public/lobby/rules-bg.v1.webp 是 WebP、${bgFile.length} bytes（上限 250KB）`);

// ── C 小宜標「待確認」的三處，照程式核對 ──
// C1 八仙過海三家都付：calculateSettlement 把八仙過海當自摸
ok(/const isSelfDraw = winners\.length === 1 &&[^;]{0,200}f\.name === "八仙過海"\)\);/.test(logicSrc), "C1 八仙過海照自摸結算：另外三家都付");
// C2 一砲多響：放槍的人照每個贏家各自的台數付
ok(/for \(const w of winners\) \{\s*(\/\/[^\n]*\s*)?const payment = \(basePoints \+ \(w\.score\.totalFan \+ add\) \* fanPoints\) \* mul;\s*deltas\[w\.seat\] \+= payment;\s*deltas\[loserSeat\] -= payment;/.test(logicSrc)
  && MJ_MONEY.find((r) => r.name === "放槍")?.note.includes("放槍的人要付給每一家，各照各的台數算") === true, "C2 一砲多響：放槍的人付給每一家、各照各的台數（文字已改清楚）");
// C3 十三支彩金：每一墩分開算（同一人兩墩都滿 3 張，收 2 次）
const thScoreSrc = readFileSync(new URL("../lib/thirteen/score.ts", import.meta.url), "utf8");
ok(/for \(let s = 0; s < 4; s\+\+\) for \(const row of ROWS\) \{\s*if \(arrangements\[s\]\[row\]\.filter\(\(c\) => c\.rank === lucky\)\.length < SCORING\.LUCKY_ROW_MIN\) continue;/.test(thScoreSrc)
  && th.includes("每一墩分開算，兩墩都擺到就收 2 次"), "C3 彩金每一墩分開算：兩墩都滿就收 2 次（文字已補）");

// C4 槓上開花的明槓例外（老闆決策 236）：明槓別人的牌補到胡牌張進過水、不能胡
ok(/if \(isWinningHand\(kp\.hand, kp\.revealed\.length, liguOn\(s\)\)\) setGuoShui\(s, action\.playerSeat, true\);/.test(logicSrc)
  && MJ_TAI_GROUPS.flatMap((g) => g.items).find((r) => r.name === "槓上開花")?.note.includes("明槓別人的牌補到能胡也不能胡（過水）") === true, "C4 明槓補牌不能胡（過水），說明寫得出來");

// ── G 十三支鬼牌模式（決策 85、86、112，〈鬼牌模式規則定案〉2026-12-10）：數字從規則常數來，改常數這裡會紅 ──
ok(TH_GHOST.ghostThree === 5 && TH_GHOST.ghostFiveMiddle === 4 && TH_GHOST.ghostFiveBack === 2 && TH_GHOST.backStraightFlush === 1,
  `G 鬼衝三 +5、鬼五龍中墩 +4／尾墩 +2、鬼牌房尾墩同花順 +1（${JSON.stringify(TH_GHOST)}）`);
ok(TH_GHOST.base === 65 && TH_GHOST.deck === 68 && TH_GHOST.ghosts === 3 && TH_GHOST.hand === 17 && TH_GHOST.unused === 4, "G 65＋3 張鬼牌＝68 張，每人 17 張挑 13、4 張不用");
{
  const sec = th.slice(th.indexOf("<h3>鬼牌模式</h3>"));
  const v = (name: string) => new RegExp(`data-grp-row="${name}"><dt><b>${name}</b><span[^>]*>([^<]*)</span>`).exec(sec)?.[1];
  ok(th.includes("<h3>鬼牌模式</h3>") && sec.includes("data-grp-th-ghost") && v("鬼衝三") === `＋${TH_GHOST.ghostThree} 墩` && v("鬼五龍") === `中 ＋${TH_GHOST.ghostFiveMiddle}／尾 ＋${TH_GHOST.ghostFiveBack}`
    && v("尾墩同花順") === `＋${TH_GHOST.backStraightFlush} 墩` && sec.includes(`一共 ${TH_GHOST.deck} 張`) && sec.includes(`每人 ${TH_GHOST.hand} 張`) && sec.includes("紅、藍紫、綠"),
    `G 十三支分頁有「鬼牌模式」段落，畫面上的數字和規則常數一樣（鬼衝三 ${v("鬼衝三")}、鬼五龍 ${v("鬼五龍")}、尾墩同花順 ${v("尾墩同花順")}）`);
  const order = ["牌和三墩", "牌的大小", "牌型大小（由大到小）", "怎麼算輸贏", "鬼牌模式"].map((h) => th.indexOf(`<h3>${h}</h3>`));
  ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])) && th.indexOf("鬼") > order[3] && !mj.includes("鬼牌模式") && !draw("pickred").includes("鬼牌模式"),
    "G 鬼牌模式放在十三支最後一段；前面一般房／彩金房的內容沒提到鬼牌，麻將、撿紅點分頁也沒有");
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
