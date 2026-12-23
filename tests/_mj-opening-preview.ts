// 麻將開局動畫預覽（決策 334／336）：擲骰 → 抓牌 → 補花 → 理牌 → 換三張
//   D  擲骰劇本照小宜規格 v2 第 2 節：四種骰型時間、點數對得上骰規、減少動態拿掉粒子光芒；
//      決策 339：六面立體翻滾、停住才轉正；最後一顆骰子停住前，任何骰型提示透明度都是 0
//      決策 340：大膠囊只寫骰型名；看板骰型名四種同一個樣式、只差字
//   S  換三張規則（./swap.ts）：輪流順序、最後一家每家剩一張、莊家再換一次、不能亂拿
//   T  traceDeal 和真的 dealTiles 用同一副牌牆（同一串安全亂數）逐張比對：手牌（含排序）、花、莊家摸牌格、牌牆剩幾張
//   L  時間表照小宜規格 v1 第 3 節：抓牌 4 輪×0.4＋第 17 張 0.2、補花 0.9（兩輪以上 1.5）、蓋 0.25＋停 0.15＋開 0.3
//   F  每一個時間點的畫面：抓牌每疊 4 張、照莊家起算的順序、剛抓完是亂的含花、補花換回原位、蓋起來整排切齊、翻開＝真牌桌順序
//   P  預覽頁：沿用預覽開關（正式環境沒設 THIRTEEN_PREVIEW 就 404）、假牌局符合花多／花少／沒花
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dealTiles, initGame } from "../lib/mahjong/gameLogic";
import { buildTiles, isFlower, shuffle, sortTiles, type Tile } from "../lib/mahjong/tiles";
import { traceDeal } from "../components/mahjong/opening/dealTrace";
import { dealFrame, timelineOf } from "../components/mahjong/opening/dealFrame";
import * as TL from "../lib/mahjong/openingTimeline";
import { makeCase, NAMES } from "../app/mahjong/preview/opening/cases";
import { previewAllowed } from "../app/thirteen/preview/gate";
import { DICE_NAME, DICE_VALUES, DIE_STOPS, SPARKS, dieFaces, diceKindOf, diceScript, diceSfxCues, type Kf } from "../components/mahjong/opening/diceScript";
import { decide, initSwap, isLastTaker, place, randomIds, randomTakes, take, takeOrder, takerOf, takeable, dealerDrawnId, type SwapState } from "../components/mahjong/opening/swap";

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const ids = (ts: Tile[]) => ts.map((t) => t.id).join(",");

// ---- T：和真的 dealTiles 比對（把 crypto.getRandomValues 換成可重播的序列，兩邊吃到同一串亂數）
{
  const real = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  const c = globalThis.crypto as { getRandomValues: (a: Uint32Array) => Uint32Array };
  let bad = 0, flowerRounds2 = 0, n = 0;
  for (let g = 0; g < 300; g++) {
    const seq: number[] = [];
    for (let i = 0; i < 400; i++) seq.push(real(new Uint32Array(1))[0]);
    let k = 0;
    c.getRandomValues = (a: Uint32Array) => { a[0] = seq[k++]; return a; };
    const dealer = g % 4;
    const mk = () => { const s = initGame(NAMES.map((name, i) => ({ id: `p${i}`, name }))); s.dealerSeat = dealer; return s; };
    k = 0;
    const wall = shuffle(buildTiles()); // dealTiles 第一件事就是 shuffle(buildTiles())，同一串亂數＝同一副牌
    k = 0;
    const out = dealTiles(mk());
    c.getRandomValues = real;
    const tr = traceDeal(mk(), wall);
    n++;
    if (tr.flowerRounds.some((r) => r.length >= 2)) flowerRounds2++;
    const same = out.players.every((p, i) => ids(p.hand) === ids(tr.hands[i]) && ids(p.flowers) === ids(tr.flowers[i]))
      && out.drawnTileId === tr.drawnTileId && out.wall.length === tr.wallRemaining && (out.status !== "playing") === tr.flowerWin;
    if (!same) bad++;
  }
  ok(bad === 0, `T1 ${n} 副牌（莊家輪流 0～3）traceDeal 和真的 dealTiles 逐張一樣：手牌含排序、花、摸牌格、牌牆剩幾張、開局花胡（不一樣 ${bad} 副）`);
  ok(flowerRounds2 > 0, `T2 抽樣裡有補到又是花（補兩輪以上）的局 ${flowerRounds2} 副，也一樣`);
}

