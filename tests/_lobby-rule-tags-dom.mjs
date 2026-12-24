// 大廳列表麻將玩法標示（決策 350，小宜〈大廳列表-玩法標示-設計規格-增補-2026-12-24〉）：真瀏覽器量版面
//   T1 標示 [data-rl-rule] 接在房號後面、文字就是 mjRuleTags（骰規・美麻・無嚦咕），不含「…」
//   T2 標示完整顯示：自己 scrollWidth ≤ clientWidth、右緣不超出 .rl-info、.rl-id／.rl-info 都沒有溢出
//   T3 設定那一行只剩底、台、圈（不含標示），也沒被截（scrollWidth ≤ clientWidth）
//   T4 沒有標示的列表（十三支、大老二、撿紅點、麻將沒開玩法）：頁面上沒有 .rl-rule，資訊欄寬度和改前一樣
// 寬度：844×390、667×375、1280×720、390×844
// 跑法（npm test 只收 .ts，這支要開瀏覽器所以另外跑）：
//   先開本機 dev：NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=stub npx next dev -p 4721
//   再跑：BASE=http://localhost:4721 node tests/_lobby-rule-tags-dom.mjs
//   列表資料用攔截 /api/lobby/rooms 給假房間，不連資料庫
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:4721";
const N8 = ["今晚打老虎不睡覺", "雀神大叔愛自摸王", "胡一把就回家睡", "阿珠阿珠阿珠阿珠"];
const seats = (n) => [0, 1, 2, 3].map((i) => (i < n ? { name: N8[i], avatarUrl: null } : null));
const mj = (code, status, n, settings, progress = null) => ({ game: "mahjong", code, status, seats: seats(n), settings, progress, viewers: { n: 2, cap: 10 } });
const base = { totalRounds: 8, basePoints: 1000, fanPoints: 200 };
const MJ_TAGGED = [
  mj("1201", "waiting", 1, { ...base }), // 0 個標示
  mj("1202", "waiting", 2, { ...base, diceRule: true }), // 1 個
  mj("1203", "waiting", 4, { ...base, liguLigu: false }), // 1 個（滿房）
  mj("1204", "playing", 4, { ...base, diceRule: true, liguLigu: false }, { round: 2, game: 1, totalRounds: 8 }), // 2 個、開打中
  mj("1205", "playing", 4, { totalRounds: 16, basePoints: 30000, fanPoints: 5000, diceRule: true, liguLigu: false }, { round: 12, game: 3, totalRounds: 16 }), // 2 個、大底分
  // 美國麻將（決策 334 第二批）：「美麻」排在骰規、無嚦咕中間；三個同時出現也不能截
  mj("1206", "waiting", 3, { ...base, americanMahjong: true }), // 1 個
  mj("1207", "playing", 4, { ...base, diceRule: true, americanMahjong: true, liguLigu: false }, { round: 2, game: 1, totalRounds: 8 }), // 3 個、開打中
  mj("1208", "playing", 4, { totalRounds: 16, basePoints: 30000, fanPoints: 5000, diceRule: true, americanMahjong: true, liguLigu: false }, { round: 12, game: 3, totalRounds: 16 }), // 3 個、大底分
  mj("1209", "waiting", 1, { ...base, americanMahjong: false }), // 沒開＝不顯示
];
const OTHERS = [
  { game: "thirteen", code: "7079", status: "waiting", seats: seats(3), settings: { baseScore: 100, mode: "ghost", totalHands: 16 }, progress: null, viewers: { n: 0, cap: 10 } },
  { game: "big2", code: "2417", status: "playing", seats: seats(4), settings: { baseScore: 10, totalHands: 16 }, progress: { hand: 11, total: 16 }, viewers: { n: 0, cap: 10 } },
  { game: "pickred", code: "8130", status: "playing", seats: seats(4), settings: { rounds: 4, baseScore: 5, double130: true }, progress: { hand: 1, total: 16 }, viewers: { n: 2, cap: 10 } },
];
const SIZES = [[844, 390], [667, 375], [1280, 720], [390, 844]];
// 頁面：首頁列表（遊客就看得到）。各款大廳要 LINE 登入才有列表，這裡不量；資訊欄寬度那組規則兩邊共用，首頁整條列表比較窄、比較嚴格
const PAGES = [["首頁", "/"]];

const results = [];
const ok = (c, m) => results.push(`${c ? "✅" : "❌"} ${m}`);

