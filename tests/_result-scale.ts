// 四款結算（麻將、十三支、撿紅點、大老二）大小統一（老闆決策 131）：
//   A 算法只有 components/gameResult/resultScale.ts 一份：四款的每局、總結算都用共用外框，外框自己量，任何一款改回自己算就紅
//   B 倍數：左右扣比較大的安全區、844×390 等比、上限 2.4；回放照牌桌區的大小
//   C 打字中（iPhone 鍵盤開著）換到結算不縮小，鍵盤收起、視窗改變後照實際大小
//   D 疊在十三支結算上的申請卡跟著結算的倍數對齊
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MjPlayer, MjWinner } from "../hooks/useMahjong";
import { buildDeck, parseCards } from "../lib/pickred";
import { settleHand, sumPoints } from "../lib/pickred";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const src = (f: string) => readFileSync(f, "utf8");
const noComment = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

// ---------- 畫面（先畫：這時沒有 window，和伺服器端一樣） ----------
const MjResultMobile = (await import("../components/mahjong/MjResultMobile")).default;
const { ThRoundResult, ThFinalResult } = await import("../components/thirteen/ThResult");
const { PrRoundResult, PrFinalResult } = await import("../components/pickred/PrResult");
const Big2Result = (await import("../components/big2/Big2Result")).default;
const { buildCase } = await import("../app/thirteen/preview/reveal/cases");
const { FIT_BOX } = await import("../components/gameResult/resultScale");

const NAMES = ["你", "小美", "阿明", "阿國"], noop = () => {};
const mj = { players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, tileCount: 16, flowers: [], discards: [], revealed: [], isDealer: seat === 0 })) as MjPlayer[], mySeat: 0, myId: "p0", hasRounds: true,
  onNextGame: async () => null, onLeave: noop, winner: { seat: 2, name: "阿明", score: { fans: [{ name: "門清", value: 1 }], totalFan: 1 }, allHands: [] } as unknown as MjWinner, isZimo: false,
  settlement: { deltas: [0, -40, 40, 0], reason: "win", fanTotal: 1, paymentPerPlayer: 40 }, playerScores: [0, -40, 40, 0] } as unknown as Parameters<typeof MjResultMobile>[0];
const cap = [parseCards("HA D9 H9 SA"), parseCards("DA C9"), parseCards("CA S9"), [] as ReturnType<typeof parseCards>];
cap[3] = buildDeck().filter((c) => !cap.slice(0, 3).flat().some((x) => x.id === c.id));
const settled = settleHand(cap.map(sumPoints), null, { baseScore: 5, double130: true });
const thPlayers = NAMES.map((playerName, seat) => ({ seat, playerName, totalScore: seat * 100 }));
const SCREENS: [string, ReactElement][] = [
  ["麻將每局", createElement(MjResultMobile, mj)],
  ["麻將總積分榜", createElement(MjResultMobile, { ...mj, gameOver: true, initialFinalTab: "rank" })],
  ["十三支每局", createElement(ThRoundResult, { rv: buildCase("normal")!, names: NAMES, mySeat: 0, secondsLeft: 21, confirmed: false, onConfirm: noop })],
  ["十三支總結算", createElement(ThFinalResult, { players: thPlayers, mySeat: 0, hands: 8, stats: null, onLobby: noop })],
  ["十三支觀戰總結算", createElement(ThFinalResult, { players: thPlayers, mySeat: 0, hands: 8, stats: null, onLobby: noop, watching: true })],
  ["撿紅點每局", createElement(PrRoundResult, { r: settled, captured: cap, me: 0, handNo: 2, totals: [0, 0, 0, 0], last: false, onNext: noop })],
  ["撿紅點總結算", createElement(PrFinalResult, { m: { totals: [0, 0, 0, 0], totalHands: 4, settings: { baseScore: 5, double130: true } } as Parameters<typeof PrFinalResult>[0]["m"], results: [settled], me: 0, onLobby: noop })],
  ["大老二每局", createElement(Big2Result, { baseScore: 5, onLobby: noop, onNext: async () => null, state: { players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, cardCount: seat, isFinished: seat === 0, finishOrder: seat === 0 ? 1 : undefined })), myId: "p0", mySeat: 0,
    finishedHands: { p0: [], p1: ["3C"], p2: ["4C", "4D"], p3: ["5C", "5D", "5H"] }, scores: {}, winnerLastPlay: null, readyPlayers: new Set<string>() } as unknown as Parameters<typeof Big2Result>[0]["state"] })],
];
const FIT = renderToStaticMarkup(createElement("div", { "aria-hidden": true, style: FIT_BOX }));
for (const [name, el] of SCREENS) {
  const h = renderToStaticMarkup(el).replace(/<link [^>]*>/g, ""), gr = /<div class="gr"[^>]*>/.exec(h)?.[0] ?? "";
  ok(!!gr && h.startsWith(gr + FIT + '<div class="gr-in">') && h.split(FIT).length === 2 && !/style=/.test(gr) && !/--gr-z|--th-s|zoom/.test(h), `A1 ${name}：最外層就是共用外框，由外框自己量大小，遊戲沒有另外給倍數`);
}

