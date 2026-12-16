// 大老二觀戰者（阿妍規劃 B10，老馬 2026-12-15；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉2-2）：
//   W 觀戰畫面 API 失敗時怎麼辦（big2WatchOutcome，同撿紅點 prWatchOutcome）、view 轉成牌桌格式
//   R 唯讀牌桌：沒有出牌、Pass，中間一律「等待 ○○」，手牌不能點，別家名牌可以點（換人看）；玩家牌桌照舊
//   P 只讀的管道：只打 /api/game/spectate/view、只訂閱公開頻道、觀戰者通行票；不讀玩家狀態、不訂閱座位頻道（原始碼檢查）
import { readFileSync } from "node:fs";
import { register } from "node:module";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }
export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }`));
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { big2WatchOutcome, watchTableState } = await import("../components/big2/useBig2Watch");
const { default: Big2Table } = await import("../components/big2/Big2Table");
const { detectCombo } = await import("../lib/big2/combo");
const { compareCardsDisplay } = await import("../lib/big2/card");

const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); results.push(`${ok ? "✅" : "❌"} ${m}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };

// ---------- W ----------
const rec = { roomCode: "1234", endReason: "dissolved", players: [] };
eq(big2WatchOutcome(403, {}), { kind: "revoked" }, "W1 403＝同意被收回");
eq(big2WatchOutcome(404, {}), { kind: "gone" }, "W2 404＝房間不在、沒有紀錄");
const ended = big2WatchOutcome(410, { record: rec });
eq([ended.kind, ended.kind === "ended" && ended.closed.endReason], ["ended", "dissolved"], "W3 410 附紀錄＝整場結束（解散）");
eq(big2WatchOutcome(410, { error: "room_ended" }), { kind: "wait", ms: 1000 }, "W4 410 還沒有紀錄（房間正在關）＝等 1 秒再抓");
eq([big2WatchOutcome(429, { retryAfterMs: 50 }), big2WatchOutcome(429, { retryAfterMs: 99999 })], [{ kind: "wait", ms: 300 }, { kind: "wait", ms: 5000 }], "W5 429 太頻繁：等 300ms～5 秒");
eq([big2WatchOutcome(500, {}), big2WatchOutcome(0, {}), big2WatchOutcome(409, {})], [{ kind: "ignore" }, { kind: "ignore" }, { kind: "ignore" }], "W6 伺服器錯誤、網路錯誤、409：等保險輪詢");

const lastPlay = { seat: 3, cards: ["9C", "9D"], combo: detectCombo(["9C", "9D"])!, playerName: "小華" };
const view = {
  roomId: "r", code: "1234", status: "playing" as const, sv: 7, target: { playerId: "p2", name: "阿明", seat: 2 }, spectatorCounts: { p2: 1 },
  channels: { public: "big2-1234", spectator: "x" }, currentTurn: 2, lastPlay, passCount: 0, roundStarter: 0, scores: { p0: 5 }, baseScore: 10, totalHands: 8, handNo: 3, readyPlayers: [],
  players: [["老闆", 13], ["小美", 9], ["阿明", 4], ["小華", 11]].map(([name, cardCount], seat) => ({ id: `p${seat}`, name: name as string, avatarUrl: null, seat, cardCount: cardCount as number, isFinished: false })),
  targetHand: ["KS", "3C", "2S", "5D"],
};
const ts = watchTableState(view);
eq([ts.mySeat, ts.myId, ts.myHand, ts.currentTurn, ts.lastPlay?.playerName, ts.players.length], [2, "p2", [...view.targetHand].sort(compareCardsDisplay), 2, "小華", 4], "W7 被看的那一家當「自己」：座位、手牌（照玩家畫面的排法）、輪到誰、上一手");

// ---------- R ----------
const picks: number[] = [];
const draw = (watch: boolean) => renderToStaticMarkup(createElement(Big2Table, { state: ts, baseScore: 10, myName: "阿明", onPlay: () => ({ success: true }), onPass: () => {},
  watch: watch ? { onPick: (s: number) => picks.push(s) } : undefined }));
