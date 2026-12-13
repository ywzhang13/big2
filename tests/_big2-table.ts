// 大老二橫拿牌桌＋建房底分（決策 126、127；components/big2）：
//   C 建房：底分選項和說明、自訂 1～100、送出的 baseScore 是數字（真的丟進建房 API 的驗證）、失敗顯示伺服器的 message
//   S 結算：底分 10 的分數、累計正確；底分 5 和原本一樣
//   A 牌面：52 張牌都對到存在的圖檔（手機小圖、桌機原圖）、沒有重複
//   L 版面：1～13 張手牌都在範圍內、每張露出寬度在三種尺寸都 ≥ 24px；舞台等比、不超出畫面、不進安全區
//   B 三家牌背（決策 131）：張數＝剩餘張數、每張位置、少牌時往哪邊收、張數小數字的位置和變紅
//   T 牌桌畫面：底分、共用名牌、輪到誰、手牌一排、按鈕能不能按
//   W 接線：頁面、等待室、結算、預覽頁開關
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";
// 元件會 import .css：測試裡當成空模組
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }
export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }`));
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { BIG2_SECTIONS, createBody, createError, roundResults } = await import("../components/big2/room");
const { sectionValue } = await import("../components/gameLobby/GameLobby");
const { BACK, big2CardSrc, fitStage, HAND, handXs, PLATE, STAGE_W, STAGE_H } = await import("../components/big2/layout");
const { sizedCardUrl } = await import("../components/thirteen/cardArt");
const { ALL_CARDS } = await import("../lib/constants");
const { isBig2BaseScore } = await import("../lib/scoring");
const { detectCombo } = await import("../lib/combo");
const { default: Big2Table } = await import("../components/big2/Big2Table");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const eq = (a: unknown, e: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(e), JSON.stringify(a) === JSON.stringify(e) ? m : `${m}\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------- C ----------
const base = BIG2_SECTIONS[0];
ok(BIG2_SECTIONS.length === 1 && base.kind === "custom" && base.options.join() === "1,5,10" && base.value === 5 && base.min === 1 && base.max === 100 && base.title.includes("剩一張牌扣幾分"),
  "C1 建房只有底分：1／5／10＋自訂 1～100、預設 5、說明「剩一張牌扣幾分」");