// ---------- A 原始碼：只有一份 ----------
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = [...walk("components"), ...walk("app"), ...walk("hooks")];
const code = files.filter((f) => /\.tsx?$/.test(f)), css = files.filter((f) => f.endsWith(".css"));
const SCALE = "components/gameResult/resultScale.ts";
const has = (list: string[], re: RegExp) => list.filter((f) => re.test(noComment(src(f))));
ok(has(code, /--gr-z/).join() === SCALE, `A2 只有共用算法會寫 --gr-z（${has(code, /--gr-z/).join("、")}）`);
ok(has(css, /--gr-z\s*:/).length === 0, `A2 沒有樣式檔另外設 --gr-z（${has(css, /--gr-z\s*:/).join("、") || "無"}）`);
const own = css.filter((f) => !f.includes("gameResult/") && /\.gr(-in)?(\[[^\]]*\])?\s*\{[^}]*\b(zoom|transform|scale|width|height|inset)\s*:/.test(noComment(src(f))));
ok(own.length === 0, `A2 沒有哪一款另外改外框的大小（${own.join("、") || "無"}）`);
const GAMES = ["components/mahjong/MjResultMobile.tsx", "components/mahjong/spectate/MjWatchFinal.tsx", "components/thirteen/ThResult.tsx", "components/pickred/PrResult.tsx", "components/big2/Big2Result.tsx"];
ok(has(code, /from "[^"]*GameResultFrame"/).sort().join() === [...GAMES].sort().join(), "A3 用共用外框的就是這四款的結算（加麻將觀戰總積分榜）");
for (const f of GAMES) {
  const hit = /ResizeObserver|getBoundingClientRect|inner(Width|Height)|scaleVar|\bzoom\b|--sa-|--th-s|transform|\b2\.4\b/.exec(noComment(src(f)));
  ok(!hit, `A3 ${path.basename(f)} 沒有自己量大小、算倍數（${hit?.[0] ?? "無"}）`);
}
ok(/\.gr-in \{[^}]*width: 844px; height: 390px;[^}]*zoom: var\(--gr-z, 1\)/.test(src("components/gameResult/gameResult.css")), "A4 外框 844×390 乘 --gr-z");

