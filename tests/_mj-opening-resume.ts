// 開局動畫：重新整理／斷線回來、觀戰視角（決策 334，接 _mj-opening-real 的本人視角）：
//   ① 開局後第 1 秒、第 3 秒、動畫結束後重新讀 state（真的 toPlayerGameState）：落在該播的段落、或不播直接顯示手牌；播完那一格＝伺服器手牌
//   ② 觀戰者（真的 toSpectatorGameState → toSpectateView → watchOpeningOf）拿到的動畫和被看那一家本人逐格相同（在場看開局、中途才進來都驗）
//   ③ 狀態沒帶原始發牌（已有人打牌）、期限已過、不在打牌中：不播、照舊顯示
//   ④ 接回後莊家仍擋到伺服器期限（期限前 1 毫秒不能打、期限那一刻可以）
//   ⑤ 牌桌（useMahjong fetchState）和觀戰頁的接法（原始碼檢查）
// 執行：node --import ./tests/support/register.mjs tests/_mj-opening-resume.ts
import { readFileSync } from "node:fs";
import { dealTiles, initGame } from "../lib/mahjong/gameLogic";
import { openingPaceMs } from "../lib/mahjong/opening";
import { toPlayerGameState, toSpectatorGameState } from "../lib/mahjong/db";
import type { MahjongGameState } from "../lib/mahjong/gameState";
import type { Tile } from "../lib/mahjong/tiles";
import { safeHand } from "../lib/mahjong/handOrder";
import { canDiscardNow } from "../lib/realtime/stateSync";
import { diceMs } from "../lib/mahjong/openingTimeline";
import { toSpectateView, type SpectateViewResponse } from "../lib/spectate/client";
import { dealFrame } from "../components/mahjong/opening/dealFrame";
import { OpeningSession, calibrateOpening, isDealRecord, openingActive, openingFromState, type MjOpening } from "../components/mahjong/opening/realDeal";
import { watchOpeningOf } from "../app/mahjong/watch/page";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const ids = (ts: Tile[]) => ts.map((t) => t.id).join(",");
const NAMES = ["東家", "南家", "西家", "北家"];
const S = 1_700_000_000_000; // 伺服器開局時間（Date.now）
const C = 50_000;            // 同一刻在前端 performance.now 是多少（兩個時鐘不一樣，只靠 paceUntil − serverNow 換算）
const EVT = 40;              // 公開事件 mj_game_start 送到的延遲

/** 真的發一局（dealTiles 照伺服器 startGame：發牌、補花、骰子、paceUntil＝開局＋動畫長度） */
function realGame(dealer: number, rule: boolean): MahjongGameState {
  const s = initGame(NAMES.map((name, i) => ({ id: `p${i}`, name })));
  s.dealerSeat = dealer;
  s.roomSettings = { ...s.roomSettings!, diceRule: rule };
  const out = dealTiles(s);
  out.paceUntil = S + openingPaceMs(out);
  return out;
}

/** 開局後 e 毫秒讀 /api/mahjong/state（本人）；前端收到的時間＝C＋e */
const readState = (s: MahjongGameState, seat: number, e: number) => ({ ...toPlayerGameState(s, `p${seat}`), serverNow: S + e });
/** 開局後 e 毫秒讀 spectate/view（看 seat 那家） */
const readView = (s: MahjongGameState, seat: number, e: number): SpectateViewResponse =>
  ({ target: { seat }, spectatorCounts: {}, gameState: { ...toSpectatorGameState(s, `p${seat}`), serverNow: S + e } }) as unknown as SpectateViewResponse;

/** 牌桌重新整理接回（同 useMahjong resumeOpening 的換算） */
function resumeAt(s: MahjongGameState, seat: number, e: number): MjOpening | null {
  const gs = readState(s, seat, e);
  const at = C + e;
  const op = openingFromState({ key: -1, deal: gs.myDeal, hand: safeHand(gs.hand ?? []), drawnTileId: gs.myDrawnTileId ?? null,
    flowers: [0, 1, 2, 3].map((x) => gs.players.find((p) => p.seat === x)?.flowers ?? []), mySeat: seat, dealerSeat: gs.dealerSeat, dice: gs.dice,
    ruleOn: !!gs.roomSettings?.diceRule, leftMs: (gs.paceUntil ?? 0) - gs.serverNow, at });
  return op && op.origin + op.total > at ? op : null;
}