const w = draw(true), p = draw(false);
eq([/data-b2-play="true"/.test(w), /data-b2-pass/.test(w), /data-b2-play="true"/.test(p), /data-b2-pass/.test(p)], [false, false, true, true], "R1 觀戰：沒有出牌、Pass；玩家照舊有");
const pill = (h: string) => h.match(/data-b2-turn="[^"]*">([^<]*)</)?.[1];
const litB = (h: string) => /class="gp is-me on"[^>]*data-seat="b"/.test(h);
eq([pill(w), pill(p), litB(w), litB(p)], ["等待 阿明", "輪到你出牌", true, true], "R2 輪到被看的那家：觀戰者看到「等待 阿明」，玩家照舊「輪到你出牌」；下方名牌照樣亮框（輪到這一家）");
eq([(w.match(/data-th-pick="(\d)"/g) ?? []).map((m) => m.slice(-2, -1)).sort(), /data-th-pick/.test(p)], [["0", "1", "3"], false], "R3 別家三個名牌可以點（換人看），下方被看的那家不能；玩家沒有");
eq([(w.match(/data-b2-hand=/g) ?? []).length, /class="b2-root is-watch"/.test(w), /class="b2-root"/.test(p)], [4, true, true], "R4 被看那家的手牌朝上畫出來；觀戰牌桌標 is-watch（big2.css 手牌不能點）");
eq([(w.match(/data-b2-back=/g) ?? []).length, /aria-label="看小美的視角"/.test(w)], [13 + 9 + 11, true], "R5 其他三家只有牌背（張數＝剩幾張）");
const css = readFileSync("components/big2/big2.css", "utf8");
eq([/\.b2-root\.is-watch \.b2-hc \{ pointer-events: none/.test(css), /\.b2-watch-tag \{[^}]*53px[^}]*54px/.test(css), /\.b2-watch-leave \{[^}]*797px[^}]*328px/.test(css)], [true, true, true],
  "R6 樣式：手牌不能點；「觀戰中」選單鈕正下方（53, 54）；「離開觀戰」原本 Pass 的位置（右緣 797、上 328）");

// ---------- P ----------
const src = readFileSync("components/big2/useBig2Watch.ts", "utf8").replace(/\/\/.*$/gm, "");
eq([/\/api\/game\/spectate\/view/.test(src), /\/api\/game\/state/.test(src), /seatChannel|seatKey|-p-/.test(src), /as: "spectator"/.test(src), /channel\(`big2-\$\{target\.code\}`\)/.test(src)], [true, false, false, true, true],
  "P1 只讀管道：觀戰畫面 API、觀戰者通行票、公開頻道；不讀玩家狀態、不訂閱座位頻道");
