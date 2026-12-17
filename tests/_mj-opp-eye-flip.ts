// 決策 269 B：一般玩家看別家眼牌摸牌，也在那家的摸牌格慢慢翻牌（節奏同觀戰 95714ea：從 mj_draw 起算 EYE_PACE_MS 才打出）。
// 牌面：一般玩家拿不到摸到的牌；眼牌的人不能胡就自動打出剛摸到的那張（mj_discard 的 tile），能胡就自動胡（mj_game_over 的 winTile）。
// useMahjong 是整支 React hook，照其他麻將測試的做法比對原始碼；四個分頁的瀏覽器驗收（三家都看到翻牌、翻開＝打出的那張、
// 不比本人早）用本機假 Supabase＋b4.mjs，送審紀錄附數字。
import { readFileSync } from "node:fs";

let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const hook = src("hooks/useMahjong.ts"), board = src("components/mahjong/MjBoardMobile.tsx"), ev = src("lib/mahjong/events.ts"), draw = src("app/api/mahjong/draw/route.ts");
const slice = (s: string, a: string, b: string) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

// 伺服器：本人的私人摸牌事件在同一批的前面，別家拿到打出事件時本人已經開始翻（不會比本人提早亮牌）
const de = slice(ev, "export function drawEvents", "\n}\n");
check(de.indexOf('event: "mj_draw"') > 0 && de.indexOf('event: "mj_draw_tile"') > de.indexOf('event: "mj_draw"'), "drawEvents：先 mj_draw、再 mj_draw_tile");
check(/mjBroadcastBatch\(room\.code, \[\.\.\.events, \.\.\.auto\.events/.test(draw), "摸牌 API：摸牌事件在自動打出／自動胡事件之前送");

// hook：mj_draw 記下「正在等這家」
const md = slice(hook, 'onHeld(channel, "mj_draw",', 'onHeld(channel, "mj_discard"');
check(/cur\.eyeSeats\.includes\(seat\) && !document\.hidden\) \{[\s\S]*?pendingEyeFlipSeatRef\.current = seat;[\s\S]*?\} else \{[\s\S]*?pendingEyeFlipSeatRef\.current = null;/.test(md), "別家眼牌摸牌（前景）才記；其他摸牌清掉");
check(/holdFor\(ms\);/.test(md) && /const ms = EYE_PACE_MS \+ flowerPaceMs;/.test(md), "排隊照舊從 mj_draw 起算 EYE_PACE_MS（和伺服器 paceMs、觀戰 1800ms 一致）");

// 打出／胡牌事件到了才翻（直接訂閱，不排隊）
const direct = slice(hook, 'channel.on("broadcast", { event: "mj_discard" }', '// --- mj_action (chi/pong/kong) ---');
check(/startOppFlip\(seat, tile, false\);/.test(direct) && direct.indexOf("startOppFlip(seat, tile, false)") < direct.indexOf("if (pendingEyeRevealSeatRef.current !== seat) return;"), "mj_discard：先翻牌，再做我也眼牌時的揭露（兩件事都要做）");
check(/channel\.on\("broadcast", \{ event: "mj_game_over" \}[\s\S]*?w\?\.winTile && w\.from == null\) startOppFlip\(w\.seat, w\.winTile, true\)/.test(direct), "自動自摸：用 winTile 翻、閃金框；放槍的胡（from 有值）不翻");

const sf = slice(hook, "const startOppFlip = useCallback", "}, [holdFor, showPace]);");
check(/if \(pendingEyeFlipSeatRef\.current !== seat\) return;\s*pendingEyeFlipSeatRef\.current = null;/.test(sf), "只翻正在等的那家、只翻一次");
check(/if \(!h\.on \|\| document\.hidden\) return;/.test(sf), "排隊已經放行（事件太晚）或在背景：不翻，直接套用");
check(/< SLOW_DRAW_MS \+ OPP_FLIP_LOOK_MS\) holdFor\(SLOW_DRAW_MS \+ OPP_FLIP_LOOK_MS\)/.test(sf), "剩下的排隊時間不夠翻完：拉長到翻完再看一下（平常不拉長）");
check(/showPace\(\{ seat, kind: "eye", flip: \{ tile, win \} \}/.test(sf), "翻牌資料放在 paceNote（「某某 摸牌中…」）上，牌桌不用多接一個 prop");
check(/h\.until = Date\.now\(\) \+ ms;/.test(hook), "holdFor 記下預定放行時間");

const rel = slice(hook, "const releaseHold = useCallback", "const holdFor = useCallback");
check(/pendingEyeFlipSeatRef\.current = null;/.test(rel) && /paceNote: prev\.paceNote\?\.flip \? null : prev\.paceNote/.test(rel), "放行（打出套用）時收掉翻牌");
check(/pendingEyeFlipSeatRef\.current = null;/.test(slice(hook, 'onHeld(channel, "mj_game_start"', "myRevealedRef.current = null;")), "換局清掉記號（牌 id 每局重複使用）");

// 牌桌：三個位置都用跟自己眼牌、觀戰同一個翻牌元件
check(/const flipOf = \(seat\?: number\) => \(paceNote\?\.flip && paceNote\.seat === seat \? paceNote\.flip : undefined\);/.test(board), "只有 paceNote 那家翻");
check(/<TopBacks count=\{top\.tileCount\} drew=\{top\.seat === drawnSeat\} flip=\{flipOf\(top\.seat\)\} \/>/.test(board) && /<EyeHand h=\{oppOf\(top\.seat\)!\} w=\{16\} ht=\{22\} flip=\{flipOf\(top\.seat\)\} \/>/.test(board), "對家：牌背條、我眼牌時的翻開手牌都接上");
check(/flip=\{flipOf\(left\?\.seat\)\}/.test(board) && /flip=\{flipOf\(right\?\.seat\)\}/.test(board) && /<SideHand count=\{player\.tileCount\} h=\{opponent\} drew=\{drew\} flip=\{flip\} \/>/.test(board), "左右家接上");
check((board.match(/<SlowDrawTile [^>]*tile=\{(flip\.tile|t)\} win=\{flip\.win\}/g) ?? []).length === 3, "TopBacks／SideHand／EyeHand 都用 SlowDrawTile 翻");
check(/length: justDrew \|\| flip \? count - 1 : count/.test(board) && /length: drew \|\| flip \? count - 1 : count/.test(board), "翻牌那格算進張數，不會多一張牌背");

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
