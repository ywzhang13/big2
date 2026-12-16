// 老闆 2026-12-17：輪到自己摸牌卻沒摸到、吃牌吃下去就卡住，要重新整理才好。
// 原因（阿妍報告）：只送給自己的事件（座位頻道 mj_draw_tile／mj_hand_update）或吃碰的公開 mj_action 漏掉時，
// 整桌在等這一家、後面沒有事件能發現版本跳號，要等 25 秒保險輪詢。
// 修法：摸牌回應 DRAW_BACKFILL_MS 後還沒收到摸牌事件，就用回應裡的那張牌放進手牌；摸牌、吃碰槓後 MY_EVENT_REFETCH_MS
// 還沒收到自己的手牌事件（或吃碰後畫面還不能打牌）就補抓一次。正常收到不多打 API；25 秒保險輪詢不動。
// useMahjong 是整支 React hook，這裡照其他麻將測試的做法比對原始碼。事件順序（丟掉、晚到、扣到出牌前後、插舊通知、局結束）的
// 可執行測試在瀏覽器跑：本機假 Supabase（POST /__drop、/__delay、/__inject）＋ st.mjs，送審紀錄附數字。
import { readFileSync } from "node:fs";

let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };

const src = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
const policy = readFileSync(new URL("../lib/realtime/syncPolicy.ts", import.meta.url), "utf8");
const num = (name: string) => Number(new RegExp(`const ${name} = (\\d+)`).exec(src)?.[1]);

check(num("DRAW_BACKFILL_MS") > 0 && num("DRAW_BACKFILL_MS") <= 400, "摸牌事件沒到：回應後 0.4 秒內就放牌（驗收要 0.5 秒內看到）");
check(num("MY_EVENT_REFETCH_MS") === 1500, "摸牌、吃碰槓後 1.5 秒沒收到就補抓");
// R2（審伯）：分事件種類記錄，過時、重送的舊通知不算；摸牌要對到同一張牌，別的通知不能湊數
const onHeld = src.slice(src.indexOf("const onHeld = useCallback"), src.indexOf("const onHeld = useCallback") + 1800);
const staleAt = onHeld.indexOf("syncRef.current.isStale(sv)"), recvAt = onHeld.indexOf("myRecvRef.current.hand++"), queueAt = onHeld.indexOf("h.queue.push");
check(staleAt > 0 && recvAt > staleAt && queueAt > recvAt, "收到通知時記錄：在過時判斷之後（舊通知不算）、排隊之前（排隊中也算）");
check(/event === "mj_hand_update"\) myRecvRef\.current\.hand\+\+/.test(onHeld) && /event === "mj_draw_tile"\) \{ myRecvRef\.current\.draw\+\+; myRecvRef\.current\.drawTileId =/.test(onHeld), "新手牌、摸牌分開記，摸牌記下是哪一張");
check(!/mj_available_actions[^\n]*myRecvRef/.test(src), "按鈕通知不算成手牌通知");

const bf = src.slice(src.indexOf("const backfillDraw = useCallback"), src.indexOf("/** 摸牌：回傳結果給自動摸牌"));
check(bf.length > 0, "找得到 backfillDraw");
check(/r\.draw !== recv0 && \(!tile \|\| r\.drawTileId === tile\.id\)/.test(bf), "摸牌通知要對到回應裡同一張牌才算到了");
check(/!res\.autoDiscarded && !res\.autoWin && !res\.flowerRob/.test(bf), "伺服器自動打出、自動胡、七搶一等待：不放牌");
check(/cur\.myHand\.length % 3 !== 1/.test(bf) && /prev\.myHand\.length % 3 !== 1/.test(bf), "只有手牌是「該摸牌」的張數才放（不會多一張）");
check(/prev\.myHand\.some\(\(t\) => t\.id === tile\.id\)/.test(bf), "手上已經有這張（事件晚到、補抓已套用）就不重複放");
check(/stateGateRef\.current\.noteLocalChange\(\)/.test(bf), "放牌後，之前送出的 state 回應不能把牌拿掉");
check(/drawBackfillRef\.current = \{ tileId: tile\.id, acts: myActsRef\.current \}/.test(bf), "記下先放的是哪一張、當時動過幾次");
check(/res\.canWin \? \[\{ type: "win" \}\]/.test(bf) && /add_kong/.test(bf), "放牌時一起放自摸胡、加槓按鈕");
check(/guardLater\(life, MY_EVENT_REFETCH_MS, \(\) => \{ if \(missed\(\) && stateRef\.current\.status === "playing"\) fetchStateRef\.current\?\.\(rid\); \}\)/.test(bf), "1.5 秒後還是沒收到：補抓一次（花、暗槓以伺服器為準）");

