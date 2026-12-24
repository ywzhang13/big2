// 麻將觀戰：點名牌換視角（決策 313）＋觀戰看眼牌那家時，別家（也眼牌）摸到的牌要看得到（決策 314）
//   K  名牌包成按鈕：MjPlate 有 onPick 才包 .th-pick（和十三支 PickPlate、大老二同一個寫法），沒給就和原本一模一樣
//   B  牌桌：只有 pick.seats 裡的別家名牌可以點；自己那家、不在名單的不包；牌桌玩家（不給 pick）完全沒有 .th-pick
//   W  觀戰頁：名單＝已同意、不是正在看的那家（和視角鈕同一條停用規則）、點了走同一個 watch；最後一局結束／總積分榜不給
//   E  眼牌：別家眼牌者摸牌、正在看的這家也眼牌（opponentHands 有他）→ t=0 揭露那張；看的這家沒眼牌 → 不揭露
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import type { MjPlayer } from "../hooks/useMahjong";
import type { SpectateView } from "../lib/spectate/client";
import type { Tile } from "../lib/mahjong/tiles";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const clean = (h: string) => h.replace(/<!-- -->/g, "");
const M = await import("../components/mahjong/MjBoardMobile");
const MjBoard = (await import("../components/mahjong/MjBoard")).default;
const W = await import("../app/mahjong/watch/page");

const names = ["阿美", "小林", "阿德", "老王"];
const players: MjPlayer[] = names.map((name, seat) => ({ id: `p${seat}`, name, seat, tileCount: 16, flowers: [], discards: [], revealed: [], isDealer: seat === 0, viewerCount: 0 }));
const noop = () => {};

// ---- K 名牌 ----
{
  const base = { player: players[1], rel: "r" as const, on: false, ting: false, eye: false };
  const plain = clean(renderToStaticMarkup(createElement(M.MjPlate, base)));
  ok(plain.startsWith('<div class="gp') && !/th-pick|<button/.test(plain), "K1 沒給 onPick：名牌和原本一樣（沒有按鈕外殼）");
  const pick = clean(renderToStaticMarkup(createElement(M.MjPlate, { ...base, onPick: noop })));
  ok(/^<button type="button" class="th-pick" data-th-pick="1" aria-label="看小林的視角"><div class="gp/.test(pick) && pick.endsWith("</div></button>"),
    "K2 有 onPick：外面包 button.th-pick（data-th-pick＝座位、aria-label 看○○的視角），裡面還是同一個名牌");
  ok(pick.slice(pick.indexOf("<div"), -"</button>".length) === plain, "K3 包起來的名牌本身一個字都沒變");
  let got = -1;
  const el = M.MjPlate({ ...base, onPick: (s: number) => { got = s; } }) as unknown as { props: { onClick: () => void } };
  el.props.onClick();
  ok(got === 1, "K4 按下去回傳這家的座位");
  ok(M.pickOf(undefined, 1) === undefined && M.pickOf({ seats: [1], onPick: noop }, 2) === undefined && M.pickOf({ seats: [1], onPick: noop }, undefined) === undefined
    && M.pickOf({ seats: [1], onPick: noop }, 1) === noop, "K5 pickOf：沒有 pick、不在名單、沒有座位都不給；在名單才給");
}

