// 撿紅點牌桌畫面（components/pickred）：版面、座位方向、試玩頁的資料來源不外洩、整場打得完、每回合動畫秒數。
//   U1 海底 26 個固定位置（只有橫式，決策 15）：轉了角度之後都在舞台裡、兩兩不重疊（所以左上角點數不會被蓋），也不壓到名牌／牌背／看板／手牌／聊天鈕／選單／局數
//   U2 座位方向：座位 +1 畫在自己右手邊（逆時針：下 → 右 → 上 → 左）
//   U3 海底位置：吃走那格空出來、其他牌不動；新牌放順序最前面的空位；照 view 對齊時還在的牌不換位置
//   U4 非莊家視角（試玩頁的資料來源：viewFor＋送給他的事件，和畫面資料 dispFromView）切到的牌翻開前一張都找不到；莊家拿得到
//   U5 電腦四家打完整場（1 輪 4 局）會結束、總和 0；三種 rig 都找得到牌
//   U6 節奏（決策 17～19，參考十三支）：出牌飛行 ×2、停在牌上 0.5 秒、翻開停 0.5 秒才飛；每回合合計和表格一致
//   U7 手牌排序 A→K、同點照花色（決策 20）
//   U8 拖曳放開的目標判斷（決策 16）：放在海底那張上＝吃那張；放在桌面空白＝桌面；回到手牌區＝取消
//   U9 結算吃到的牌一組兩張、有分的組在前（決策 21）
//   U11 共用名牌（盤點 A1、A2）：GamePlate 不給 scoreKey 時分數沒有 is-pop（麻將、十三支不變），給了才彈；撿紅點不再自己畫名牌
//   U10 第五輪：三款共用結算大標題是黑體（決策 30）；撿紅點每局結算「雙紅五」只在左欄明細那一行（決策 31）
import { createMatch, recordHand, startHand, viewFor, type Card, type HandState, type PrEvent, type Seat } from "../lib/pickred";
import { captureGroups, dispFromView, emptyDisp, sortHand } from "../components/pickred/disp";
import { points } from "../lib/pickred";
import { dropTarget, GEO, hitPose, ROUND_MAX_MS, SEA_SLOTS, SLOT_COUNT, TIMING, handPose, seaPose, seaPut, seaSync, seaTake, spotOf, type Orient, type Pose } from "../components/pickred/layout";
import { readFileSync } from "node:fs";
import { actor, apply, botAct, eventsFor, rigHand, seeded } from "../components/pickred/previewGame";

const results: string[] = [];
const check = (ok: boolean, msg: string) => results.push(`${ok ? "✅" : "❌"} ${msg}`);

// ── 幾何：轉了角度的矩形（SAT 判斷重疊） ──
type V = [number, number];
const corners = (p: Pose, pad = 0): V[] => {
  const t = (p.a * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), w = p.w / 2 + pad, h = p.h / 2 + pad;
  return ([[-w, -h], [w, -h], [w, h], [-w, h]] as V[]).map(([x, y]) => [p.x + x * c - y * s, p.y + x * s + y * c]);
};
const rect = (x: number, y: number, w: number, h: number): V[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
function overlap(a: V[], b: V[]): boolean {
  for (const poly of [a, b]) for (let i = 0; i < 4; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % 4], nx = y2 - y1, ny = x1 - x2;
    const pa = a.map(([x, y]) => x * nx + y * ny), pb = b.map(([x, y]) => x * nx + y * ny);
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
  }
  return true;
}

