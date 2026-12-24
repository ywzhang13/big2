// 開局動畫接真牌局（決策 334／350，玩家本人視角）：
//   A  收到開局私人事件（mj_deal_hand.deal）後依序進入擲骰、抓牌、補花、理牌，播完手牌＝伺服器給的手牌（用真的 dealTiles 發牌，四家都驗）
//   B  動畫播完前（paceUntil 之前）莊家打牌被前端擋住、播完可以打
//   C  伺服器沒帶原始發牌（或格式不對）：不播動畫、照舊能玩
//   D  動畫長度＝伺服器 paceUntil 的等待時間；骰型和伺服器判斷一樣；開局花胡也播、結算排在動畫後面
// 執行：node --import ./tests/support/register.mjs tests/_mj-opening-real.ts
import { readFileSync } from "node:fs";
import { dealTiles, diceRuleBonus, initGame } from "../lib/mahjong/gameLogic";
import { openingDealOf, openingPaceMs } from "../lib/mahjong/opening";
import type { MahjongGameState } from "../lib/mahjong/gameState";
import { buildTiles, shuffle, type Tile } from "../lib/mahjong/tiles";
import { safeHand } from "../lib/mahjong/handOrder";
import { canDiscardNow } from "../lib/realtime/stateSync";
import { diceMs, type DiceKind } from "../lib/mahjong/openingTimeline";
import { traceDeal } from "../components/mahjong/opening/dealTrace";
import { dealFrame, timelineOf } from "../components/mahjong/opening/dealFrame";
import { OpeningSession, calibrateOpening, isDealRecord, openingActive, openingDiceKind, openingPlaying, traceFromDeal, type MjOpening } from "../components/mahjong/opening/realDeal";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const ids = (ts: Tile[]) => ts.map((t) => t.id).join(",");
const NAMES = ["東家", "南家", "西家", "北家"];

/** 真的發一局（同一串亂數給 dealTiles 和預覽的 traceDeal，兩邊同一副牌） */
function realDeal(dealer: number, rule: boolean) {
  const real = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  const c = globalThis.crypto as { getRandomValues: (a: Uint32Array) => Uint32Array };
  const seq: number[] = [];
  for (let i = 0; i < 400; i++) seq.push(real(new Uint32Array(1))[0]);
  let k = 0;
  c.getRandomValues = (a: Uint32Array) => { a[0] = seq[k++]; return a; };
  const mk = () => { const s = initGame(NAMES.map((name, i) => ({ id: `p${i}`, name }))); s.dealerSeat = dealer; s.roomSettings = { ...s.roomSettings!, diceRule: rule }; return s; };
  const wall = shuffle(buildTiles());
  k = 0;
  const out = dealTiles(mk());
  c.getRandomValues = real;
  return { out, preview: traceDeal(mk(), wall) };
}

/** 照伺服器 startGame 送的事件、useMahjong 的處理湊出這一家的開局動畫（at＝收到事件的時間） */
function openingFor(s: MahjongGameState, seat: number, at = 1000): { op: MjOpening | null; hand: Tile[]; drawn: number | null } {
  const raw = s.players[seat].hand.filter((t) => t.suit !== "f"); // mj_deal_hand.hand
  const drawn = raw.length % 3 === 2 ? raw[raw.length - 1].id : null; // useMahjong：莊家最後一張＝摸牌格
  const hand = safeHand(raw);
  const deal = openingDealOf(s, seat);
  const ses = new OpeningSession();
  ses.onGameStart({ dealerSeat: s.dealerSeat, mySeat: seat, dice: s.dice, ruleOn: !!s.roomSettings?.diceRule, flowers: s.players.map((p) => p.flowers), at });
  const op = isDealRecord(deal) ? ses.onDeal({ deal, hand, drawnTileId: drawn, flowers: s.players[seat].flowers, at: at + 30 }) : null;
  return { op, hand, drawn };
}

/** 牌桌畫面的順序（MjOpeningStage 的 data-mj-opening）：擲骰 → dealFrame 的段落 */
const phaseAt = (op: MjOpening, seat: number, t: number) => (t < diceMs(op.kind) ? "dice" : dealFrame(op.trace, seat, t - diceMs(op.kind)).phase);