/** 本人在場看開局（事件那條路，_mj-opening-real 驗過）：mj_game_start、mj_deal_hand 到了就播，再讀一次 state 校準 */
function livePlayer(s: MahjongGameState, seat: number, calAt: number): MjOpening | null {
  const raw = s.players[seat].hand.filter((t) => t.suit !== "f");
  const drawn = raw.length % 3 === 2 ? raw[raw.length - 1].id : null;
  const ses = new OpeningSession();
  const deal = toPlayerGameState(s, `p${seat}`).myDeal;
  ses.onGameStart({ dealerSeat: s.dealerSeat, mySeat: seat, dice: s.dice, ruleOn: !!s.roomSettings?.diceRule, flowers: s.players.map((p) => p.flowers), at: C + EVT });
  const op = isDealRecord(deal) ? ses.onDeal({ deal, hand: safeHand(raw), drawnTileId: drawn, flowers: s.players[seat].flowers, at: C + EVT + 30 }) : null;
  return op && calibrateOpening(op, (s.paceUntil ?? 0) - (S + calAt), C + calAt);
}

/** 觀戰頁 pull()：拿到 view 後算要播的動畫（gameStartAt＝收到 mj_game_start 的時間，中途才進來＝null） */
function watchAt(s: MahjongGameState, seat: number, e: number, gameStartAt: number | null): MjOpening | null {
  const r = readView(s, seat, e);
  return watchOpeningOf(r.gameState, toSpectateView(r, null), null, gameStartAt, -1, C + e);
}

/** 某一刻（performance.now）畫面上的樣子：段落＋dealFrame 整格（牌、藏、翻、看板、名牌花、補花飛行） */
function frameAt(op: MjOpening, seat: number, now: number): string {
  const t = Math.min(op.total, Math.max(0, now - op.origin));
  if (t < diceMs(op.kind)) return `dice|${op.kind}|${op.values.join("")}`;
  return JSON.stringify(dealFrame(op.trace, seat, t - diceMs(op.kind)));
}
/** 伺服器時間表上該在哪一段（真的補花輪數，openingPaceMs 同一張表）：用伺服器開局後 e 毫秒算 */
function truePhase(s: MahjongGameState, seat: number, e: number): string {
  const op = livePlayer(s, seat, 200)!; // 校準後的 trace（補花輪數已和伺服器一致）
  const dm = diceMs(op.kind);
  return e < dm ? "dice" : e >= op.total ? "done" : dealFrame(op.trace, seat, e - dm).phase;
}
const phaseOf = (op: MjOpening, seat: number, now: number) => {
  const t = now - op.origin;
  return t < diceMs(op.kind) ? "dice" : t >= op.total ? "done" : dealFrame(op.trace, seat, t - diceMs(op.kind)).phase;
};
/** 牌桌最後的樣子：莊家摸牌格那張在最右邊 */
const boardHand = (hand: Tile[], drawn: number | null) => (drawn == null ? hand : [...hand.filter((t) => t.id !== drawn), hand.find((t) => t.id === drawn)!]);
/** 別家補了兩輪以上、自己不到兩輪（只有中途接回時看不出來的那種） */
const twoRoundsHidden = (op: MjOpening, seat: number) => op.trace.flowerRounds[seat].length < 2 && op.trace.flowerRounds.some((r, x) => x !== seat && r.length >= 2);

const GAMES = Array.from({ length: 240 }, (_, g) => realGame(g % 4, g % 3 !== 0));

