// 決策 269 C（老柯 12-18 報告第五節第 3 項）：沒人能吃碰時，不再多等自動摸牌的 DRAW_FIRST_MS（0.25 秒）。
// 伺服器只有在沒人能吃碰時才送 mj_turn_advance（有人能吃碰就開窗口、送 mj_available_actions），所以收到它讓我該摸牌就馬上摸；
// 其他路徑（輪詢、mj_pass、重連）照舊等 DRAW_FIRST_MS。瀏覽器量測（本機推播延遲 180ms）：打牌到下一家摸到 646～686ms → 385～412ms，送審紀錄附數字。
import { readFileSync } from "node:fs";
import { AutoDrawer, DRAW_FIRST_MS, type DrawOutcome } from "../lib/mahjong/autoDraw";

let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const hook = src("hooks/useMahjong.ts"), ev = src("lib/mahjong/events.ts");
const slice = (s: string, a: string, b: string) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

// 伺服器保證：有人能吃碰就不送 mj_turn_advance
const de = slice(ev, "export function discardEvents", "\n}\n");
check(/if \(actions\.length > 0\) \{\s*s\.pendingActions = \{/.test(de) && /if \(!s\.pendingActions\) \{\s*events\.push\(\{\s*event: "mj_turn_advance"/.test(de), "discardEvents：有人能吃碰開窗口，沒人能吃碰才送 mj_turn_advance");

// AutoDrawer：start 等 DRAW_FIRST_MS；start 後 kick 馬上摸（假時鐘）
async function firstDrawAt(kick: boolean) {
  let t = 0, id = 0, at = -1; const timers = new Map<number, { at: number; fn: () => void }>();
  const d = new AutoDrawer<number>({ now: () => t, isHidden: () => false, sync: () => {}, setTimer: (fn, ms) => { timers.set(++id, { at: t + ms, fn }); return id; }, clearTimer: (k) => { timers.delete(k); },
    draw: () => { if (at < 0) at = t; return Promise.resolve<DrawOutcome>("ok"); } });
  d.start(); if (kick) d.kick();
  for (let i = 0; i < 10 && at < 0; i++) { const n = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]; if (!n) break; timers.delete(n[0]); t = n[1].at; n[1].fn(); await Promise.resolve(); }
  d.stop(); return at;
}
check(await firstDrawAt(false) === DRAW_FIRST_MS && DRAW_FIRST_MS === 250, `一般路徑：等 ${DRAW_FIRST_MS}ms 才摸（不變）`);
check(await firstDrawAt(true) === 0, "mj_turn_advance 路徑：start 後 kick，0ms 就摸");

// hook 接線
const ta = slice(hook, 'onHeld(channel, "mj_turn_advance"', 'onHeld(channel, "mj_pass"');
check(/if \(currentTurn === stateRef\.current\.mySeat && !hasDrawn\) turnAdvanceAtRef\.current = Date\.now\(\);/.test(ta), "收到 mj_turn_advance、輪到我且還沒摸：記下時間");
check(!/turnAdvanceAtRef/.test(slice(hook, 'onHeld(channel, "mj_pass"', "// --- mj_leave_request ---")), "mj_pass（全部按過）不走快速路徑");
const eff = slice(hook, "if (!shouldAutoDraw) { autoDraw.stop(); return; }", "}, [shouldAutoDraw, autoDraw]);");
check(/autoDraw\.start\(\);[\s\S]*?if \(Date\.now\(\) - turnAdvanceAtRef\.current < TURN_ADVANCE_FRESH_MS\) \{ turnAdvanceAtRef\.current = 0; autoDraw\.kick\(\); \}/.test(eff), "該摸牌時：剛收到 mj_turn_advance 才 kick，用過就清掉（不會留到下一輪）");
check(/const TURN_ADVANCE_FRESH_MS = 2000;/.test(hook), "記號 2 秒內有效（排隊放行後才執行的 mj_turn_advance 也算數）");
check(/canAutoDraw\(\{ needsDraw, mySeat: state\.mySeat, actionCount: state\.availableActions\.length, justDiscarded, closed: closed !== null \}\)/.test(hook), "有吃碰按鈕、自己剛打出時照舊不自動摸（canAutoDraw 沒動）");

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