// ---- L：時間表
{
  ok(TL.DEAL_MS === 1800 && TL.grabStartMs(3, 3) + TL.DEAL_FLY_MS <= 1800 && TL.grabStartMs(1, 0) - TL.grabStartMs(0, 0) === 400 && TL.grabStartMs(0, 1) === 100,
    "L1 抓牌 4 輪×0.4 秒＋第 17 張 0.2 秒＝1.8 秒，每家差 0.1 秒，最後一疊在 1.8 秒前落地");
  ok(TL.flowerPhaseMs(0) === 0 && TL.flowerPhaseMs(1) === 900 && TL.flowerPhaseMs(2) === 1500 && TL.flowerPhaseMs(3) === 1500, "L2 補花：沒花 0、一輪 0.9、兩輪 1.5、三輪以上併進第二輪仍 1.5");
  const t1 = TL.openingTimeline(1), t0 = TL.openingTimeline(0);
  ok(t1.end === 3400 && t0.end === 2500 && t1.openStart - t1.coverStart === 400 && t1.end - t1.openStart === 300, "L3 合計 3.4 秒（沒花 2.5 秒）；蓋 0.25＋停 0.15、開 0.3");
  ok(16 * TL.SORT_TILE_STAGGER_MS + TL.SORT_TILE_FLIP_MS <= TL.SORT_COVER_MS, "L4 17 張波浪（每張 0.12、差 8ms）在 0.25 秒內翻完");
}