for (const o of ["land"] as Orient[]) {
  const g = GEO[o];
  const poses = Array.from({ length: SLOT_COUNT }, (_, i) => seaPose(o, i));
  check(SEA_SLOTS[o].length === 26, `U1 ${o}：26 個位置`);
  const out = poses.filter((p) => corners(p).some(([x, y]) => x < 0 || y < 0 || x > g.W || y > g.H)).length;
  check(out === 0, `U1 ${o}：海底 26 張都在舞台裡（超出 ${out} 張）`);
  let pairs = 0;
  for (let i = 0; i < poses.length; i++) for (let j = i + 1; j < poses.length; j++) if (overlap(corners(poses[i]), corners(poses[j]))) pairs++;
  check(pairs === 0, `U1 ${o}：海底 26 張兩兩不重疊（重疊 ${pairs} 對）→ 左上角點數花色不會被別張蓋住`);
  // 別的元件（他家牌背以 6 張算；手牌以 6 張算）
  const ui: [string, V[]][] = [
    ...(["t", "l", "r", "b"] as const).map((k) => [`名牌${k}`, rect(...g.plate[k], 88, 44)] as [string, V[]]),
    ...(["t", "l", "r"] as const).map((k) => [`牌背${k}`, rect(...g.backs[k], 20 + 5 * 11, 28)] as [string, V[]]),
    ["看板", rect(...g.board)], ["聊天鈕", rect(...g.chat, 44, 44)], ["選單", rect(6, 4, 36, 36)], ["局數", rect(...g.info, 200, 16)],
    ["莊家底牌", rect(...g.tip, 28 + 4 + 34, 39)],
    ...Array.from({ length: 6 }, (_, i) => [`手牌${i}`, corners(handPose(o, i, 6))] as [string, V[]]),
  ];
  const hits: string[] = [];
  poses.forEach((p, i) => { for (const [n, r] of ui) if (overlap(corners(p), r)) hits.push(`${i + 1}↔${n}`); });
  check(hits.length === 0, `U1 ${o}：海底不壓到名牌／牌背／看板／手牌／聊天鈕／選單／局數${hits.length ? `（${hits.slice(0, 6).join("、")}）` : ""}`);
  // 「離看板近的先用」：前 4 個（開局海底）都貼著看板
  const [bx, by, bw, bh] = g.board, cx = bx + bw / 2, cy = by + bh / 2;
  const dist = poses.map((p) => Math.hypot(p.x - cx, p.y - cy));
  check(dist.slice(0, 4).every((d) => d <= Math.min(...dist.slice(4)) + 1), `U1 ${o}：前 4 個位置離看板最近（開局 4 張圍在看板旁邊）`);
  // 角度 3～10 度（直式 3～8 度），而且每次都一樣（常數）
  const maxA = o === "land" ? 10 : 8;
  check(poses.every((p) => Math.abs(p.a) >= 3 && Math.abs(p.a) <= maxA), `U1 ${o}：每個位置轉 3～${maxA} 度`);
}

// ── U2 座位方向 ──
check(spotOf(1, 0) === "r" && spotOf(2, 0) === "t" && spotOf(3, 0) === "l" && spotOf(0, 0) === "b", "U2 自己座位 0：座位 1 在右、2 在上、3 在左");
check(([0, 1, 2, 3] as Seat[]).every((me) => spotOf(((me + 1) % 4) as Seat, me) === "r" && spotOf(((me + 3) % 4) as Seat, me) === "l"), "U2 任何座位：下一家（+1）都在右手邊、上一家在左手邊");

// ── U3 海底位置 ──
const C = (id: string): Card => ({ id, suit: id[0] as Card["suit"], rank: 2 });
{
  let s = [C("H2"), C("H3"), C("H4"), C("H6")];
  const taken = seaTake(s, "H3");
  check(taken[0]?.id === "H2" && taken[1] === null && taken[2]?.id === "H4" && taken[3]?.id === "H6", "U3 吃走第 2 格：那格空出來，其他牌不動");
  const put = seaPut(taken, C("S9"));
  check(put.index === 1 && put.slots[1]?.id === "S9", "U3 新牌放進順序最前面的空位（第 2 格）");
  const put2 = seaPut(put.slots, C("S8"));
  check(put2.index === 4, "U3 沒有空位就放下一個新位置");
  s = put2.slots.filter((c): c is Card => !!c);
  const synced = seaSync(put2.slots, [...s].reverse());
  check(synced.every((c, i) => c?.id === put2.slots[i]?.id), "U3 照 view 對齊（順序不同）時，還在的牌留在原位");
}

