// 麻將開局動畫預覽（決策 334／336）：擲骰 → 抓牌 → 補花 → 理牌 → 換三張
//   D  擲骰劇本照小宜規格 v2 第 2 節：四種骰型時間、點數對得上骰規、減少動態拿掉粒子光芒；
//      決策 339：六面立體翻滾、停住才轉正；最後一顆骰子停住前，任何骰型提示透明度都是 0
//      決策 340：大膠囊只寫骰型名；看板骰型名四種同一個樣式、只差字
//   S  換三張規則（./swap.ts）：輪流順序、最後一家每家剩一張、莊家再換一次、不能亂拿
//   T  traceDeal 和真的 dealTiles 用同一副牌牆（同一串安全亂數）逐張比對：手牌（含排序）、花、莊家摸牌格、牌牆剩幾張
//   L  時間表照小宜規格 v1 第 3 節：抓牌 4 輪×0.4＋第 17 張 0.2、補花 0.9（兩輪以上 1.5）、蓋 0.25＋停 0.15＋開 0.3
//   F  每一個時間點的畫面：抓牌每疊 4 張、照莊家起算的順序、剛抓完是亂的含花、補花換回原位、蓋起來整排切齊、翻開＝真牌桌順序
//   P  預覽頁：沿用預覽開關（正式環境沒設 THIRTEEN_PREVIEW 就 404）、假牌局符合花多／花少／沒花
//   B  老闆 2026-12-24 破圖：六個圓角面裡面墊一顆方角實心的芯
//   Y  老闆 2026-12-24 音畫對齊：每一聲對到的畫面時間、同一個起點排程、扣掉音檔開頭空白
//   M  決策 359 豹子／全紅豹子揭曉：骰型名和「×2」金字同一組同時砸下、骰子往左滑開、不變淡、沒有豹頭
//   G  老闆 2026-12-24 第二次（沒圓角、拼接感、拉長）：整顆圓角骰子改用 WebGL 畫（diceGl），角度照舊由 .dz-cube 的動畫驅動；像素逐格量測在 .tmp/gl
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dealTiles, initGame } from "../lib/mahjong/gameLogic";
import { buildTiles, isFlower, shuffle, sortTiles, type Tile } from "../lib/mahjong/tiles";
import { traceDeal } from "../components/mahjong/opening/dealTrace";
import { dealFrame, timelineOf } from "../components/mahjong/opening/dealFrame";
import * as TL from "../lib/mahjong/openingTimeline";
import { makeCase, NAMES } from "../app/mahjong/preview/opening/cases";
import { previewAllowed } from "../app/thirteen/preview/gate";
import { BADGE_SEEN_MS, DICE_ART, EXTRA_BEAT_AT, REVEAL_AT, SLIDE_AT, STAMP_HIT_MS, revealLayout, DICE_NAME, DICE_VALUES, DIE_STOPS, dieFaces, diceArtSrcs, diceKindOf, diceScript, diceSfxCues, type Kf } from "../components/mahjong/opening/diceScript";
import { LAND_K, dealSfxCues, easeOut } from "../components/mahjong/opening/dealFrame";
import { leadMs } from "../components/mahjong/opening/openingSfx";
import { statSync } from "node:fs";
import { DIE_GL_CSS, DIE_ROUND, faceOrder, localFromScreen } from "../components/mahjong/opening/diceGl";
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
  ok(!has(full, "dz-spark") && full.els.filter((e) => e.cls.includes("dz-ember")).length === 6 && has(full, "dz-art burst r") && has(full, "dz-art dust r") && !has(full, "dz-rays"),
    "D3 全紅豹子（決策 359）：爆光、金粉（紅金色）、6 顆火星；不再用程式光芒和星點");
  ok(!has(rd, "dz-spark") && !has(rd, "dz-ember") && !has(rd, "dz-art") && has(rd, "dz-reveal"), "D4 減少動態：拿掉火星、爆光、金粉，骰型名和「×2」那一組還在");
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
  // 老闆 12-24：骰型名不上舞台，只在中央看板（五種、一般／減少動態都查）
  const rollSrc = readFileSync(new URL("../components/mahjong/opening/MjDiceRoll.tsx", import.meta.url), "utf8");
  const named = kinds.flatMap((k) => [false, true].flatMap((rm) => diceScript(k, 600, 260, { x: 300, y: 40 }, rm).els.filter((e) => e.text || /dz-badge/.test(e.cls)).map((e) => `${k}:${e.key}`)));
  ok(named.length === 0 && !/data-dice-badge|\{e\.text\}|DICE_NAME/.test(rollSrc), `D11 擲骰舞台上沒有骰型名（五種都沒有膠囊、沒有文字元素；MjDiceRoll 不畫字）${named.slice(0, 3).join(" ")}`);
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
  ok(c("straight") === `${c("none")},hintSmall@${s0 + 350 + BADGE_SEEN_MS}` && c("red") === c("straight"), "A5 順子、全紅：膠囊彈出（不透明度到一半）時一聲小提示");
  ok(c("triple") === `${c("none")},clash@${s0 + 120},hintBig@${s0 + 250 + STAMP_HIT_MS}`, "A6 豹子：三顆相撞一聲、整組砸到底一聲大提示");
  ok(c("redtriple") === c("triple"), "A7 全紅豹子（決策 359）：和豹子一樣相撞一聲、整組砸到底一聲大提示（骰型名和「×2」同時出現，不排小提示）");
  {
    // 「×2」的曲線 cubic-bezier(.2,1.4,.4,1)：解出第一次縮到 1.2 倍（進度 ≥ 1）是 180ms 的第幾毫秒，要等於大提示的時間
    const bz = (a: number, b: number, u: number) => 3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u * u * b + u ** 3;
    let u = 0; while (bz(1.4, 1, u) < 1) u += 1e-5;
    const st = diceScript("triple", 600, 200, { x: 300, y: 100 }, false).els.find((e) => e.key === "reveal")!.frames;
    ok(Math.round(bz(0.2, 0.4, u) * 180) === STAMP_HIT_MS && st[1].easing === "cubic-bezier(.2,1.4,.4,1)" && st[2].at - st[1].at === 180, "A8 整組第一次觸底在第 56ms（大提示對這一下，不是曲線結束）");
  }
  ok((["straight", "red", "triple", "redtriple"] as const).every((k) => diceSfxCues(k).filter((q) => q.k.startsWith("hint") || q.k === "clash").every((q) => q.at > last)),
    "A8 骰型的聲音都在最後一顆停住之後（不提前爆雷）");
}

