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
//   U12 音效（決策 39～41、48、54～60）：吃／再吃、金幣分級、A 和雙紅五只播配音、別家小聲、沒有咔咔／鑼／落袋；音效和特效檔都在 public 也都登記長期快取；牌墩翻牌原地（翻牌位置＝牌堆最上面那張）
//   U13 吃 A、雙紅五只放圖、A 三張一樣大、雙紅五用無字版（決策 53、58）
//   U14 通殺、拚零分第二版：音效對齊分鏡點（丙組、甲組）、不配音、5 秒、演出的人和分數從結算排出來
//   U15 他家牌背朝各自方向、飛牌的起點終點；U16 桌布滿版、舞台算法和大老二同一條（決策 141、142）
//   U10 第五輪：三款共用結算大標題是黑體（決策 30）；撿紅點每局結算「雙紅五」只在左欄明細那一行（決策 31）
import { createMatch, recordHand, startHand, viewFor, type Card, type HandState, type PrEvent, type Seat } from "../lib/pickred";
import { captureGroups, dispFromView, emptyDisp, sortHand } from "../components/pickred/disp";
import { points } from "../lib/pickred";
import { BACK, backPose, capPose, dropTarget, flipPose, pilePose, geo, LAND, midShift, rotatedBox, tipPose, hitPose, ROUND_MAX_MS, SEA_SLOTS, SLOT_COUNT, TIMING, handPose, seaPose, seaPut, seaSync, seaTake, spotOf, type Orient, type Pose } from "../components/pickred/layout";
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