// ---- F：畫面
for (const [seat, dealer] of [[0, 0], [0, 1], [2, 3], [1, 1]] as const) {
  const c = makeCase(seat, dealer, "many");
  const tr = c.trace, tl = timelineOf(tr);
  const tag = `（我坐 ${seat}、莊家 ${dealer}）`;
  // 抓牌順序：莊家先，依序下家、對家、上家
  const f150 = dealFrame(tr, seat, 150);
  ok(f150.shown.every((x) => x === 0) && f150.stacks.map((s) => s.to).join() === [dealer, (dealer + 1) % 4].join(), `F1 0.15 秒：莊家那疊在飛、下家剛出發${tag}`);
  const f400 = dealFrame(tr, seat, 399);
  ok(f400.shown[dealer] === 4 && f400.stacks.every((s) => s.n === 4), `F2 第一輪：一疊 4 張，莊家先拿到 4 張${tag}`);
  const fe = dealFrame(tr, seat, tl.dealEnd);
  ok(fe.shown.every((x, s) => x === (s === dealer ? 17 : 16)) && fe.stacks.length === 0 && fe.wall === 144 - 65, `F3 抓完：莊家 17、其他 16，剩 79 張、沒有飛行中的牌${tag}`);
  const raw = fe.slots.map((s) => s.tile);
  ok(ids(raw) === ids(tr.raw[seat]) && raw.some(isFlower) && fe.slots.every((s) => !s.back && !s.hidden), `F4 剛抓完：照抓到的順序翻開（亂的、含花）${tag}`);
  ok(ids(raw) !== ids(sortTiles(raw)), `F5 剛抓完的順序不是排好的${tag}`);
  const fl = dealFrame(tr, seat, tl.flowerStart + 400);
  ok(fl.slots.some((s) => s.glow && isFlower(s.tile) && s.lift === 14) && fl.pill === tr.flowers.some((f, s) => s !== seat && f.length > 0), `F6 補花：花抬 14px、亮框；別家有花就有補花膠囊${tag}`);
  const fc = dealFrame(tr, seat, tl.coverStart);
  ok(!fc.slots.some((s) => isFlower(s.tile)) && fc.plateFlowers[seat].length === tr.flowers[seat].length && fc.wall === tr.wallRemaining, `F7 補完：手上沒有花、花都到名牌旁、剩餘張數＝真程式${tag}`);
  const fh = dealFrame(tr, seat, tl.openStart - 1);
  ok(fh.phase === "hold" && fh.slots.every((s) => s.back && s.lift === 0 && s.flip === 0), `F8 蓋起來停住：整排牌背、高度一樣切齊（不上下錯開）${tag}`);
  const fd = dealFrame(tr, seat, tl.end);
  const meDealer = seat === dealer;
  const board = meDealer ? [...tr.hands[seat].filter((t) => t.id !== tr.drawnTileId), tr.hands[seat].find((t) => t.id === tr.drawnTileId)!] : tr.hands[seat];
  ok(fd.phase === "done" && ids(fd.slots.map((s) => s.tile)) === ids(board) && fd.slots.every((s) => !s.back && s.flip === 0), `F9 翻開：順序＝真牌桌（MjBoardMobile 照 drawnTileId 分出摸牌格）${tag}`);
}
// ---- R：補花補進來的牌接在手牌最右邊（決策 344，同正式站），不從中央飛回花原本的位置
for (const [seat, dealer] of [[0, 0], [0, 1], [2, 3], [1, 1]] as const) {
  const c = makeCase(seat, dealer, "many");
  const tr = c.trace, tl = timelineOf(tr);
  const tag = `（我坐 ${seat}、莊家 ${dealer}）`;
  const r1 = tr.flowerRounds[seat][0] ?? [];
  if (!r1.length) continue;
  const end1 = tl.flowerStart + TL.FLOWER_ROUND_MS;
  const before = dealFrame(tr, seat, end1 - 1), after = dealFrame(tr, seat, end1);
  const n = after.slots.length;
  const tail = after.slots.slice(n - r1.length).map((s) => s.tile.id).join();
  ok(tail === r1.map((sw) => sw.repl.id).join() && after.slots.slice(n - r1.length).every((s) => s.mark), `R1 第一輪補完：補的 ${r1.length} 張接在手牌最右邊、亮金框${tag}`);
  const keep = tr.raw[seat].filter((x) => !r1.some((sw) => sw.flower.id === x.id)).map((x) => x.id).join();
  ok(after.slots.slice(0, n - r1.length).map((s) => s.tile.id).join() === keep, `R2 其他牌照原本順序往左補齊${tag}`);
  let inFly = 0;
  for (let t = tl.flowerStart; t <= tl.flowerEnd; t += 10) inFly += dealFrame(tr, seat, t).flowerFly.filter((f) => !isFlower(f.tile)).length;
  ok(inFly === 0 && before.flowerFly.length === r1.length && before.flowerFly.every((f) => isFlower(f.tile) && before.slots[f.slot].tile.id === f.tile.id && before.slots[f.slot].hidden),
    `R3 補花期間只有花飛出去（從花自己那一格），沒有牌從中央飛進手牌${tag}`);
}
ok(TL.FLOWER_ROUND_MS === 900 && TL.FLOWER_EXTRA_ROUND_MS === 600, "R4 補花段秒數不變：第一輪 0.9 秒、之後每段 0.6 秒");

{
  // 補到又是花：第二段把又補到的花換掉，最後手牌沒有花
  const c = makeCase(0, 0, "many");
  const tl = timelineOf(c.trace);
  const r2 = c.trace.flowerRounds[0][1];
  const mid = dealFrame(c.trace, 0, tl.flowerStart + TL.FLOWER_ROUND_MS + 100);
  ok(r2.length > 0 && r2.every((sw) => mid.slots.some((s) => s.tile.id === sw.flower.id && s.glow && isFlower(s.tile))), "F10 補到又是花：第二輪那張花抬起來亮框");
  const none = makeCase(1, 2, "none"), tn = timelineOf(none.trace);
  ok(tn.flowerEnd === tn.flowerStart && dealFrame(none.trace, 1, tn.dealEnd).phase === "cover", "F11 沒人有花：補花跳過，抓完直接蓋牌");
}

