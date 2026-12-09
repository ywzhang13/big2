// 撿紅點規則引擎（lib/pickred）單元測試。對應規格〈撿紅點-四人制遊戲規則 v3〉第 11 節開發驗證清單＋老闆決策 2026-12-08。
//   R1 牌組：52 張不重複、分數合計 280（各花色 105／105／30／40）
//   R2 配對看點數不看分數（A＝1、合 10；10～K 同點數；花色不限、黑牌互吃）
//   R3 每一個切牌位置：切到的牌是公共牌堆最後一張、只有莊家拿得到、最後由莊家翻開並吃走
//   R4 出牌順序：莊家右側先、莊家最後；每人剛好出 6 張、全局剛好翻 24 張；任何時刻 52 張各在一個地方
//   R5 吃牌：能吃一定吃、多張由玩家選、不強制挑能吃的手牌、規格第 6 節範例 60 分
//   R6 結算：底分 1／5／10／自訂、130 開關與 129／130、多人達標只加倍一次、通殺 249／250、單一零分、雙零分、三零分由通殺覆蓋、
//      雙紅五獨立追加、總和 0、總分不是 280 擋下
//   R7 雙紅五看「同一次配對」
//   R8 重洗條件：強制（海底三同／四同 5、10、J、Q、K，海底雙紅五、雙黑五）、自願（全黑無 A、起手鐵支、莊家四同）
//   R9 重洗流程：多人確認、舊批次請求、沒資格、重複回覆；重洗不算局、不換莊、不結算、切到的牌作廢
//   R10 整場：1～4 輪剛好 4／8／12／16 局、每輪四家各當莊一次、整場總和 0；建房設定驗證（底分 1～100、130 預設關）
//   R11 沒有計時器、沒有代打：等某人時，別人的任何動作都被擋、狀態不會自己往前走
import * as pr from "../lib/pickred";
import { answerRedeal, buildDeck, canPair, choose, createMatch, cut, cutDeck, forcedRedeal, isRedFivePair, parseCard, parseCards, play, points, recordHand, redealReasons, settleHand, startHand, validateSettings, viewFor, type Card, type HandState, type Seat } from "../lib/pickred";
import { layout, playOut, seeded, stackedHand } from "./support/pickred-sim";

const results: string[] = [];
const check = (ok: boolean, msg: string) => results.push(`${ok ? "✅" : "❌"} ${msg}`);
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const ids = (cs: Card[]) => cs.map((c) => c.id);
const SEATS: Seat[] = [0, 1, 2, 3];
/** 某個時刻所有牌的位置（pending 的牌已經離開手牌／牌堆，還沒進海底或得分區） */
const allCards = (s: HandState) => [...s.deck, ...s.hands.flat(), ...s.sea, ...s.pile, ...s.captured.flat(), ...(s.pending ? [s.pending.card] : [])];
const ok52 = (s: HandState) => { const a = ids(allCards(s)); return a.length === 52 && new Set(a).size === 52; };
const must = (r: ReturnType<typeof play>) => { if (!r.ok) throw new Error(`動作被擋：${r.error}`); return r; };

// ---------- R1 牌組 ----------
{
  const d = buildDeck();
  eq([d.length, new Set(ids(d)).size], [52, 52], "R1 52 張、id 都不重複");
  eq(d.reduce((n, c) => n + points(c), 0), 280, "R1 全副分數合計 280");
  eq((["H", "D", "S", "C"] as const).map((s) => d.filter((c) => c.suit === s).reduce((n, c) => n + points(c), 0)), [105, 105, 30, 40], "R1 各花色 105／105／30／40");
  eq(["HA", "DA", "SA", "CA", "H9", "D9", "HT", "HK", "H2", "H8", "S9", "CK", "S2"].map((x) => points(parseCard(x))), [20, 20, 30, 40, 10, 10, 10, 10, 2, 8, 0, 0, 0], "R1 單張分數照第 5 節的表");
}