// 三種拿法：沒有瀏海／電腦、瀏海在左（右邊往外）、瀏海在右（左邊往外）；數字是 852×393 的位移（決策 150）
const HOLDS: [string, Orient][] = [["沒瀏海", LAND], ["瀏海在左", { el: 0, er: 53.1 }], ["瀏海在右", { el: 53.1, er: 0 }]];
for (const [hold, o] of HOLDS) {
  const g = geo(o);
  const poses = Array.from({ length: SLOT_COUNT }, (_, i) => seaPose(o, i));
  check(SEA_SLOTS.length === 26, `U1 ${hold}：26 個位置`);
  const out = poses.filter((p) => corners(p).some(([x, y]) => x < 0 || y < 0 || x > g.W || y > g.H)).length;
  check(out === 0, `U1 ${hold}：海底 26 張都在舞台裡（超出 ${out} 張）`);
  let pairs = 0;
  for (let i = 0; i < poses.length; i++) for (let j = i + 1; j < poses.length; j++) if (overlap(corners(poses[i]), corners(poses[j]))) pairs++;
  check(pairs === 0, `U1 ${hold}：海底 26 張兩兩不重疊（重疊 ${pairs} 對）→ 左上角點數花色不會被別張蓋住`);
  // 別的元件（他家牌背以 6 張算；手牌以 6 張算）
  const ui: [string, V[]][] = [
    ...(["t", "l", "r", "b"] as const).map((k) => [`名牌${k}`, rect(...g.plate[k], 88, 44)] as [string, V[]]),
    ...(["t", "l", "r"] as const).flatMap((k) => Array.from({ length: 6 }, (_, i) => [`牌背${k}`, corners(backPose(o, k, i))] as [string, V[]])),
    ["看板", rect(...g.board)], ["聊天鈕", rect(...g.chat, 44, 44)], ["選單", rect(47 + 6 - o.el, 2 + 4, 36, 36)], ["局數", rect(...g.info, 200, 16)],
    ["莊家底牌", rect(...g.tip, 28 + 4 + 34, 39)],
    ...Array.from({ length: 6 }, (_, i) => [`手牌${i}`, corners(handPose(o, i, 6))] as [string, V[]]),
  ];
  const hits: string[] = [];
  poses.forEach((p, i) => { for (const [n, r] of ui) if (overlap(corners(p), r)) hits.push(`${i + 1}↔${n}`); });
  check(hits.length === 0, `U1 ${hold}：海底不壓到名牌／牌背／看板／手牌／聊天鈕／選單／局數${hits.length ? `（${hits.slice(0, 6).join("、")}）` : ""}`);
  // 「離看板近的先用」：前 4 個（開局海底）都貼著看板
  const [bx, by, bw, bh] = g.board, cx = bx + bw / 2, cy = by + bh / 2;
  const dist = poses.map((p) => Math.hypot(p.x - cx, p.y - cy));
  check(dist.slice(0, 4).every((d) => d <= Math.min(...dist.slice(4)) + 1), `U1 ${hold}：前 4 個位置離看板最近（開局 4 張圍在看板旁邊）`);
  // 角度 2～6 度（欄距變窄，轉太多會互相壓到），而且每次都一樣（常數）
  check(poses.every((p) => Math.abs(p.a) >= 2 && Math.abs(p.a) <= 6), `U1 ${hold}：每個位置轉 2～6 度`);
  // 滿版（決策 141）：舞台鋪滿螢幕，東西自己排在左右安全區 47 以內；會按的手牌不進下方 21
  const inX = (v: V[]) => v.every(([x]) => x >= 47 - o.el && x <= g.W - 47 + o.er);
  const bad = [...ui, ...poses.map((p, i) => [`海底${i + 1}`, corners(p)] as [string, V[]])].filter(([, v]) => !inX(v)).map(([n]) => n);
  check(g.W === 844 && g.H === 390 && bad.length === 0, `U1 ${hold}：844×390，名牌／牌背／看板／手牌／底牌／選單／局數／聊天鈕／海底都在左右安全線裡${bad.length ? `（${bad.join("、")}）` : ""}`);
  check(g.hand.w === 60 && g.hand.h === 84 && g.hand.y + g.hand.h === g.H - 21, `U1 ${hold}：手牌 60×84，底部正好停在下方安全區上緣`);
  const uiHit: string[] = [];
  for (let i = 0; i < ui.length; i++) for (let j = i + 1; j < ui.length; j++) if (ui[i][0] !== ui[j][0] && overlap(ui[i][1], ui[j][1])) uiHit.push(`${ui[i][0]}↔${ui[j][0]}`);
  check(uiHit.length === 0, `U1 ${hold}：名牌、牌背、看板、手牌、底牌、選單、局數、聊天鈕兩兩不相碰${uiHit.length ? `（${uiHit.slice(0, 6).join("、")}）` : ""}`);

  // U15 他家牌背（決策 142）：30×42、朝各自方向、對家在名牌右邊、左右家在名牌正下方；發牌、出牌用的就是畫面上那一張的位置
  check(BACK.w === 30 && BACK.h === 42 && backPose(o, "t", 0).a === 180 && backPose(o, "l", 0).a === 90 && backPose(o, "r", 0).a === -90, "U15 牌背 30×42，對家 180°、左家 90°、右家 −90°");
  const tb = rotatedBox(backPose(o, "t", 0));
  check(tb.x0 > g.plate.t[0] + 88 && backPose(o, "t", 1).x > backPose(o, "t", 0).x, "U15 對家的牌背在名牌右邊，往右排");
  check((["l", "r"] as const).every((k) => { const p0 = backPose(o, k, 0), b = rotatedBox(p0); return p0.x === g.plate[k][0] + 44 && b.y0 > g.plate[k][1] + 44 && backPose(o, k, 1).y > p0.y; }), "U15 左右家的牌背在名牌正下方，往下排");
  check((["t", "l", "r", "b"] as const).every((k) => { const p = capPose(o, k); return p.x === g.plate[k][0] + 44 && p.y === g.plate[k][1] + 22; }), "U15 收牌飛到名牌正中間");
  check(tipPose(o).x === g.tip[0] + 14, "U15 底牌小牌跟著新位置");
}