// ---- A：四段順序、播完手牌＝伺服器手牌
{
  let n = 0, badOrder = 0, badEnd = 0, badPreview = 0, none = 0, flowers = 0, noFlower = 0, two = 0;
  for (let g = 0; g < 120; g++) {
    const { out, preview } = realDeal(g % 4, g % 2 === 0);
    for (let seat = 0; seat < 4; seat++) {
      const { op, hand, drawn } = openingFor(out, seat);
      n++;
      if (!op) { none++; continue; }
      // 1) 段落順序：擲骰 → 抓牌 → 補花（有人有花才有）→ 理牌（蓋、停、開）→ 播完；每 10ms 取一格
      const seen: string[] = [];
      for (let t = 0; t <= op.total + 10; t += 10) { const p = phaseAt(op, seat, t); if (seen[seen.length - 1] !== p) seen.push(p); }
      const anyFlower = out.players.some((p) => p.flowers.length > 0);
      const want = ["dice", "deal", ...(anyFlower ? ["flower"] : []), "cover", "hold", "open", "done"];
      if (seen.join(">") !== want.join(">")) badOrder++;
      if (anyFlower) flowers++; else noFlower++;
      if (op.trace.flowerRounds[seat].length >= 2) two++;
      // 2) 播完那一格：每一格都翻開、沒藏，牌＝伺服器手牌（莊家摸牌格那張在最右邊，和牌桌一樣）
      const end = dealFrame(op.trace, seat, op.total - diceMs(op.kind));
      const board = drawn == null ? hand : [...hand.filter((t) => t.id !== drawn), hand.find((t) => t.id === drawn)!];
      if (ids(end.slots.map((x) => x.tile)) !== ids(board) || end.slots.some((x) => x.hidden || x.back || x.flip !== 0)) badEnd++;
      // 3) 和預覽站（traceDeal 自己重演發牌）逐格一樣：抓到哪幾張、補花哪一格換成哪張、飛出去的花、翻牌（同一個時間表時）
      if (timelineOf(op.trace).end === timelineOf(preview).end) {
        const tl = timelineOf(op.trace).end;
        for (let t = 0; t <= tl; t += 50) {
          const a = dealFrame(op.trace, seat, t), b = dealFrame(preview, seat, t);
          const key = (f: typeof a) => JSON.stringify([f.phase, f.shown, f.wall, f.slots.map((x) => [x.tile.id, x.hidden, x.back, x.flip, x.lift, x.glow, x.mark]), f.flowerFly.map((x) => [x.slot, x.tile.id, x.p]), f.plateFlowers[seat].map((x) => x.id)]);
          if (key(a) !== key(b)) { badPreview++; break; }
        }
      }
    }
  }
  ok(none === 0, `A1 ${n} 家（120 局×4 家、莊家輪流、骰規開關各半）收到 deal 都開始播（沒播 ${none}）`);
  ok(badOrder === 0, `A2 依序進入 擲骰→抓牌→補花→理牌（蓋、停、開）→播完；沒人有花就跳過補花（順序不對 ${badOrder}；有花 ${flowers}、沒花 ${noFlower}）`);
  ok(badEnd === 0, `A3 播完那一格手牌＝伺服器給的手牌（莊家摸牌格在最右邊），全部翻開（不一樣 ${badEnd}）`);
  ok(badPreview === 0, `A4 和預覽站 traceDeal 逐格一樣：抓牌、補花換哪張、花飛出去、補進來接最右邊、理牌翻牌（不一樣 ${badPreview}）`);
  ok(two > 0, `A5 抽樣裡有自己補兩輪以上的局 ${two} 家，也照樣播完`);
}