// ---------- R2 配對 ----------
{
  const R = "A23456789TJQK";
  const expect = (a: string, b: string) => {
    const v = (x: string) => R.indexOf(x) + 1; // A=1…K=13
    const x = v(a), y = v(b);
    return x >= 10 || y >= 10 ? x === y : x + y === 10;
  };
  let bad = 0;
  for (const a of R) for (const b of R) if (canPair(parseCard(`H${a}`), parseCard(`S${b}`)) !== expect(a, b)) bad++;
  eq(bad, 0, "R2 13×13 點數組合都照「A～9 合 10、10～K 同點數」");
  check(canPair(parseCard("H9"), parseCard("CA")) && points(parseCard("H9")) === 10, "R2 配對看點數不看分數：紅 9（計分 10）配 A（點數 1）");
  check(!canPair(parseCard("HT"), parseCard("HK")) && !canPair(parseCard("HT"), parseCard("SA")), "R2 10 不能配 K、也不能配 A（10～K 只能同點數）");
  check(canPair(parseCard("S2"), parseCard("C8")) && canPair(parseCard("S5"), parseCard("C5")), "R2 黑牌互吃（兩張 0 分）也可以");
}

// ---------- R3 每一個切牌位置 ----------
{
  eq(ids(cutDeck(parseCards("SA S2 S3 S4 S5"), 2)), ["S4", "S5", "SA", "S2", "S3"], "R3 規格 3.2 範例：[a,b,c,d,e] 切 c → [d,e,a,b,c]");
  let lastOk = 0, eatenByDealer = 0, onlyDealer = 0, tried = 0;
  for (let index = 0; index < 52; index++) {
    // 同一個位置換種子，直到這次切完沒有被強制重洗（強制重洗會整副重來，就看不到這一刀的結果了）
    for (let seed = 1; seed < 200; seed++) {
      const dealer = (index % 4) as Seat;
      const s0 = newHandFor(dealer, seed);
      const expected = s0.deck[index];
      const r = cut(s0, dealer, { batchId: s0.batchId, index });
      if (!r.ok) break;
      if (r.state.phase === "cut") continue; // 強制重洗
      tried++;
      const s = r.state;
      if (s.cutCard?.id === expected.id && s.pile.at(-1)?.id === expected.id && s.pile.length === 24 && ok52(s)) lastOk++;
      const seen = SEATS.map((p) => JSON.stringify(viewFor(s, p)).includes(`"id":"${expected.id}"`));
      if (seen[dealer] && seen.filter(Boolean).length === 1) onlyDealer++;
      const end = playOut(s, seeded(seed * 7 + index), undefined, 0);
      if (end.phase === "settled" && end.lastCapture?.seat === dealer && end.lastCapture.cardId === expected.id && end.cutRevealed) eatenByDealer++;
      break;
    }
  }
  eq(tried, 52, "R3 52 個切牌位置都有測到");
  eq(lastOk, 52, "R3 每個位置：切到的牌＝公共牌堆最後一張（牌堆 24 張、52 張都在）");
  eq(onlyDealer, 52, "R3 每個位置：切完只有莊家的畫面資料裡有那張牌");
  eq(eatenByDealer, 52, "R3 每個位置：打完最後一張由莊家翻開、合法吃走");
}
function newHandFor(dealer: Seat, seed: number) {
  return pr.newHand({ handNo: 1, dealer, baseScore: 1, double130: false, rng: seeded(seed) });
}

// ---------- R4 出牌順序、張數、52 張守恆 ----------
{
  let orderBad = 0, countBad = 0, zoneBad = 0, games = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const dealer = (seed % 4) as Seat;
    const order: Seat[] = [];
    let flips = 0;
    const end = playOut(newHandFor(dealer, seed), seeded(seed), (l) => {
      if (l.action === "play") order.push(l.seat);
      flips += l.events.filter((e) => e.type === "flip").length;
      if (!ok52(l.state)) zoneBad++;
    }, 0.2);
    games++;
    const want = Array.from({ length: 24 }, (_, k) => ((dealer + 1 + (k % 4)) % 4) as Seat);
    if (JSON.stringify(order) !== JSON.stringify(want)) orderBad++;
    if (flips !== 24 || SEATS.some((p) => order.filter((x) => x === p).length !== 6) || end.phase !== "settled") countBad++;
  }
  eq(orderBad, 0, `R4 ${games} 局出牌順序都是 莊家+1 → +2 → +3 → 莊家，重複 6 圈（第 24 回合是莊家）`);
  eq(countBad, 0, "R4 每人剛好出 6 張、全局剛好翻 24 張，每局都正常結算");
  eq(zoneBad, 0, "R4 每一步 52 張都在、沒有重複（手牌、海底、牌堆、得分區、等待選擇的那張）");
}