// ── U16 滿版 ──
{
  const { fitStage } = await import("../components/gameTable/layout");
  const css = readFileSync(new URL("../components/pickred/pickred.css", import.meta.url), "utf8");
  const read = (f: string) => readFileSync(new URL(`../components/pickred/${f}`, import.meta.url), "utf8");
  const tbl = read("PrTable.tsx"), desk = read("desk.tsx"), room = read("PrRoom.tsx");
  check(/\.pr-root \{[^}]*background: var\(--pr-mat\) center \/ cover no-repeat/.test(css) && !/\.pr-mat \{/.test(css) && !/className="pr-mat"/.test(tbl), "U16 桌布貼在整個螢幕（.pr-root）鋪滿，沒有牌桌大小的桌布層和圓角");
  check(/useFitStage\(EDGE\)/.test(desk), "U16 舞台縮放和大老二同一條算法");
  const g = geo(LAND), names = [["844×390", 844, 390, 47], ["852×393", 852, 393, 59], ["956×440", 956, 440, 62], ["667×375", 667, 375, 0], ["1280×720", 1280, 720, 0]] as const;
  check(names.every(([, w, h, sa]) => { const f = fitStage(w, h, { l: sa, r: sa }); return f.x + 47 * f.s >= sa - 0.01 && f.x + (g.W - 47) * f.s <= w - sa + 0.01 && f.y >= -0.01 && f.y + g.H * f.s <= h + 0.01; }), "U16 五種尺寸換算後，內容都在左右安全區裡、不超出上下");
  check(fitStage(844, 390, { l: 47, r: 47 }).s === 1, "U16 844×390 上是 1 倍（手牌就是 60×84）");
  check(["pr-cutp", "pr-cutmask", "pr-rsmask"].every((k) => new RegExp(`\\.${k} \\{[^}]*box-shadow: 0 0 0 200vmax`).test(css)), "U16 切牌、重洗的壓暗蓋到舞台外面");
  check(/\.pr-fvt-mat \{[^}]*z-index: -1; background: var\(--pr-mat\) center \/ cover/.test(css) && /<div className="pr-fvt-mat" style=\{mat\}/.test(read("PrFx.tsx")), "U16 通殺、拚零分演出時舞台底下墊同一張桌布（集氣光的黑底不會露出來）");
  check(/<RoomGone title=/.test(room) && /className="mjl fixed inset-0[^"]*" data-room-gone/.test(readFileSync(new URL("../components/RoomClosed.tsx", import.meta.url), "utf8")), "U16 「房間已解散」鋪滿整個螢幕，瀏海那一側不露底色");
}

// ── U17 沒有瀏海那一側往外填滿（決策 150） ──
{
  const { fillOf, fitStage } = await import("../components/gameTable/layout");
  const { EDGE } = await import("../components/pickred/layout");
  const near = (a: number, b: number) => Math.abs(a - b) < 0.06;
  // 小宜規格 3-1 的表：[寬, 高, 瀏海側安全區, 位移]
  check(([[844, 390, 47, 40], [852, 393, 59, 53.1], [956, 440, 62, 49.9]] as const).every(([w, h, sa, d]) => {
    const L = { l: sa, r: 10 }, R = { l: 10, r: sa }, st = fitStage(w, h, L), a = fillOf(w, st, L, EDGE), b = fillOf(w, fitStage(w, h, R), R, EDGE);
    return st.s === fitStage(w, h, { l: sa, r: sa }).s && a.el === 0 && near(a.er, d) && b.er === 0 && near(b.el, d);
  }), "U17 三種尺寸、瀏海左右：位移照規格的表，倍數不變");
  const a = geo({ el: 0, er: 50 }), b = geo({ el: 50, er: 0 }), z = geo(LAND);
  const dx = (g: typeof z) => [g.plate.r, g.backs.r, g.chat, g.plate.l, g.backs.l, g.plate.b, g.tip, g.info, g.plate.t, g.backs.t, g.board].map((p, i) => p[0] - [z.plate.r, z.backs.r, z.chat, z.plate.l, z.backs.l, z.plate.b, z.tip, z.info, z.plate.t, z.backs.t, z.board][i][0]).join();
  check(dx(a) === "50,50,50,0,0,0,0,0,25,25,25" && dx(b) === "0,0,0,-50,-50,-50,-50,-50,-25,-25,-25", "U17 右邊那組、左邊那組往外，中間那組移一半");
  check(seaPose({ el: 0, er: 50 }, 3).x - seaPose(LAND, 3).x === 25 && handPose({ el: 50, er: 0 }, 2, 6).x - handPose(LAND, 2, 6).x === -25 && midShift({ el: 50, er: 0 }) === -25, "U17 海底、手牌跟著中間那組移");
  check(a.W === z.W && a.cutStrip === z.cutStrip && a.cutBig === z.cutBig, "U17 切牌、切到的牌照舊置中");
  const fx = readFileSync("components/pickred/PrFx.tsx", "utf8");
  check(!/querySelector|getBoundingClientRect|innerWidth/.test(fx) && /const mat = \{ left: -stage\.x \/ stage\.s/.test(fx), "U17 通殺、拚零分的墊底桌布和名牌位置每次照現在的舞台算，不是開演時量一次");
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
  check(TIMING.play === 440 && TIMING.hold === 400, `U6 出牌飛 ${TIMING.play} 毫秒（原本 220 的兩倍）、停在目標牌上 ${TIMING.hold} 毫秒（決策 57：500 縮短 20%）`);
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
  const o: Orient = LAND;
  const sea = [seaPose(o, 0), seaPose(o, 1), seaPose(o, 2)];
  const slots: (Card | null)[] = [C("SA"), C("SB"), C("SC")].map((c, i) => ({ ...c, id: "ABC"[i] }));
  const t1 = dropTarget(o, slots, ["A", "B"], sea[1].x, sea[1].y);
  check(t1.kind === "sea" && t1.id === "B", "U8 放在可吃的 B 中心＝吃 B");
  const t2 = dropTarget(o, slots, ["A", "B"], sea[2].x, sea[2].y);
  check(t2.kind !== "sea", "U8 放在不能吃的 C 上＝不算吃");
  const hp = handPose(o, 0, 6);
  check(dropTarget(o, slots, ["A"], hp.x, hp.y).kind === "hand", "U8 放回手牌區＝取消");
  check(dropTarget(o, slots, ["A"], geo(o).W / 2, 30).kind === "table", "U8 放在桌面空白＝桌面");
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

// ── U12 音效、特效檔、翻牌位置 ──
{
  const { SFX, landingCues } = await import("../components/pickred/sfx");
  const { FX_MS, fxSrc } = await import("../components/pickred/PrFx");
  const { existsSync } = await import("node:fs");
  const C = (id: string): Card => ({ id, suit: id[0] as Card["suit"], rank: ({ A: 14, K: 13, Q: 12, J: 11, T: 10 } as Record<string, number>)[id.slice(1)] ?? Number(id.slice(1)) });
  const names = (l: { s: string }[]) => l.map((x) => x.s).join("+");
  const L = (a: string, b: string | null, mine = true, red5 = false, again = false) => landingCues(C(a), b ? C(b) : null, { mine, red5, again });
  check(L("H3", null).length === 0 && !("tile" in SFX), "U12 沒吃到不出聲，全場不用麻將出牌的咔咔聲（決策 56）");
  check(names(L("S3", "C7")) === "chi" && names(L("S3", "C7", true, false, true)) === "chiAgain", "U12 吃到 0～9 分：「吃」；翻開的牌又吃到：「再吃」（決策 55）");
  check(SFX.chi === "/mahjong-fx/voice/mjv-chi.v1.mp3" && SFX.chiAgain === SFX.chi, "U12 「吃」「再吃」都播麻將的「吃」（決策 69）");
  check(names(L("H4", "D6")) === "chi+coin1" && names(L("HK", "SK")) === "chi+coin1", "U12 這一手 10～19 分：吃＋小金幣");
  check(names(L("HT", "DT")) === "chi+coin20" && SFX.coin20.endsWith("pr-sfx-coin20-b.v1.mp3") && !("register" in SFX), "U12 這一手 20 分以上：吃＋爆金幣 B，不接收銀機（決策 63）");
  check(names(L("HA", "C9")) === "vARed" && names(L("SA", "H9")) === "vASpade" && names(L("CA", "D9")) === "vAClub" && names(L("DA", "S9", true, false, true)) === "vARed", "U12 吃 A：只播老闆的配音，不疊其他音效（決策 60）");
  check(names(L("H5", "D5", true, true)) === "vRed5", "U12 雙紅五：只播老闆的配音");
  check(L("HT", "DT", false).every((x, i) => Math.abs(x.vol - L("HT", "DT")[i].vol * 0.7) < 1e-3), "U12 別家的聲音 ×0.7");
  const play = readFileSync(new URL("../components/pickred/PrPlay.tsx", import.meta.url), "utf8");
  check(!/resultCues|"gong"|"tile"/.test(play) && !/gong|jackpot|register|coinStack/.test(Object.keys(SFX).join()), "U12 結算不播鑼和落袋（決策 54）");
  const imm = JSON.parse(readFileSync(new URL("../scripts/immutable-assets.json", import.meta.url), "utf8")) as Record<string, string>;
  const { finaleSrc, FINALE_PARTS } = await import("../components/pickred/PrFx");
  const parts = (["tongsha", "zero"] as const).flatMap((k) => FINALE_PARTS.flatMap((p) => [finaleSrc(k, p), finaleSrc(k, p, true)]));
  const files = [...new Set([...Object.values(SFX), ...(Object.keys(FX_MS) as (keyof typeof FX_MS)[]).flatMap((k) => [fxSrc(k), fxSrc(k, true)]), ...parts])];
  const miss = files.filter((f) => !existsSync(new URL(`../public${f}`, import.meta.url)) || !(f in imm));
  check(files.length === 20 + 12 + 20 && miss.length === 0, `U12 音效 20、特效 12＋分鏡 20 個檔都在 public 且登記長期快取（缺 ${miss.join("、") || "0"}）`);
  const lic = readFileSync(new URL("../public/tiles/pickred/sfx/Freesound-CC0-License.txt", import.meta.url), "utf8");
  const fs = Object.values(SFX).filter((f) => /coin20|tongsha|zero/.test(f)).map((f) => f.split("/").pop()!);
  check(fs.length === 7 && fs.every((f) => lic.includes(f)) && /CC0/.test(lic), "U12 新加的 7 個 Freesound 音效都列在授權檔裡（CC0）");
  for (const [, o] of HOLDS) {
    const fp = flipPose(o), pp = pilePose(o);
    check(fp.x === pp.x && fp.y === pp.y && fp.w === pp.w && fp.h === pp.h && fp.up, "U12 牌墩翻牌：翻開的牌就在牌堆上、一樣大（原地翻面，不是浮上來）");
  }
}

// ── U13 吃 A、雙紅五只放圖 ──
{
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: PrFx, FX_MS, fxSrc } = await import("../components/pickred/PrFx");
  const html = (k: "a-red" | "a-spade" | "a-club" | "red5") => renderToStaticMarkup(createElement(PrFx, { kind: k, stage: { orient: LAND, s: 1, x: 0, y: 0 }, me: 0 }));
  const one = (["a-red", "a-spade", "a-club", "red5"] as const).every((k) => (html(k).match(/<img /g) ?? []).length === 1 && (html(k).match(/<div/g) ?? []).length === 1);
  check(one, "U13 吃 A 三級、雙紅五：只有一張圖（沒有壓暗、光、光環、金幣、煙火）");
  check(html("a-red").replace(/a-red/g, "x") === html("a-club").replace(/a-club/g, "x") && FX_MS["a-red"] === FX_MS["a-club"] && FX_MS["a-spade"] === FX_MS["a-club"], "U13 吃 A 三張一樣大、一樣長（決策 53）");
  check(fxSrc("red5").includes("pr-fx-red5.v2"), "U13 雙紅五用無字版 v2（決策 58）");
}

// ── U14 通殺、拚零分第二版（決策 51、64、65） ──
{
  const { finaleCues, FINALE_WORD_AT, SFX } = await import("../components/pickred/sfx");
  const { finaleCast, FINALE_MS, FX_MS } = await import("../components/pickred/PrFx");
  const at = (l: { s: string; at: number }[]) => l.map((x) => `${x.s}@${x.at}`).join(" ");
  check(at(finaleCues("tongsha")) === `tsOpen@0 tsReveal@2150 tsWord@${FINALE_WORD_AT}` && FINALE_WORD_AT === 2970, "U14 通殺丙組：重擊 0、勝利號角 2150（切全景）、金幣 2970（字樣落地）");
  check(at(finaleCues("zero")) === "zOpen@0 zReveal@2150 zCoins@2450 thud@2970", "U14 拚零分甲組：旋風 0、咻 2150、金幣掃走 2450、咚 2970");
  check([...finaleCues("tongsha"), ...finaleCues("zero")].every((c) => !/\/voice\//.test(SFX[c.s])), "U14 兩個演出都不配音、不用笑聲");
  check(at(finaleCues("tongsha", true)) === "tsWord@200" && at(finaleCues("zero", true)) === "thud@200", "U14 減少動態效果：只留字樣那一聲");
  check(FX_MS.tongsha === 5000 && FX_MS.zero === 5000 && FINALE_MS === 5000, "U14 演出總長 5 秒");
  const names = ["甲", "乙", "丙", "丁"];
  const ts = finaleCast({ kind: "tongsha", final: [-140, -140, 420, -140], items: [{ key: "tongsha", seat: 2 }] }, names)!;
  check(ts.winners.map((w) => w.seat).join() === "2" && ts.win === 420 && ts.losers.map((l) => `${l.seat}${l.name}${l.amount}`).join() === "3丁-140,0甲-140,1乙-140", "U14 三家順序＝贏家的下家、對家、上家；分數用實際結算（已乘底分）");
  const dz = finaleCast({ kind: "doubleZero", final: [-70, 70, -70, 70], items: [{ key: "double130" }, { key: "doubleZero", seats: [1, 3] }] }, names)!;
  check(dz.winners.map((w) => w.seat).join() === "1,3" && dz.losers.map((l) => l.seat).join() === "2,0" && dz.win === 70, "U14 雙零分：兩個贏家、反應格只有輸的兩家");
}

console.log(results.join("\n"));
// ---------- 雙紅五演出只看這一手互吃（老闆決策 75） ----------
{
  const desk = readFileSync("components/pickred/desk.tsx", "utf8");
  check(/const red5 = isRedFivePair\(c, t\);/.test(desk) && !/red5Ref/.test(desk), "U15 雙紅五演出＝這一手 ♥5、♦5 互吃（isRedFivePair），不再記『同一家拿到兩張紅 5』");
}

// ---------- 輪到自己出牌：金暈＋太久沒出牌提醒（老闆決策 115） ----------
{
  const tbl = readFileSync("components/pickred/PrTable.tsx", "utf8");
  const css = readFileSync("components/pickred/pickred.css", "utf8");
  const tr = readFileSync("components/pickred/turnRemind.ts", "utf8");
  const shake = readFileSync("lib/gameTable/remindShake.ts", "utf8");
  const { SFX } = await import("../components/pickred/sfx");
  check(/turn: d\.handTap/.test(tbl) && /usePrTurnRemind\(d\.handTap\)/.test(tbl),
    "U16 提醒只在 handTap（真人、出牌階段、輪到自己）；輪到別人、出完牌就沒有");
  check(!/is-turn/.test(tbl + css), "U16 整排手牌金暈 is-turn 已拿掉（決策 120）");
  check(/createTurnReminder\(prRemind\)/.test(tr) && /from "@\/lib\/gameTable\/tableSound"/.test(tr), "U16 計時共用麻將 createTurnReminder（同 REMIND_MS 6 秒、最多 REMIND_MAX 3 次）");
  check(SFX.remind === "/mahjong-fx/s/turn-remind.mp3" && /play\("remind", 1\)/.test(tr) && /gameVibrate\(REMIND_VIBRATE_MS\)/.test(tr), "U16 提醒音＝麻將 turn-remind.mp3（走共用互動音效）、手機短震跟共用震動開關");
  const buzz = /@keyframes pr-remind-buzz \{([^}]*\}){3}/.exec(css)?.[0] ?? "";
  check(/shakeHandForRemind\(`\[\$\{MY_TURN_ATTR\}\]`, SHAKE_CLASS\)/.test(tr) && /\.pr-card\.pr-remind-shake:not\(\.is-dragging\) \{ animation: pr-remind-buzz \.45s linear both; \}/.test(css)
    && !/pr-remind-shake > img/.test(css) && /translate: -2px 0/.test(buzz) && /translate: 2px 0/.test(buzz) && !/transform/.test(buzz)
    && /prefers-reduced-motion: reduce\) \{ \.pr-card\.pr-remind-shake \{ animation: none !important; \}/.test(css),
    "U16 手牌輕抖套在整張牌上（連 is-gold 金框一起，決策 121）：用 translate 疊在位置 transform 上、±2px .45 秒同麻將；拖曳中不抖；減少動態效果不抖");
  check(/shakeHandForRemind\(selector = "\[data-mj-myhand\]", cls = CLASS\)/.test(shake) && /const CLASS = "mj-remind-shake";/.test(shake), "U16 麻將不帶參數照舊抖 [data-mj-myhand]、mj-remind-shake");
}

// ---------- 能吃的手牌金框（老闆決策 120） ----------
{
  const { eatableHand, liftCard } = await import("../components/pickred/disp");
  const tbl = readFileSync("components/pickred/PrTable.tsx", "utf8");
  const C = (id: string): Card => ({ id, suit: id[0] as Card["suit"], rank: ({ A: 14, K: 13, Q: 12, J: 11, T: 10 } as Record<string, number>)[id.slice(1)] ?? Number(id.slice(1)) });
  const base = { ...emptyDisp(0, 0), hand: ["S3", "H7", "DK", "C9", "SA"].map(C), sea: [C("D7"), null, C("SK"), C("H3"), C("C2")], handTap: true };
  // 海底 7、K、3、2：手牌 3＋7、7＋3、K＝K、9 吃不到（要 1＝A，海底沒有）、A 要 9（海底沒有）
  check(eatableHand(base).join() === "S3,H7,DK", `U17 輪到自己：只有海底有牌可吃的手牌加金框（${eatableHand(base).join()}）`);
  check(eatableHand({ ...base, sea: [C("C4"), C("SQ")] }).length === 0, "U17 桌上沒牌可吃：整排都沒框");
  check(eatableHand({ ...base, handTap: false }).length === 0, "U17 不是自己回合（別人出牌、翻牌、觀看、出完牌）都沒有金框");
  const two = { ...base, sea: [C("D7"), C("S7"), C("SK")] };
  const lifted = liftCard(two, C("S3"))!;
  check(eatableHand(two).join() === "S3,DK" && !!lifted && eatableHand(lifted).length === 0, "U17 多張可吃點了浮起來時，只留浮起那張的金框，其他手牌不搶");
  check(/const eatable = drag \? \[\] : eatableHand\(d\)/.test(tbl) && /cls: lifted \|\| eatable\.includes\(c\.id\) \? "is-gold"/.test(tbl), "U17 金框沿用 is-gold；拖曳中不標手牌（只看拖的那張對海底的金框）");
}

// ── U18 同一個動作分成兩批（2026-12-16，同觀戰 W11b）：正式站事件逐一送、自己送出時也先播收到的前半批，舊寫法 b.sv > ps 把後半批（翻牌、換人）丟掉直接照 state 畫 ──
{
  const room = readFileSync(new URL("../components/pickred/PrRoom.tsx", import.meta.url), "utf8");
  check(/b\.sv > ps \|\| \(b\.sv === ps && moreOf\.current\)/.test(room) && /if \(b\.sv === ps\) \{ queue\.current\.shift\(\); try \{ await playBatch\(b\)/.test(room), "U18 同一版晚到的後半批接著播");
  check(/moreOf\.current = false/.test(room.slice(room.indexOf("const snapTo"), room.indexOf("const playBatch"))) && /moreOf\.current = !b\.events\.some\(\(e\) => LAST_EVENTS\.has/.test(room), "U18 照 state 畫過的同一版不重播；播完一批看有沒有換人／結算／異常");
  check(/if \(moreOf\.current\) snapTimer\.current = setTimeout\([^]*?TAIL_WAIT_MS\)/.test(room), "U18 還沒收到換人／結算／異常：先等 TAIL_WAIT_MS 再照 state 對齊");
}

const fails = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fails} 通過，${fails} 失敗`);
if (fails) process.exit(1);