// ---- A6：補花進來的牌接在手牌最右邊（決策 344），照伺服器 drawn 的順序
{
  let checked = 0, bad = 0;
  for (let g = 0; g < 200 && checked < 50; g++) {
    const { out } = realDeal(g % 4, false);
    for (let seat = 0; seat < 4; seat++) {
      const deal = openingDealOf(out, seat)!;
      if (deal.flowerRounds.length !== 1) continue;
      const { op } = openingFor(out, seat);
      const tl = timelineOf(op!.trace);
      const f = dealFrame(op!.trace, seat, tl.flowerEnd); // 補花剛結束、理牌前
      const n = deal.flowerRounds[0].drawn.length;
      const tail = f.slots.slice(f.slots.length - n).map((x) => x.tile.id);
      checked++;
      if (tail.join(",") !== deal.flowerRounds[0].drawn.map((t) => t.id).join(",")) bad++;
    }
  }
  ok(checked > 0 && bad === 0, `A6 補花結束、理牌前：補進來的牌照伺服器 drawn 的順序接在最右邊（驗 ${checked} 家、不對 ${bad}）`);
}

// ---- B：播完前莊家打牌被擋、播完可以打
{
  const { out } = realDeal(0, true);
  const { op, hand } = openingFor(out, 0, 1000);
  const st = { currentTurn: 0, mySeat: 0, hasDrawn: true, myHand: hand, status: "playing" as const, pendingAddKong: null, pendingFlowerRob: null, slowDraw: null, flowerAnimating: false };
  const end = op!.until;
  const gate = (now: number) => canDiscardNow(st) && !openingActive(op, now);
  ok(canDiscardNow(st), "B1 前提：莊家開局 17 張、輪到他，原本就能打");
  ok(end >= op!.origin + op!.total && !gate(op!.origin) && !gate(op!.origin + diceMs(op!.kind)) && !gate(end - 1), `B2 動畫中（第 0 毫秒、抓牌開始、能打前 1 毫秒）都擋住（總長 ${op!.total}ms）`);
  ok(gate(end) && gate(end + 5000), "B3 動畫播完、期限到那一刻起就能打");
  ok(!openingActive(null, 0) && !openingActive(undefined, 0), "B4 沒有開局動畫＝不擋");
  const src = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
  ok(/const needsDiscard = canDiscardNow\(state\) && !openingActive\(state\.opening, performance\.now\(\)\)( && [^;]+)?;/.test(src), "B5 牌桌的 needsDiscard 有加上開局動畫的擋");
  const disc = src.slice(src.indexOf("const discardTile = useCallback"), src.indexOf("const discardTile = useCallback") + 400);
  ok(/if \(openingActive\(stateRef\.current\.opening, performance\.now\(\)\)\) return;/.test(disc), "B6 discardTile 本身也擋（不只靠按鈕）");
  ok(/setTimeout\(\(\) => setState\(\(prev\) => \(prev\.opening\?\.key === op\.key \? \{ \.\.\.prev, opening: null \}/.test(src), "B7 播完會清掉 opening（畫面重畫、莊家直接能打，沒有額外的「開打」）");
}

// ---- C：沒帶原始發牌不播、照舊能玩
{
  const { out } = realDeal(1, false);
  const ses = new OpeningSession();
  const started = ses.onGameStart({ dealerSeat: 1, mySeat: 1, dice: out.dice, ruleOn: false, flowers: out.players.map((p) => p.flowers), at: 0 });
  ok(started === null && !isDealRecord(undefined) && !isDealRecord(null) && !isDealRecord({ order: [] }), "C1 舊伺服器（mj_deal_hand 沒有 deal）：只有開局事件不會開始播");
  const deal = openingDealOf(out, 1)!;
  const raw = out.players[1].hand;
  const base = { hand: safeHand(raw), drawnTileId: raw[raw.length - 1].id, flowers: out.players[1].flowers, mySeat: 1, dealerSeat: 1, publicFlowers: out.players.map((p) => p.flowers) };
  ok(traceFromDeal({ ...base, deal }) !== null, "C2 對照：格式正確的 deal 會播");
  ok(traceFromDeal({ ...base, deal: { ...deal, order: deal.order.slice(1) } }) === null, "C3 張數不對：不播");
  ok(traceFromDeal({ ...base, deal, hand: base.hand.slice(1).concat(out.wall[0]) }) === null, "C4 補完花和伺服器手牌對不上：不播");
  const src = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
  const dealBlock = src.slice(src.indexOf('onHeld(ch, "mj_deal_hand"'), src.indexOf('onHeld(ch, "mj_draw_tile"'));
  ok(/if \(isDealRecord\(deal\)\) \{/.test(dealBlock) && /myHand: safeHand\(hand\)/.test(dealBlock), "C5 mj_deal_hand：手牌照舊套用，有 deal 才開始播");
  const gsBlock = src.slice(src.indexOf('onHeld(channel, "mj_game_start"'), src.indexOf("bindPrivateEvents(channel"));
  ok(/if \(op\) startOpening\(op\);\s*else for \(const p of opening\) playFlowerFx/.test(gsBlock), "C6 沒播動畫時開局補花膠囊照舊");
  const stage = readFileSync(new URL("../components/mahjong/opening/MjOpeningStage.tsx", import.meta.url), "utf8");
  ok(/const op = opening && mySeat >= 0 && ended !== opening\.key \? opening : null;/.test(stage) && /<Board stage=\{stage\} board=\{board\} \/>/.test(stage), "C7 牌桌元件：沒在播就是原本的牌桌（同一個位置，不重新掛載）");
}

// ---- D：時間、骰型、花胡
{
  // 骰型：216 種骰子和伺服器 diceRuleBonus 一樣；骰規沒開一律 none
  const map: Record<string, DiceKind> = { straight: "straight", all_red: "red", triple: "triple", red_triple: "redtriple" };
  let bad = 0;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) {
    const srv = diceRuleBonus([a, b, c]);
    if (openingDiceKind([a, b, c], true) !== (srv ? map[srv.kind] : "none") || openingDiceKind([a, b, c], false) !== "none") bad++;
  }
  ok(bad === 0, `D1 216 種骰子的骰型和伺服器一樣；骰規沒開＝none、不播骰型演出（不一樣 ${bad}）`);
  // 長度：用伺服器期限校準後（開局另外讀一次 state 的 paceUntil）＝伺服器開局等待；校準前 until 保守，一定不早於伺服器期限
  let same = 0, other = 0, safe = 0;
  for (let g = 0; g < 400; g++) {
    const { out } = realDeal(g % 4, g % 3 !== 0);
    const pace = openingPaceMs(out);
    for (let seat = 0; seat < 4; seat++) {
      const { op } = openingFor(out, seat, 1000); // 伺服器開局＝1000（事件延遲 0、30ms）
      if (op!.until >= 1000 + pace) safe++;
      const cal = calibrateOpening(op!, pace - 300, 1000 + 300); // 開局後 300ms 讀到 state
      if (cal.total === pace && cal.until === 1000 + pace) same++; else other++;
    }
  }
  ok(other === 0 && safe === 1600, `D2 校準後動畫長度＝伺服器開局等待（一樣 ${same} 家、不一樣 ${other}）；校準前擋的時間都不早於伺服器期限（${safe}/1600）`);
  // 開局花胡（八仙過海）：伺服器照樣帶 deal（flow-mj-opening-deal 驗過）；這裡用真的一局改成莊家起手 8 張花，前端照樣播
  {
    const { out } = realDeal(0, false);
    const real = openingDealOf(out, 0)!;
    const pool = buildTiles();
    const fl = pool.filter((t) => t.suit === "f"); // 8 張花
    const used = new Set(real.order.map((t) => t.id));
    const nonF = pool.filter((t) => t.suit !== "f" && !used.has(t.id));
    const order = [...fl, ...real.order.filter((t) => t.suit !== "f").slice(0, 9)];
    const drawn = nonF.slice(0, 8);
    const hand = [...order.filter((t) => t.suit !== "f"), ...drawn];
    const ses = new OpeningSession();
    ses.onGameStart({ dealerSeat: 0, mySeat: 0, dice: out.dice, ruleOn: false, flowers: [fl, [], [], []], at: 0 });
    const op = ses.onDeal({ deal: { order, flowerRounds: [{ flowers: fl, drawn }] }, hand: safeHand(hand), drawnTileId: hand[hand.length - 1].id, flowers: fl, at: 0 });
    const end = op ? dealFrame(op.trace, 0, op.total - diceMs(op.kind)) : null;
    ok(!!op && op.trace.flowers[0].length === 8 && !!end && end.phase === "done" && end.plateFlowers[0].length === 8, "D3 開局就八仙過海（莊家起手 8 張花）：照樣播，播完名牌旁 8 張花");
  }
  const src = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
  const so = src.slice(src.indexOf("const applyOpening = useCallback"), src.indexOf("const startOpening = useCallback"));
  ok(/holdFor\(Math\.max\(0, left\)\);/.test(so) && /const left = op\.until - performance\.now\(\);/.test(so) && /if \(h\.on && !SLOW_DRAW_PASS\.has\(event\)\) h\.queue\.push/.test(src) && !/"mj_game_over"/.test(src.match(/const SLOW_DRAW_PASS = new Set\(\[[^\]]*\]\)/)?.[0] ?? "x"),
    "D4 動畫期間收到的 mj_game_over（開局花胡）、七搶一先排隊，播完才進結算");
  ok(/openingSessionRef\.current\.reset\(\);/.test(src.slice(src.indexOf('onHeld(channel, "mj_game_over"'), src.indexOf('onHeld(channel, "mj_game_over"') + 400)), "D5 一局結束就清掉配對，上一局的事件不會配到下一局");
  const real = readFileSync(new URL("../components/mahjong/opening/realDeal.ts", import.meta.url), "utf8");
  const page = readFileSync(new URL("../app/mahjong/page.tsx", import.meta.url), "utf8");
  ok(!/lib\/mahjong\/opening"|gameLogic"/.test(real + readFileSync(new URL("../components/mahjong/opening/MjOpeningStage.tsx", import.meta.url), "utf8")) && !/lib\/mahjong\/opening"/.test(page + src),
    "D6 前端沒有 import lib/mahjong/opening.ts、gameLogic");
  // 決策 359：豹子類只剩一版（爆光、金粉、×2），沒有素材版參數；圓角骰子（WebGL）要畫伺服器的點數，不是預覽的示範點數
  const stage = readFileSync(new URL("../components/mahjong/opening/MjOpeningStage.tsx", import.meta.url), "utf8"), roll = readFileSync(new URL("../components/mahjong/opening/MjDiceRoll.tsx", import.meta.url), "utf8");
  ok(/<MjDiceRoll key=\{op\.key\}[^>]*values=\{op\.values\}[^>]*reduced=\{reduced\} \/>/.test(stage) && !/\bart\b[^>]*\/>/.test(stage.slice(stage.indexOf("<MjDiceRoll"))) && !/art\??:/.test(roll)
    && /diceArtSrcs\("triple"\), \.\.\.diceArtSrcs\("redtriple"\)/.test(stage) && /const vals = values \?\? DICE_VALUES\[kind\]; \/\/ 真牌局畫伺服器的點數\s*const pairs/.test(roll),
    "D7 真牌局：擲骰帶伺服器點數、不帶素材版參數；圓角骰子畫伺服器點數；骰規開先載豹子類的圖（爆光、金粉、×2）");
  ok(/<MjOpeningStage opening=\{state\.status === "playing" \? state\.opening \?\? null : null\}/.test(page), "D8 牌桌頁（手機、電腦固定比例同一個牌桌）掛上開局動畫");
}

// ---- E：審伯固定案例——莊家零輪別家兩輪、自己兩輪、全桌零輪；公開／私人事件兩種先後；期限前 1 毫秒不能打、兩個條件都滿足才能打
{
  type Pick = (out: MahjongGameState) => boolean;
  const rounds = (out: MahjongGameState, s: number) => out.deal![s].flowerRounds.length;
  const cases: [string, Pick][] = [
    ["莊家零輪、別家兩輪", (o) => rounds(o, o.dealerSeat) === 0 && [0, 1, 2, 3].some((s) => s !== o.dealerSeat && rounds(o, s) >= 2)],
    ["莊家自己兩輪", (o) => rounds(o, o.dealerSeat) >= 2],
    ["全桌零輪", (o) => [0, 1, 2, 3].every((s) => rounds(o, s) === 0)],
  ];
  for (const [name, pick] of cases) {
    let out: MahjongGameState | null = null;
    for (let g = 0; g < 30000 && !out; g++) { const r = realDeal(g % 4, g % 2 === 0).out; if (pick(r)) out = r; }
    if (!out) { ok(false, `E ${name}：抽不到這種局`); continue; }
    const seat = out.dealerSeat, pace = openingPaceMs(out);
    const raw = out.players[seat].hand.filter((t) => t.suit !== "f");
    const hand = safeHand(raw), drawn = raw[raw.length - 1].id;
    const st = { currentTurn: seat, mySeat: seat, hasDrawn: true, myHand: hand, status: "playing" as const, pendingAddKong: null, pendingFlowerRob: null, slowDraw: null, flowerAnimating: false };
    for (const order of ["公開先到", "私人先到"] as const) {
      // 伺服器開局 S＝5000；公開事件 60ms、私人事件 140ms 後到（私人先到時對調）；開局後 250ms 伺服器回 state、再 80ms 到
      const S = 5000, gsAt = S + (order === "公開先到" ? 60 : 140), dlAt = S + (order === "公開先到" ? 140 : 60);
      const ses = new OpeningSession();
      const gsInfo = { dealerSeat: seat, mySeat: seat, dice: out.dice, ruleOn: !!out.roomSettings?.diceRule, flowers: out.players.map((p) => p.flowers), at: gsAt };
      const dlInfo = { deal: openingDealOf(out, seat)!, hand, drawnTileId: drawn, flowers: out.players[seat].flowers, at: dlAt };
      const op = order === "公開先到" ? (ses.onGameStart(gsInfo), ses.onDeal(dlInfo)) : (ses.onDeal(dlInfo), ses.onGameStart(gsInfo));
      if (!op) { ok(false, `E ${name}／${order}：沒開始播`); continue; }
      const can = (o: MjOpening, now: number) => canDiscardNow(st) && !openingActive(o, now);
      const paceUntil = S + pace; // 伺服器期限（換成本機時間）
      // 讀不到 state（沒校準）：伺服器期限前 1 毫秒一定擋住
      const raw0 = !can(op, paceUntil - 1) && !can(op, op.origin + op.total - 1);
      // 校準後：期限前 1 毫秒擋住、動畫播完前 1 毫秒擋住、兩個都滿足（until）才能打；動畫長度＝伺服器等待
      const cal = calibrateOpening(op, pace - 250, S + 250 + 80);
      const both = Math.max(cal.origin + cal.total, paceUntil + 80);
      const okCal = !can(cal, paceUntil - 1) && !can(cal, cal.origin + cal.total - 1) && !can(cal, both - 1) && can(cal, both) && cal.until === both && cal.total === pace;
      ok(raw0 && okCal, `E ${name}／${order}：沒校準時期限前 1ms 擋住；校準後動畫 ${cal.total}ms＝伺服器 ${pace}ms，期限前 1ms、動畫完前 1ms 都擋，兩者都到（${both - S}ms）才能打`);
    }
  }
  // 伺服器期限比動畫晚（例如延遲大）：動畫照時間播完回一般牌桌，但打牌照樣擋到期限
  const { out } = realDeal(0, false);
  const { op } = openingFor(out, 0, 1000);
  const late = calibrateOpening(op!, openingPaceMs(out) + 1500 - 300, 1000 + 300);
  ok(!openingPlaying(late, late.origin + late.total) && openingActive(late, late.origin + late.total) && !openingActive(late, late.until), "E4 期限比動畫晚：動畫播完就停（回一般牌桌），打牌擋到期限才放");
  const src = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
  const so = src.slice(src.indexOf("const startOpening = useCallback"), src.indexOf("}, [clearFlowerFx, applyOpening]);"));
  ok(/api<[^>]*>\("GET", `\/api\/mahjong\/state\?roomId=\$\{rid\}&playerId=\$\{pid\}`\)/.test(so) && /calibrateOpening\(cur, g\.paceUntil - g\.serverNow, performance\.now\(\)\)/.test(so) && /applyOpening\(next\)/.test(so),
    "E5 開局另外讀一次 state，用 paceUntil − serverNow 校準，重設擋的時間和事件排隊");
}

const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(results.join("\n"));
console.log(fail ? `\n❌ ${fail} 項不過（共 ${results.length} 項）` : `\n✅ 全部 ${results.length} 項通過`);
if (fail) process.exit(1);
