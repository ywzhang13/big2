// 大老二橫拿牌桌＋建房底分（決策 126、127；components/big2）：
//   C 建房：底分選項和說明、自訂 1～100、送出的 baseScore 是數字（真的丟進建房 API 的驗證）、失敗顯示伺服器的 message
//   S 結算：底分 10 的分數、累計正確；底分 5 和原本一樣
//   A 牌面：52 張牌都對到存在的圖檔（手機小圖、桌機原圖）、沒有重複
//   L 版面：1～13 張手牌都在範圍內、每張露出寬度在三種尺寸都 ≥ 24px；舞台等比、不超出畫面、不進安全區
//   B 三家牌背（決策 132、133）：張數＝剩餘張數、每張中心和角度、少牌時往哪邊收、張數小數字的位置和變紅
//   P 三種牌 4：3：2、出牌區在桌布空白處、字都在牌下面（決策 133）
//   T 牌桌畫面：底分、共用名牌、輪到誰、手牌一排、按鈕能不能按
//   W 接線：頁面、等待室、結算、預覽頁開關
//   V 玩家這側的觀戰（阿妍規劃 B9；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉2-1）：名牌眼睛、申請卡位置、選單、只在開局後有帳號的座位
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";
// 元件會 import .css：測試裡當成空模組
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }
export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }`));
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { BIG2_SECTIONS, createBody, createError, joinError, roundResults, waitingSummary } = await import("../components/big2/room");
const { sectionValue } = await import("../components/gameLobby/GameLobby");
const { BACK, big2CardSrc, EDGE, backCenters, countPos, fillOf, fitStage, HAND, handXs, NO_FILL, platePos, STAGE_W, STAGE_H } = await import("../components/gameTable/layout");
const { sizedCardUrl } = await import("../components/gameTable/cardArt");
const { ALL_CARDS } = await import("../lib/big2/constants");
const { isBig2BaseScore } = await import("../lib/big2/scoring");
const { detectCombo } = await import("../lib/big2/combo");
const { default: Big2Table } = await import("../components/big2/Big2Table");
const { cardFallbackSrc } = await import("../components/big2/cardFallback");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const eq = (a: unknown, e: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(e), JSON.stringify(a) === JSON.stringify(e) ? m : `${m}\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------- C ----------
const rounds = BIG2_SECTIONS[0], base = BIG2_SECTIONS[1];
ok(BIG2_SECTIONS.length === 2 && rounds.kind === "single" && rounds.title === "局數" && rounds.options.join() === "4,8,16" && rounds.value === 8 && rounds.unit === "局" && base.kind === "custom" && base.options.join() === "1,5,10" && base.value === 5 && base.min === 1 && base.max === 100 && base.title === "底分",
  "C1 建房：局數 4／8／16 預設 8 在上、底分 1／5／10＋自訂 1～100、預設 5、標題只有「底分」（畫面不放引導文字，決策 134）");
const sent = (st: { value: number; custom: boolean; text: string }) => { const v = sectionValue(base, st); return v === null ? null : JSON.parse(JSON.stringify(createBody("host1", { hands: 16, base: v }))) as { hostId: string; totalHands: unknown; baseScore: unknown }; };
const picks = [{ value: 5, custom: false, text: "5" }, { value: 1, custom: false, text: "5" }, { value: 10, custom: false, text: "5" }, { value: 5, custom: true, text: "37" }, { value: 5, custom: true, text: "100" }].map(sent);
eq(picks, [5, 1, 10, 37, 100].map((baseScore) => ({ hostId: "host1", totalHands: 16, baseScore })), "C2 送出的底分照選的（含自訂打字）");
ok(picks.every((p) => typeof p!.baseScore === "number" && isBig2BaseScore(p!.baseScore)), "C3 baseScore 是數字，通過伺服器同一個檢查");
eq(["0", "101", "", "5.5", "abc"].map((text) => sent({ value: 5, custom: true, text })), [null, null, null, null, null], "C4 自訂 0、101、空白、小數、文字：不能建房");
eq([createError({ error: "bad_base_score", message: "底分要是 1～100 的整數" }), createError({ error: "無法產生房間代碼，請重試" }), createError({})], ["底分要是 1～100 的整數", "無法產生房間代碼，請重試", "建立房間失敗"], "C5 建房失敗顯示伺服器的 message，不顯示英文代碼");
eq([joinError(400, { error: "房間已滿" }), joinError(404, { error: "找不到房間" }), joinError(403, { error: "kicked", message: "你已被房主請出這間房，不能再加入" }), joinError(500, {})],
  ["這房已經坐滿了", "找不到這個房號", "你已被房主請出這間房，不能再加入", "加入失敗"], "C6 加入失敗的話和撿紅點一樣");