async function measure(ctx, url, rooms) {
  const p = await ctx.newPage();
  await p.route("**/api/lobby/rooms**", (r) => {
    const g = new URL(r.request().url()).searchParams.get("game");
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ rooms: g ? rooms.filter((x) => x.game === g) : rooms }) });
  });
  await p.route("**/api/*/my-room**", (r) => r.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
  await p.route("**/api/game/my-room**", (r) => r.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
  await p.goto(BASE + url);
  await p.waitForSelector("[data-rl-room]", { timeout: 30000 });
  await p.waitForTimeout(400);
  const m = await p.evaluate(() => [...document.querySelectorAll("[data-rl-room]")].map((row) => {
    const q = (s) => row.querySelector(s);
    const R = (e) => e.getBoundingClientRect();
    const info = q(".rl-info"), id = q(".rl-id"), set = q(".rl-set"), rule = q("[data-rl-rule]");
    return {
      room: row.dataset.rlRoom, infoW: R(info).width, rowH: R(row).height,
      info: [info.scrollWidth, info.clientWidth], id: [id.scrollWidth, id.clientWidth], set: [set.scrollWidth, set.clientWidth], setText: set.textContent,
      rule: rule ? { text: rule.textContent, sw: rule.scrollWidth, cw: rule.clientWidth, right: R(rule).right, infoRight: R(info).right, noRight: R(q(".rl-no")).right, left: R(rule).left, top: R(rule).top, noTop: R(q(".rl-no")).top } : null,
    };
  }));
  await p.close();
  return m;
}

const b = await chromium.launch();
for (const [w, h] of SIZES) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, ...(w < 1000 ? { isMobile: true, hasTouch: true } : {}) });
  for (const [pn, url] of PAGES) {
    const tag = `${w}×${h} ${pn}`;
    const rows = await measure(ctx, url, [...MJ_TAGGED, ...OTHERS]);
    const want = { "mahjong-1201": null, "mahjong-1202": "骰規", "mahjong-1203": "無嚦咕", "mahjong-1204": "骰規無嚦咕", "mahjong-1205": "骰規無嚦咕",
      "mahjong-1206": "美麻", "mahjong-1207": "骰規美麻無嚦咕", "mahjong-1208": "骰規美麻無嚦咕", "mahjong-1209": null };
    const mjRows = rows.filter((r) => r.room.startsWith("mahjong-"));
    ok(mjRows.length === 9 && mjRows.every((r) => (r.rule?.text ?? null) === want[r.room]) && rows.filter((r) => !r.room.startsWith("mahjong-")).every((r) => !r.rule),
      `T1 ${tag}：標示文字照 mjRuleTags（0／1／2／3 個，順序 骰規・美麻・無嚦咕；美國麻將沒開不顯示），其他三款沒有標示${mjRows.every((r) => (r.rule?.text ?? null) === want[r.room]) ? "" : " " + JSON.stringify(mjRows.map((r) => [r.room, r.rule?.text]))}`);
    const tagged = mjRows.filter((r) => r.rule);
    const bad = tagged.filter((r) => r.rule.sw > r.rule.cw || r.rule.right > r.rule.infoRight + 0.5 || r.id[0] > r.id[1] || r.info[0] > r.info[1] || /…/.test(r.rule.text));
    ok(tagged.length === 7 && bad.length === 0, `T2 ${tag}：7 間有標示的房（含 2 間三個標示），標示完整（scrollWidth ≤ clientWidth、不超出資訊欄、沒有「…」）${bad.length ? " 壞：" + JSON.stringify(bad) : ""}`);
    const after = tagged.every((r) => r.rule.left >= r.rule.noRight - 0.5 || r.rule.top > r.rule.noTop + 1); // 房號右邊（直拿換到房號下面一行）
    ok(after, `T2b ${tag}：標示在房號後面（直拿是房號下面一行）`);
    const setBad = mjRows.filter((r) => /骰規|美麻|嚦咕/.test(r.setText) || r.set[0] > r.set[1]);
    ok(setBad.length === 0, `T3 ${tag}：設定只剩底、台、圈，沒被截${setBad.length ? " 壞：" + JSON.stringify(setBad.map((r) => [r.room, r.setText, r.set])) : ""}`);
    // T4：只放沒標示的房（麻將沒開玩法＋其他三款）→ 沒有 .rl-rule；首頁資訊欄寬度和完全沒有麻將的列表一樣（新規則沒生效）
    const plain = await measure(ctx, url, [MJ_TAGGED[0], ...OTHERS]);
    const plainNoMj = await measure(ctx, url, OTHERS);
    const widths = (rs) => [...new Set(rs.map((r) => r.infoW.toFixed(1)))].join(",");
    ok(plain.every((r) => !r.rule) && widths(plain) === widths(plainNoMj), `T4 ${tag}：沒有標示的列表不出現 .rl-rule，資訊欄寬度不變（${widths(plain)}）`);
  }
  await ctx.close();
}
await b.close();

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - failed}/${results.length} 通過`);
if (failed) process.exit(1);
