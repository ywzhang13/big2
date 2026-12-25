// 麻將觀戰沒有右側填滿、回合結算被瀏海遮住（老闆 2026-12-09）
//   W1 共用的 attachNotchSide：手機橫拿依角度在 <html> 標 data-mj-notch，轉向即時換邊，拆掉時拿掉標記、監聽都拆
//   W2 觀戰頁也掛（打牌頁原本就有、觀戰頁漏了 → 觀戰兩側都留滿 47～59，牌桌比玩家窄）
//   W3 結算面板量大小的那一塊左右各扣「左右安全區比較大的那一邊」（原本 fixed inset 0＝整個畫面，844 寬時面板 1 倍、左右各壓進瀏海 47）；回放自己已經扣過，不重複扣
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MjPlayer, MjWinner } from "../hooks/useMahjong";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---- W1 ----
type Attach = (w: unknown, r: { dataset: Record<string, string | undefined> }) => () => void;
let attach: Attach | null = null;
try { attach = (await import("../components/gameTable/useNotchSide")).attachNotchSide as unknown as Attach; } catch { attach = null; }
if (!attach) ok(false, "W1 components/gameTable/useNotchSide.ts 的 attachNotchSide 不存在");
else {
  const ls = new Map<string, Set<() => void>>();
  const on = (t: string, f: () => void) => { if (!ls.has(t)) ls.set(t, new Set()); ls.get(t)!.add(f); };
  const off = (t: string, f: () => void) => ls.get(t)?.delete(f);
  const fire = (t: string) => ls.get(t)?.forEach((f) => f());
  const orient = { angle: 90, addEventListener: (t: string, f: () => void) => on(`so:${t}`, f), removeEventListener: (t: string, f: () => void) => off(`so:${t}`, f) };
  const win = { screen: { orientation: orient }, addEventListener: on, removeEventListener: off };
  const root = { dataset: {} as Record<string, string> };
  const stop = attach(win, root);
  const a = root.dataset.mjNotch;
  orient.angle = 270; fire("so:change"); const b = root.dataset.mjNotch;
  orient.angle = 90; fire("orientationchange"); const c = root.dataset.mjNotch;
  orient.angle = 0; fire("resize"); const d = root.dataset.mjNotch;
  orient.angle = 270; fire("resize");
  stop();
  const left = [...ls.values()].reduce((n, s) => n + s.size, 0);
  ok(a === "left" && b === "right" && c === "left" && d === undefined, `W1 掛上就標（90→left），轉向馬上換邊（270→right、90→left），直拿拿掉（${a}／${b}／${c}／${d}）`);
  ok(root.dataset.mjNotch === undefined && left === 0, `W1 拆掉：標記拿掉、三種監聽都拆（剩 ${left} 個）`);
}

// ---- W2 ----
const watch = src("app/mahjong/watch/page.tsx");
const play = src("app/mahjong/page.tsx");
ok(/import \{ useNotchSide \} from "@\/components\/gameTable\/useNotchSide";/.test(watch) && /const phoneLandscape = useMobileLandscape\(\);\n(?:\s*\/\/[^\n]*\n)*\s*useNotchSide\(phoneLandscape\);/.test(watch),
  "W2 觀戰頁：手機真的橫拿時也標動態島在哪邊（useNotchSide(phoneLandscape)），右側填滿和打牌一樣；轉直拿留著的手機牌桌不標");
ok(/useNotchSide\(phoneLandscape\);/.test(play) && !/root\.dataset\.mjNotch/.test(play), "W2 打牌頁改用同一個 useNotchSide（不再各寫一份；跟手機真的橫拿 phoneLandscape 走，轉直拿留著的牌桌不標）");

// ---- W3 ----
const MjResultMobile = (await import("../components/mahjong/MjResultMobile")).default;
const names = ["阿美", "阿德", "老王", "小林"];
const players: MjPlayer[] = names.map((name, seat) => ({ id: `p${seat}`, name, seat, tileCount: 16, flowers: [], discards: [], revealed: [], isDealer: seat === 0 }));
const winner = { seat: 2, name: "老王", score: { fans: [{ name: "門清", value: 1 }], totalFan: 1 }, allHands: [] } as unknown as MjWinner;
const base = { players, mySeat: 0, myId: "p0", hasRounds: true, onNextGame: async () => null, onLeave: () => {}, winner, isZimo: false, settlement: { deltas: [0, -40, 40, 0], reason: "win", fanTotal: 1, paymentPerPlayer: 40 }, playerScores: [0, -40, 40, 0] };
const html = (p: Record<string, unknown>) => renderToStaticMarkup(createElement(MjResultMobile, { ...base, ...p } as Parameters<typeof MjResultMobile>[0]));
const fitOf = (h: string) => /<div aria-hidden="true" style="([^"]*visibility:hidden[^"]*)"/.exec(h)?.[1] ?? "";
const X = "var(--mj-result-sa, max(var(--sa-l0, 0px), var(--sa-r0, 0px)))";
const want = `position:fixed;top:0;bottom:0;left:${X};right:${X}`;
const fits = [html({}), html({ spectator: true }), html({ gameOver: true, initialFinalTab: "rank" })].map(fitOf);
ok(fits.every((f) => f.startsWith(want)), `W3 玩家、觀戰、總積分榜的結算：量大小那一塊左右各扣較大的安全區（${fits[0] || "沒有"}）`);
// 套數字：iPhone 13（844×390、左右 47）、15 Pro（852×393、左右 59）面板置中後，左右緣都不進瀏海那側的安全區
for (const [dev, w, h, sa] of [["iPhone 13", 844, 390, 47], ["iPhone 15 Pro", 852, 393, 59]] as const) {
  const z = Math.min((w - 2 * sa) / 844, h / 390, 2.4), left = (w - 844 * z) / 2;
  ok(left >= sa - 1e-9, `W3 ${dev}：面板 ${(844 * z).toFixed(1)} 寬、左右各離邊 ${left.toFixed(1)}（安全區 ${sa}），不壓瀏海`);
}
ok(/\.mjr \{ --mj-result-sa: 0px; \}/.test(src("components/mahjong/replay/replay.css")), "W3 回放不重複扣：.mjr 自己已經留了安全區，結算量大小時 --mj-result-sa＝0（回放畫面跟原本一樣）");
ok(!/position: "fixed", inset: 0/.test(src("components/mahjong/MjResultMobile.tsx").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "")), "W3 沒有留下整個畫面（inset 0）的量法");

for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