eq([waitingSummary({ totalHands: 4, baseScore: 10 }), waitingSummary({ totalHands: null, baseScore: 5 })], [["4局", "底分 10"], ["底分 5"]], "C7 等人畫面寫局數、底分；舊房沒有局數就只寫底分");

// ---------- S ----------
const P = (finish: number) => [0, 1, 2, 3].map((seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, cardCount: 0, isFinished: seat === finish, finishOrder: seat === finish ? 1 : undefined }));
// p1 剩 3 張：3×底分；p2 剩 8 張（×2）、p3 剩 2 張含一張 2（×2）
const hands = { p0: [], p1: ["3C", "4D", "5S"], p2: ["3D", "4C", "5D", "6C", "7D", "8C", "9D", "10C"], p3: ["6S", "2H"] };
const total = { p0: 0, p1: -15, p2: 40, p3: -25 };
const at = (b: number) => roundResults({ players: P(0), finishedHands: hands, scores: total }, b).map((r) => [r.roundScore, r.score]);
eq(at(10), [[230, 230], [-30, -45], [-160, -120], [-40, -65]], "S1 底分 10：−30、−160、−40，贏家 +230，累計跟著加");
eq(at(5), [[115, 115], [-15, -30], [-80, -40], [-20, -45]], "S2 底分 5：和原本一樣（剛好是底分 10 的一半）");

// ---------- A ----------
const urls = ALL_CARDS.map(big2CardSrc);
const missing = urls.flatMap((u) => [sizedCardUrl(u, true), sizedCardUrl(u, false)]).filter((u) => !existsSync(new URL(`../public${u}`, import.meta.url)));
ok(ALL_CARDS.length === 52 && new Set(urls).size === 52 && missing.length === 0, `A1 52 張牌對到 52 個不同的圖，手機、桌機兩種尺寸 104 個檔都存在${missing.length ? `（缺 ${missing.join()}）` : ""}`);
eq(["3C", "10H", "JS", "QD", "KC", "AH", "2S"].map((c) => big2CardSrc(c).split("/").at(-1)!.split(".")[0]), ["club-3", "heart-10", "spade-j", "diamond-q", "club-k", "heart-a", "spade-2"].map((n) => `card-front-${n}`), "A2 花色、點數沒有對錯");

// ---------- L ----------
const sizes = [[844, 390], [667, 375], [1280, 720]] as const;
let minShow = Infinity, inside = true;
for (let n = 1; n <= 13; n++) {
  const xs = handXs(n);
  inside &&= xs.length === n && xs[0] >= HAND.left - 0.01 && xs[n - 1] + HAND.w <= HAND.right + 0.01;
  for (let i = 1; i < n; i++) minShow = Math.min(minShow, xs[i] - xs[i - 1]);
}
ok(inside && minShow === 46, `L1 1～13 張都在 64～680 之間，每張至少露出 ${minShow}px`);
ok(sizes.every(([w, h]) => minShow * fitStage(w, h, { l: 0, r: 0 }).s >= 24), "L2 844×390、667×375、1280×720：露出寬度換算後都 ≥ 24px");
const fits = [...sizes.map(([w, h]) => [w, h, 0] as const), [844, 390, 47] as const, [852, 393, 59] as const, [932, 430, 59] as const];
ok(fits.every(([w, h, sa]) => { const f = fitStage(w, h, { l: sa, r: sa }); return f.x >= -0.01 && f.y >= -0.01 && f.x + STAGE_W * f.s <= w + 0.01 && f.y + STAGE_H * f.s <= h + 0.01 && f.x + 47 * f.s >= sa - 0.01; }),
  "L3 舞台等比縮放、不超出畫面；iPhone（安全區 47、59）左右的東西不進安全區");