// ---- D：擲骰
{
  const kinds = ["none", "straight", "red", "triple", "redtriple"] as const;
  ok(kinds.every((k) => diceKindOf(DICE_VALUES[k]) === k), "D1 預覽用的點數對得上骰規（沒中／順子／全紅／豹子／紅豹子）");
  ok([TL.diceMs("none"), TL.diceMs("straight"), TL.diceMs("red"), TL.diceMs("triple"), TL.diceMs("redtriple")].join() === "1550,2650,2650,3150,3450", "D2 合計：沒中 1.55、順子／全紅 2.65、豹子 3.15、紅豹子 3.45 秒");
  const full = diceScript("redtriple", 600, 260, { x: 300, y: 40 }, false), rd = diceScript("redtriple", 600, 260, { x: 300, y: 40 }, true);
  const has = (sc: typeof full, c: string) => sc.els.some((e) => e.cls.includes(c));
  ok(full.els.filter((e) => e.cls.includes("dz-spark")).length === SPARKS.redtriple && has(full, "dz-ember") && has(full, "dz-rays"), "D3 紅豹子：星點、火星、光芒都有");
  ok(!has(rd, "dz-spark") && !has(rd, "dz-ember") && !has(rd, "dz-rays") && has(rd, "dz-badge") && has(rd, "dz-stamp"), "D4 減少動態：拿掉星點、火星、光芒，膠囊和大字還在");
  const inT = kinds.every((k) => diceScript(k, 600, 260, { x: 300, y: 40 }, false).els.every((e) => e.frames.every((f) => f.at >= 0 && f.at <= TL.diceMs(k))));
  ok(inT, "D5 每個零件的關鍵格都在該骰型的總時間內（播完就收）");
  // 照 Web Animations 的線性內插算某時間點的透明度
  const opAt = (frames: Kf[], t: number) => {
    const fs = [...frames].sort((x, y) => x.at - y.at).filter((f) => f.opacity != null);
    const i = fs.findIndex((f) => f.at >= t);
    if (i < 0) return fs[fs.length - 1].opacity!;
    if (i === 0) return fs[0].opacity!;
    const [x, y] = [fs[i - 1], fs[i]];
    return x.opacity! + (y.opacity! - x.opacity!) * (t - x.at) / (y.at - x.at);
  };
  const early: string[] = [];
  for (const k of kinds) for (const rdc of [false, true]) {
    const sc = diceScript(k, 600, 260, { x: 300, y: 40 }, rdc);
    for (const e of sc.els) {
      if (e.key === "veil") continue; // 壓暗每種都一樣，不是骰型提示
      for (let t = 0; t < TL.DICE_ROLL_MS; t += 10) if (opAt(e.frames, t) > 0) { early.push(`${k}${rdc ? "(rm)" : ""}:${e.key}@${t}`); break; }
    }
  }
  ok(early.length === 0, `D6 最後一顆骰子停住（${TL.DICE_ROLL_MS}ms）前，波紋、光芒、星點、火星、大字、膠囊、色光透明度都是 0${early.length ? "：" + early.slice(0, 4).join(" ") : ""}`);
  ok(Math.max(...DIE_STOPS) === TL.DICE_ROLL_MS && Math.min(...DIE_STOPS) < TL.DICE_ROLL_MS, "D7 三顆骰子一顆一顆停，最後一顆停在滾動結束那一刻");
  const faceOk = [1, 2, 3, 4, 5, 6].every((v) => { const f = dieFaces(v); return f.front === v && f.front + f.back === 7 && f.top + f.bottom === 7 && f.left + f.right === 7 && new Set(Object.values(f)).size === 6; });
  ok(faceOk, "D8 六面骰：朝自己那面＝設定點數、對面相加 7、六面都不一樣");
  // 翻滾：停住那一格 X／Y 轉回 0（點數面朝自己）；滾動中不是 90 的倍數停著＝真的在翻
  const rotOf = (tf: string) => [...tf.matchAll(/rotate([XYZ])\((-?[\d.]+)deg\)/g)].map((m) => +m[2]);
  const cubeOk = full.cubes.every((c, i) => {
    const stop = c.frames.find((f) => f.at === DIE_STOPS[i])!, first = c.frames[0];
    const [x0, y0] = rotOf(first.transform!), [x1, y1, z1] = rotOf(stop.transform!);
    return x1 % 360 === 0 && y1 % 360 === 0 && Math.abs(z1) < 15 && Math.abs(x0) >= 360 && Math.abs(y0) >= 180;
  });
  ok(cubeOk && full.cubes.length === 3, "D9 立體翻滾：X 軸至少翻一圈、Y 軸至少半圈，停住時轉正（只留一點 Z 軸歪斜）");
  ok(diceScript("redtriple", 600, 260, { x: 300, y: 40 }, true).cubes.length === 0, "D10 減少動態：骰子不翻（停住才露點數由蓋面處理）");
  const badges = kinds.map((k) => diceScript(k, 600, 260, { x: 300, y: 40 }, false).els.filter((e) => e.cls.startsWith("dz-badge")));
  ok(badges.every((bs, i) => (kinds[i] === "none" ? bs.length === 0 : bs.length === 1 && bs[0].text === DICE_NAME[kinds[i]])) && badges.flat().every((e) => !/[台×]/.test(e.text ?? "")),
    "D11 擲骰的大膠囊只寫骰型名（順子／全紅／豹子／紅豹子），不寫「＋幾台」「×2」；沒中沒有膠囊");
  const css = readFileSync(new URL("../components/mahjong/opening/dice.css", import.meta.url), "utf8");
  const perKind = [...css.matchAll(/\.dz-lab\[data-dk="(\w+)"\] \.mj-cb \.dice::after \{([^}]*)\}/g)];
  ok(perKind.length === 4 && perKind.every(([, k, body]) => body.trim() === `content: "${DICE_NAME[k as keyof typeof DICE_NAME]}";`) && !/\.dz-lab\[data-dk="\w+"\][^{]*\{[^}]*(color|border|background|font)/.test(css),
    "D12 看板骰型名四種共用同一條樣式，各骰型只差 content（字）");
  ok(!/dz-tag/.test(css) && !/DiceTag/.test(readFileSync(new URL("../app/mahjong/preview/opening/OpeningLab.tsx", import.meta.url), "utf8")), "D13 看板右上角「＋1台／×2」小標拿掉了");
}