// ---------- R5 吃牌 ----------
{
  // 規格第 6 節範例：海底 ♣A ♥3 ♠7 ♦9；打 ♥9 吃 ♣A（50 分），翻 ♦7 吃 ♥3（10 分），本回合 60 分
  const s = layout({ dealer: 0, hands: ["S2 S3", "H9 C2", "C3 C4", "S4 S6"], sea: "CA H3 S7 D9", pile: "D7 C6 C7 C8 C9" });
  const r = must(play(s, 1, { cardId: "H9" }));
  eq([ids(r.state.captured[1]), pr.liveScores(r.state)[1], ids(r.state.sea), r.state.current], [["H9", "CA", "D7", "H3"], 60, ["S7", "D9"], 2], "R5 規格第 6 節範例：吃 ♣A＋♦7 吃 ♥3，合計 60 分，換下一家");

  // 能吃一定吃：沒帶 targetId、只有一張可吃 → 自動吃；不能拒絕
  const s2 = layout({ dealer: 0, hands: ["S2 S3", "H3 HK", "C3 C4", "S4 S6"], sea: "C7 D2", pile: "CK S8 C9" });
  const r2 = must(play(s2, 1, { cardId: "H3", targetId: null }));
  eq(ids(r2.state.captured[1]).slice(0, 2), ["H3", "C7"], "R5 能吃一定吃：打 ♥3、海底有 ♣7 → 直接吃，沒有不吃的選項");
  // 不強制挑能吃的手牌：手上有 ♥3 能吃，照樣可以打 ♥K 放進海底
  const r3 = must(play(s2, 1, { cardId: "HK" }));
  check(r3.state.sea.some((c) => c.id === "HK") || r3.state.captured[1].some((c) => c.id === "HK"), "R5 不強制挑能吃的手牌：打不能吃的 ♥K 也可以");
  eq(play(s2, 1, { cardId: "HK", targetId: "C7" }), { ok: false, error: "bad_target" }, "R5 指定一張不能配的海底牌 → bad_target");
  eq(play(s2, 1, { cardId: "SA" }), { ok: false, error: "no_such_card" }, "R5 打不是自己手上的牌 → no_such_card");
  eq(play(s2, 1, { card: "H3" }), { ok: false, error: "bad_input" }, "R5 格式錯 → bad_input");

  // 多張可吃：沒指定就進 choose，只有輪到的人能選、只能選合法的
  const s3 = layout({ dealer: 0, hands: ["S2 S3", "H3 HK", "C3 C4", "S4 S6"], sea: "C7 D7 S7", pile: "CK S8 C9" });
  const r4 = must(play(s3, 1, { cardId: "H3" }));
  eq([r4.state.phase, r4.state.pending?.source, r4.state.pending?.options], ["choose", "play", ["C7", "D7", "S7"]], "R5 多張可吃又沒指定 → choose，列出三個選項");
  eq(choose(r4.state, 2, { targetId: "D7" }), { ok: false, error: "not_your_turn" }, "R5 別人不能替他選");
  eq(choose(r4.state, 1, { targetId: "D2" }), { ok: false, error: "bad_target" }, "R5 選不在選項裡的 → bad_target");
  const r5 = must(choose(r4.state, 1, { targetId: "D7" }));
  eq([ids(r5.state.captured[1]).slice(0, 2), ids(r5.state.sea).filter((x) => x !== "CK")], [["H3", "D7"], ["C7", "S7"]], "R5 選 ♦7 → 吃 ♦7，另外兩張留在海底");
  const r6 = must(play(s3, 1, { cardId: "H3", targetId: "S7" }));
  eq(ids(r6.state.captured[1]).slice(0, 2), ["H3", "S7"], "R5 多張可吃時也可以直接帶 targetId，一步吃掉");
  // 翻出來的牌多張可吃 → choose（source=flip），選完才換下一家
  const s4 = layout({ dealer: 0, hands: ["S2 S3", "HK HQ", "C3 C4", "S4 S6"], sea: "C7 D7", pile: "H3 S8 C9" });
  const r7 = must(play(s4, 1, { cardId: "HK" }));
  eq([r7.state.phase, r7.state.pending?.source, r7.state.current], ["choose", "flip", 1], "R5 翻出 ♥3、海底兩張 7 → 等出牌的人選（source=flip）");
  const r8 = must(choose(r7.state, 1, { targetId: "C7" }));
  eq([r8.state.phase, r8.state.current, ids(r8.state.captured[1])], ["play", 2, ["H3", "C7"]], "R5 選完翻牌的吃法才換下一家");
  // 海底沒牌：照常出，變成新的海底牌
  const s5 = layout({ dealer: 0, hands: ["S2 S3", "HK HQ", "C3 C4", "S4 S6"], sea: "", pile: "H3 S8 C9" });
  eq(ids(must(play(s5, 1, { cardId: "HK" })).state.sea), ["HK", "H3"], "R5 海底沒牌時照常出牌，出的牌和翻的牌都進海底");
}