// ---------- E：沒有瀏海那一側往外填滿（決策 150） ----------
const near = (a: number, b: number) => Math.abs(a - b) < 0.06;
// 小宜規格 2-1 的表：[寬, 高, 瀏海側安全區, 瀏海在左的 er, 瀏海在右的 el]
const PHONES = [[844, 390, 47, 37, 43], [852, 393, 59, 50.1, 56.1], [956, 440, 62, 46.9, 52.9]] as const;
ok(PHONES.every(([w, h, sa, er, el]) => {
  const L = { l: sa, r: 10 }, R = { l: 10, r: sa }, st = fitStage(w, h, L), a = fillOf(w, st, L), b = fillOf(w, fitStage(w, h, R), R);
  return st.s === fitStage(w, h, { l: sa, r: sa }).s && a.el === 0 && near(a.er, er) && b.er === 0 && near(b.el, el)
    && near(w - (st.x + (EDGE.r + a.er) * st.s), 10) && near(st.x + (EDGE.l - b.el) * st.s, 10);
}), "E1 三種尺寸、瀏海左右：位移照規格的表，倍數不變，最外緣離螢幕邊剛好 10");
ok([[667, 375, 0], [1280, 720, 0], [852, 393, 59]].every(([w, h, sa]) => { const f = fillOf(w, fitStage(w, h, { l: sa, r: sa }), { l: sa, r: sa }); return f.el === 0 && f.er === 0; }), "E2 沒有瀏海、電腦、角度讀不到（兩邊一樣寬）：不移");
const right = { el: 0, er: 50 }, left = { el: 50, er: 0 };
ok(Array.from({ length: 13 }, (_, i) => i + 1).every((n) => [NO_FILL, right, left].every((f) => { const x = handXs(n, f); return x[0] >= HAND.left - f.el - 0.01 && x[n - 1] + HAND.w <= HAND.right + f.er + 0.01; })) && near(handXs(13, right)[1] - handXs(13, right)[0], 46 + 50 / 12) && handXs(5, right)[0] === handXs(5)[0],
  "E3 手牌 13 張時多出來的寬度平均分給每張；張數少時照舊置中");
eq((["t", "l", "r", "b"] as const).map((k) => [platePos(k, right).left - platePos(k, NO_FILL).left, platePos(k, left).left - platePos(k, NO_FILL).left]), [[0, 0], [0, -50], [50, 0], [0, -50]], "E4 名牌：右家往右，左家、自己往左，對家不動");
eq((["t", "l", "r"] as const).map((k) => [backCenters(k, 3, right)[0].x - backCenters(k, 3)[0].x, backCenters(k, 3, left)[0].x - backCenters(k, 3)[0].x]), [[0, 0], [0, -50], [50, 0]], "E4 牌背跟著名牌，對家不動");
eq([countPos("r", 3, right), countPos("l", 3, left), countPos("t", 3, right)], [{ top: 119, right: 139 }, { top: 119, left: 145 }, countPos("t", 3)], "E4 張數跟著牌背");

// ---------- T ----------
type S = Parameters<typeof Big2Table>[0]["state"];
const full = ["AH", "2S", "3C", "4D", "5S", "6H", "7C", "7H", "9S", "10H", "JC", "QD", "KS"];
const st = (o: Partial<S> = {}): S => ({ players: [["老闆", 13], ["小美", 2], ["阿明", 8], ["小華", 4]].map(([name, cardCount], seat) => ({ id: `p${seat}`, name: name as string, seat, cardCount: cardCount as number, isFinished: false })),
  mySeat: 0, myId: "p0", myHand: full, currentTurn: 0, lastPlay: { seat: 2, cards: ["9C", "9D"], combo: detectCombo(["9C", "9D"])!, playerName: "阿明" }, scores: { p0: 0, p1: -15, p2: 35, p3: -20 }, ...o });