// ---- B：破圖（老闆 2026-12-24）
{
  const roll = readFileSync("components/mahjong/opening/MjDiceRoll.tsx", "utf8"), css = readFileSync("components/mahjong/opening/dice.css", "utf8");
  const core = [...css.matchAll(/\.dz-cube > b\.f-(\w+) \{ transform: ([^;]+); \}/g)].map((m) => [m[1], m[2]]);
  const outer = Object.fromEntries([...css.matchAll(/\.dz-cube > \.f-(\w+) \{ transform: ([^;]+); \}/g)].map((m) => [m[1], m[2]]));
  ok(/CORE\.map\(\(side\) => <b key=\{side\} className=\{`f-\$\{side\}`\} \/>\)/.test(roll) && core.length === 6 && core.every(([k, tf]) => tf === outer[k].replace("22px", "21px")),
    "B1 每顆骰子裡面有六面的芯，每一面和外面同方向、離中心 21px（外面 22px）");
  ok(/\.dz-cube > b \{ position: absolute; inset: 0;[^}]*background: #[0-9a-f]{6};/.test(css) && !/\.dz-cube > b \{[^}]*border-radius/.test(css), "B2 芯是方角、不透明、和面一樣 44px（退 1px 後相鄰兩片互相穿過，邊上沒有縫）");
}

// ---- Y：音畫對齊（老闆 2026-12-24）
{
  const c0 = makeCase(0, 0, "many", 0), cues = dealSfxCues(c0.trace), tl = timelineOf(c0.trace);
  const tiles = cues.filter((q) => q.k === "tile"), flips = cues.filter((q) => q.k === "flip");
  // 每一疊在聲音那一刻走了幾成路：都要到 97%、而且離 100%（舊的響法）還早
  const landK = tiles.slice(0, 17).map((q, i) => { const r = Math.floor(i / 4), k = i % 4; const st = i < 16 ? TL.grabStartMs(r, k) : tl.extraStart; const dur = i < 16 ? TL.DEAL_FLY_MS : TL.DEAL_EXTRA_MS; return easeOut((q.at - st) / dur); });
  ok(tiles.length === 18 && landK.every((k) => k >= LAND_K && k < 0.995), `Y1 抓牌 17 疊各一聲落牌聲，響在那一疊走完 ${LAND_K * 100}% 路的那一刻（不是 100%）＋翻開落定一聲`);
  const n = Math.max(...c0.trace.hands.map((h) => h.length)), flat = (st: number, i: number) => st + i * TL.SORT_TILE_STAGGER_MS + TL.SORT_TILE_FLIP_MS;
  ok(flips.map((q) => q.at).join() === [0, Math.floor((n - 1) / 2), n - 1].map((i) => flat(tl.coverStart, i)).join() && tiles[17].at === flat(tl.openStart, n - 1),
    "Y2 理牌蓋下去：第一張、中間、最後一張蓋平各一下；翻開：最後一張翻平時一聲");
  const lab = readFileSync("app/mahjong/preview/opening/OpeningLab.tsx", "utf8"), roll = readFileSync("components/mahjong/opening/MjDiceRoll.tsx", "utf8");
  ok(/const want = o \+ q\.at \/ speed, fire = want - sfxLeadMs\(q\.k\);/.test(lab) && /if \(origin != null && !paused\) a\.startTime = origin;/.test(roll) && /origin=\{o\}/.test(lab)
    && !/prev\.current/.test(lab), "Y3 畫面時鐘、擲骰動畫、全部聲音用同一個起點；聲音提早音檔開頭的空白；不再每一格看張數變了才補響");
  ok(/fire < now - LATE_OK \? \[\]/.test(lab), "Y4 開局中途才點畫面：已經過去的聲音不補播（原本會從點的那一刻整串重來）");
  { const late = Number(/const LATE_OK = (\d+);/.exec(lab)?.[1]);
    ok(late >= 50 && late <= 150, `Y4b 第 0 毫秒的滾動聲：起點設好到排程隔一次重畫，晚 ${late}ms 內照播（原本 20ms 會整聲漏掉）`); }
  const buf = (lead: number, sr = 48000) => { const d = new Float32Array(sr / 10); d.fill(0.0005, 0, Math.round(lead * sr / 1000)); d[Math.round(lead * sr / 1000)] = 0.8; return { sampleRate: sr, numberOfChannels: 1, length: d.length, getChannelData: () => d }; };
  ok(Math.abs(leadMs(buf(23)) - 23) < 0.1 && leadMs(buf(0)) === 0, "Y5 開頭空白量法：第一個超過最大音量 1% 的取樣點（23ms 的空白量到 23ms）");
}

// ---- M：豹子／全紅豹子揭曉（決策 359，小宜 v2.3）：沒有豹頭、骰型名和「×2」金字同一組同時砸下、骰子往左滑開、全程不變淡
{
  const opAt = (frames: Kf[], t: number) => {
    const fs = [...frames].sort((x, y) => x.at - y.at).filter((f) => f.opacity != null);
    const i = fs.findIndex((f) => f.at >= t);
    if (i < 0) return fs[fs.length - 1].opacity!;
    if (i === 0) return fs[0].opacity!;
    const [x, y] = [fs[i - 1], fs[i]];
    return x.opacity! + (y.opacity! - x.opacity!) * (t - x.at) / (y.at - x.at);
  };
  const txAt = (frames: Kf[], t: number) => { // 骰子列 translate 的 x（線性內插；只看有 transform 的格）
    const fs = [...frames].sort((x, y) => x.at - y.at).filter((f) => f.transform != null).map((f) => ({ at: f.at, x: +(f.transform!.match(/translate\((-?[\d.]+)px/)?.[1] ?? 0) }));
    const i = fs.findIndex((f) => f.at >= t);
    if (i < 0) return fs[fs.length - 1].x; if (i === 0) return fs[0].x;
    return fs[i - 1].x + (fs[i].x - fs[i - 1].x) * (t - fs[i - 1].at) / (fs[i].at - fs[i - 1].at);
  };
  const sizes = [[568, 201], [498, 223], [498, 225]] as const; // 844、667、1280 的舞台（小宜 v2.3 第 4 節實測）
  const s0 = TL.DICE_ROLL_MS + TL.DICE_LAND_MS;
  const all = (["triple", "redtriple"] as const).flatMap((k) => sizes.flatMap(([w, h]) => [false, true].map((rm) => ({ k, w, h, rm, sc: diceScript(k, w, h, { x: w / 2, y: 20 }, rm) }))));
  const early = all.flatMap(({ k, sc }) => sc.els.filter((e) => e.key !== "veil").flatMap((e) => { for (let t = 0; t < s0; t += 5) if (opAt(e.frames, t) > 0) return [`${k}:${e.key}@${t}`]; return []; }));
  const moved = all.flatMap(({ k, rm, sc }) => { for (let t = 0; t < (rm ? REVEAL_AT : SLIDE_AT); t += 5) if (Math.abs(txAt(sc.row, t)) > 0.01) return [`${k}${rm ? "(rm)" : ""}@${t}`]; return []; });
  ok(early.length === 0 && moved.length === 0, `M1 三顆都停住、落定（${s0}ms）前沒有任何提示；骰子列在 ${SLIDE_AT}ms（減少動態 ${REVEAL_AT}ms）前水平位移都是 0（不提前暗示）${[...early, ...moved].slice(0, 3).join(" ")}`);
  const roll = readFileSync("components/mahjong/opening/MjDiceRoll.tsx", "utf8");
  const one = all.every(({ sc }) => sc.els.filter((e) => e.key === "reveal").length === 1 && !sc.els.some((e) => /^(badge|stamp|stamp-ghost|art-lp|art-lp-back)$/.test(e.key)));
  const nested = /data-dice-reveal>\s*\{\/\*[^*]*\*\/\}\s*<img className="dz-x2"[^>]*\/>\s*<\/div>/.test(roll);
  const revealSeen = (k: "triple" | "redtriple") => diceScript(k, 568, 201, { x: 284, y: 20 }, false).els.find((e) => e.key === "reveal")!.frames.find((f) => (f.opacity ?? 0) > 0)!.at;
  ok(one && nested && revealSeen("triple") === REVEAL_AT + 180 && revealSeen("redtriple") === REVEAL_AT + 180 && REVEAL_AT === s0 + 250,
    "M2 揭曉那一層（reveal）裡只有「×2」金字圖、沒有骰型名；停住後 0.55 秒砸下；沒有膠囊、文字「×2」、豹頭");
  const rowFull = all.every(({ sc }) => [...sc.row].filter((f) => f.at <= sc.total - 60).every((f) => f.opacity == null || f.opacity === 1));
  ok(rowFull, "M3 豹子類骰子列到收回前不透明度都是 1（不再淡到 40%、不被蓋住）");
  const geo = all.map(({ k, w, h, rm, sc }) => {
    const L = revealLayout(k, w, h), cx = w / 2, cy = h / 2;
    const dice = { l: cx + L.slide - 70, r: cx + L.slide + 70 };
    const gh = L.x2h; // 只有「×2」金字（骰型名不上舞台）
    const g = { l: L.gx - L.G / 2, r: L.gx + L.G / 2, t: cy - gh / 2, b: cy + gh / 2 };
    const ok1 = dice.l >= 0 && g.r <= w && g.t >= 0 && g.b <= h && dice.r <= g.l, endX = txAt(sc.row, sc.total - 60 - 1);
    return { k, w, h, rm, ok: ok1 && Math.abs(txAt(sc.row, REVEAL_AT + 400) - L.slide) < 0.06 /* 格子裡的位移四捨五入到 0.1px */, gap: +(g.l - dice.r).toFixed(1), endX };
  });
  ok(geo.every((x) => x.ok), `M4 三種舞台：滑開後骰子和那一組都在金框內、互不重疊、「×2」垂直置中在右半邊（間距 ${[...new Set(geo.map((x) => x.gap))].join("／")}）`);
  const L1 = revealLayout("triple", 568, 201), L2 = revealLayout("redtriple", 568, 201);
  ok(Math.abs(L2.k / L1.k - 1.12) < 1e-9 && all.filter((x) => x.k === "redtriple" && !x.rm).every(({ sc }) => sc.els.some((e) => e.key === "ring2") && sc.els.find((e) => e.key === "reveal")!.frames.some((f) => f.at === EXTRA_BEAT_AT + 100 && f.transform === "scale(1.08)"))
    && all.filter((x) => x.k === "triple").every(({ sc }) => !sc.els.some((e) => e.key === "ring2")) && all.filter((x) => x.k === "redtriple").every(({ sc }) => sc.els.find((e) => e.key === "art-burst")?.cls.endsWith(" r") ?? true),
    "M5 全紅豹子：整組大 12%、紅金色調、停住後 1.10 秒多一拍（脹 1.08、多一圈波紋）；豹子沒有這一拍");
  ok((["none", "straight", "red"] as const).every((k) => diceArtSrcs(k).length === 0) && (["triple", "redtriple"] as const).every((k) => JSON.stringify(diceArtSrcs(k)) === JSON.stringify([DICE_ART.burst.src, DICE_ART.dust.src, DICE_ART.x2.src])),
    "M6 先載：豹子類只載爆光、金粉、「×2」金字；順子、全紅、沒中不用圖");
  const kb = Object.values(DICE_ART).map((a) => statSync(`public${a.src}`).size / 1024);
  ok(Object.keys(DICE_ART).length === 3 && kb.every((x) => x <= 150) && !existsSync("public/mahjong-fx/opening/mjo-leopard-gold.v1.webp") && !existsSync("public/mahjong-fx/opening/mjo-leopard-red.v1.webp")
    && DICE_ART.x2.src === "/mahjong-fx/opening/mjo-x2-gold.v2.webp" && statSync("public/mahjong-fx/opening/mjo-x2-gold.v2.webp").size <= 80 * 1024 && !existsSync("public/mahjong-fx/opening/mjo-x2-gold.v1.webp"),
    `M7 圖 3 張都在 150KB 內、合計 ${kb.reduce((a, b) => a + b, 0).toFixed(0)}KB；兩張豹頭圖已刪；×2 換成 v2（深咖啡粗描邊，80KB 內），舊的 v1 已刪`);
  const lab = readFileSync("app/mahjong/preview/opening/OpeningLab.tsx", "utf8") + readFileSync("app/mahjong/preview/opening/page.tsx", "utf8");
  ok(!/leopard|fx: "art"|"fx"|素材版|紅豹子(?<!全紅豹子)/.test(lab.replace(/全紅豹子/g, "")) && /redtriple: "全紅豹子"/.test(lab), "M8 預覽站：拿掉「素材版／程式版」切換和 fx=art；⚙ 選單寫「全紅豹子」");
  const cue = (k: "triple" | "redtriple") => diceSfxCues(k);
  ok((["triple", "redtriple"] as const).every((k) => !cue(k).some((q) => q.k === "hintSmall") && cue(k).find((q) => q.k === "hintBig")!.at === REVEAL_AT + STAMP_HIT_MS && cue(k).find((q) => q.k === "clash")!.at === SLIDE_AT),
    `M9 聲音：相撞 ${SLIDE_AT}、整組觸底大提示 ${REVEAL_AT + STAMP_HIT_MS}；豹子類不排小提示`);
  const longest = TL.diceMs("redtriple") + TL.openingTimeline(2).end;
  ok(TL.diceMs("triple") === 3150 && TL.diceMs("redtriple") === 3450 && longest <= 7450, `M10 總長不變：豹子 3.15 秒、全紅豹子 3.45 秒，整段開局最長 ${(longest / 1000).toFixed(2)} 秒`);
}

// ---- G：整顆圓角骰子（老闆 2026-12-24 第二次）
{
  const roll = readFileSync("components/mahjong/opening/MjDiceRoll.tsx", "utf8"), css = readFileSync("components/mahjong/opening/dice.css", "utf8");
  const gl = readFileSync("components/mahjong/opening/diceGl.ts", "utf8");
  const fo = [1, 2, 3, 4, 5, 6].every((v) => { const f = dieFaces(v), o = faceOrder(f); return o[4] === v && o[0] === f.right && o[1] === f.left && o[2] === f.top && o[3] === f.bottom && o[5] === f.back; });
  ok(fo, "G1 著色器的六面順序（右、左、上、下、朝自己、背面）和 dieFaces 一致：停住朝自己那面＝設定點數");
  const id = localFromScreen("none"), near = (a: Float32Array, b: number[]) => b.every((x, i) => Math.abs(a[i] - x) < 1e-6);
  const c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6);
  // rotateZ(30deg) 的 CSS 矩陣＝matrix(c, s, -s, c, 0, 0)；畫面→骰子是它的轉置
  ok(near(id, [1, 0, 0, 0, 1, 0, 0, 0, 1]) && near(localFromScreen(`matrix(${c}, ${sn}, ${-sn}, ${c}, 0, 0)`), [c, -sn, 0, sn, c, 0, 0, 0, 1])
    && near(localFromScreen(`matrix3d(${c}, ${sn}, 0, 0, ${-sn}, ${c}, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)`), [c, -sn, 0, sn, c, 0, 0, 0, 1]), "G2 讀 .dz-cube 的 transform（none／matrix／matrix3d）換成旋轉矩陣");
  ok(/getComputedStyle\(p\.cube\)\.transform/.test(roll) && /requestAnimationFrame/.test(roll) && /data-gl-die=\{i\}/.test(roll) && /pairs\.length < 3/.test(roll),
    "G3 每一格讀骰子當下的角度重畫；三顆都建得起來才換成圓角骰子（不支援 WebGL 照舊 CSS 立方體）");
  ok(/\[data-dz-gl\] \.dz-cube > \* \{ visibility: hidden; \}/.test(css) && /\[data-dz-gl\] \.dz-dicerow \{ filter: none; \}/.test(css) && /\[data-dz-gl\] \.dz-cube3d > \.dz-gl \{ filter: drop-shadow/.test(css),
    "G4 圓角骰子時藏掉 CSS 六片和芯；陰影掛在畫布上、那一列不掛濾鏡（WebKit 會把彈高的骰子切平）");
  ok(DIE_ROUND > 0.2 && DIE_ROUND < 0.4 && DIE_GL_CSS >= Math.ceil(44 * ((1 - DIE_ROUND) * Math.sqrt(3) + DIE_ROUND)) + 8 && /loseContext/.test(gl) && !/from "three"|require\("three"\)/.test(gl),
    `G5 圓角半徑 ${DIE_ROUND}；畫布 ${DIE_GL_CSS}px 包得住轉到對角線的骰子；重播會釋放 WebGL；沒有引入立體套件`);
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