// ---------- R6 結算 ----------
{
  const o = (baseScore = 1, double130 = false) => ({ baseScore, double130 });
  const S = (raw: number[], red: Seat | null = null, opt = o()) => settleHand(raw, red, opt);
  eq(S([120, 80, 50, 30], null, o(5)).final, [250, 50, -100, -200], "R6 規格第 7 節範例：120/80/50/30 底分 5 → +250/+50/-100/-200");
  for (const b of [1, 5, 10, 37, 100]) eq(S([120, 80, 50, 30], null, o(b)).final, [50, 10, -20, -40].map((n) => n * b), `R6 底分 ${b}：基本結算 × ${b}`);
  eq(S([150, 60, 40, 30], null, o(1, true)).final, [160, -20, -60, -80], "R6 規格 8.2 範例：150/60/40/30 開加倍 → +160/-20/-60/-80");
  eq(S([150, 60, 40, 30], null, o(1, false)).final, [80, -10, -30, -40], "R6 130 加倍關閉時不加倍");
  eq([S([129, 61, 50, 40], null, o(1, true)).doubled, S([130, 60, 50, 40], null, o(1, true)).doubled], [false, true], "R6 129 不加倍、130 加倍");
  eq(S([140, 130, 5, 5], null, o(1, true)).final, [140, 120, -130, -130], "R6 兩家都過 130 也只加倍一次");
  eq([S([249, 11, 10, 10]).kind, S([249, 11, 10, 10]).final], ["normal", [179, -59, -60, -60]], "R6 249 分不算通殺，走一般結算");
  eq([S([250, 10, 10, 10]).kind, S([250, 10, 10, 10], null, o(1, true)).final], ["tongsha", [210, -70, -70, -70]], "R6 250 分通殺 +210／-70，而且不加倍");
  eq([S([0, 80, 100, 100], null, o(1, true)).kind, S([0, 80, 100, 100], null, o(1, true)).final], ["zero", [210, -70, -70, -70]], "R6 單一零分 +210／-70（不加倍）");
  eq([S([0, 0, 130, 150], null, o(1, true)).kind, S([0, 0, 130, 150], null, o(1, true)).final], ["doubleZero", [70, 70, -70, -70]], "R6 雙零分各 +70、另外兩家各 -70（就算有人過 130 也不加倍）");
  eq([S([0, 0, 0, 280]).kind, S([0, 0, 0, 280]).final], ["tongsha", [-70, -70, -70, 210]], "R6 三家零分由通殺覆蓋");
  eq([S([0, 0, 30, 250]).kind, S([0, 0, 30, 250]).final], ["tongsha", [-70, -70, -70, 210]], "R6 規格第 9 節：0/0/30/250 走通殺，不算雙零分");
  eq(S([0, 80, 100, 100], 2, o(5)).final, [950, -450, -50, -450], "R6 零分＋別家雙紅五：(+210-20, -70-20, -70+60, -70-20) × 5");
  eq(S([250, 10, 10, 10], 0, o(1)).final, [270, -90, -90, -90], "R6 通殺＋同一家雙紅五：主結算＋獨立追加 60／-20");
  eq(S([150, 60, 40, 30], 1, o(1, true)).final, [140, 40, -80, -100], "R6 加倍＋雙紅五：雙紅五的 60／-20 不跟著加倍");
  // 老闆決策 76：拚零分只看自己吃到的牌分是 0，雙紅五追加把結果扣到 0 不算
  const zr = S([90, 70, 60, 60], 1);
  eq([zr.kind, zr.final[0], zr.items.some((it) => it.key === "zero" || it.key === "doubleZero")], ["normal", 0, false], "R6 牌分 90、付雙紅五 20 後結果剛好 0 → 不算拚零分，走一般結算");
  const zt = S([0, 90, 90, 100], 1);
  eq([zt.kind, zt.items[0], zt.final], ["zero", { key: "zero", seat: 0 }, [190, -10, -90, -90]], "R6 牌分真的 0 → 拚零分（再另外付雙紅五 20）");
  eq(S([120, 80, 50, 30], null, o(1)).items, [], "R6 沒觸發任何特殊規則 → items 是空的（結算畫面不列）");
  eq(S([150, 60, 40, 30], 3, o(1, true)).items, [{ key: "double130" }, { key: "redFive", seat: 3 }], "R6 items 只列有觸發的：130 加倍、雙紅五");
  let sumBad = 0;
  const rng = seeded(99);
  for (let k = 0; k < 2000; k++) {
    const cuts = [0, 0, 0].map(() => Math.floor(rng() * 281)).sort((a, b) => a - b);
    const raw = [cuts[0], cuts[1] - cuts[0], cuts[2] - cuts[1], 280 - cuts[2]];
    const r = S(raw, rng() < 0.2 ? (Math.floor(rng() * 4) as Seat) : null, o(1 + Math.floor(rng() * 100), rng() < 0.5));
    if (r.final.reduce((a, b) => a + b, 0) !== 0) sumBad++;
  }
  eq(sumBad, 0, "R6 隨機 2,000 組原始分（含底分 1～100、加倍開關、雙紅五）最終總和都是 0");
  let threw = "";
  try { S([100, 100, 50, 20]); } catch (e) { threw = (e as Error).message; }
  check(threw.includes("280"), "R6 原始分總和不是 280 → 丟錯，不結算");
}