// ---- ①：第 1 秒、第 3 秒、結束後重新讀 state
{
  let n = 0, n1 = 0, n3 = 0, bad1 = 0, bad3 = 0, badEnd = 0, after = 0, badAfter = 0, hidden = 0, badHiddenEnd = 0;
  const phases1 = new Set<string>(), phases3 = new Set<string>();
  for (const s of GAMES) {
    const pace = openingPaceMs(s);
    for (let seat = 0; seat < 4; seat++) {
      n++;
      const truth = livePlayer(s, seat, 200)!;
      for (const e of [1000, 3000]) {
        const op = resumeAt(s, seat, e);
        if (!op) { if (e === 1000) bad1++; else bad3++; continue; }
        const now = C + e;
        // 接上的那一格：段落要和伺服器時間表一樣（別家補兩輪看不出來時，段落位置可能差 0.6 秒，另外算）
        if (twoRoundsHidden(truth, seat)) { hidden++; if (op.origin + op.total !== C + pace) badHiddenEnd++; }
        else if (phaseOf(op, seat, now) !== truePhase(s, seat, e)) { if (e === 1000) bad1++; else bad3++; }
        else (e === 1000 ? phases1 : phases3).add(phaseOf(op, seat, now));
        if (e === 1000) n1++; else n3++;
        // 播到最後那一格：每一張都翻開、牌＝伺服器手牌
        const end = dealFrame(op.trace, seat, op.total - diceMs(op.kind));
        const gs = readState(s, seat, e);
        const want = boardHand(safeHand(gs.hand ?? []), seat === s.dealerSeat ? gs.myDrawnTileId ?? null : null);
        if (ids(end.slots.map((x) => x.tile)) !== ids(want) || end.slots.some((x) => x.hidden || x.back || x.flip !== 0) || op.origin + op.total !== C + pace) badEnd++;
      }
      // 動畫結束後才讀：不播，直接顯示整理好的手牌（和伺服器一樣）
      for (const e of [pace, pace + 1, pace + 5000]) {
        after++;
        const op = resumeAt(s, seat, e);
        const gs = readState(s, seat, e);
        if (op || ids(safeHand(gs.hand ?? [])) !== ids(safeHand(s.players[seat].hand.filter((t) => t.suit !== "f")))) badAfter++;
      }
    }
  }
  ok(bad1 === 0 && n1 === n, `①-1 開局後第 1 秒重新讀 state：${n} 家都接上、落在伺服器時間表的那一段（${[...phases1].join("、")}）`);
  ok(bad3 === 0 && n3 === n, `①-2 開局後第 3 秒重新讀 state：${n} 家都接上、落在伺服器時間表的那一段（${[...phases3].join("、")}）`);
  ok(badEnd === 0, `①-3 接上的動畫最後一格：全部翻開、牌＝伺服器手牌（莊家摸牌格在最右邊），而且正好在伺服器期限播完（${n1 + n3} 次）`);
  ok(badAfter === 0, `①-4 動畫結束後（期限那一刻、之後 1ms、之後 5 秒）重新讀：不播、直接顯示手牌＝伺服器手牌（${after} 次）`);
  ok(hidden > 0 && badHiddenEnd === 0, `①-5 別家補兩輪而中途接回看不出來（${hidden} 次）：段落位置照一輪算，但結束時間仍是伺服器期限`);
}

// ---- ②：觀戰者和被看那一家逐格相同
{
  let cases = 0, badLive = 0, badMid = 0, badMidLive = 0, frames = 0, amb = 0, ambTwo = 0;
  for (const s of GAMES) {
    const pace = openingPaceMs(s);
    for (let seat = 0; seat < 4; seat++) {
      cases++;
      const me = livePlayer(s, seat, 200)!;
      // 在場看開局：收到同一則 mj_game_start（同一刻），拉 view 的時間不一定和本人校準同時
      const sp = watchAt(s, seat, 350, C + EVT);
      if (me.trace.flowerRounds[seat].length < 2 && me.trace.flowerRounds.some((r, x) => x !== seat && r.length > 0)) { amb++; if (twoRoundsHidden(me, seat)) ambTwo++; }
      if (!sp || sp.until !== me.until || sp.total !== me.total) badLive++;
      else for (let now = C; now <= C + pace + 100; now += 10) { frames++; if (frameAt(sp, seat, now) !== frameAt(me, seat, now)) { badLive++; break; } }
      // 中途才進來（1.2 秒、2.5 秒）：和本人中途重新整理接回的一樣；別家輪數看得出來時也和本人在場看的一樣
      for (const e of [1200, 2500]) {
        const w = watchAt(s, seat, e, null), p = resumeAt(s, seat, e);
        if (!w || !p) { badMid++; continue; }
        for (let now = C + e; now <= C + pace + 100; now += 10) if (frameAt(w, seat, now) !== frameAt(p, seat, now)) { badMid++; break; }
        if (!twoRoundsHidden(me, seat)) for (let now = C + e; now <= C + pace + 100; now += 10) if (frameAt(w, seat, now) !== frameAt(me, seat, now + EVT)) { badMidLive++; break; }
      }
    }
  }
  ok(badLive === 0, `②-1 在場看開局：觀戰者的動畫和被看那一家本人逐格相同（${cases} 家 × 每 10ms，共比 ${frames} 格；含別家有花看不出輪數 ${amb} 家、其中別家補兩輪 ${ambTwo} 家）`);
  ok(ambTwo > 0, "②-2 前提：上面確實有別家補兩輪、要靠伺服器期限校準的局");
  ok(badMid === 0, "②-3 動畫中途才進來觀戰（第 1.2、2.5 秒）：和本人同一刻重新整理接回的畫面逐格相同");
  ok(badMidLive === 0, "②-4 中途才進來：別家輪數看得出來的局，和本人在場看的畫面逐格相同（只差公開事件的延遲）");
}

