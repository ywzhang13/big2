// 麻將胡牌演出播放中不能跳過（老闆 2026-12-02「自摸動畫在播放時點一下會跳過，不用跳過」）
//   N1 擋點擊的保護（lib/mahjong/winShowTapGuard.ts）：點擊、Enter、Space 在 window 捕捉階段吃掉，到不了特效和結算；聊天照用；其他按鍵不擋；拆掉後恢復
//   N2 三種特效（自摸特效、隕石、大牌）和金色浮層都沒有「點一下跳過」的監聽了
//   N3 useWinShow（打牌頁、觀戰頁共用）在演出播放中（特效或浮層）掛上保護，結束後再擋一小段、還有上限保險
import { readFileSync } from "node:fs";
import { installWinShowTapGuard, WIN_SHOW_TAP_MAX_MS, WIN_SHOW_TAP_TAIL_MS } from "../lib/mahjong/winShowTapGuard";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

// ---------- N1 ----------
type L = (e: Event) => void;
const cap = new Map<string, L[]>();
const win = {
  addEventListener: (t: string, f: L, c?: boolean) => { if (c) cap.set(t, [...(cap.get(t) ?? []), f]); },
  removeEventListener: (t: string, f: L) => cap.set(t, (cap.get(t) ?? []).filter((x) => x !== f)),
};
/** 送一個事件：先過 window 捕捉階段，沒被擋才到後面（特效、結算的按鈕） */
function fire(type: string, o: { key?: string; chat?: boolean } = {}) {
  let stopped = false, prevented = false;
  const target = { closest: (sel: string) => (o.chat && sel.includes("[data-chat-btn]") ? {} : null) };
  const e = { type, key: o.key, target, stopImmediatePropagation: () => { stopped = true; }, preventDefault: () => { prevented = true; } } as unknown as Event;
  for (const f of cap.get(type) ?? []) { f(e); if (stopped) break; }
  return { reached: !stopped, prevented };
}
const off = installWinShowTapGuard(win);
const taps = ["pointerdown", "pointerup", "mousedown", "mouseup", "click"].map((t) => fire(t));
ok(taps.every((r) => !r.reached && r.prevented), "N1 播放中：點一下（pointerdown／up、mousedown／up、click）都到不了特效和結算");
let five = 0; for (let i = 0; i < 5; i++) if (fire("pointerdown").reached || fire("click").reached) five++;
ok(five === 0, "N1 播放中連點 5 下：一下都沒穿過去");
ok(!fire("keydown", { key: "Enter" }).reached && !fire("keydown", { key: " " }).reached, "N1 播放中 Enter、Space 不會跳過");
ok(fire("keydown", { key: "a" }).reached, "N1 其他按鍵不擋（打字照常）");
ok(fire("click", { chat: true }).reached && fire("keydown", { key: " ", chat: true }).reached, "N1 聊天的按鈕、面板照用（含打字的空白鍵）");
off(); off();
ok(fire("click").reached && fire("keydown", { key: "Enter" }).reached, "N1 拆掉後恢復正常（可重複拆）");
ok(WIN_SHOW_TAP_TAIL_MS >= 500 && WIN_SHOW_TAP_MAX_MS >= 2 * 7_500, "N1 結束後再擋 ≥0.5 秒、上限保險是最長一串（約 7.5 秒）的 2 倍以上");

// ---------- N2 ----------
for (const f of ["components/mahjong/ZimoFx.tsx", "components/mahjong/MeteorFx.tsx", "components/mahjong/BigWin8Fx.tsx", "hooks/useWinShow.tsx"]) {
  const s = src(f);
  ok(!/addEventListener\("(pointerdown|keydown)"/.test(s) && !/doneRef\.current\(true\)/.test(s), `N2 ${f.split("/").pop()}：沒有點一下跳過的監聽，也不會 onDone(true)`);
}
ok(!/b8-skip/.test(src("components/mahjong/BigWin8Fx.tsx")), "N2 大牌段：不再顯示跳過提示（»）");

// ---------- N3 ----------
const ws = src("hooks/useWinShow.tsx");
ok(/const winShowPlaying = !!winShowLive \|\| !!celebrationMode;/.test(ws), "N3 特效、大牌段、隕石、金色浮層（含一般胡牌）播放中都算");
ok(/installWinShowTapGuard\(window\)/.test(ws) && /setTimeout\(off, WIN_SHOW_TAP_TAIL_MS\)/.test(ws) && /setTimeout\(off, WIN_SHOW_TAP_MAX_MS\)/.test(ws),
  "N3 播放中掛保護；結束後再擋一小段；上限保險");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