const draw = src.slice(src.indexOf("const drawTileAction = useCallback"), src.indexOf("const discardTile = useCallback"));
check(/const recv0 = myRecvRef\.current\.draw, life = guardLifeRef\.current;[\s\S]*await call\("\/api\/mahjong\/draw"/.test(draw), "送出摸牌前記下摸牌通知數和保險輪次");
check(/else if \(!eye && res\) \{\s*backfillDraw\(rid, life, recv0, res\);/.test(draw), "不是眼牌的人才走這條（眼牌原本就用回應）");

// R1（審伯）：先放的那張的摸牌通知晚到：不重播補花；我已經打出或槓了就整個略過，不把動作前的手牌蓋回來
const dt = src.slice(src.indexOf('onHeld(ch, "mj_draw_tile"'), src.indexOf('onHeld(ch, "mj_available_actions"'));
check(/const backfilled = bf !== null && \(payload\.tile as Tile \| undefined\)\?\.id === bf\.tileId;/.test(dt), "晚到的摸牌通知認得出是先放的那張");
check(/if \(myActsRef\.current !== bf\.acts\) return;/.test(dt) && dt.indexOf("if (myActsRef.current !== bf.acts) return;") < dt.indexOf("dismissedOwnActionsRef.current = null"), "已經打出或槓：在改任何狀態前就略過");
check(/const addedFlowers = flowers && !backfilled \? noteFlowers/.test(dt), "先放過的那張：不重播補花（花照記基線）");
const disc = src.slice(src.indexOf("const discardTile = useCallback"), src.indexOf("const doAction = useCallback"));
check(/myActsRef\.current\+\+/.test(disc), "打出算一次動作");

const act = src.slice(src.indexOf("const doAction = useCallback"), src.indexOf("const kickPlayer = useCallback"));
check(/myActsRef\.current\+\+;\s*const recv0 = \{ \.\.\.myRecvRef\.current \}, acts0 = myActsRef\.current, life = guardLifeRef\.current;/.test(act), "吃碰槓算一次動作，送出前記下通知數和保險輪次");
check(/CLAIM_ACTIONS\.has\(actionType\)/.test(act) && /CLAIM_ACTIONS = new Set\(\["chi", "pong", "kong", "add_kong"\]\)/.test(src), "吃、碰、槓、加槓成功後才檢查");
check(/if \(failed \|\| refetch\) fetchState\(rid\);\s*else if \(CLAIM_ACTIONS/.test(act), "已經要補抓（失敗、輪詢被丟掉）就不再排一次");
check(/actionType === "kong" \? hand && drew : actionType === "add_kong" \? hand \|\| drew : hand/.test(act), "槓要新手牌和補到的牌兩種都到；吃碰看新手牌；加槓任一種");
check(/cur\.currentTurn === cur\.mySeat && cur\.hasDrawn && cur\.myHand\.length % 3 === 2/.test(act), "吃碰的公開事件漏了（畫面還不能打牌）也補抓");
check(/cur\.flowerAnimating \|\| cur\.pendingFlowerRob != null \|\| cur\.robFlower/.test(act), "槓後補花動畫、七搶一等待中本來就不能打牌：不算卡住");
check(/myActsRef\.current !== acts0/.test(act), "1.5 秒內已經打出去：不算卡住、不多打 API");

// R3（審伯）：保險計時器卸載、換局、房間結束一律作廢；送出前記下輪次，回來時已經換了就不排
const gl = src.slice(src.indexOf("const guardLater = useCallback"), src.indexOf("const closedRef = useRef(false);"));
check(/if \(guardLifeRef\.current !== life\) return;/.test(gl) && /if \(guardLifeRef\.current === life\) fn\(\);/.test(gl), "排之前、執行前都核對輪次");
check(/guardTimersRef\.current\.forEach\(clearTimeout\)/.test(gl) && /drawBackfillRef\.current = null;/.test(gl), "作廢時清掉所有計時器和先放的記號");
check(/flowerAnimGuardRef\.current\.invalidate\(\); endGuards\(\); \}, \[endGuards\]\)/.test(src), "卸載時作廢");
check(/closedRef\.current = true;\s*endGuards\(\);/.test(src), "房間結束時作廢");
const gs = src.slice(src.indexOf('onHeld(channel, "mj_game_start"'), src.indexOf('onHeld(channel, "mj_game_start"') + 1500);
const go = src.slice(src.indexOf('onHeld(channel, "mj_game_over"'), src.indexOf('onHeld(channel, "mj_game_over"') + 400);
check(/endGuards\(\)/.test(gs) && /endGuards\(\)/.test(go), "開新局、這一局結束時作廢");
check((src.match(/setTimeout\(/g) ?? []).length > 0 && !/backfillDraw[\s\S]{0,2000}?\bsetTimeout\(\(\) =>/.test(bf), "摸牌保險只用 guardLater 排計時器");

// 不動 25 秒保險輪詢
check(/SAFETY_POLL_MS = 25_000;/.test(policy), "syncPolicy 的 25 秒保險輪詢還在");

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