// ---- S：換三張
{
  const c = makeCase(0, 1, "few");
  let s: SwapState = initSwap(c.trace.hands, 1);
  ok(takeOrder(1).join() === "1,2,3,0" && s.hands[1].length === 17, "S1 莊家先拿、照下家順序；莊家第 17 張併在手牌裡");
  let r = 0.37; const rng = () => (r = (r * 9301 + 0.49297) % 1);
  for (let seat = 0; seat < 4; seat++) { ok(s.phase === "pick", `S2.${seat} 還沒放完還在選三張`); s = place(s, seat, randomIds(s.hands[seat], 3, rng)); }
  ok(s.phase === "take" && takerOf(s) === 1 && s.hands.every((h, i) => h.length === (i === 1 ? 14 : 13)), "S3 四家放好進輪流拿，手牌各少 3 張");
  let threw = 0;
  try { take(s, 2, 3, 0); } catch { threw++; }
  try { take(s, 1, 1, 0); } catch { threw++; }
  try { place(s, 0, randomIds(s.hands[0], 3, rng)); } catch { threw++; }
  ok(threw === 3, "S4 不是你拿、拿自己的、拿牌時再放牌都會擋");
  for (let k = 0; k < 3; k++) for (const [f, sl] of randomTakes(s, rng)) s = take(s, takerOf(s), f, sl);
  ok(isLastTaker(s) && takeable(s).length === 3 && new Set(takeable(s).map(([f]) => f)).size === 3, "S5 最後一家：另外三家剛好各剩一張");
  for (const [f, sl] of randomTakes(s, rng)) s = take(s, takerOf(s), f, sl);
  ok(s.phase === "decide" && s.piles.every((p) => p!.every((t) => t === null)) && s.hands.every((h, i) => h.length === (i === 1 ? 17 : 16)), "S6 拿完：牌全部拿光、手牌回到 16／17 張，第一輪進莊家決定");
  ok(s.hands.every((h) => ids(h) === ids(sortTiles(h))), "S7 換進來的牌都排進手牌（照萬筒條字）");
  const all = s.hands.flat().map((t) => t.id).sort((a, b) => a - b).join(), before = c.trace.hands.flat().map((t) => t.id).sort((a, b) => a - b).join();
  ok(all === before, "S8 換來換去牌的總數不變、沒有重複");
  ok(decide(s, false).phase === "end", "S9 不換＝結束");
  let s2 = decide(s, true);
  ok(s2.round === 2 && s2.phase === "pick" && s2.piles.every((p) => p === null), "S10 再換一次＝第二輪從選三張開始");
  for (let seat = 0; seat < 4; seat++) s2 = place(s2, seat, randomIds(s2.hands[seat], 3, rng));
  for (let k = 0; k < 4; k++) for (const [f, sl] of randomTakes(s2, rng)) s2 = take(s2, takerOf(s2), f, sl);
  ok(s2.phase === "end" && dealerDrawnId(s2) === s2.hands[1][16].id, "S11 第二輪拿完直接結束（最多兩輪）；換完莊家摸牌格＝排好的最後一張");
  ok(randomIds(s.hands[0], 3, rng, [s.hands[0][5].id]).includes(s.hands[0][5].id), "S12 時間到隨機補滿：已經選的保留");
}

