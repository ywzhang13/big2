// 麻將開局動畫預覽（決策 334／336）：抓牌 → 補花 → 理牌
//   T  traceDeal 和真的 dealTiles 用同一副牌牆（同一串安全亂數）逐張比對：手牌（含排序）、花、莊家摸牌格、牌牆剩幾張
//   L  時間表照小宜規格 v1 第 3 節：抓牌 4 輪×0.4＋第 17 張 0.2、補花 0.9（兩輪以上 1.5）、蓋 0.25＋停 0.15＋開 0.3
//   F  每一個時間點的畫面：抓牌每疊 4 張、照莊家起算的順序、剛抓完是亂的含花、補花換回原位、蓋起來整排切齊、翻開＝真牌桌順序
//   P  預覽頁：沿用預覽開關（正式環境沒設 THIRTEEN_PREVIEW 就 404）、假牌局符合花多／花少／沒花
import { readFileSync } from "node:fs";
import { dealTiles, initGame } from "../lib/mahjong/gameLogic";
import { buildTiles, isFlower, shuffle, sortTiles, type Tile } from "../lib/mahjong/tiles";
import { traceDeal } from "../components/mahjong/opening/dealTrace";
import { dealFrame, timelineOf } from "../components/mahjong/opening/dealFrame";
import * as TL from "../lib/mahjong/openingTimeline";
import { makeCase, NAMES } from "../app/mahjong/preview/opening/cases";
import { previewAllowed } from "../app/thirteen/preview/gate";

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
{
  // 補到又是花：第二段把又補到的花換掉，最後手牌沒有花
  const c = makeCase(0, 0, "many");
  const tl = timelineOf(c.trace);
  const r2 = c.trace.flowerRounds[0][1];
  const mid = dealFrame(c.trace, 0, tl.flowerStart + TL.FLOWER_ROUND_MS + 100);
  ok(r2.every((sw) => mid.slots[sw.slot].glow && isFlower(mid.slots[sw.slot].tile)), "F10 補到又是花：第二輪那張花抬起來亮框");
  const none = makeCase(1, 2, "none"), tn = timelineOf(none.trace);
  ok(tn.flowerEnd === tn.flowerStart && dealFrame(none.trace, 1, tn.dealEnd).phase === "cover", "F11 沒人有花：補花跳過，抓完直接蓋牌");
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

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