// ---- B 牌桌 ----
const props = {
  players, mySeat: 0, myHand: [], currentTurn: 3, dealerSeat: 0, lastDiscard: null, availableActions: [], pendingAddKong: null, robKong: false, pendingFlowerRob: null, robFlower: false,
  tingSeats: [], eyeSeats: [], eyeOptions: [], eyeWithTing: false, opponentHands: null, declareFx: [], wallRemaining: 72, hasDrawn: false, needsDraw: false, needsDiscard: false,
  isMyTurn: false, playerName: "阿美", drawnTileId: null, slowDraw: null, actionNotice: null, onDraw: noop, onDiscard: noop, onAction: noop,
  doorSeat: 0, playerScores: [0, 0, 0, 0], roomCode: "1234", roundLabel: "東風圈 第1局", onLeave: noop,
};
const picks = (h: string) => [...h.matchAll(/data-th-pick="(\d)"/g)].map((m) => +m[1]).sort();
for (const [label, Board] of [["手機", M.default], ["電腦", MjBoard]] as const) {
  const render = (extra: object) => clean(renderToStaticMarkup(createElement(Board as never, { ...props, ...extra })));
  ok(!/th-pick/.test(render({})), `B1 ${label}：牌桌玩家（不給 pick）沒有任何可點名牌——行為不變`);
  ok(picks(render({ pick: { seats: [1, 2, 3], onPick: noop } })).join() === "1,2,3", `B2 ${label}：三家別家都在名單 → 三個名牌都可點`);
  ok(picks(render({ pick: { seats: [2], onPick: noop } })).join() === "2", `B3 ${label}：只有已同意那家可點，其他兩家不包`);
  ok(picks(render({ pick: { seats: [0, 2], onPick: noop } })).join() === "2", `B4 ${label}：自己（正在看的這家）就算在名單也不包`);
  ok(!/th-pick/.test(render({ pick: { seats: [], onPick: noop } })), `B5 ${label}：名單空的（結束）→ 都不能點`);
}