// ---- ③：沒帶原始發牌（已有人打牌）、期限已過、不在打牌中：不播
{
  const s = realGame(1, true);
  const st0 = readState(s, 1, 500);
  ok(!!st0.myDeal && !!resumeAt(s, 1, 500) && !!watchAt(s, 1, 500, null), "③-1 前提：剛開局（還沒人打牌）有 myDeal、會接上");
  const d = s.players[1].hand.find((t) => t.suit !== "f")!;
  s.players[1].discards.push(d);
  s.players[1].hand = s.players[1].hand.filter((t) => t.id !== d.id);
  const st1 = readState(s, 2, 500), v1 = readView(s, 2, 500);
  ok(!("myDeal" in st1) && !("myDeal" in v1.gameState) && resumeAt(s, 2, 500) === null && watchAt(s, 2, 500, C) === null,
    "③-2 莊家打出第一張之後：state、spectate/view 都沒有 myDeal → 牌桌、觀戰都不播（就算期限還沒到）");
  const s2 = realGame(0, false), pace2 = openingPaceMs(s2);
  ok(resumeAt(s2, 3, pace2) === null && watchAt(s2, 3, pace2 + 10, null) === null && watchAt(s2, 3, pace2 + 10, C + EVT) === null, "③-3 期限已過（有 myDeal）：不播");
  const fin = { ...readView(s2, 0, 500), gameState: { ...readView(s2, 0, 500).gameState, status: "finished" } } as SpectateViewResponse;
  ok(watchOpeningOf(fin.gameState, toSpectateView(fin, null), null, null, -1, C + 500) === null, "③-4 不在打牌中（開局花胡等已結算）：不播、照舊顯示結算");
  const bad = readState(s2, 0, 500);
  ok(openingFromState({ key: 1, deal: { order: [] }, hand: bad.hand ?? [], drawnTileId: null, flowers: [[], [], [], []], mySeat: 0, dealerSeat: 0, ruleOn: false, leftMs: 3000, at: 0 }) === null &&
    openingFromState({ key: 1, deal: undefined, hand: bad.hand ?? [], drawnTileId: null, flowers: [[], [], [], []], mySeat: 0, dealerSeat: 0, ruleOn: false, leftMs: 3000, at: 0 }) === null,
    "③-5 原始發牌缺漏或格式不對：不播");
  // 觀戰頁：正在播的那一份期限前不重算（不會重播），過了期限才換
  const s3 = realGame(2, true), live = watchAt(s3, 2, 300, C + EVT)!;
  const r3 = readView(s3, 2, 1500);
  ok(watchOpeningOf(r3.gameState, toSpectateView(r3, null), live, null, -9, C + 1500) === live, "③-6 觀戰頁正在播：再拉到 view 也沿用同一份，不會從頭重播");
}