// ---------- R7 雙紅五看同一次配對 ----------
{
  const s = layout({ dealer: 0, hands: ["S2 S3", "H5 HK", "C3 C4", "S4 S6"], sea: "D5 C8", pile: "CK S8 C9" });
  eq(must(play(s, 1, { cardId: "H5" })).state.redFive, 1, "R7 打 ♥5 直接吃 ♦5 → 雙紅五歸出牌的人");
  const s2 = layout({ dealer: 0, hands: ["S2 S3", "HK HQ", "C3 C4", "S4 S6"], sea: "H5 C8", pile: "D5 S8 C9" });
  eq(must(play(s2, 1, { cardId: "HK" })).state.redFive, 1, "R7 翻出 ♦5 吃海底 ♥5 → 也算雙紅五（同一次配對）");
  // 分開拿到兩張紅五不算：♥5 吃 ♠5，之後 ♦5 吃 ♣5
  const s3 = layout({ dealer: 0, hands: ["S2 S3", "H5 D5", "C3 C4", "S4 S6"], sea: "S5 C5", pile: "CK S8 C9 CQ CJ" });
  const a = must(play(s3, 1, { cardId: "H5", targetId: "S5" })).state;
  const a2 = must(play(a, 2, { cardId: "C3" })).state;
  const a3 = must(play(a2, 3, { cardId: "S4" })).state;
  const a4 = must(play(a3, 0, { cardId: "S2" })).state;
  const a5 = must(play(a4, 1, { cardId: "D5" })).state;
  eq([a5.redFive, a5.captured[1].filter((c) => c.rank === 5 && (c.suit === "H" || c.suit === "D")).length], [null, 2], "R7 同一家分兩次拿到 ♥5、♦5 → 不算雙紅五");
  // 老闆決策 75：♥5 出牌吃 ♠5，同一手翻出 ♦5 吃 ♣5 → 四張 5 都在同一家，但紅五沒互吃 → 不算
  const s4 = layout({ dealer: 0, hands: ["S2 S3", "H5 HK", "C3 C4", "S4 S6"], sea: "S5 C5 C8", pile: "D5 S8 C9" });
  const b = must(play(s4, 1, { cardId: "H5", targetId: "S5" })).state;
  eq([b.redFive, b.captured[1].filter((c) => c.rank === 5).length], [null, 4], "R7 ♥5 吃黑 5、翻出 ♦5 另吃黑 5，四張 5 都在同一家 → 不算雙紅五");
  const [h5, d5, s5] = parseCards("H5 D5 S5");
  eq([isRedFivePair(h5, d5), isRedFivePair(d5, h5), isRedFivePair(h5, s5), isRedFivePair(s5, d5)], [true, true, false, false], "R7 isRedFivePair：只有 ♥5、♦5 互吃才是（前端演出也用這個判斷）");
}

