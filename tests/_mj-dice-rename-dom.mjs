// 「紅豹子」改名「全紅豹子」：結算、回放結算在 844×390、667×375、1280×720 不截字、不換行、不擠到旁邊的數字（真瀏覽器，內建 chromium、無視窗）
//   N1 單人胡：骰型標籤、「骰規・全紅豹子 2 台」、「全紅豹子 ×2」（台數很多那種最擠的明細）
//   N2 一炮多響：每個胡家那一行「…骰規・全紅豹子、全紅豹子 ×2」
//   N3 回放結算：拿改名前（6ccf84e）存的紀錄 tests/fixtures/mj-replay-red-triple-pre-rename-2026-12-24.json（尺寸＝回放牌桌區）
// 跑法：node --import ./tests/support/register.mjs tests/_mj-dice-rename-dom.mjs（npm test 只收 .ts，這支要開瀏覽器所以另外跑）
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeRecord, replayFrames } from "../lib/mahjong/replay/log.ts";
import { resultAt, boardAt } from "../components/mahjong/replay/replayView.ts";

const MjResultMobile = (await import("../components/mahjong/MjResultMobile.tsx")).default;
const css = readFileSync("app/globals.css", "utf8").replace(/^@import[^\n]*\n/gm, "") + readFileSync("components/gameResult/gameResult.css", "utf8");
const PRE = "*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid}button{font:inherit;color:inherit;background:none}"; // Tailwind 的 preflight（只留會影響排版的）
const clean = (h) => h.replace(/<!-- -->/g, "");
const names = ["阿華", "小美", "老王", "阿明"];
const players = names.map((name, seat) => ({ id: `p${seat}`, name, seat, tileCount: 16, flowers: [], discards: [], revealed: [], isDealer: seat === 0 }));
const tiles = (n) => Array.from({ length: n }, (_, i) => ({ suit: "wan", value: (i % 9) + 1, id: 100 + i }));
const win = (seat, fans) => ({ seat, winTile: tiles(1)[0], score: { fans: fans.map(([name, value]) => ({ name, value })), totalFan: fans.reduce((a, [, v]) => a + v, 0) }, allHands: players.map((p) => ({ seat: p.seat, hand: tiles(16), revealed: [], flowers: [] })) });
const common = { players, mySeat: 0, myId: "p0", onNextGame: async () => null, onLeave: () => {}, dealerSeat: 0, doorSeat: 0, playerScores: [0, 0, 0, 0], isZimo: false, fromName: "老王" };
const R = (p) => clean(renderToStaticMarkup(createElement(MjResultMobile, { ...common, ...p })));
const rt = { kind: "red_triple", dice: [4, 4, 4], addFan: 2, multiplier: 2 };
const many = win(1, [["門清", 1], ["莊家", 1], ["連莊拉莊", 2], ["花牌", 2], ["三暗刻", 2], ["混一色", 4], ["碰碰胡", 4]]); // 7 個台＋骰規一行＝最擠的明細
const w1 = win(1, [["門清", 1], ["花牌", 1], ["混一色", 4], ["三暗刻", 2]]), w2 = win(3, [["平胡", 2], ["碰碰胡", 4], ["門清", 1]]);
const rec = JSON.parse(readFileSync("tests/fixtures/mj-replay-red-triple-pre-rename-2026-12-24.json", "utf8"));
const v = decodeRecord(rec), frames = replayFrames(v), res = resultAt(v, frames), bd = boardAt(v, frames, v.events.length, 0);
const scenes = {
  N1: (d) => R({ desktop: d, winner: many, dice: [4, 4, 4], settlement: { deltas: [-60, 180, -60, -60], reason: "win", fanTotal: 18, paymentPerPlayer: 60, diceRule: rt } }),
  N2: (d) => R({ desktop: d, winner: w1, winners: [w1, w2], dice: [1, 1, 1], settlement: { deltas: [0, 40, -60, 20], reason: "win", fanTotal: 19, paymentPerPlayer: 30, diceRule: { ...rt, dice: [1, 1, 1] } } }),
  N3: (d) => R({ desktop: d, spectator: true, hasRounds: false, myId: "", mySeat: 0, winner: res.winner, winners: res.winners, settlement: res.settlement, isZimo: res.isZimo, fromName: res.fromName,
    remainingWall: res.remainingWall, playerScores: bd.playerScores, tingSeats: bd.tingSeats, eyeSeats: bd.eyeSeats, dice: bd.dice, doorSeat: bd.doorSeat, dealerSeat: bd.dealerSeat }),
};
// 回放牌桌區＝視窗扣頂列＋控制區（手機橫向 38＋92、桌機 54＋140，replay.css）
const sizes = [[844, 390, false], [667, 375, false], [1280, 720, true]];
const results = [];
const ok = (c, m) => results.push(`${c ? "✅" : "❌"} ${m}`);
const b = await chromium.launch();
for (const [W, H, desk] of sizes) {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  for (const [key, make] of Object.entries(scenes)) {
    const bh = key === "N3" ? H - (desk ? 54 + 140 : 38 + 92) : H;
    const z = Math.min(W / 844, bh / 390, 2.4);
    await p.setContent(`<!doctype html><html style="--gr-z:${z.toFixed(4)}"><head><style>${PRE}${css}</style></head><body>${make(desk)}</body></html>`);
    const m = await p.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll(".mj-gr-dk, .gr-item .n, .ln")) {
        if (!el.textContent.includes("全紅豹子")) continue;
        const r = el.getBoundingClientRect();
        const range = document.createRange(); range.selectNodeContents(el);
        const lines = new Set([...range.getClientRects()].map((q) => Math.round(q.top))).size;
        const nb = el.classList.contains("n") ? el.parentElement.querySelector(".v") : null, nr = nb?.getBoundingClientRect();
        const box = el.closest(".gr-in, .gr-body, .gr-l, .gr-r") ?? document.body, br = box.getBoundingClientRect();
        out.push({ cls: el.className, t: el.textContent, cut: el.scrollWidth > el.clientWidth + 0.5, lines, tall: el.scrollHeight > el.clientHeight + 1, hit: nr ? r.right > nr.left - 2 : false, gap: nr ? +(nr.left - r.right).toFixed(1) : null, out: r.right > br.right + 0.5 || r.left < br.left - 0.5, w: +r.width.toFixed(1) });
      }
      return out;
    });
    const bad = m.filter((x) => x.cut || x.lines > 1 || x.tall || x.hit || x.out);
    ok(m.length >= (key === "N2" ? 2 : 3) && bad.length === 0,
      `${key} ${W}×${H}${key === "N3" ? `（牌桌區 ${bh} 高、×${z.toFixed(2)}）` : ""}：${m.length} 處「全紅豹子」都不截字、一行、不出框${m.some((x) => x.gap != null) ? `、離台數最近 ${Math.min(...m.filter((x) => x.gap != null).map((x) => x.gap))}px` : ""}${bad.length ? ` ❗${JSON.stringify(bad)}` : ""}`);
  }
  await p.close();
}
await b.close();
const html3 = scenes.N3(false);
ok(/data-mj-dice-kind="red_triple">全紅豹子</.test(html3) && /骰規・全紅豹子<\/span><b class="v plain">2 台</.test(html3) && /共<\/span><b class="v plain">12 台</.test(html3) && /<span class="n">全紅豹子<\/span><b class="v plain">×2</.test(html3) && !/(?<!全)紅豹子/.test(html3),
  `N4 改名前存的回放（result.diceRule.kind=${rec.result.diceRule.kind}）：顯示「全紅豹子」、骰規 2 台、共 12 台（基本 10＋2）、全紅豹子 ×2`);
console.log(results.join("\n"));
const f = results.filter((r) => r.startsWith("❌")).length;
console.log(f ? `❌ ${f} 項失敗` : `全部通過（${results.length} 項）`);
process.exit(f ? 1 : 0);