// ---- ④：接回後莊家仍擋到伺服器期限
{
  let n = 0, bad = 0;
  for (const s of GAMES.slice(0, 80)) {
    const pace = openingPaceMs(s), seat = s.dealerSeat;
    for (const e of [200, 1000, 3000, pace - 300]) {
      const op = resumeAt(s, seat, e);
      if (!op) { bad++; continue; }
      n++;
      const hand = safeHand(readState(s, seat, e).hand ?? []);
      const st = { currentTurn: seat, mySeat: seat, hasDrawn: true, myHand: hand, status: "playing" as const, pendingAddKong: null, pendingFlowerRob: null, slowDraw: null, flowerAnimating: false };
      const gate = (now: number) => canDiscardNow(st) && !openingActive(op, now);
      const deadline = C + pace;
      if (!canDiscardNow(st) || gate(C + e) || gate(deadline - 1) || !gate(deadline) || op.until !== deadline) bad++;
    }
  }
  ok(bad === 0, `④-1 莊家重新整理接回（第 0.2、1、3 秒、期限前 0.3 秒，${n} 次）：接回當下、期限前 1 毫秒都不能打，期限那一刻起可以打`);
  // 網路慢：回應晚到（at 比伺服器時間晚）→ 期限照收到的時間算，只會更晚、不會提早
  const s = GAMES[0], pace = openingPaceMs(s), gs = readState(s, s.dealerSeat, 1000);
  const slow = openingFromState({ key: 1, deal: gs.myDeal, hand: safeHand(gs.hand ?? []), drawnTileId: gs.myDrawnTileId ?? null, flowers: gs.players.map((p) => p.flowers),
    mySeat: s.dealerSeat, dealerSeat: s.dealerSeat, dice: gs.dice, ruleOn: !!gs.roomSettings?.diceRule, leftMs: (gs.paceUntil ?? 0) - gs.serverNow, at: C + 1000 + 250 })!;
  ok(slow.until === C + pace + 250 && openingActive(slow, C + pace), "④-2 回應晚 250ms 到：擋的時間跟著晚，不會早於伺服器期限");
  // 觀戰者看莊家：在場看開局（有起點、校準過）也不會早於期限
  let badW = 0;
  for (const g of GAMES.slice(0, 80)) { const w = watchAt(g, g.dealerSeat, 300, C + EVT); if (!w || w.until < C + openingPaceMs(g)) badW++; }
  ok(badW === 0, "④-3 觀戰在場看開局：動畫結束時間不早於伺服器期限（期限一到才拉下一份狀態）");
}

// ---- ⑤：接法（原始碼）
{
  const hook = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
  const ro = hook.slice(hook.indexOf("const resumeOpening = useCallback"), hook.indexOf("const startOppFlip"));
  ok(/openingFromState\(/.test(ro) && /op\.origin \+ op\.total <= performance\.now\(\)/.test(ro) && /applyOpening\(op\)/.test(ro) && /opening: op/.test(ro),
    "⑤-1 牌桌接回：用 openingFromState、已播完就不播、接上就照開局一樣擋打牌（applyOpening）並放進 state.opening");
  ok(/const resumed = left > 0 && resumeOpening\(/.test(hook) && /if \(left > 0 && !resumed\) showPace/.test(hook),
    "⑤-2 讀 state（重新整理、斷線回來、切回前景）時有 paceUntil 就先試著接回開局動畫，接上就不顯示「等待中…」");
  ok(/if \(openingActive\(stateRef\.current\.opening, performance\.now\(\)\)\) return;/.test(hook.slice(hook.indexOf("const startOpening = useCallback"), hook.indexOf("const resumeOpening"))),
    "⑤-3 已經接回在播：之後補到的開局事件不從頭重播");
  const w = readFileSync(new URL("../app/mahjong/watch/page.tsx", import.meta.url), "utf8");
  ok(/const op = watchOpeningOf\(r\.data\.gameState, v, openingRef\.current, gameStartAtRef\.current/.test(w) && /holdRef\.current = \{ on: true, until: Date\.now\(\) \+ ms \}/.test(w) && /soonAfter\(ms \+ 50\)/.test(w),
    "⑤-4 觀戰頁 pull()：拿到 view 就算開局動畫，播的期間不拉新資料、期限一到補拉");
  ok(/msg\.event === "mj_game_start"\) \{ gameStartAtRef\.current = performance\.now\(\)/.test(w), "⑤-5 觀戰頁記下 mj_game_start 收到的時間當起點（和本人一樣）");
  ok(/<MjOpeningStage opening=\{v!\.status === "playing" \? opening : null\} mySeat=\{v!\.mySeat\}/.test(w) && /clearOpening\(\); gameStartAtRef\.current = null;/.test(w),
    "⑤-6 觀戰牌桌包上 MjOpeningStage（被看那一家的座位）；換視角、離開觀戰時清掉");
}

const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
if (fail) process.exit(1);