// ---------- R8 重洗條件 ----------
{
  const F = (sea: string) => forcedRedeal(parseCards(sea));
  eq(["ST HT DT C2", "SJ HJ DJ CJ", "S5 H5 C5 D2", "SQ HQ DQ C3", "SK HK DK C3"].map(F), ["seaTriple", "seaTriple", "seaTriple", "seaTriple", "seaTriple"], "R8 海底三張或四張同點的 5、10、J、Q、K → 強制重洗");
  eq(["S9 H9 D9 C2", "S2 H2 D2 C3", "SA HA DA C3", "SK HK D2 C3"].map(F), [null, null, null, null], "R8 海底三張 9／2／A、兩張 K → 不強制");
  eq([F("H5 D5 S2 C3"), F("S5 C5 H2 D3"), F("H5 S5 D2 C3")], ["seaRedFives", "seaBlackFives", null], "R8 海底雙紅五、雙黑五強制；一紅一黑不強制");
  const V = (seat: Seat, dealer: Seat, hand: string, cutCard: string, sea: string) => redealReasons(seat, dealer, parseCards(hand), parseCard(cutCard), parseCards(sea));
  eq(V(1, 0, "S2 S3 C4 C5 S9 CK", "H2", "H3 H4 H6 H7"), ["allBlank"], "R8 六張都是黑色非 A（全 0 分）→ 可以自願重洗");
  eq([V(1, 0, "SA S3 C4 C5 S9 CK", "H2", "H3 H4 H6 H7"), V(1, 0, "CA S3 C4 C5 S9 CK", "H2", "H3 H4 H6 H7")], [[], []], "R8 含黑桃 A 或梅花 A 不算起手無分");
  eq(V(2, 0, "S7 H7 D7 C7 S2 H3", "H2", "H4 H6 H8 H9"), ["fourKind"], "R8 起手鐵支（手上四張同點）→ 可以自願重洗");
  eq(V(0, 0, "S7 H7 D7 S2 H3 D4", "C7", "H4 H6 H8 H9"), ["dealerFour"], "R8 莊家四同：手上三張＋切到的牌");
  eq(V(0, 0, "S7 H7 S2 H3 D4 C4", "H2", "D7 C7 H6 H8"), ["dealerFour"], "R8 莊家四同：手上兩張＋海底兩張");
  eq(V(1, 0, "S7 H7 D7 S2 H3 D4", "C7", "H4 H6 H8 H9"), [], "R8 不是莊家：手上三張＋切到的牌不算");
  eq(V(0, 0, "S7 H7 D7 C7 S2 C3", "H2", "H4 H6 H8 H9"), ["fourKind", "dealerFour"], "R8 莊家手上鐵支：起手鐵支、莊家四同兩個原因都列");
}

