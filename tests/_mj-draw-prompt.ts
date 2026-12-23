// 老闆 2026-12-18（決策 266）：輪到自己摸牌時，先跳出「輪到你打牌」才看到摸到的牌。
// 原因：伺服器摸牌時先送公開的 mj_draw（hooks/useMahjong.ts 收到後 hasDrawn＝true，連自己這家也是），
// 只給自己的 mj_draw_tile 走座位頻道、晚一個推播來回才到；needsDiscard 原本只看 hasDrawn。
// 修法：lib/realtime/stateSync.ts canDiscardNow 多看手牌張數 3n+2（摸到的那張真的進手牌）；兩種牌桌的提示字改看 needsDiscard。
// 瀏覽器重現（本機假 Supabase、推播延遲 180ms）：改前 5/5 次提示比牌早 168～207ms，改後 0/5（送審紀錄附數字）。
import { readFileSync } from "node:fs";
import { canDiscardNow, type DiscardGateState } from "../lib/realtime/stateSync";

let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };
const hand = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));
const base: DiscardGateState = { currentTurn: 0, mySeat: 0, status: "playing", hasDrawn: false, myHand: hand(16), pendingAddKong: null, pendingFlowerRob: null, slowDraw: null, flowerAnimating: false };

// 一次摸牌的事件順序：公開 mj_draw（hasDrawn）→ 座位頻道 mj_draw_tile（手牌多一張）
const afterPublicDraw = { ...base, hasDrawn: true };
const afterDrawTile = { ...afterPublicDraw, myHand: hand(17) };
check(!canDiscardNow(base), "輪到我、還沒摸：不能打");
check(!canDiscardNow(afterPublicDraw), "公開的摸牌事件先到、手上還是 16 張：還不是「輪到你打牌」（提示不會比摸到的牌先出現）");
check(canDiscardNow(afterDrawTile), "摸到的那張進手牌（17 張）：輪到我打牌");
// 反證：舊條件（只看 hasDrawn）在同一個時間點會說可以打
const oldRule = (s: DiscardGateState) => s.currentTurn === s.mySeat && s.hasDrawn && s.status === "playing" && !s.pendingAddKong && !s.pendingFlowerRob && !s.slowDraw && !s.flowerAnimating;
check(oldRule(afterPublicDraw), "反證：改前的條件在公開事件先到時就會顯示「輪到你打牌」");

check(canDiscardNow({ ...afterPublicDraw, myHand: hand(14) }), "吃碰後 14 張：輪到我打牌");
check(canDiscardNow({ ...afterPublicDraw, myHand: hand(11) }), "吃碰兩次後 11 張：輪到我打牌");
check(!canDiscardNow({ ...afterPublicDraw, myHand: hand(13) }), "槓完還沒補牌（13 張）：還不能打");
check(!canDiscardNow({ ...afterDrawTile, slowDraw: { tileId: 1, win: false } }), "眼牌慢慢摸、翻牌中：不能打（要等翻完）");
check(!canDiscardNow({ ...afterDrawTile, flowerAnimating: true }), "補花動畫中：不能打");
check(!canDiscardNow({ ...afterDrawTile, pendingAddKong: { seat: 1 } }), "搶槓窗口：不能打");
check(!canDiscardNow({ ...afterDrawTile, pendingFlowerRob: { robberSeat: 1 } }), "七搶一窗口：不能打");
check(!canDiscardNow({ ...afterDrawTile, currentTurn: 1 }), "不是我：不能打");
check(!canDiscardNow({ ...afterDrawTile, status: "finished" }), "結算了：不能打");

// 接線：hook 用這個函式；兩種牌桌的狀態字看 needsDiscard（不是 !needsDraw，不然牌還沒到就寫「輪到你打牌」）
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
check(/const needsDiscard = canDiscardNow\(state\)( && !openingActive\(state\.opening, performance\.now\(\)\))?;/.test(src("hooks/useMahjong.ts")), "useMahjong 的 needsDiscard 用 canDiscardNow（開局動畫中另外再擋，見 _mj-opening-real）");
check(src("components/mahjong/MjBoardMobile.tsx").includes('if (isMyTurn) return { text: needsDiscard ? "輪到你打牌" : "輪到你摸牌", me: true };'), "手機／電腦（MjBoardMobile）：狀態字看 needsDiscard");
check(src("components/mahjong/MjBoard.tsx").includes('{needsDiscard ? "輪到你打牌" : "輪到你摸牌"'), "舊電腦版（MjBoard）：狀態字看 needsDiscard");
for (const f of ["components/mahjong/MjBoardMobile.tsx", "components/mahjong/MjBoard.tsx"]) check(!/needsDraw \? "輪到你摸牌" : "輪到你打牌"/.test(src(f)), `${f}：沒有留下「不是該摸牌就寫打牌」的舊寫法`);

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