const page = readFileSync("app/big2/watch/page.tsx", "utf8").replace(/\/\/.*$/gm, "");
const wroom = readFileSync("components/big2/Big2WatchRoom.tsx", "utf8").replace(/\/\/.*$/gm, "");
eq([/useSpectateFlow\(\{ game: "big2"/.test(page), /useGame\b/.test(page + wroom), /<Big2WatchRoom/.test(page), /watch=\{\{ onPick:/.test(wroom)], [true, false, true, true], "P2 觀戰頁走共用流程（game: big2），不用玩家的 useGame；牌桌開唯讀（Big2WatchRoom）");

// ---------- E 結算、總結算、聊天、大廳轉觀戰（B11） ----------
const { resultOf } = await import("../components/big2/Big2WatchRoom");
const { roundResults } = await import("../components/big2/room");
const { default: Big2Result, Big2FinalResult } = await import("../components/big2/Big2Result");
{
  type V = Parameters<typeof resultOf>[0] & object;
  const left = { p0: ["3D", "4D"], p1: [], p2: ["KS"], p3: ["2S", "2H", "9C"] };
  const playing = { ...view, sv: 20, handNo: 2, scores: { p0: 10, p1: -5, p2: 0, p3: -5 } } as V;
  const finished = { ...playing, status: "finished" as const, sv: 21, finishedHands: left, readyPlayers: ["p1"] } as V;
  const over = { sv: 21, handNo: 2 as number | null, hands: left, lastPlay: { cards: ["5C"], comboType: "single", playerName: "小美" }, final: null };
  const r1 = resultOf(finished, null, null);
  eq([r1?.handNo, r1?.state.finishedHands, [...(r1?.state.readyPlayers ?? [])], r1?.state.winnerLastPlay?.playerName], [2, left, ["p1"], "小華"], "E1 view 局間、有四家剩牌：這一局的結算（同一份 view 的局號、剩牌、誰按了下一局）");
  const r2 = resultOf(playing, over, null);
  eq([r2?.handNo, r2?.state.finishedHands, r2?.state.players.find((p) => p.isFinished)?.id, r2?.state.winnerLastPlay?.playerName], [2, left, "p1", "小美"], "E2 view 還在出牌、收到同一版的 game_over（最後一局關房）：用這局的 view＋game_over 剩牌，贏家照剩 0 張");
  const sum = (x: typeof r1) => roundResults(x!.state, 10).map((r) => [r.roundScore, r.score]);
  eq(sum(r2), sum(r1), "E3 兩種來源算出的輸贏、累計一樣（累計＝這局之前的加上這局，不會重複加）");
  const next = { ...playing, sv: 25, handNo: 3, scores: { p0: 0, p1: 30, p2: -10, p3: -20 } } as V;
  eq([resultOf(next, over, r1), resultOf(playing, { ...over, sv: 19 }, null)], [null, null], "E4 超前：下一局開始（view 比 game_over 新）就拿掉結算；落後：舊的 game_over 不當成這局的結算");
  const dealing = { ...finished, sv: 23, finishedHands: undefined } as V;
  eq([resultOf(dealing, over, r1) === r1, resultOf({ ...dealing, handNo: 3 } as V, null, r1)], [true, null], "E5 正在發下一局（局間但沒有剩牌）：留著同一局的結算，不是同一局就不顯示");
  eq(resultOf(null, null, r1) === r1, true, "E6 關房後沒有新的 view：留著畫面上的結算");
  // 審伯 B11 R1：快照停在第 2 局、收到第 3 局的 game_over（版本較新但不同局）→ 不合併
  const over3 = { ...over, sv: 30, handNo: 3, hands: { p0: [], p1: ["3D"], p2: ["4D", "5D"], p3: ["6D"] } };
  eq([resultOf(playing, over3, null), resultOf(playing, over3, r1)], [null, null], "E12 第 2 局舊快照＋第 3 局結算事件：不套用舊局號和累計，不顯示混算");
  eq(resultOf(playing, { ...over, sv: 30, handNo: null }, null), null, "E13 結算事件分不出是哪一局（斷線跨局）：不和快照合併");
  eq(resultOf({ ...playing, handNo: 3, sv: 28 } as V, over3, null)?.state.finishedHands, over3.hands, "E14 快照到了第 3 局：同局的事件照常合併");
  const rs = (last: boolean) => renderToStaticMarkup(createElement(Big2Result, { state: r1!.state, baseScore: 10, handNo: 2, last, onNext: async () => null, onLobby: () => {}, onWatchLeave: () => {} }));
  const pl = renderToStaticMarkup(createElement(Big2Result, { state: r1!.state, baseScore: 10, handNo: 2, onNext: async () => null, onLobby: () => {} }));
  eq([/data-th-watch-leave="ghost"[^>]*>離開觀戰/.test(rs(false)), /data-big2-next/.test(rs(false)), /回大廳/.test(rs(false)), />看整場結算</.test(rs(true)), /data-th-watch-leave/.test(rs(true))],
    [true, false, false, true, false], "E7 觀戰者每局結算：主鈕「離開觀戰」、沒有下一局和回大廳；最後一局「看整場結算」");
  eq([/data-big2-next/.test(pl), /回大廳/.test(pl), /還在等 .*你/.test(pl), /還在等 你/.test(rs(false))], [true, true, true, false], "E8 玩家結算照舊（下一局、回大廳、等誰寫「你」）；觀戰者等誰都寫名字");
  const fin = { totalHands: 4, handsPlayed: 4, baseScore: 10, rows: [0, 1, 2, 3].map((seat) => ({ seat, playerName: `P${seat}`, totalScore: 10 - seat * 5, rank: seat + 1, wins: 1, doubled: 0 })) };
  const fw = renderToStaticMarkup(createElement(Big2FinalResult, { final: fin, mySeat: 1, onLobby: () => {}, watching: true }));
  const fp = renderToStaticMarkup(createElement(Big2FinalResult, { final: fin, mySeat: 1, onLobby: () => {} }));
  eq([/data-th-watch-leave=""[^>]*>離開觀戰/.test(fw), /data-big2-back-lobby/.test(fw), /class="[^"]*\bme\b/.test(fw), /data-big2-back-lobby/.test(fp), /class="[^"]*\bme\b/.test(fp)], [true, false, false, true, true], "E9 觀戰者總結算：主鈕「離開觀戰」、不標自己那一列；玩家照舊");
  const social = readFileSync("components/big2/Big2Social.tsx", "utf8"), room = readFileSync("components/big2/Big2WatchRoom.tsx", "utf8").replace(/\/\/.*$/gm, "");
  eq([/watching=\{watching\} historyEmptyOn403=\{watching\}/.test(social), /<Big2Social[^>]*watching \/>/.test(room), /channel: view\.channels\.spectator/.test(room)], [true, true, true], "E10 聊天互動：觀戰者只看不送、走自己的觀戰頻道；聊天紀錄回 403 當沒有紀錄");
  const entry = readFileSync("components/big2/useBig2Entry.ts", "utf8");
  eq([/game_in_progress[\s\S]{0,200}需要 LINE 登入才能觀戰[\s\S]{0,80}router\.push\(`\/big2\/watch\?code=\$\{code\}`\)/.test(entry)], [true], "E11 加入已經開局的房：轉到觀戰頁（遊客提示要 LINE 登入）");
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
