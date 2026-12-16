// 撿紅點觀戰者（阿妍規劃 B7、B8，老馬 2026-12-15）：觀戰畫面 API 失敗時怎麼辦（prWatchOutcome，同十三支 watchOutcome），
// 以及只讀的管道：觀戰頁只打 /api/pickred/spectate/view、只訂閱公開頻道，不用玩家身分讀狀態、不訂閱座位頻道（原始碼檢查）；
// B8：觀戰者的結算主鈕、總結算、聊天只看不送、大廳轉觀戰、試玩頁只拿公開資料
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); results.push(`${ok ? "✅" : "❌"} ${m}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };
const { prWatchOutcome } = await import("../components/pickred/usePickredWatch");
const rec = { roomCode: "1234", endReason: "completed", players: [] };
eq(prWatchOutcome(403, {}), { kind: "revoked" }, "W1 403＝同意被收回");
eq(prWatchOutcome(404, {}), { kind: "gone" }, "W2 404＝房間不在、沒有紀錄");
eq(prWatchOutcome(410, { record: rec }), { kind: "ended", record: rec }, "W3 410 附紀錄＝整場結束");
eq(prWatchOutcome(410, { error: "room_ended" }), { kind: "wait", ms: 1000 }, "W4 410 還沒有紀錄（整場剛打完、房間正在關）＝等 1 秒再抓");
eq(prWatchOutcome(429, { retryAfterMs: 50 }), { kind: "wait", ms: 300 }, "W5 429 太頻繁：至少等 300ms");
eq(prWatchOutcome(429, { retryAfterMs: 99999 }), { kind: "wait", ms: 5000 }, "W6 429：最多等 5 秒");
eq([prWatchOutcome(500, {}), prWatchOutcome(0, {})], [{ kind: "ignore" }, { kind: "ignore" }], "W7 伺服器錯誤、網路錯誤：等保險輪詢");
const src = readFileSync("components/pickred/usePickredWatch.ts", "utf8").replace(/\/\/.*$/gm, "");
eq([/\/api\/pickred\/spectate\/view/.test(src), /\/api\/pickred\/state/.test(src), /privateChannel|-p-/.test(src), /as: "spectator"/.test(src)], [true, false, false, true],
  "W8 只讀管道：觀戰畫面 API、觀戰者通行票；不讀玩家狀態、不訂閱座位頻道");
const desk = readFileSync("components/pickred/PrWatchRoom.tsx", "utf8").replace(/\/\/.*$/gm, "");
eq([/dispFromView\([^)]*false\)/.test(desk), /DeskOverlays|CutPicker|LeaveVote|\/api\/pickred\/(play|cut|redeal|choose|next-game|leave)/.test(desk)], [true, false],
  "W9 觀戰牌桌：照 view 畫、human＝false（不能點、不能拖）；沒有切牌、重洗、解散，也不送任何牌局動作");
eq([/<ThSocial[^>]*\bwatching\b/.test(desk), /SPECTATOR_ID = "\*spectators"/.test(desk), /channel: view\.channels\.spectator/.test(desk)], [true, true, true],
  "W10 聊天、互動：ThSocial watching（看得到、不能送不能丟），收自己的觀戰頻道");
eq(/sinkRef\.current\?\.\(b\)/.test(src) && /GAME_EVENTS\.has\(ev\)/.test(src) && /rt\.channel\(spectator\)/.test(src), true,
  "W11 公開頻道的牌局事件照 sv 收成一批交給牌桌；另外訂閱自己的觀戰頻道（聊天、互動）");
// 2026-12-16 老闆回報觀戰看不到出牌、吃牌動畫：正式站同一個動作的事件逐一送，晚到的「翻牌、換人」分成同一版的第二批，舊寫法 b.sv > ps 整批丟掉、直接照 view 畫
eq([/b\.sv > ps \|\| \(b\.sv === ps && moreOf\.current\)/.test(desk), /if \(b\.sv === ps\) \{ queue\.current\.shift\(\); try \{ await playBatch\(b\)/.test(desk),
  /moreOf\.current = false/.test(desk.slice(desk.indexOf("const snapTo"), desk.indexOf("const playBatch"))), /TAIL_WAIT_MS\)/.test(desk), /moreOf\.current = !b\.events\.some\(\(e\) => LAST_EVENTS\.has/.test(desk)], [true, true, true, true, true],
  "W11b 同一版分成兩批：剛播完前半批就接著播後半批（照 view 畫過的同一版不重播）；還沒收到換人／結算／異常就先等一下再照 view 對齊");

const { PrRoundResult, PrFinalResult } = await import("../components/pickred/PrResult");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const r = { raw: [100, 80, 60, 40], kind: "normal", main: [3, 1, -1, -3], doubled: false, redFive: null, bonus: [0, 0, 0, 0], final: [3, 1, -1, -3], baseScore: 1, items: [] } as const;
const round = (last: boolean) => html(createElement(PrRoundResult, { r: { ...r, raw: [...r.raw], main: [...r.main], bonus: [...r.bonus], final: [...r.final], items: [] }, captured: [[], [], [], []], me: 1, handNo: last ? 4 : 2, totals: [0, 0, 0, 0], last, onNext: () => {}, onWatchLeave: () => {},
  wait: last ? undefined : { next: "還在等 小美 按下一局", ready: { label: "同意 3/4", chips: [] }, label: "下一局", disabled: false } }));
const mid = round(false), fin = round(true);
eq([/data-th-watch-leave="ghost"[^>]*>離開觀戰</.test(mid), />下一局</.test(mid), /還在等 小美 按下一局/.test(mid)], [true, false, true],
  "W12 觀戰者的每局結算：主鈕「離開觀戰」（外框鈕），沒有「下一局」；誰還沒按照樣看得到");
eq([/data-pr-next=""[^>]*>看整場結算</.test(fin), /離開觀戰/.test(fin)], [true, false], "W13 最後一局：「看整場結算」（只換自己的畫面）");
const total = html(createElement(PrFinalResult, { m: { totals: [3, 1, -1, -3], totalHands: 4, settings: { rounds: 1, baseScore: 1, double130: false } }, results: [], me: 1, onLobby: () => {}, watching: true }));
eq([/data-th-watch-leave=""[^>]*>離開觀戰</.test(total), /data-pr-lobby/.test(total)], [true, false], "W14 觀戰者的總結算：主鈕「離開觀戰」（回大廳）");

// 共用合併 C5：進房流程搬到共用的 useRoomEntry（網址用設定的 game），撿紅點頁帶 game: "pickred"
const page = readFileSync("app/pickred/page.tsx", "utf8"), entry = readFileSync("components/gameLobby/useRoomEntry.tsx", "utf8");
eq([/r\.body\.error === "started"[\s\S]{0,240}router\.push\(`\/\$\{cfg\.game\}\/watch\?code=\$\{code\}`\)/.test(entry), /game: "pickred"/.test(page), /第一版沒有觀戰/.test(page + entry)], [true, true, false],
  "W15 撿紅點大廳加入已經開局的房：轉到觀戰頁，不再說「第一版沒有觀戰」");
const demo = readFileSync("components/pickred/PrWatchDemo.tsx", "utf8").replace(/\/\/.*$/gm, "");
eq([/spectatorView\(st, target\)/.test(demo), /r\.events\.filter\(\(e\) => e\.to === "all"\)/.test(demo), /viewFor|mjFetch|\/api\//.test(demo)], [true, true, false],
  "W16 試玩頁：view 用伺服器同一支 spectatorView、事件只送公開的；不接 API");

// ── 審伯 B8 R2：結算的局號、累計綁這一批所屬的局，不看最新的 view ──
const { totalsBefore, autoFinal } = await import("../components/pickred/watchPlan");
const h1 = { handNo: 1, final: [3, -1, -1, -1] }, h2 = { handNo: 2, final: [-2, 4, -1, -1] }, h3 = { handNo: 3, final: [1, 1, -4, 2] };
const mine = { 1: { final: h1.final }, 2: { final: h2.final } }; // 觀戰者自己記下的（播到第 3 局結算時，第 3 局也剛記進去）
eq(totalsBefore(3, { ...mine, 3: { final: h3.final } }, [h1]), [1, 3, -2, -2], "W17 第 3 局結算、view 落後（伺服器紀錄只到第 1 局）：累計＝第 1、2 局加總");
eq(totalsBefore(3, { ...mine, 3: { final: h3.final } }, [h1, h2, h3]), [1, 3, -2, -2], "W18 view 同版（第 3 局已記帳）：累計一樣，不重複扣這局");
eq(totalsBefore(3, { 3: { final: h3.final } }, [h1, h2, h3, { handNo: 4, final: [9, -3, -3, -3] }]), [1, 3, -2, -2], "W19 view 已到下一局（第 4 局都記了）：累計一樣，不會把第 4 局算進來");
eq(totalsBefore(1, {}, []), [0, 0, 0, 0], "W20 第 1 局：累計全 0（沒有 -0）");
const pr = readFileSync("components/pickred/PrWatchRoom.tsx", "utf8").replace(/\/\/.*$/gm, "");
eq([/const handNo = handNoRef\.current;/.test(pr), /handNoRef\.current = payload\.handNo/.test(pr), /handNoRef\.current = h\.handNo/.test(pr), /viewRef\.current\?\.hand\?\.handNo/.test(pr)], [true, true, true, false],
  "W21 事件結算的局號：hand_start／照 view 畫時記下，不從最新的 view 取");
// ── 審伯 B8 R1：關房後自動進總結算 ──
const base = { closedAt: 1000, totalHands: 4 };
eq(autoFinal({ ...base, now: 4000, idle: true, resHand: null }), true, "W22 漏掉末局 settle：3 秒時閒著 → 自動進總結算");
eq([autoFinal({ ...base, now: 4000, idle: false, resHand: null }), autoFinal({ ...base, now: 9000, idle: true, resHand: null })], [false, true], "W23 3 秒時還在播：先不進；播完（閒下來）也沒有 settle → 進總結算");
eq(autoFinal({ ...base, now: 4000, idle: true, resHand: 3 }), true, "W24 殘留上一局（第 3 局）的結算：不算末局，閒下來照樣進總結算");
eq([autoFinal({ ...base, now: 9000, idle: true, resHand: 4 }), autoFinal({ ...base, now: 2000, idle: true, resHand: null }), autoFinal({ ...base, closedAt: null, now: 9000, idle: true, resHand: null })], [false, false, false],
  "W25 正常收到末局 settle：留著「看整場結算」；關房不到 3 秒、還沒關房都不進");
eq([/checkEnd\(\);\n  \}, \[playBatch/.test(pr), /setTimeout\(checkEnd, 3000\)/.test(pr), /resRef\.current = x; setResState\(x\)/.test(pr)], [true, true, true],
  "W26 播完（pump 結尾）和關房 3 秒都會檢查；結算一出現 ref 當下就換（播完馬上檢查不會看到舊的）");
eq(/!parked && queue\.current\.some/.test(pr), true, "W27 等補發牌的 view 時不另外排零延遲重跑（只由 1.5 秒計時器或新的 view 叫醒）");
eq([/READ_HISTORY/.test(pr), /revealed last=\{lastClosed \|\| demo\}/.test(pr), /historyEmptyOn403 fxKey/.test(pr)], [false, true, true], "W28 觀戰者讀開始觀戰前的聊天紀錄（bbcf1e1 後端放行）；回 403 當沒有紀錄、只列即時的；試玩頁、關房後不讀");
console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