// ── U4、U5 試玩頁打完整場 ──
const ids = (x: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(x)) for (const v of x) ids(v, out);
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.id === "string" && typeof o.suit === "string" && typeof o.rank === "number") out.add(o.id);
    for (const v of Object.values(o)) if (typeof v !== "function") ids(v, out);
  }
  return out;
};
let leaks = 0, dealerHad = 0, dealerSteps = 0, finished = 0, sumZero = 0, matches = 0, steps = 0;
for (let k = 0; k < 40; k++) {
  const rng = seeded(1000 + k);
  let m = createMatch({ rounds: 1, baseScore: 5, double130: k % 2 === 0 }, (k % 4) as Seat);
  matches++;
  while (!m.finished) {
    let h: HandState = startHand(m, rng);
    for (let guard = 0; guard < 400 && h.phase !== "settled" && h.phase !== "anomaly"; guard++) {
      const who = actor(h)!;
      const a = botAct(h, who, rng)!;
      const r = apply(h, who, a);
      if (!r.ok) throw new Error(`U5 動作被擋 ${r.error}`);
      h = r.state;
      steps++;
      const cutId = h.cutCard && !h.cutRevealed && h.phase !== "cut" ? h.cutCard.id : null;
      for (const p of [0, 1, 2, 3] as Seat[]) {
        const v = viewFor(h, p);
        const evs: PrEvent[] = eventsFor(r.events, p);
        const disp = dispFromView(v, emptyDisp(p, h.dealer), true);
        const seen = ids([v, evs, { ...disp, floats: Object.fromEntries(Object.entries(disp.floats).map(([key, f]) => [key, f.card])) }]);
        if (p !== h.dealer && cutId && seen.has(cutId)) leaks++;
        if (p === h.dealer && cutId) { dealerSteps++; if (disp.cutTip?.id === cutId) dealerHad++; }
      }
    }
    if (h.phase !== "settled") throw new Error(`U5 這局沒結算：${h.phase}`);
    m = recordHand(m, h);
  }
  finished++;
  if (m.totals.reduce((a, b) => a + b, 0) === 0 && m.history.length === 4) sumZero++;
}
check(leaks === 0, `U4 非莊家：${steps} 步 × 3 家，畫面資料和事件裡都找不到還沒翻開的切到的牌（外洩 ${leaks} 次）`);
check(dealerSteps > 0 && dealerHad === dealerSteps, `U4 莊家：切完到翻開前每一步畫面上都有底牌小牌（${dealerHad}／${dealerSteps}）`);
check(finished === matches, `U5 電腦四家打完 ${matches} 場（1 輪 4 局）都會結束`);
check(sumZero === matches, `U5 每場 4 局、累計總和 0（${sumZero}／${matches}）`);
{
  const m = createMatch({ rounds: 1, baseScore: 1, double130: false }, 3);
  const me: Seat = 0;
  const offer = rigHand(m, "offer", me), forced = rigHand(m, "forced", me), red5 = rigHand(m, "red5", me);
  const go = (x: { hand: HandState; cutIndex: number } | null) => (x ? apply(x.hand, m.dealer, { kind: "cut", index: x.cutIndex }) : null);
  const ro = go(offer), rf = go(forced), rr = go(red5);
  check(!!ro?.ok && ro.state.phase === "redeal" && !!ro.state.redeal?.eligible[me], "U5 rig 可選重洗：切完我有重洗資格");
  check(!!rf?.ok && rf.events.some((e) => e.type === "redeal" && e.kind === "forced"), "U5 rig 強制重洗：切完海底觸發強制重洗");
  check(!!rr?.ok && rr.state.hands[me].some((c) => c.id === "H5") && rr.state.sea.some((c) => c.id === "D5"), "U5 rig 雙紅五：我手上有紅心 5、海底有方塊 5");
}

// ── U6 秒數 ──
{
  check(TIMING.play === 440 && TIMING.hold === 500, `U6 出牌飛 ${TIMING.play} 毫秒（原本 220 的兩倍）、停在目標牌上 ${TIMING.hold} 毫秒`);
  check(TIMING.flipHold === 500 && TIMING.flipFly >= TIMING.play, `U6 翻牌：翻開 ${TIMING.flip}、停 ${TIMING.flipHold}、再飛 ${TIMING.flipFly} 毫秒`);
  const round = TIMING.play + TIMING.hold + TIMING.collect + TIMING.flip + TIMING.flipHold + TIMING.flipFly + TIMING.hold + TIMING.collect;
  check(round === ROUND_MAX_MS && round > 1500 && round <= 4000, `U6 兩次都吃到的回合 ${round} 毫秒（比原本 1.36 秒慢、和十三支一列 1.5 秒同一個量級）`);
  check(TIMING.toSea + TIMING.flip + TIMING.flipHold + TIMING.toSea < round, "U6 都沒吃到的回合比較短");
}

// ── U7 手牌排序 ──
{
  const mk = (id: string, rank: number): Card => ({ id, suit: id[0] as Card["suit"], rank });
  const h = sortHand([mk("CK", 13), mk("H2", 2), mk("SA", 14), mk("D2", 2), mk("S2", 2), mk("HA", 14), mk("C10", 10)]);
  check(h.map((c) => c.id).join(",") === "SA,HA,S2,H2,D2,C10,CK", `U7 A→K、同點照黑桃紅心方塊梅花：${h.map((c) => c.id).join(",")}`);
}