const sent = (st: { value: number; custom: boolean; text: string }) => { const v = sectionValue(base, st); return v === null ? null : JSON.parse(JSON.stringify(createBody("host1", { base: v }))) as { hostId: string; baseScore: unknown }; };
const picks = [{ value: 5, custom: false, text: "5" }, { value: 1, custom: false, text: "5" }, { value: 10, custom: false, text: "5" }, { value: 5, custom: true, text: "37" }, { value: 5, custom: true, text: "100" }].map(sent);
eq(picks, [5, 1, 10, 37, 100].map((baseScore) => ({ hostId: "host1", baseScore })), "C2 送出的底分照選的（含自訂打字）");
ok(picks.every((p) => typeof p!.baseScore === "number" && isBig2BaseScore(p!.baseScore)), "C3 baseScore 是數字，通過伺服器同一個檢查");
eq(["0", "101", "", "5.5", "abc"].map((text) => sent({ value: 5, custom: true, text })), [null, null, null, null, null], "C4 自訂 0、101、空白、小數、文字：不能建房");
eq([createError({ error: "bad_base_score", message: "底分要是 1～100 的整數" }), createError({ error: "無法產生房間代碼，請重試" }), createError({})], ["底分要是 1～100 的整數", "無法產生房間代碼，請重試", "建立房間失敗"], "C5 建房失敗顯示伺服器的 message，不顯示英文代碼");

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
eq((["t", "l", "r", "b"] as const).map((k) => [px(plate(mine, k), "left"), px(plate(mine, k), "top")]), [[378, 6], [53, 80], [709, 80], [64, 212]], "T3 名牌位置照規格（對家、左、右、自己）");
ok(!/b2-me|b2-plate/.test(mine + src("components/big2/big2.css")) && !existsSync(new URL("../components/PlayerSlot.tsx", import.meta.url)), "T3 自己那一行文字、舊名牌和樣式都拿掉了");
const onSeats = (h: string) => [...h.matchAll(/<div class="gp[^"]* on"[^>]*data-seat="(\w)"/g)].map((m) => m[1]).join();
eq([0, 1, 2, 3].map((currentTurn) => onSeats(draw({ currentTurn }))), ["b", "r", "t", "l"], "T4 輪到誰：只有那一家的名牌是金色（自己也一樣）");
ok(mine.includes("輪到你出牌") && wait.includes("等待 阿明"), "T4 中間提示：「輪到你出牌」「等待 阿明」");

// ---------- B ----------
// 預期值照規格第 3、4 節直接寫死，不用 layout.ts 的函式算
const SPEC = {
  t: { seat: 2, top: 11, first: () => 474, cnt: (w: number) => ({ left: 474 + w + 4, right: null }) },
  l: { seat: 3, top: 130, first: () => 53, cnt: (w: number) => ({ left: 53 + w + 4, right: null }) },
  r: { seat: 1, top: 130, first: (w: number) => 797 - w, cnt: (w: number) => ({ left: null, right: 47 + w + 4 }) },
} as const;
for (const n of [13, 8, 4, 3, 1]) {
  const h = draw({ players: st().players.map((p) => ({ ...p, cardCount: n })) }), w = 24 + 12 * (n - 1);
  const bad: string[] = [];
  for (const [side, e] of Object.entries(SPEC)) {
    const backs = [...h.matchAll(new RegExp(`<img[^>]*data-b2-back="${side}"[^>]*>`, "g"))].map((m) => m[0]);
    const cnt = new RegExp(`<span[^>]*data-b2-count="${side}"[^>]*>[^<]*`).exec(h)?.[0] ?? "";
    if (JSON.stringify(backs.map((b) => [px(b, "left"), px(b, "top")])) !== JSON.stringify(Array.from({ length: n }, (_, i) => [e.first(w) + 12 * i, e.top]))) bad.push(`${side} 牌背`);
    if (!backs.every((b) => /src="\/tiles\/thirteen\/card-back/.test(b))) bad.push(`${side} 牌背圖`);
    if (!cnt.endsWith(`>${n}`) || !cnt.includes(`剩 ${n} 張"`) || /is-low/.test(cnt) !== n <= 3 || px(cnt, "top") !== e.top + 8 || JSON.stringify({ left: px(cnt, "left"), right: px(cnt, "right") }) !== JSON.stringify(e.cnt(w))) bad.push(`${side} 數字`);
  }
  ok(bad.length === 0, `B1 三家都剩 ${n} 張：牌背各 ${n} 張、位置照規格，右家最右邊那張貼 797，數字 ${n}${n <= 3 ? "（紅）" : ""}${bad.length ? `——不對：${bad.join("、")}` : ""}`);
}
{
  const h = draw({ players: st().players.map((p, i) => ({ ...p, cardCount: [13, 5, 0, 2][i] })) });
  const n = (side: string) => h.split(`data-b2-back="${side}"`).length - 1;
  ok(n("r") === 5 && n("t") === 0 && n("l") === 2 && !h.includes('data-b2-count="t"'), "B2 三家張數不同各畫各的；0 張時牌背和數字都不畫");
  const css = src("components/big2/big2.css");
  ok(/\.b2-bk \{ width: 24px; height: 34px;/.test(css) && /\.b2-cnt \{[^}]*min-width: 24px; height: 18px;/.test(css) && BACK.w === 24 && BACK.h === 34, "B3 牌背 24×34、數字牌高 18");
  // 13 張（數字牌寬抓 30）時和旁邊的東西不碰到
  ok(474 + 168 + 4 + 30 < 730 && 53 + 168 + 4 + 30 < 324 && 797 - 168 - 4 - 30 > 520 && 130 + 34 < PLATE.b.top && PLATE.b.top + 44 < HAND.y - HAND.lift, "B4 13 張時不碰到底分、中間的牌、自己的名牌；名牌不碰到選起來的手牌");
}
ok(mine.includes("阿明 出的") && mine.includes(">對子<") && free.includes("自由出牌"), "T5 中間：誰出的、牌型名稱；沒有上一手＝自由出牌");
const dis = (h: string, a: string) => new RegExp(`<button[^>]*disabled=""[^>]*${a}=`).test(h);
ok(!dis(mine, "data-b2-pass") && dis(wait, "data-b2-pass") && dis(free, "data-b2-pass") && dis(mine, "data-b2-play"), "T6 Pass 只有輪到自己、桌上有牌時能按；沒選牌不能出牌");
ok(mine.includes('data-gpm="big2"') && mine.includes("data-big2-noleave"), "T7 左上角 ≡ 選單、「開局中不能離開」的說明都在");

// ---------- W ----------
const page = src("app/big2/page.tsx"), hook = src("hooks/useGame.ts");
ok(/JSON\.stringify\(createBody\(getMyId\(\), values\)\)/.test(page) && /setError\(createError\(data\)\)/.test(page), "W1 建房送 createBody、失敗用 createError");
ok(/baseScore: data\.baseScore \?\? prev\.baseScore/.test(hook) && /<Big2Result state=\{state\} baseScore=\{state\.baseScore\}/.test(page) && /summary=\{stateLoaded \? \[`底分 \$\{state\.baseScore\}`\]/.test(page), "W2 底分從 GET state 來，等待室、牌桌、結算都用它");
ok(/<PortraitHint label="返回首頁"/.test(page), "W3 手機直拿提示轉橫（共用 PortraitHint，同撿紅點）");
const felt = src("components/big2/Big2FeltMenu.tsx");
ok(/from "@\/components\/thirteen\/feltTheme"/.test(felt) && /applyFelt\(k\)/.test(felt) && !/localStorage/.test(felt), "W4 桌布用十三支、撿紅點同一個設定（feltTheme），沒有另外存");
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

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