// ---------- B、C：假的 window 跑真的算法（重新載入一份，載入時就有 window） ----------
type Fn = () => void;
const listeners = new Map<string, Set<Fn>>(), observers = new Set<Fn>();
const g = globalThis as unknown as Record<string, unknown>;
let active: { tagName: string } = { tagName: "BODY" }, z = "";
const win = { innerWidth: 932, innerHeight: 430, addEventListener: (t: string, f: Fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add(f); }, removeEventListener: (t: string, f: Fn) => { listeners.get(t)?.delete(f); } };
g.window = win;
g.document = { get activeElement() { return active; }, documentElement: { style: { setProperty: (k: string, v: string) => { if (k === "--gr-z") z = v; } } } };
g.ResizeObserver = class { constructor(private f: Fn) {} observe() { observers.add(this.f); } disconnect() { observers.delete(this.f); } };
const fire = (t: string) => listeners.get(t)?.forEach((f) => f());
/** 視窗變成 w×h：量的那一塊跟著變（ResizeObserver），resize=false＝iPhone 收鍵盤不送 resize */
const size = (w: number, h: number, resize = true) => { win.innerWidth = w; win.innerHeight = h; if (resize) fire("resize"); observers.forEach((f) => f()); };
const tick = () => new Promise((r) => setTimeout(r, 5));
const url: string = new URL("../components/gameResult/resultScale.ts?dom", import.meta.url).href;
const { attachResultScale } = (await import(url)) as typeof import("../components/gameResult/resultScale");
let sa = 0, fixedH: number | null = null, area: { w: number; h: number } | null = null;
const box = { getBoundingClientRect: () => area ? { width: area.w, height: area.h } : { width: win.innerWidth - 2 * sa, height: fixedH ?? win.innerHeight } } as unknown as Element;
const at = (w: number, h: number, inset: number) => { sa = inset; size(w, h); const off = attachResultScale(box); off(); return z; };
ok(at(844, 390, 47) === (750 / 844).toFixed(4) && at(667, 375, 0) === (667 / 844).toFixed(4) && at(1280, 720, 0) === (1280 / 844).toFixed(4) && at(3840, 2160, 0) === "2.4000", "B1 844×390（安全區 47）0.8886、667×375 0.7903、1280×720 1.5166、最大 2.4");
area = { w: 700, h: 320 }; ok(at(844, 390, 47) === (320 / 390).toFixed(4), "B2 回放：照牌桌區的大小算，不看視窗"); area = null;

const FULL = (814 / 844).toFixed(4); // 932×430、安全區 59
sa = 59; size(932, 430); active = { tagName: "INPUT" }; size(932, 176);
let off = attachResultScale(box);
ok(z === FULL, `C1 打字中（鍵盤開著，高度剩 176）換到結算：照原本高度 ${FULL}，不縮小（實際 ${z}）`);
size(932, 430, false); active = { tagName: "BODY" }; fire("focusout"); await tick();
ok(z === FULL, `C2 鍵盤收起（沒有 resize 事件）：還是 ${FULL}（實際 ${z}）`);
active = { tagName: "TEXTAREA" }; size(932, 176);
ok(z === FULL, `C3 結算上打字：不縮小（實際 ${z}）`);
fixedH = 430; size(932, 176); ok(z === FULL, `C3 iPhone 鍵盤只蓋住畫面、量的那一塊沒變矮：不會算成比原本大（實際 ${z}）`); fixedH = null;
active = { tagName: "BODY" }; fire("focusout"); await tick(); size(932, 430, false); off();
// 換畫面時輸入框被拆掉（焦點回到 body）、鍵盤還在收：先照當下的高度，鍵盤一收完就回到原本大小
size(932, 176, false); off = attachResultScale(box); const mid = z; size(932, 430, false);
ok(mid === (176 / 390).toFixed(4) && z === FULL, `C4 輸入框已經拆掉、鍵盤還在收：收完馬上回到 ${FULL}（${mid} → ${z}）`);
active = { tagName: "INPUT" }; size(667, 375);
ok(z === (549 / 844).toFixed(4), `C5 打字中轉向／換尺寸（寬變了）：照新的大小（${z}）`);
active = { tagName: "BODY" }; size(667, 375); active = { tagName: "INPUT" }; size(667, 200); const held = z; active = { tagName: "BODY" }; fire("focusout"); await tick();
ok(held === (549 / 844).toFixed(4) && z === (200 / 390).toFixed(4), "C6 打完字畫面真的變矮了：離開輸入框後照實際高度");
off(); fire("focusout"); z = "x"; await tick(); size(800, 400);
ok(z === "x" && observers.size === 0 && !listeners.get("focusout")?.size, "C7 結算關掉：監聽都拆掉，不再寫倍數");

// ---------- D ----------
ok(/body:not\(:has\(\.gr\.peek\)\) \.th-req\.is-result \{ --th-s2: var\(--gr-z, 1\); \}/.test(src("components/gameResult/gameResult.css")) && /\.th-req\.is-result \{ left: max\(calc\(50% - 408px \* var\(--th-s2, 1\)\)/.test(src("components/thirteen/thWatch.css")),
  "D1 十三支被觀戰者的申請卡（疊在結算左欄上面）：位置照結算的倍數");

for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