const draw = (o: Partial<S> = {}, baseScore = 10) => renderToStaticMarkup(createElement(Big2Table, { state: st(o), baseScore, myName: "老闆", onPlay: () => ({ success: true }), onPass: () => {} }));
/** 某一家的共用名牌整塊 HTML */
const plate = (h: string, side: string) => new RegExp(`<div class="gp[^>]*data-seat="${side}".*?</div>`).exec(h)?.[0] ?? "";
const px = (tag: string, k: string) => { const m = new RegExp(`[";]${k}:(-?[\\d.]+)px`).exec(tag); return m ? Number(m[1]) : null; };
const mine = draw(), wait = draw({ currentTurn: 2 }), free = draw({ lastPlay: null });
ok(mine.includes("底分 10") && (mine.match(/data-b2-hand=/g) ?? []).length === 13, "T1 右上角底分 10、手牌 13 張");
ok(/小美/.test(plate(mine, "r")) && /阿明/.test(plate(mine, "t")) && /小華/.test(plate(mine, "l")), "T2 座位：下一家在右、對家在上、上一家在左（和原本一樣）");
ok(/\+35</.test(plate(mine, "t")) && /−15</.test(plate(mine, "r")) && /−20</.test(plate(mine, "l")) && />老闆</.test(plate(mine, "b")) && !/張|<img/.test((["t", "l", "r", "b"] as const).map((k) => plate(mine, k)).join("")),
  "T3 四家都是共用名牌：只有頭像、名字、累計分數，沒有牌背小圖和「N 張」");