// ── U8 拖曳目標 ──
{
  const o: Orient = "land";
  const sea = [seaPose(o, 0), seaPose(o, 1), seaPose(o, 2)];
  const slots: (Card | null)[] = [C("SA"), C("SB"), C("SC")].map((c, i) => ({ ...c, id: "ABC"[i] }));
  const t1 = dropTarget(o, slots, ["A", "B"], sea[1].x, sea[1].y);
  check(t1.kind === "sea" && t1.id === "B", "U8 放在可吃的 B 中心＝吃 B");
  const t2 = dropTarget(o, slots, ["A", "B"], sea[2].x, sea[2].y);
  check(t2.kind !== "sea", "U8 放在不能吃的 C 上＝不算吃");
  const hp = handPose(o, 0, 6);
  check(dropTarget(o, slots, ["A"], hp.x, hp.y).kind === "hand", "U8 放回手牌區＝取消");
  check(dropTarget(o, slots, ["A"], GEO[o].W / 2, 30).kind === "table", "U8 放在桌面空白＝桌面");
  const flat = { ...sea[0], a: 0 };
  check(hitPose(flat, flat.x + flat.w / 2 + 4, flat.y) && !hitPose(flat, flat.x + flat.w / 2 + 12, flat.y), "U8 命中範圍是牌外擴 6");
  check(dropTarget(o, [null, ...slots.slice(1)], ["B"], sea[0].x, sea[0].y).kind !== "sea", "U8 空格不算目標");
}

// ── U9 結算分組 ──
{
  const mk = (id: string, rank: number): Card => ({ id, suit: id[0] as Card["suit"], rank });
  const cap = [mk("S3", 3), mk("C7", 7), mk("H5", 5), mk("D5", 5), mk("HK", 13), mk("SK", 13), mk("HA", 14), mk("S9", 9)];
  const { scored, blank } = captureGroups(cap);
  const all = [...scored, ...blank];
  check(all.length === 4 && all.every((g) => g.length === 2), "U9 8 張分成 4 組、每組 2 張");
  check(scored.length === 3 && blank.length === 1 && blank[0][0].id === "S3", `U9 有分 3 組在前、沒分 1 組（${blank[0]?.map((c) => c.id).join("")}）在後`);
  const pts = scored.map((g) => points(g[0]) + points(g[1]));
  check(pts.every((p, i) => i === 0 || pts[i - 1] >= p), `U9 有分的組分數高的先：${pts.join("、")}`);
}

// ── U10 第五輪：結算標題字型、雙紅五只出現一處 ──
{
  const css = readFileSync(new URL("../components/gameResult/gameResult.css", import.meta.url), "utf8");
  const title = css.match(/\.gr-title \{[^}]*\}/)?.[0] ?? "";
  check(/sans-serif/.test(title) && !/Songti|MjBrandSerif|Serif TC|[^-]serif/.test(title), "U10 共用結算大標題是黑體（沒有明體、serif）");
  const res = readFileSync(new URL("../components/pickred/PrResult.tsx", import.meta.url), "utf8");
  const round = res.slice(res.indexOf("export function PrRoundResult"), res.indexOf("export function PrFinalResult"));
  check((round.match(/"雙紅五"/g) ?? []).length === 1 && !/bigs\.push\("雙紅五"\)/.test(round), "U10 每局結算的雙紅五只在明細那一行");
}

// ── U11 共用名牌 ──
{
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const GamePlate = (await import("../components/GamePlate")).default;
  const plain = renderToStaticMarkup(createElement(GamePlate, { seat: "b", name: "阿瑋", score: 12 }));
  const pop = renderToStaticMarkup(createElement(GamePlate, { seat: "b", name: "阿瑋", score: 12, scoreKey: 3 }));
  check(/class="gp-sc is-pos">\+12</.test(plain) && !/is-pop/.test(plain), "U11 不給 scoreKey：分數沒有 is-pop（麻將、十三支不變）");
  check(/class="gp-sc is-pos is-pop">\+12</.test(pop) && pop.replace(" is-pop", "") === plain, "U11 給 scoreKey：只多 is-pop，其他一字不差");
  const tbl = readFileSync(new URL("../components/pickred/PrTable.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../components/pickred/pickred.css", import.meta.url), "utf8");
  check(/<GamePlate [^>]*fxSeat=\{seat\}[^>]*on=\{d\.current === seat\}/.test(tbl) && /scoreKey=\{pop\?\.key\}/.test(tbl) && !/pr-gp/.test(tbl + css), "U11 撿紅點名牌用 GamePlate（on、fxSeat、scoreKey），沒有自己的 .pr-gp");
}

console.log(results.join("\n"));
const fails = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fails} 通過，${fails} 失敗`);
if (fails) process.exit(1);