// ---- P：預覽頁
{
  ok(!previewAllowed({ NODE_ENV: "production" }) && previewAllowed({ NODE_ENV: "production", THIRTEEN_PREVIEW: "1" }) && previewAllowed({ NODE_ENV: "development" }), "P1 預覽開關：正式環境沒設 THIRTEEN_PREVIEW＝關");
  const src = readFileSync(new URL("../app/mahjong/preview/opening/page.tsx", import.meta.url), "utf8");
  ok(/if \(!previewAllowed\(\)\) notFound\(\);/.test(src), "P2 /mahjong/preview/opening 先過 previewAllowed，不過就 404");
  const few = makeCase(0, 1, "few"), many = makeCase(3, 0, "many");
  const tot = (c: typeof few) => c.trace.flowers.reduce((n, f) => n + f.length, 0);
  ok(tot(few) <= 2 && few.trace.flowers[0].length === 1 && tot(many) >= 5 && many.trace.flowerRounds[3].length >= 2, "P3 花少：總共 ≤2、自己 1 張；花多：≥5、自己補兩輪");
  ok(ids(makeCase(2, 1, "many").trace.raw[2]) === ids(makeCase(2, 1, "many").trace.raw[2]) && makeCase(2, 1, "many", 1).seed !== makeCase(2, 1, "many").seed, "P4 同一組參數同一副牌（重播一樣）；換一副＝下一副");
}

// ---- A：音效（決策 344）
{
  const src = readFileSync("components/mahjong/opening/openingSfx.ts", "utf8");
  const files = [...src.matchAll(/(?:src: |TILE = )"([^"]+\.mp3)"/g)].map((m) => m[1]);
  ok(files.length >= 6 && files.every((f) => existsSync(`public${f}`)), `A1 開局音效引用的 ${files.length} 個檔都在 public 裡`);
  const dirs = ["components/mahjong/opening", "app/mahjong/preview/opening"];
  const all = dirs.flatMap((d) => readdirSync(d).map((f) => readFileSync(`${d}/${f}`, "utf8"))).join("\n") + readFileSync("lib/mahjong/openingTimeline.ts", "utf8");
  ok(!/punch1|punch2|heart-tick|heart-chime/.test(all), "A2 開局和換三張的程式不再引用拳擊聲 punch1／punch2，也不用互動特效的愛心聲");
  ok(/remind: \{ src: REMIND_SRC, volume: 1, duration: REMIND_SINGLE_SEC \}/.test(src) && /remind2: \{ src: REMIND_SRC, volume: 1 \}/.test(src), "A3 倒數提醒和十三支理牌倒數用同一個檔、同一個音量和長度");
  const s0 = TL.DICE_ROLL_MS + TL.DICE_LAND_MS, last = Math.max(...DIE_STOPS);
  const c = (k: Parameters<typeof diceSfxCues>[0]) => diceSfxCues(k).map((q) => `${q.k}@${q.at}`).join(",");
  ok(c("none") === `roll@0,land@560,land@700,land@${last}`, "A4 沒骰型：滾動＋三顆各自停住的落定聲，沒有提示音");
  ok(c("straight") === `${c("none")},hintSmall@${s0 + 350}` && c("red") === c("straight"), "A5 順子、全紅：膠囊彈出時一聲小提示");
  ok(c("triple") === `${c("none")},clash@${s0 + 120},hintBig@${s0 + 430}`, "A6 豹子：三顆相撞一聲、「×2」砸到底一聲大提示");
  ok(c("redtriple") === `${c("none")},clash@${s0 + 120},hintSmall@${s0 + 250},hintBig@${s0 + 830}`, "A7 紅豹子：相撞、膠囊小提示、「×2」大提示");
  ok((["straight", "red", "triple", "redtriple"] as const).every((k) => diceSfxCues(k).filter((q) => q.k.startsWith("hint") || q.k === "clash").every((q) => q.at > last)),
    "A8 骰型的聲音都在最後一顆停住之後（不提前爆雷）");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