// ---------- R9 重洗流程 ----------
{
  const plain = (s: HandState) => SEATS.every((p) => !s.redeal?.eligible[p]);
  // 座位 1 全黑、座位 3 鐵支，其他人沒資格
  const s0 = stackedHand({
    dealer: 0, hands: { 1: "S2 S3 C4 C5 S9 CK", 3: "S8 H8 D8 C8 H2 D3" },
    ok: (s) => s.phase === "redeal" && JSON.stringify(s.redeal!.eligible) === JSON.stringify({ 1: ["allBlank"], 3: ["fourKind"] }),
  });
  const c = cut(s0, 0, { batchId: s0.batchId, index: 51 });
  if (!c.ok) throw new Error("R9 切牌失敗");
  const s = c.state;
  eq([s.phase, s.started, c.events.filter((e) => e.type === "redeal_offer").map((e) => e.to)], ["redeal", false, [1, 3]], "R9 兩個人有資格：進 redeal，只有座位 1、3 收到重洗選項");
  eq([viewFor(s, 0).redeal, viewFor(s, 2).redeal, viewFor(s, 1).redeal], [{ mine: null, answered: false }, { mine: null, answered: false }, { mine: ["allBlank"], answered: false }], "R9 原因只給本人看，沒資格的人只知道在等");
  eq(answerRedeal(s, 2, { batchId: s.batchId, choice: "continue" }), { ok: false, error: "not_eligible" }, "R9 沒資格的人回覆 → not_eligible");
  eq(answerRedeal(s, 1, { batchId: s.batchId - 1, choice: "redeal" }), { ok: false, error: "stale_batch" }, "R9 舊批次的請求 → stale_batch，不會重洗");
  eq(answerRedeal(s, 1, { batchId: s.batchId, choice: "maybe" }), { ok: false, error: "bad_input" }, "R9 choice 不是 redeal／continue → bad_input");
  const a1 = answerRedeal(s, 1, { batchId: s.batchId, choice: "continue" });
  if (!a1.ok) throw new Error("R9");
  eq([a1.state.phase, a1.state.started], ["redeal", false], "R9 一個人繼續、另一個還沒回 → 還在等（斷線也是一直等，不會自動選）");
  eq(answerRedeal(a1.state, 1, { batchId: s.batchId, choice: "redeal" }), { ok: false, error: "already_answered" }, "R9 已經選繼續的人不能再改成重洗");
  eq(play(a1.state, 1, { cardId: a1.state.hands[1][0].id }), { ok: false, error: "wrong_phase" }, "R9 還沒全部確認不能出牌");
  const a2 = answerRedeal(a1.state, 3, { batchId: s.batchId, choice: "continue" });
  if (!a2.ok) throw new Error("R9");
  eq([a2.state.phase, a2.state.started, a2.state.current, a2.events.map((e) => e.type)], ["play", true, 1, ["start"]], "R9 全部繼續 → 開打（started，這時才扣房卡），莊家右側先出");
  eq(answerRedeal(a2.state, 1, { batchId: s.batchId, choice: "redeal" }), { ok: false, error: "wrong_phase" }, "R9 正式開始後不能再要求重洗");
  // 有人選重洗：同一局、同一莊家、批次 +1、回到切牌，舊的牌和確認都作廢
  const rd = answerRedeal(a1.state, 3, { batchId: s.batchId, choice: "redeal" }, seeded(5));
  if (!rd.ok) throw new Error("R9");
  const n = rd.state;
  eq([n.phase, n.handNo, n.dealer, n.batchId, n.redeals, n.result, n.cutCard, n.redeal, n.hands.flat().length, n.deck.length, n.started],
    ["cut", s.handNo, s.dealer, s.batchId + 1, 1, null, null, null, 0, 52, false], "R9 有人選重洗：不算局、不換莊、不結算、切牌和確認都清掉、整副 52 張重洗");
  eq(rd.events, [{ to: "all", type: "redeal", kind: "voluntary", batchId: s.batchId + 1 }], "R9 重洗的公告不說是誰、為什麼");
  eq(cut(n, 0, { batchId: s.batchId, index: 3 }), { ok: false, error: "stale_batch" }, "R9 拿舊批次號碼切牌 → stale_batch");
  eq(answerRedeal(n, 3, { batchId: s.batchId, choice: "redeal" }), { ok: false, error: "wrong_phase" }, "R9 舊批次的重洗請求晚到 → 擋下，不會重複重洗");
  // 強制重洗：海底三張 J
  const f0 = stackedHand({ dealer: 2, hands: {}, sea: "SJ HJ DJ C2", ok: (x) => x.phase === "cut" });
  const f = cut(f0, 2, { batchId: f0.batchId, index: 51 }, seeded(8));
  if (!f.ok) throw new Error("R9");
  eq([f.state.phase, f.state.handNo, f.state.dealer, f.state.batchId, f.state.redeals, f.events.map((e) => e.type)], ["cut", 1, 2, f0.batchId + 1, 1, ["cut_done", "redeal"]], "R9 強制重洗：同一局、同一莊家重新切，沒有發牌事件");
  eq(f.events[1], { to: "all", type: "redeal", kind: "forced", reason: "seaTriple", sea: parseCards("SJ HJ DJ C2"), batchId: f0.batchId + 1 }, "R9 強制重洗公告原因和海底（明牌），不含手牌和切到的牌");
  check(plain(f.state), "R9 強制重洗後沒有殘留的重洗確認");
}