eq((["t", "l", "r", "b"] as const).map((k) => [px(plate(mine, k), "left"), px(plate(mine, k), "top")]), [[223, 4], [53, 106], [709, 106], [53, 212]], "T3 名牌位置照規格（對家、左、右、自己）");
ok(!/b2-me|b2-plate/.test(mine + src("components/big2/big2.css")) && !existsSync(new URL("../components/PlayerSlot.tsx", import.meta.url)), "T3 自己那一行文字、舊名牌和樣式都拿掉了");
const onSeats = (h: string) => [...h.matchAll(/<div class="gp[^"]* on"[^>]*data-seat="(\w)"/g)].map((m) => m[1]).join();
eq([0, 1, 2, 3].map((currentTurn) => onSeats(draw({ currentTurn }))), ["b", "r", "t", "l"], "T4 輪到誰：只有那一家的名牌是金色（自己也一樣）");
ok(mine.includes("輪到你出牌") && wait.includes("等待 阿明"), "T4 中間提示：「輪到你出牌」「等待 阿明」");

// ---------- B ----------
// 預期值照規格第三版第 4、5 節的表直接寫死，不用 layout.ts 的函式算。每張中心 = first + step × i（DOM 順序，後面的疊在上面）
type Spec = { rot: number; first: [number, number]; step: [number, number]; cnt: [number | null, number | null, number] }; // cnt：left、right、top
const SPEC: Record<number, Record<string, Spec>> = Object.fromEntries(([[13, 90, 512, 532], [8, 52.5, 437, 457], [3, 15, 362, 382], [1, 0, 332, 352]] as const).map(([n, half, topFirst, topCnt]) => [n, {
  l: { rot: 90, first: [168, 128 - half], step: [0, 15], cnt: [195, null, 119] }, // 由上往下，以 y 128 為中心收
  r: { rot: -90, first: [682, 128 + half], step: [0, -15], cnt: [null, 189, 119] }, // 由下往上
  t: { rot: 180, first: [topFirst, 26.4], step: [-15, 0], cnt: [topCnt, null, 17] }, // 由右往左，最左邊那張中心永遠 332
}]));
for (const n of [13, 8, 3, 1]) {
  const h = draw({ players: st().players.map((p) => ({ ...p, cardCount: n })) });
  const bad: string[] = [];
  for (const [side, e] of Object.entries(SPEC[n])) {
    const backs = [...h.matchAll(new RegExp(`<img[^>]*data-b2-back="${side}"[^>]*>`, "g"))].map((m) => m[0]);
    const cnt = new RegExp(`<span[^>]*data-b2-count="${side}"[^>]*>[^<]*`).exec(h)?.[0] ?? "";
    const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 0.01;
    if (backs.length !== n || !backs.every((b, i) => near(px(b, "left"), e.first[0] + e.step[0] * i - 16) && near(px(b, "top"), e.first[1] + e.step[1] * i - 22.4))) bad.push(`${side} 中心`);
    if (!backs.every((b) => b.includes(`transform:rotate(${e.rot}deg)`))) bad.push(`${side} 角度`);
    if (!backs.every((b) => /src="\/tiles\/thirteen\/card-back/.test(b))) bad.push(`${side} 牌背圖`);
    if (!cnt.endsWith(`>${n}`) || !cnt.includes(`剩 ${n} 張"`) || /is-low/.test(cnt) !== n <= 3 || /rotate/.test(cnt) || JSON.stringify([px(cnt, "left"), px(cnt, "right"), px(cnt, "top")]) !== JSON.stringify(e.cnt)) bad.push(`${side} 數字`);
  }
  ok(bad.length === 0, `B1 三家都剩 ${n} 張：牌背各 ${n} 張，中心和角度（左 90°、右 −90°、對家 180°）照規格，左右家往 y 128 收、對家左端固定 316，數字 ${n} 不轉向${n <= 3 ? "（紅）" : ""}${bad.length ? `——不對：${bad.join("、")}` : ""}`);
}
{
  const h = draw({ players: st().players.map((p, i) => ({ ...p, cardCount: [13, 4, 0, 2][i] })) });
  const n = (side: string) => h.split(`data-b2-back="${side}"`).length - 1;
  ok(n("r") === 4 && n("t") === 0 && n("l") === 2 && !h.includes('data-b2-count="t"'), "B2 三家張數不同各畫各的；0 張時牌背和數字都不畫");
  ok(/b2-cnt"[^>]*剩 4 張/.test(h) && /b2-cnt is-low"[^>]*剩 2 張/.test(h), "B3 剩 4 張不變紅、剩 2 張變紅");
}

// ---------- P ----------
const css = src("components/big2/big2.css");
{
  const play = (cards: string[]) => draw({ lastPlay: { seat: 2, cards, combo: detectCombo(cards)!, playerName: "阿明" } });
  const box = /\.b2-play \{ left: (\d+)px; top: (\d+)px; width: 300px; height: 96px;/.exec(css)!.slice(1).map(Number); // 出牌區左上角
  const area = (h: string) => /<div class="b2-play"[^>]*data-b2-play-area="cards".*?出的<\/span><\/div><\/div>/.exec(h)?.[0] ?? "";
  const lefts = (h: string) => [...area(h).matchAll(/<div style="left:([\d.]+)px;top:([\d.]+)(?:px)?"><img[^>]*width:48px;height:([\d.]+)px/g)].map((m) => [Number(m[1]) + box[0], Number(m[2]) + box[1], Math.round(Number(m[3]) * 10) / 10]);
  eq([["9C"], ["9C", "9D"], ["9C", "9D", "9H", "4S", "4C"]].map((c) => lefts(play(c))), [[398], [383, 413], [338, 368, 398, 428, 458]].map((xs) => xs.map((x) => [x, 128, 67.2])), "P1 出 1、2、5 張：每張 48×67.2、y 128、整組置中在 x 422");
  const hand = /data-b2-hand="AH"><img[^>]*width:(\d+)px;height:([\d.]+)px/.exec(mine), bk = /\.b2-bk \{ width: (\d+)px; height: ([\d.]+)px/.exec(css);
  eq([Number(hand?.[1]), 48, Number(bk?.[1])], [64, 48, 32], "P2 手牌、出的牌、牌背寬 64：48：32（4：3：2）");
  ok(Math.abs(Number(hand?.[2]) - 64 * 1.4) < 0.01 && Number(bk?.[2]) === 44.8 && BACK.w === 32 && BACK.h === 44.8, "P2 高都是寬的 1.4 倍，牌背的 CSS 和 layout.ts 同一個大小");
  ok(/(<div style="left:[^>]*><img[^>]*><\/div>)<div class="b2-said"><span class="b2-combo">葫蘆<\/span><span class="b2-who">阿明 出的<\/span><\/div><\/div>$/.test(area(play(["9C", "9D", "9H", "4S", "4C"]))) && /\.b2-said \{[^}]*top: 72px;[^}]*display: flex/.test(css), "P3 牌型和「誰出的」在牌下面同一列");
ok(/data-b2-wait=""/.test(area(play(["9C"]))) && /\.b2-play\[data-b2-wait\] \{ visibility: hidden; \}/.test(css) && /data-b2-wait=""/.test(src("components/big2/Big2Result.tsx")), "P5 中間出的牌、結算的牌：牌面載好才顯示，不會先看到空框和陰影");
{ // 等太久、載不到、解不開：換成看得出點數花色的替代牌面，照樣顯示（審伯 5390032 R1；瀏覽器逐格實測在 .voai-preview-b2s/fb.mjs）
  const fb = (c: string) => decodeURIComponent(cardFallbackSrc(c));
  const pa = src("components/big2/PlayArea.tsx"), res = src("components/big2/Big2Result.tsx");
  ok(fb("10H").includes(">10<") && fb("10H").includes("♥") && fb("10H").includes("#c8102e") && fb("AS").includes(">A<") && fb("AS").includes("♠") && fb("2C").includes("♣") && fb("KD").includes("♦")
    && /width="100" height="140"/.test(fb("9C")) && /setTimeout\(show, PLAY_WAIT_MAX\)/.test(pa) && /if \(!ok\[k\]\) showCardFallback/.test(pa)
    && /onError=\{broken\}/.test(res) && /RES_WAIT_MAX/.test(res) && /showCardFallback/.test(res),
    "P6 牌面等太久、載不到、解不開：換成替代牌面（點數＋花色）一樣顯示，不會一直藏著");
}
  ok(/\.b2-free \{[^}]*top: 20px; line-height: 28px;/.test(css) && /\.b2-turn \{[^}]*top: 227px;/.test(css) && /\.b2-pick \{ right: calc\(188px - var\(--er, 0px\)\); top: 234px;/.test(css), "P4 自由出牌在出牌區正中、輪到誰 y 227、選牌提示讓出右家牌背");
}
ok(mine.includes("阿明 出的") && mine.includes(">對子<") && free.includes("自由出牌"), "T5 中間：誰出的、牌型名稱；沒有上一手＝自由出牌");
const dis = (h: string, a: string) => new RegExp(`<button[^>]*disabled=""[^>]*${a}=`).test(h);
ok(!dis(mine, "data-b2-pass") && dis(wait, "data-b2-pass") && dis(free, "data-b2-pass") && dis(mine, "data-b2-play"), "T6 Pass 只有輪到自己、桌上有牌時能按；沒選牌不能出牌");
ok(mine.includes('data-gpm="big2"') && !/開局中不能離開|打完這場才能離開|noleave/.test(mine + wait + free + css), "T7 左上角 ≡ 選單在、牌桌沒有「開局中不能離開」的引導文字（決策 134）");
ok(!/剩一張牌扣幾分/.test(JSON.stringify(BIG2_SECTIONS)) && !/\.gl\[data-big2-lobby/.test(css), "T8 建房畫面沒有「剩一張牌扣幾分」，底分標題用共用開房元件原本的樣式");

// ---------- R 局數、大頭照、大廳（決策 135、136、139） ----------
{
  const st = { players: [0, 1, 2, 3].map((seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, cardCount: 13, isFinished: false, avatarUrl: seat === 3 ? null : `https://x.test/${seat}.png` })),
    mySeat: 0, myId: "p0", myHand: ["3C"], currentTurn: 0, lastPlay: null, scores: {} } as const;
  const table = (hands?: { handNo: number; totalHands: number } | null) => renderToStaticMarkup(createElement(Big2Table, { state: st as unknown as Parameters<typeof Big2Table>[0]["state"], baseScore: 5, hands, myName: "玩家0", onPlay: () => ({ success: true }), onPass: () => {} }));
  const t = table({ handNo: 2, totalHands: 4 });
  ok(/<div class="gl-hands b2-hands" aria-label="第 2 局，共 4 局">2\/4<\/div>/.test(t) && /\.b2-hands \{ left: calc\(97px - var\(--el, 0px\)\); top: 15px; \}/.test(css), "R1 左上角用共用的局數標籤「2/4」，在選單按鈕右邊");
  ok(!/gl-hands/.test(table(null)), "R1 舊房沒有局數：不顯示標籤");
  eq([...t.matchAll(/data-gp-seat="(\d)"[^]*?<span class="gp-tx">/g)].map((m) => [m[1], /class="gp-pic" src="([^"]+)"/.exec(m[0])?.[1] ?? null]).sort(),
    [["0", "https://x.test/0.png"], ["1", "https://x.test/1.png"], ["2", "https://x.test/2.png"], ["3", null]], "R2 四個名牌各自的大頭照；沒有的照舊顯示名字第一個字");
  const { default: Big2Lobby } = await import("../components/big2/Big2Lobby");
  const noop = () => {};
  const lobby = (resume: { code: string; waiting: boolean } | null) => renderToStaticMarkup(createElement(Big2Lobby, { user: { id: "u1", displayName: "阿明", pictureUrl: null }, onSignOut: noop, busy: false, error: "", resume, nameInit: { name: "", fromLine: false },
    onCreate: noop, onJoin: noop, onResume: noop, onBack: noop, onHome: noop, onRecords: noop }));
  const l = lobby(null);
  ok(["建立房間", "加入房間", "歷史紀錄", "返回首頁"].every((x) => l.includes(`>${x}<`)) && l.includes('href="/records?game=big2"') && /mjl-authbar[^]*阿明/.test(l) && !l.includes("data-big2-resume"), "R3 大廳四顆按鈕、右上角帳號列；沒有進行中的房就沒有「回到房間」");
  ok([false, true].every((waiting) => { const x = lobby({ code: "1234", waiting }); return /data-big2-resume="true">回到房間 <b>1234<\/b>/.test(x) && !/你有一局還沒打完|你在房間等開局/.test(x); }), "R4 有進行中的房：上方那一條最右多一顆「回到房間 1234」（v4 不放前面那句）");
}

// ---------- W ----------
const page = src("app/big2/page.tsx"), entry = src("components/big2/useBig2Entry.ts"), hook = src("hooks/useGame.ts");
ok(/"\/api\/game\/create", \{ \.\.\.createBody\(getMyId\(\), values\), isPublic \}/.test(entry) && /setError\(createError\(r\.body\)\)/.test(entry), "W1 建房送 createBody、失敗用 createError");
ok(/baseScore: data\.baseScore \?\? prev\.baseScore/.test(hook) && /<Big2Result state=\{state\} baseScore=\{state\.baseScore\}/.test(page) && /summary=\{stateLoaded \? waitingSummary\(state\)/.test(page), "W2 底分從 GET state 來，等待室、牌桌、結算都用它");
ok(/<PortraitHint label="返回首頁"/.test(page), "W3 手機直拿提示轉橫（共用 PortraitHint，同撿紅點）");
const felt = src("components/gamePrefs/FeltMenu.tsx");
ok(/from "@\/components\/gameTable\/feltTheme"/.test(felt) && /applyFelt\(k\)/.test(felt) && !/localStorage/.test(felt) && /<FeltMenu game="big2"/.test(src("components/big2/Big2FeltMenu.tsx")), "W4 桌布用十三支、撿紅點同一個設定（feltTheme），沒有另外存");
{
  const env = process.env as Record<string, string | undefined>;
  const Page = (await import("../app/big2/preview/table/page")).default;
  const open = async (flag?: string) => {
    const old = { n: env.NODE_ENV, f: env.THIRTEEN_PREVIEW };
    env.NODE_ENV = "production"; if (flag) env.THIRTEEN_PREVIEW = flag; else delete env.THIRTEEN_PREVIEW;
    try { await Page({ searchParams: Promise.resolve({}) }); return "開"; } catch (e) { return String((e as { digest?: string }).digest); }
    finally { if (old.n === undefined) delete env.NODE_ENV; else env.NODE_ENV = old.n; if (old.f === undefined) delete env.THIRTEEN_PREVIEW; else env.THIRTEEN_PREVIEW = old.f; }
  };
  const off = await open(), on = await open("1");
  ok(/404/.test(off) && on === "開", `W5 預覽頁：正式站 404、THIRTEEN_PREVIEW=1 才開（${off}／${on}）`);
}

// ---------- V 觀戰（B9） ----------
{
  const drawV = (viewers?: Record<string, number>) => renderToStaticMarkup(createElement(Big2Table, { state: st(), baseScore: 10, myName: "老闆", viewers, onPlay: () => ({ success: true }), onPass: () => {} }));
  const eyeOf = (h: string, side: string) => /data-spectate-count="(\d+)"/.exec(plate(h, side))?.[1] ?? null;
  const v = drawV({ p0: 2, p1: 0, p2: 1, p3: 3 });
  eq((["b", "r", "t", "l"] as const).map((k) => eyeOf(v, k)), ["2", null, "1", "3"], "V1 名牌眼睛：照 playerId 對到座位（自己 2、右家 0 不顯示、對家 1、左家 3）");
  ok(!/data-spectate-count/.test(drawV()) && !/data-spectate-count/.test(drawV({})), "V1 沒有人數（舊座位、還沒讀到）：不顯示眼睛");
  const css = src("components/big2/big2.css");
  ok(/\.b2-stage \.gp \.gp-view \{[^}]*left: -2px;[^}]*top: 44px;/.test(css) && /\.b2-stage \.gp\[data-seat="b"\] \.gp-view \{ left: calc\(100% \+ 3px\); top: auto; bottom: -1px; \}/.test(css),
    "V2 眼睛位置：三家名牌左下（左 −2、上 44），自己名牌右邊 3、底部對齊");
  ok(/\.th-req\.b2-req \{[^}]*z-index: 61;[^}]*262px \* var\(--b2-s\)[^}]*114px \* var\(--b2-s\) - 50px \* var\(--u\)[^}]*max\(228px, calc\(244px \* var\(--b2-s\)\)\)/.test(css),
    "V3 申請卡：舞台 (262, 下緣 114)、寬 244 最少 228、高 50、在聊天室（59）上面 61");
  const page = src("app/big2/page.tsx"), host = src("components/big2/Big2SpectateHost.tsx"), fit = src("components/gameTable/useFitStage.ts");
  ok(/const spectateActive = !!seatChannel && !!account && \(state\.status === "playing" \|\| state\.status === "finished"\) && !closed;/.test(page)
    && /useSpectateManage\(roomId, state\.myId, spectateTick, spectateActive, "big2"\)/.test(page) && /\{spectateActive && \(\s*<Big2SpectateHost[^>]*card=\{state\.status === "playing" \? "table" : last \? null : "result"\}/.test(page) && /\{card && <SpectateRequestCard/.test(host),
    "V4 頁面：開局後（出牌中、局間）、有座位頻道和帳號、房間沒關才收申請；觀戰清單走大老二的 API；申請卡在牌桌和每局結算，最後一局的結算不放");
  ok(/game="big2" compact=\{card === "result" \? "th-req is-result b2-req-res" : "th-req b2-req"\}/.test(host) && /<SpectateManage game="big2"/.test(host) && /useStageOnly\(\)/.test(host)
    && /export function useStageOnly[\s\S]*$/.exec(fit)?.[0].includes("useTableNotch") === false,
    "V5 申請卡沿用十三支小卡、觀戰管理共用視窗；申請卡只量舞台、不標瀏海（卸載時不會拿掉牌桌的瀏海標記）");
  // 小宜〈結算觀戰申請卡-增量規格-2026-12-15〉：每局結算同十三支左欄最上面（倍數吃 --gr-z）；牌桌卡片一律不放頭像（大老二、撿紅點）
  const prCss = src("components/pickred/pickred.css"), prHost = src("components/pickred/PrSpectateHost.tsx"), prRoom = src("components/pickred/PrRoom.tsx");
  ok(/\.th-req\.is-result\.b2-req-res \{ --u: max\(1, var\(--gr-z, 1\)\); \}/.test(css) && /\.th-req\.is-result\.pr-req-res \{ --u: max\(1, var\(--gr-z, 1\)\); \}/.test(prCss),
    "V7 每局結算的申請卡：放大倍數吃結算的 --gr-z（大老二、撿紅點都沒有 --th-s）");
  ok(/^\.th-req\.b2-req \.spx-av \{ display: none; \}/m.test(css) && /^\.th-req\.pr-req \.spx-av \{ display: none; \}/m.test(prCss) && !/@container[^{]*\{ \.th-req\.(b2|pr)-req/.test(css + prCss),
    "V8 牌桌申請卡一律不放頭像（不再只在 250 以下才藏，寬螢幕秒數才放得下）");
  ok(/game="pickred" compact=\{card === "result" \? "th-req is-result pr-req-res" : "th-req pr-req"\}/.test(prHost) && /<PrSpectateHost stage=\{stage\} card=\{!res \? "table" : last \? null : "result"\}/.test(prRoom),
    "V9 撿紅點：每局結算換到左欄最上面（同一張卡只換 class），最後一局的結算不放");
  const cli = src("lib/spectate/client.ts");
  ok(/const apiDir = \(game: SpectateGame\) => \(game === "big2" \? "game" : game\);/.test(cli) && (cli.match(/`\/api\/\$\{apiDir\(game\)\}\/spectate\//g) ?? []).length === 6 && !/`\/api\/\$\{game\}\//.test(cli),
    "V6 觀戰 API 網址：大老二六支都走 /api/game/spectate，其他款照舊 /api/<款>/spectate");
}

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
