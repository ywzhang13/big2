// 結算換共用外框＋按「下一局」的等待狀態（決策 127；components/big2/Big2Result、components/pickred/PrResult、nextWait）：
//   N 等待狀態（兩款共用的純函式）：沒人按、別人按了、自己按了、送出中、四家都按
//   B 大老二結算畫面：欄位、四種等待狀態、扣分明細和 calculateScore 一致、剩牌還沒拿到不顯示錯的分數
//   P 撿紅點結算畫面：四種等待狀態、最後一局和試玩頁沒有小牌子、「吃到 N」在名字下面、每列沒有 ×2
//   W 接線：正式房間怎麼給等待狀態、預覽頁正式站 404
import { readFileSync } from "node:fs";
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }
export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }`));
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { nextWait } = await import("../components/gameTable/nextWait");
const { default: Big2Result } = await import("../components/big2/Big2Result");
const { lossSteps, multiplierMarks, roundResults } = await import("../components/big2/room");
const { PrRoundResult } = await import("../components/pickred/PrResult");
const { calculateScore } = await import("../lib/big2/scoring");
const { settleHand, parseCards, sumPoints, buildDeck } = await import("../lib/pickred");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const eq = (a: unknown, e: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(e), JSON.stringify(a) === JSON.stringify(e) ? m : `${m}\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const NAMES = ["小宜", "小美", "阿明", "阿國"], seats = NAMES.map((name, i) => ({ id: `p${i}`, name }));

// ---------- N ----------
const w = (ready: string[], sending = false) => { const x = nextWait(seats, ready, "p0", sending); return [x.label, x.disabled, x.next, x.ready.label, x.ready.chips.map((c) => (c.ok ? "✓" : "…") + c.name).join(" ")]; };
eq(w([]), ["下一局", false, null, "同意 0/4", "…小宜 …小美 …阿明 …阿國"], "N1 沒人按：下一局、沒有「還在等」、同意 0/4");
eq(w(["p1"]), ["下一局", false, "還在等 你、阿明、阿國 按下一局", "同意 1/4", "…小宜 ✓小美 …阿明 …阿國"], "N2 別人按了、自己還沒：還在等 你、…");
eq(w(["p1"], true), ["送出中…", true, "還在等 你、阿明、阿國 按下一局", "同意 1/4", "…小宜 ✓小美 …阿明 …阿國"], "N3 送出中：按鈕鎖住");
eq(w(["p0", "p1"]), ["已同意", true, "還在等 阿明、阿國 按下一局", "同意 2/4", "✓小宜 ✓小美 …阿明 …阿國"], "N4 自己按了：已同意、只等別人");
eq(w(["p0", "p1", "p2", "p3"]), ["已同意", true, null, "同意 4/4", "✓小宜 ✓小美 ✓阿明 ✓阿國"], "N5 四家都按：沒有人要等");

/** 從畫面讀等待列 */
const strip = (h: string) => h.replace(/<[^>]+>/g, "");
const foot = (h: string, attr: string) => {
  const btn = h.match(new RegExp(`<button[^>]*${attr}=[^>]*>([^<]*)</button>`));
  return [btn?.[1], /disabled/.test(btn?.[0] ?? ""), strip(h.match(/<div class="gr-next"[^>]*>(.*?)<\/div>/)?.[1] ?? "?"), strip(h.match(/<span class="cnt">(.*?)<\/span>/)?.[1] ?? "無"), (h.match(/class="gr-chip ok"/g) ?? []).length, (h.match(/class="gr-chip wait"/g) ?? []).length];
};

// ---------- B ----------
type S = Parameters<typeof Big2Result>[0]["state"];
const HANDS = [["KS", "2H", "9D", "5C"], [], ["AC", "2D", "2S", "3H", "4C", "5D", "6S", "8H", "9C", "10D", "JS", "QH", "KC"], ["3D", "4S", "7H", "8C", "10S", "JD", "QC", "KH"]];
const state = (o: Partial<S> = {}): S => ({
  players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, cardCount: HANDS[seat].length, isFinished: seat === 1, finishOrder: seat === 1 ? 1 : undefined })),
  myId: "p0", mySeat: 0, finishedHands: Object.fromEntries(HANDS.map((h, i) => [`p${i}`, h])), scores: { p0: -80, p1: 120, p2: 35, p3: -75 },
  winnerLastPlay: { cards: ["6C", "6S", "9D", "9H", "9S"], comboType: "fullHouse", playerName: "小美" }, readyPlayers: new Set<string>(), ...o } as S);