// ---------- R10 整場 ----------
{
  for (const rounds of [1, 2, 3, 4] as const) {
    const first = (rounds % 4) as Seat;
    let m = createMatch({ rounds, baseScore: 5, double130: rounds % 2 === 0 }, first);
    const dealers: Seat[] = [];
    let hands = 0, redeals = 0;
    const rng = seeded(rounds * 1000);
    while (!m.finished) {
      const before = m.handNo;
      const h = playOut(startHand(m, rng), rng, undefined, 0.4);
      redeals += h.redeals;
      eq([h.handNo, h.dealer], [before, m.dealer], `R10 ${rounds} 輪第 ${before} 局：重洗 ${h.redeals} 次，局號和莊家都沒變`);
      dealers.push(h.dealer);
      m = recordHand(m, h);
      hands++;
    }
    eq(hands, rounds * 4, `R10 ${rounds} 輪剛好打 ${rounds * 4} 局`);
    const perRound = Array.from({ length: rounds }, (_, r) => [...dealers.slice(r * 4, r * 4 + 4)].sort().join(""));
    eq([dealers[0], perRound.every((x) => x === "0123"), dealers.every((d, k) => d === (first + k) % 4)], [first, true, true], `R10 ${rounds} 輪：每輪四家各當莊一次，每局莊家往下一家`);
    eq(m.totals.reduce((a, b) => a + b, 0), 0, `R10 ${rounds} 輪整場累計總和 0（這次共重洗 ${redeals} 次）`);
    let threw = false;
    try { startHand(m); } catch { threw = true; }
    check(threw, `R10 ${rounds} 輪打完不會自動再開一局`);
  }
  eq(validateSettings({ rounds: 2, baseScore: 10 }), { ok: true, settings: { rounds: 2, baseScore: 10, double130: false } }, "R10 130 加倍沒給 → 預設關閉（老闆決策 10）");
  eq([1, 100].map((b) => validateSettings({ rounds: 1, baseScore: b, double130: true }).ok), [true, true], "R10 底分 1、100 可以");
  eq([0, 101, 1.5, "5", -1].map((b) => validateSettings({ rounds: 1, baseScore: b }).ok), [false, false, false, false, false], "R10 底分 0、101、1.5、字串、負數都擋（1～100 的正整數）");
  eq([0, 5, "1", null].map((r) => validateSettings({ rounds: r, baseScore: 1 }).ok), [false, false, false, false], "R10 輪數只收 1～4");
  eq(validateSettings({ rounds: 1, baseScore: 1, double130: "on" }).ok, false, "R10 130 加倍只收 true／false");
  let threw = "";
  const m = createMatch({ rounds: 1, baseScore: 1, double130: false }, 0);
  try { recordHand(m, startHand(m, seeded(1))); } catch (e) { threw = (e as Error).message; }
  check(threw.includes("還沒正常結算"), "R10 還沒結算的局（含異常局）不能記進整場");
}

// ---------- R11 沒有計時器、沒有代打 ----------
{
  const s = newHandFor(0, 3);
  eq(cut(s, 1, { batchId: s.batchId, index: 0 }), { ok: false, error: "not_your_turn" }, "R11 切牌階段：只有莊家能切，別人切 → not_your_turn");
  eq(play(s, 1, { cardId: "S2" }), { ok: false, error: "wrong_phase" }, "R11 切牌階段不能出牌");
  eq(cut(s, 0, { batchId: s.batchId, index: 52 }), { ok: false, error: "bad_input" }, "R11 切牌位置超出 0～51 → bad_input");
  const st = playOut(s, seeded(3), undefined, 0); // 打完一局確認可以走到底
  check(st.phase === "settled", "R11 正常操作可以打完");
  const p = layout({ dealer: 0, hands: ["S2 S3", "H3 HK", "C3 C4", "S4 S6"], sea: "C7 D7", pile: "CK S8 C9" });
  eq([0, 2, 3].map((x) => play(p, x as Seat, { cardId: p.hands[x][0].id })), [0, 2, 3].map(() => ({ ok: false, error: "not_your_turn" })), "R11 出牌階段：沒輪到的人出牌都擋");
  const c = must(play(p, 1, { cardId: "H3" })).state;
  eq([0, 2, 3].map((x) => choose(c, x as Seat, { targetId: "C7" })), [0, 2, 3].map(() => ({ ok: false, error: "not_your_turn" })), "R11 選吃牌階段：只有出牌的人能選");
  eq(play(c, 1, { cardId: "HK" }), { ok: false, error: "wrong_phase" }, "R11 還沒選吃哪張，不能先出下一張");
  const exported = Object.keys(pr).filter((k) => /tick|timeout|auto|bot/i.test(k));
  eq(exported, [], "R11 引擎沒有任何計時、代打、自動出牌的函式（逾時、斷線一律等，伺服器第二段也不能代打）");
}

console.log(results.join("\n"));
const fails = results.filter((r) => r.startsWith("❌"));
console.log(`\n撿紅點規則：通過 ${results.length - fails.length}、失敗 ${fails.length}`);
if (fails.length) process.exit(1);