// ---- W 觀戰頁原始碼 ----
{
  const src = readFileSync("app/mahjong/watch/page.tsx", "utf8");
  ok(/pick: \{ seats: finalRecord \|\| \(v\.status === "finished" && v\.gameOver\) \? \[\] : approved\.filter\(\(t\) => t\.seat !== viewSeat\)\.map\(\(t\) => t\.seat\), onPick: watch \}/.test(src),
    "W1 名單＝已同意且不是正在看的那家、點了走視角鈕同一個 watch；最後一局結束或總積分榜時是空的");
  ok(/const approved = targets\.filter\(\(t\) => t\.status === "approved"\);/.test(src) && /onSelect=\{watch\}/.test(src), "W2 視角鈕照舊（同一個 approved、同一個 watch）");
  ok(/<MjBoardMobile \{\.\.\.props\}/.test(src) && /<MjBoard \{\.\.\.props\}/.test(src), "W3 手機、電腦牌桌都拿同一份 props（含 pick）");
  const player = readFileSync("app/mahjong/page.tsx", "utf8");
  ok(!/\bpick[:=]/.test(player), "W4 玩家牌桌頁沒有傳 pick");
  const css = readFileSync("components/mahjong/spectate/seatSwitch.css", "utf8");
  ok(/\.th-pick \{ display: contents; \}/.test(css) && /\.th-pick > \.gp \{ cursor: pointer;/.test(css), "W5 麻將觀戰載得到 .th-pick 樣式（display: contents，版面不變）");
}

// ---- E 眼牌：別家眼牌者摸到的牌 ----
{
  const t = (id: number, display: string): Tile => ({ id, suit: "z", rank: 1, display } as Tile);
  const handB = [t(1, "一萬"), t(2, "二萬")];
  const base = {
    players, mySeat: 2, myHand: [t(10, "三萬")], drawnTileId: null, eyeSeats: [1, 2], status: "playing",
    opponentHands: [{ seat: 1, hand: handB, revealed: [], drawnTileId: null }, { seat: 0, hand: [t(3, "四萬")], revealed: [], drawnTileId: null }],
  } as unknown as SpectateView;
  const drawn = t(99, "北");
  // 情境：A（座 2）、B（座 1）都眼牌，觀戰看 A，B 摸牌
  ok(W.shouldStageEyeReveal(base, 1, 2, 1800, 0), "E1 看 A（眼牌）、B 也眼牌摸牌 → 走 t=0 揭露（修前這裡會等 B 自動打出才拉，摸到的牌永遠看不到）");
  ok(W.shouldStageEyeReveal(base, 1, 2, 2800, 1), "E2 B 疊補花也一樣揭露（玩家本人畫面同樣在打出事件一到就揭露）");
  // 已經處理完的狀態：座 0 打出東、B 摸到北自動打出、輪到座 2
  const east = t(50, "東");
  const pl = (discards: Record<number, Tile[]>, counts: Record<number, number>) => players.map((p) => ({ ...p, discards: discards[p.seat] ?? [], tileCount: counts[p.seat] ?? 16 }));
  const oldStale = { ...base, players: pl({}, { 0: 17 }), currentTurn: 0, lastDiscard: null, focusDiscard: null } as unknown as SpectateView; // 還沒拉到座 0 打出（B 摸打太快）
  const newView = { ...base, players: pl({ 0: [east], 1: [drawn] }, {}), currentTurn: 2, hasDrawn: false, lastDiscard: { tile: drawn, from: 1 }, focusDiscard: { tile: drawn, from: 1 } } as unknown as SpectateView;
  const mid = W.buildMidOppDrawView(oldStale, newView, 1, drawn);
  const b = mid.opponentHands!.find((h) => h.seat === 1)!;
  ok(b.hand.length === 3 && b.hand.at(-1)!.id === 99 && b.drawnTileId === 99, "E3 揭露畫面：B 的手牌多那張、標成剛摸到");
  ok(mid.players[1].discards.length === 0 && mid.players[1].tileCount === 17 && mid.lastDiscard === null && mid.currentTurn === 1 && mid.focusDiscard?.tile.id === 50 && mid.focusDiscard.from === 0,
    "E4 B 打出那一步倒回去：海底還沒有北、還輪到 B、中間大牌是座 0 打的東");
  ok(mid.players[0].discards.length === 1 && mid.players[0].tileCount === 16, "E5 舊快照還沒拉到座 0 打出也沒關係：座 0 已經打出（不會 1.8 秒內像還沒打）");
  ok(mid.myHand === newView.myHand && mid.opponentHands!.find((h) => h.seat === 0) === newView.opponentHands!.find((h) => h.seat === 0), "E6 只動 B：A 自己的手牌、別家都不變");
  ok(W.buildMidOppDrawView(oldStale, { ...newView, opponentHands: mid.opponentHands } as SpectateView, 1, drawn).opponentHands!.find((h) => h.seat === 1)!.hand.length === 3, "E7 同一張不會重複放兩次");
  // B 自摸結束：沒有「打出」可以倒回，用舊快照只在 B 手牌多放那張
  const won = { ...newView, status: "finished", lastDiscard: null } as unknown as SpectateView;
  const midWin = W.buildMidOppDrawView(oldStale, won, 1, drawn);
  ok(midWin.status === oldStale.status && midWin.currentTurn === 0 && midWin.opponentHands!.find((h) => h.seat === 1)!.drawnTileId === 99, "E8 B 自摸：沿用舊快照（不提早出結算）、手牌多那張");
  // 權限不放寬：看的這家沒眼牌（沒有 opponentHands）
  const notEye = { ...base, eyeSeats: [1], opponentHands: null } as unknown as SpectateView;
  ok(!W.shouldStageEyeReveal(notEye, 1, 2, 1800, 0), "E9 看的這家沒眼牌：不揭露（維持整段延遲、只看得到公開資訊）");
  ok(W.buildMidOppDrawView(notEye, { ...newView, opponentHands: null } as unknown as SpectateView, 1, drawn).opponentHands === null, "E10 就算呼叫到，沒有 opponentHands 也不會憑空長出別家手牌");
  ok(!W.shouldStageEyeReveal(base, 3, 2, 0, 0), "E11 不是眼牌的那家摸牌（延遲 0）：照原本立刻拉資料");
  // 原本的情境照舊：看的這家自己摸牌
  ok(W.shouldStageEyeReveal(base, 2, 2, 1800, 0) && !W.shouldStageEyeReveal(base, 2, 2, 2800, 1), "E12 看的這家自己摸牌：沒疊補花才揭露（原本行為不變）");
  const src = readFileSync("app/mahjong/watch/page.tsx", "utf8");
  ok(/if \(typeof seat === "number" && shouldStageEyeReveal\(cur, seat, seatRef\.current, ms, newFlowerN\)\) \{\s*void stagedEyeReveal\(seat, ms\);/.test(src)
    && /const mid = seat === oldView\.mySeat \? buildMidDrawView\(oldView, tile\) : buildMidOppDrawView\(oldView, newView, seat, tile\);/.test(src) && /if \(seat === oldView\.mySeat\) setSlowDraw\(/.test(src),
    "E13 mj_draw 用 shouldStageEyeReveal 決定；揭露放到摸牌那家；自己手上的翻牌動畫只給自己摸牌（自己摸牌照舊 buildMidDrawView）");
}

// ---- D 別家摸到的那張空一格（決策 320）：和打牌畫面 drawnSeat 同一條規則 ----
{
  const ri = { currentRound: 1, currentGame: 2, dealerConsecutive: 0 };
  const view = (counts: Record<number, number>, r = ri) => ({ players: players.map((p) => ({ ...p, tileCount: counts[p.seat] ?? 16 })), roundInfo: r, mySeat: 0 }) as unknown as SpectateView;
  const hand = W.watchHandKey(view({}));
  const d = { seat: 2, tileCount: 17, hand };
  ok(W.watchDrawnSeat(d, view({ 2: 17 })) === 2, "D1 別家摸進一張（畫面張數＝摸完的張數）→ 那家空一格");
  ok(W.watchDrawnSeat(d, view({ 2: 16 })) === null, "D2 打出後張數變回 16 → 空格收回（漏收打出事件也一樣）");
  ok(W.watchDrawnSeat(d, view({ 2: 14 })) === null, "D3 吃碰槓後張數變了 → 不空格");
  ok(W.watchDrawnSeat({ ...d, tileCount: 14 }, view({ 2: 14 })) === 2, "D4 槓後補牌（又收到 mj_draw）→ 重新空格");
  ok(W.watchDrawnSeat(d, view({ 2: 17 }, { ...ri, currentGame: 3 })) === null, "D5 換局（莊家開局 17 張是發的）→ 不空格");
  ok(W.watchDrawnSeat(null, view({ 2: 17 })) === null && W.watchDrawnSeat(d, null) === null, "D6 沒有摸牌紀錄、還沒有畫面 → 不空格");
  // 收到 mj_draw 先把別家張數換成伺服器給的（打牌畫面同樣立刻加一張），眼牌那家慢慢摸時才看得到
  const v0 = view({});
  const v1 = W.applyDrawCount(v0, 2, 17);
  ok(v1.players[2].tileCount === 17 && v1.players[1] === v0.players[1] && v0.players[2].tileCount === 16, "D7 別家摸牌：只換那家張數、不改原物件");
  ok(W.applyDrawCount(v0, 0, 17) === v0, "D8 正在看的這家自己摸牌：不動（手牌照舊等拉取）");
  ok(W.applyDrawCount(v1, 2, 17) === v1, "D9 張數已經一樣：不重畫");
  // 牌桌：手機、電腦都照 drawnSeat 空格（沒給 drawnSeat＝原本觀戰的樣子、不空）
  const marks = (h: string) => (h.match(/data-top-drew|class="cell drew"|data-drew="true"/g) ?? []).length;
  for (const [label, Board] of [["手機", M.default], ["電腦", MjBoard]] as const) {
    const render = (extra: object) => clean(renderToStaticMarkup(createElement(Board as never, { ...props, players: players.map((p) => ({ ...p, tileCount: p.seat === 2 ? 17 : 16 })), ...extra })));
    ok(marks(render({})) === 0 && marks(render({ drawnSeat: 2 })) === 1, `D10 ${label}：drawnSeat 指到對家 → 對家那張空一格；沒給就不空`);
  }
  const src = readFileSync("app/mahjong/watch/page.tsx", "utf8");
  ok(/drawnSeat: watchDrawnSeat\(drawn, v\)/.test(src) && /setDrawn\(\{ seat, tileCount, hand: watchHandKey\(cur\) \}\)/.test(src), "D11 觀戰頁把 drawnSeat 傳給牌桌、mj_draw 記下摸牌那家");
}

// ---- X 決策 322：觀戰補齊打牌畫面有的 B2～B7 ----
{
  const t = (id: number, display: string, suit = "m"): Tile => ({ id, suit, rank: 1, display } as Tile);
  const ri = { currentRound: 1, currentGame: 2, dealerConsecutive: 0 };
  const d1 = t(41, "一萬"), d2 = t(42, "二萬");
  const view = (over: object = {}) => ({
    status: "playing", players: players.map((p) => ({ ...p, discards: p.seat === 1 ? [d1, d2] : [] })), roundInfo: ri, mySeat: 0,
    lastDiscard: null, focusDiscard: { tile: d1, from: 1 }, ...over,
  }) as unknown as SpectateView;
  const hand = W.watchHandKey(view());
  // B2 中間大牌
  const evt = { tile: d2, from: 1, hand };
  ok(W.withDiscardFocus(view(), evt).focusDiscard?.tile.id === 42, "X1 B2 抓到的資料「最後打出」已被清掉（下一家已摸牌）：中間大牌換成最近打出的那張，不停在上一張");
  ok(W.withDiscardFocus(view({ lastDiscard: { tile: d1, from: 1 } }), evt).focusDiscard?.tile.id === 41, "X2 B2 伺服器有「最後打出」時以伺服器為準");
  ok(W.withDiscardFocus(view({ players: players.map((p) => ({ ...p, discards: p.seat === 1 ? [d1] : [] })) }), evt).focusDiscard?.tile.id === 41, "X3 B2 那張已被吃碰槓胡走（不在海底）：不補");
  ok(W.withDiscardFocus(view({ roundInfo: { ...ri, currentGame: 3 } }), evt).focusDiscard?.tile.id === 41 && W.withDiscardFocus(view(), null).focusDiscard?.tile.id === 41,
    "X4 B2 換局（牌 id 每局重用）或還沒有打出事件：不補");
  // B5 節奏提示
  const pe = W.drawPaceNote(2, 0, [2], 0), pf = W.drawPaceNote(3, 0, [], 2), pef = W.drawPaceNote(2, 0, [2], 1);
  ok(pe?.note.kind === "eye" && pe.ms === 1800 && pf?.note.kind === "flower" && pf.ms === 2000 && pef?.note.kind === "eye" && pef.ms === 2800,
    "X5 B5 別家眼牌摸牌「摸牌中…」、別家補花「補花中…」，時間和打牌畫面／伺服器節奏同一條公式");
  ok(W.drawPaceNote(0, 0, [0], 1) === null && W.drawPaceNote(3, 0, [], 0) === null, "X6 B5 正在看的那家自己摸牌、別家一般摸牌：不顯示（打牌畫面也不顯示）");
  ok(W.serverPaceLeft({ paceUntil: 5000, serverNow: 4000 }) === 1000 && W.serverPaceLeft({ paceUntil: 99999, serverNow: 1 }) === 4000 && W.serverPaceLeft({}) === 0,
    "X7 B5 剛進來時伺服器節奏還沒結束：「等待中…」剩下的時間，最多 4 秒（同 useMahjong）");
  const pace = readFileSync("components/mahjong/paceText.ts", "utf8");
  ok(/摸牌中…/.test(pace) && /補花中…/.test(pace), "X8 B5 提示字和打牌畫面用同一份 paceText");
  // B7 被看那家自己補花
  const f1 = t(61, "春", "f"), f2 = t(62, "夏", "f"), h = [t(1, "一萬"), t(2, "二萬")];
  const st = W.flowerSteps(h, [f1, f2]);
  ok(st.map((s) => `${s.at}:${s.drawnTileId}:${s.label ? "字" : ""}`).join() === "0:61:,500:61:字,1000:62:,1500:62:字",
    "X9 B7 每張花先出現在摸牌格、0.5 秒後冒「補花」字、1 秒換下一張（同打牌畫面 FLOWER_PACE_MS）");
  ok(st.every((s) => s.hand.length === 3 && s.hand.at(-1)!.id === s.drawnTileId), "X10 B7 手牌只多那一張花（不會越疊越多），而且就是摸牌格那張");
  // 牌桌：觀戰頁交給牌桌的資料
  const src = readFileSync("app/mahjong/watch/page.tsx", "utf8");
  ok(/paceNote: pace, availableActions: \[\], pendingAddKong: v\.pendingAddKong, robKong: false, pendingFlowerRob: v\.pendingFlowerRob, robFlower: false/.test(src),
    "X11 B5／B6 節奏提示、加槓中、七搶一交給牌桌；搶槓／七搶一按鈕（robKong／robFlower）觀戰維持沒有");
  ok(/actionNotice: notice, flowerLabel,/.test(src) && /msg\.event === "mj_action" \|\| msg\.event === "mj_add_kong"/.test(src) && /CLAIM_FX_MS = 750/.test(src),
    "X12 B4 吃碰槓、加槓事件 → 名牌旁閃字 0.75 秒（同打牌畫面）");
  ok(/useTableSounds\(\{\s*roomId: view && room \? `\$\{room\.roomId\}#\$\{view\.mySeat\}` : "",[\s\S]{0,120}focusDiscard: view\?\.status === "playing" \? view\.focusDiscard : null,\s*needsDiscard: false,/.test(src),
    "X13 B3 出牌聲接上；換視角第一眼只記不響；觀戰沒有提醒聲（needsDiscard 一律 false）");
  ok(/const v = withDiscardFocus\(toSpectateView\(r\.data, focusRef\.current\), discardEvtRef\.current\);/.test(src), "X14 B2 每次抓到資料都用最近打出事件補中間大牌");
  ok(/if \(cur && seat === seatRef\.current && newFlowerN > 0 && flowers\) void stagedFlowerReveal\(cur, flowers, ms\);/.test(src) && /flowerGenRef\.current\+\+; setFlowerLabel\(false\);/.test(src),
    "X15 B7 被看那家自己補花才重演；抓到新資料／新摸牌就作廢舊的重演");
  // B7 重演的底：一般用補完的最終畫面（上一家打出、輪到他都對），只拿掉剛摸進那張
  const n9 = t(9, "九萬");
  const oldV = view({ myHand: [h[0], h[1]], currentTurn: 3, eyeSeats: [], drawnTileId: null }), fin = view({ myHand: [h[0], h[1], n9], currentTurn: 0, eyeSeats: [], drawnTileId: 9, focusDiscard: { tile: d2, from: 1 } });
  const fb = W.flowerRevealBase(oldV, fin);
  ok(fb.useFinal && fb.view === fin && fb.hand.map((x) => x.id).join() === "1,2", "X20 B7 一般補花：用補完的最終畫面當底、手牌拿掉剛摸進那張");
  ok(!W.flowerRevealBase(oldV, { ...fin, eyeSeats: [0] } as SpectateView).useFinal && !W.flowerRevealBase(oldV, { ...fin, currentTurn: 1 } as SpectateView).useFinal
    && !W.flowerRevealBase(oldV, { ...fin, status: "finished" } as SpectateView).useFinal && !W.flowerRevealBase(oldV, null).useFinal,
    "X21 B7 眼牌已自動打出、輪到別人、自摸結束、抓不到：退回用舊畫面重演");
  const client = readFileSync("lib/spectate/client.ts", "utf8");
  ok(/pendingAddKong: gs\.pendingAddKong \?\? null,/.test(client) && /pendingFlowerRob: gs\.pendingFlowerRob \?\? null,/.test(client), "X16 B6 伺服器公開狀態裡的加槓中、七搶一帶進觀戰畫面（不用改後端）");
  // 牌桌畫得出來（共用元件沒改，確認觀戰給的資料它認得）
  const vt = (extra: object) => clean(renderToStaticMarkup(createElement(M.default as never, { ...props, ...extra })));
  ok(/對家<\/span> 加槓中|阿德<\/span> 加槓中/.test(vt({ pendingAddKong: { seat: 2, tile: d1 } })), "X17 B6 手機牌桌：加槓中那張和「○○ 加槓中」");
  ok(/阿德 摸牌中…/.test(vt({ paceNote: { seat: 2, kind: "eye" } })) && /小林 補花中…/.test(vt({ paceNote: { seat: 1, kind: "flower" } })), "X18 B5 手機牌桌：狀態列顯示「○○ 摸牌中…／補花中…」");
  ok(/data-flower-label/.test(vt({ flowerLabel: true, myHand: [f1], drawnTileId: 61, hasDrawn: true })), "X19 B7 手機牌桌：摸牌格冒「補花」字");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