const b2 = (o: Partial<S> = {}) => renderToStaticMarkup(createElement(Big2Result, { state: state(o), baseScore: 5, onNext: async () => null, onLobby: () => {} }));
const row = (h: string, seat: number) => { const i = h.indexOf(`data-b2-res-seat="${seat}"`); return h.slice(i, h.indexOf("gr-delta", i) + 160); };
const h0 = b2();
ok(/gr-title">本局結算</.test(h0) && /底分 5/.test(h0) && /小美<\/span> 最後一手/.test(h0) && />葫蘆</.test(h0) && !/遊戲結束|🏆/.test(h0), "B1 共用外框：本局結算、底分、贏家最後一手和牌型；舊的「遊戲結束」獎盃不見");
eq([...h0.matchAll(/data-b2-res-seat="(\d)"/g)].map((m) => m[1]).join(), "0,1,2,3", "B2 自己在第一列、其餘照座位");
eq([...b2({ myId: "p2", mySeat: 2 }).matchAll(/data-b2-res-seat="(\d)"/g)].map((m) => m[1]).join(), "2,3,0,1", "B2 換成座位 2 看：2、3、0、1");
ok(/牌出完了/.test(row(h0, 1)) && />贏家</.test(row(h0, 1)) && (row(h0, 2).match(/data-b2-res-card/g) ?? []).length === 13 && /老二 ×4/.test(row(h0, 2)) && /10 張以上 ×4/.test(row(h0, 2)) && /7 張以上 ×2/.test(row(h0, 3)), "B3 贏家「牌出完了」；剩 13 張全列出來、倍數膠囊正確");
eq([...row(h0, 0).matchAll(/data-b2-res-card="(\w+)"/g)].map((m) => m[1]), ["2H", "5C", "9D", "KS"], "B4 剩牌照手牌順序（A、2…K）");
ok(/−40/.test(row(h0, 0)) && /累計 −120/.test(row(h0, 0)) && /\+1160/.test(row(h0, 1)) && /−1040/.test(row(h0, 2)) && /−80/.test(row(h0, 3)), "B5 四家輸贏：−40、+1160、−1040、−80，累計算進這一局");
const items = (h: string) => [...h.matchAll(/class="gr-item[^"]*"><span class="n">(.*?)<\/span><b[^>]*>(.*?)<\/b>/g)].map((m) => `${m[1]} ${m[2]}`);
eq(items(h0), ["剩 4 張 × 5 −20", "老二 1 張 ×2 −40", "本局 −40"], "B6 自己的扣分明細一行一行乘");
eq(items(b2({ myId: "p1", mySeat: 1 })), ["小宜 4 張 +40", "阿明 13 張 +1040", "阿國 8 張 +80", "本局 +1160"], "B7 自己是贏家：三家各賠多少");
{
  const deck = ["3C", "4C", "5C", "6C", "7C", "8C", "9C", "10C", "JC", "QC", "KC", "AC", "3D"], twos = ["2C", "2D", "2H", "2S"];
  let bad = "";
  for (const base of [1, 5, 100]) for (let n = 1; n <= 13; n++) for (let t = 0; t <= Math.min(4, n); t++) {
    const hand = [...twos.slice(0, t), ...deck.slice(0, n - t)] as Parameters<typeof calculateScore>[0];
    if (lossSteps(hand, base).at(-1)!.value !== calculateScore(hand, base)) bad += ` ${base}/${n}/${t}`;
  }
  ok(!bad, `B8 明細最後一行＝calculateScore（底分 1、5、100 × 1～13 張 × 0～4 張 2）${bad}`);
  eq([multiplierMarks(deck.slice(0, 6) as never), multiplierMarks([...twos, ...deck.slice(0, 5)] as never)], [[], ["老二 ×16", "7 張以上 ×2"]], "B8 倍數膠囊");
}
eq([foot(b2(), "data-big2-next"), foot(b2({ readyPlayers: new Set(["p1"]) }), "data-big2-next"), foot(b2({ readyPlayers: new Set(["p0", "p1"]) }), "data-big2-next")],
  [["下一局", false, "", "同意 0/4", 0, 4], ["下一局", false, "還在等 你、阿明、阿國 按下一局", "同意 1/4", 1, 3], ["已同意", true, "還在等 阿明、阿國 按下一局", "同意 2/4", 2, 2]], "B9 大老二畫面：沒人按、別人按了、自己按了");
ok(/data-big2-back-lobby=""[^>]*>回大廳</.test(h0) && !/回到大廳/.test(h0), "B10 第二顆按鈕是「回大廳」");
{
  const h = b2({ finishedHands: { p0: HANDS[0] } });
  ok(/讀取剩牌中/.test(h) && !/class="gr-items"/.test(h) && !/<div class="gr-delta">/.test(h), "B11 四家剩牌還沒到齊：不顯示分數，不會出現錯的 0");
  const cleared = roundResults({ ...state(), players: state().players.map((p) => ({ ...p, finishOrder: undefined })) }, 5);
  eq(cleared.map((r) => [r.win, r.roundScore]), [[false, -40], [true, 1160], [false, -1040], [false, -80]], "B12 發下一局途中伺服器先清掉名次：贏家還是對的");
}

// ---------- P ----------
const cap = [parseCards("HA D9 H9 SA"), parseCards("DA C9"), parseCards("CA S9"), [] as ReturnType<typeof parseCards>];
cap[3] = buildDeck().filter((c) => !cap.slice(0, 3).flat().some((x) => x.id === c.id));
const r = settleHand(cap.map(sumPoints), null, { baseScore: 5, double130: true });
type PP = Parameters<typeof PrRoundResult>[0];
const pr = (o: Partial<PP> = {}) => renderToStaticMarkup(createElement(PrRoundResult, { r, captured: cap, me: 0, handNo: 2, totals: [0, 0, 0, 0], last: false, onNext: () => {}, names: NAMES, ...o }));
eq([pr({ wait: nextWait(seats, [], "p0", false) }), pr({ wait: nextWait(seats, ["p1"], "p0", false) }), pr({ wait: nextWait(seats, ["p1"], "p0", true) }), pr({ wait: nextWait(seats, ["p0", "p1"], "p0", true) })].map((h) => foot(h, "data-pr-next")),
  [["下一局", false, "", "同意 0/4", 0, 4], ["下一局", false, "還在等 你、阿明、阿國 按下一局", "同意 1/4", 1, 3], ["送出中…", true, "還在等 你、阿明、阿國 按下一局", "同意 1/4", 1, 3], ["已同意", true, "還在等 阿明、阿國 按下一局", "同意 2/4", 2, 2]], "P1 撿紅點畫面：沒人按、別人按了、送出中、自己按了");
eq([foot(pr({ last: true }), "data-pr-next"), foot(pr(), "data-pr-next")], [["看整場結算", false, "", "無", 0, 0], ["下一局", false, "", "無", 0, 0]], "P2 最後一局（看整場結算）和試玩頁：沒有小牌子、沒有「還在等」");
{
  const h = pr();
  ok(r.doubled && (h.match(/×2/g) ?? []).length === 1 && /結算 ×2/.test(h), "P3 加倍只在左欄明細寫一次，四列不重複");
  ok([...h.matchAll(/<div class="gr-who">(.*?)<\/div>/g)].every((m, i) => strip(m[1]) === `${NAMES[i]}吃到 ${r.raw[i]}`) && !/pr-res-meta/.test(h), "P4 「吃到 N」在名字下面");
}

// ---------- W ----------
const room = src("components/pickred/PrRoom.tsx"), page = src("app/big2/page.tsx"), hook = src("hooks/useGame.ts");
ok(/const wait = last \? undefined : nextWait\(/.test(room) && /wait=\{wait\}/.test(room) && !/等待其他玩家/.test(room), "W1 撿紅點正式房間：最後一局不給等待狀態；舊的「等待其他玩家」拿掉");
ok(/<Big2Result state=\{state\} baseScore=\{state\.baseScore\} handNo=\{handNo\} last=\{last\} onNext=\{last \? seeFinal : continueGame\} onLobby=\{rounds \? onLeft : onGoHome\} \/>/.test(page) && /continueGame = useCallback\(async \(\): Promise<string \| null>/.test(hook), "W2 大老二頁面用新結算，按下一局的錯誤會顯示");
{
  const env = process.env as Record<string, string | undefined>;
  const pages = [(await import("../app/big2/preview/result/page")).default, (await import("../app/pickred/preview/result/page")).default];
  const open = async (Page: (typeof pages)[number], flag?: string) => {
    const old = { n: env.NODE_ENV, f: env.THIRTEEN_PREVIEW };
    env.NODE_ENV = "production"; if (flag) env.THIRTEEN_PREVIEW = flag; else delete env.THIRTEEN_PREVIEW;
    try { await Page({ searchParams: Promise.resolve({}) }); return "開"; } catch (e) { return String((e as { digest?: string }).digest); }
    finally { if (old.n === undefined) delete env.NODE_ENV; else env.NODE_ENV = old.n; if (old.f === undefined) delete env.THIRTEEN_PREVIEW; else env.THIRTEEN_PREVIEW = old.f; }
  };
  for (const P of pages) { const off = await open(P), on = await open(P, "1"); ok(/404/.test(off) && on === "開", `W3 預覽頁：正式站 404、THIRTEEN_PREVIEW=1 才開（${off}／${on}）`); }
}

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
