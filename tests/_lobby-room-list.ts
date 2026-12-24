// 大廳房間列表（決策 266／269／272／274）：排序、加入／觀戰能不能按、狀態和設定字、連結、真 API 回應轉換、資料來源只有一處、三款大廳放列表
import { readFileSync } from "node:fs";
import {
  FAKE_ROOMS, canJoin, canWatch, joinHref, toLobbyRooms, ruleParts, settingsParts, sortRooms, statusText, watchHref, type LobbyRoom,
} from "../components/lobby/lobbyRooms";

let failed = 0;
const ok = (c: boolean, msg: string) => { if (!c) failed++; console.log(`${c ? "✅" : "❌"} ${msg}`); };
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const seats = (n: number) => [0, 1, 2, 3].map((i) => (i < n ? { name: `玩家${i}`, avatarUrl: null } : null));
const room = (code: string, status: "waiting" | "playing", n: number, viewers = 0): LobbyRoom =>
  ({ game: "big2", code, status, seats: seats(n), settings: { baseScore: 5, totalHands: 8 }, progress: status === "playing" ? { hand: 3, total: 8 } : null, viewers: { n: viewers, cap: 10 } });

// 排序：等人中 → 滿房 → 開打中；同一組照 API 的順序
const sorted = sortRooms([room("P1", "playing", 4), room("F1", "waiting", 4), room("W1", "waiting", 2), room("P2", "playing", 4), room("W2", "waiting", 1), room("F2", "waiting", 4)]).map((r) => r.code);
ok(sorted.join(",") === "W1,W2,F1,F2,P1,P2", `排序：等人中排前面，再來滿房、開打中，同組不換順序（${sorted.join(",")}）`);
ok(sortRooms([]).length === 0, "排序：沒有房間不會出錯");

// 加入：等人中有空位才能按；滿房、開打中變灰
ok(canJoin(room("a", "waiting", 3)), "等人中 3/4：可以加入");
ok(!canJoin(room("a", "waiting", 4)), "滿房 4/4：加入變灰");
ok(!canJoin(room("a", "playing", 4)), "開打中：加入變灰");
// 觀戰：10/10 變灰
ok(canWatch(room("a", "playing", 4, 9)), "觀戰 9/10：可以按");
ok(!canWatch(room("a", "playing", 4, 10)), "觀戰 10/10：變灰");
ok(canWatch(room("a", "waiting", 2, 0)), "等人中也能觀戰");

// 狀態字
ok(statusText(room("a", "waiting", 2)) === "等人中 2/4" && statusText(room("a", "waiting", 4)) === "滿房 4/4", "狀態：等人中 n/4、滿房 4/4");
const by = (code: string) => FAKE_ROOMS.find((r) => r.code === code)!;
ok(statusText(by("2417")) === "開打中 第 11/16 局" && statusText(by("4402")) === "開打中 第 2/8 圈" && statusText(by("8130")) === "開打中 第 1/16 局",
  "狀態：開打中 第 n/m 局（麻將圈；撿紅點也算局，總局數＝輪×4）");
// 分數設定（小宜規格第 6 節）
ok(settingsParts(by("6244")).join("・") === "底 100・台 20・4 圈", "設定：麻將 底・台・圈");
ok(settingsParts(by("7079")).join("・") === "底分 100・鬼牌模式・16 局" && settingsParts(by("5508")).join("・") === "底分 50・彩金模式・8 局", "設定：十三支 底分・模式・局");
ok(settingsParts(by("3518")).join("・") === "底分 5・8 局", "設定：大老二 底分・局");
ok(settingsParts(by("9026")).join("・") === "底分 10・2 輪・130 加倍" && settingsParts(by("8130")).join("・") === "底分 5・4 輪", "設定：撿紅點 130 加倍關閉時不寫");
// 玩法標示（決策 350）：列表的設定只剩底・台・圈，標示另外放在房號後面；觀戰前房間資訊（settingsParts 預設）照舊接在後面
{
  const m = { ...by("6244"), settings: { totalRounds: 4, basePoints: 100, fanPoints: 20, diceRule: true, liguLigu: false } } as LobbyRoom;
  ok(settingsParts(m, false).join("・") === "底 100・台 20・4 圈" && settingsParts(m).join("・") === "底 100・台 20・4 圈・骰規・無嚦咕", "玩法標示：列表的設定不含標示；預設（觀戰前房間資訊）照舊含");
  ok(JSON.stringify([ruleParts(m), ruleParts(by("6244")), ruleParts(by("7079")), ruleParts(by("3518")), ruleParts(by("9026"))]) === JSON.stringify([["骰規", "無嚦咕"], [], [], [], []]),
    "玩法標示：ruleParts 麻將回 mjRuleTags，沒開玩法和其他三款是空的");
  // 美國麻將（決策 334 第二批）：「美麻」排在骰規、無嚦咕中間；沒開（false／沒帶）不顯示；API 回應轉換不會把欄位丟掉
  const a3 = { ...m, settings: { ...(m.settings as object), americanMahjong: true } } as LobbyRoom;
  const aOff = { ...m, settings: { totalRounds: 4, basePoints: 100, fanPoints: 20, americanMahjong: false } } as LobbyRoom;
  const parsed = toLobbyRooms({ rooms: [{ game: "mahjong", code: "1207", status: "playing", seats: [], settings: { totalRounds: 8, basePoints: 100, fanPoints: 20, americanMahjong: true }, progress: null, viewers: { n: 0, cap: 10 } }] });
  ok(ruleParts(a3).join("・") === "骰規・美麻・無嚦咕" && settingsParts(a3).join("・") === "底 100・台 20・4 圈・骰規・美麻・無嚦咕" && settingsParts(a3, false).join("・") === "底 100・台 20・4 圈"
    && ruleParts(aOff).length === 0 && ruleParts(parsed[0]).join() === "美麻",
    "玩法標示：美國麻將房列表標示「骰規・美麻・無嚦咕」、觀戰前房間資訊也接上；沒開不顯示；API 回應轉換保留 americanMahjong");
  ok(/set = settingsParts\(r, false\), rules = ruleParts\(r\)/.test(src("components/lobby/RoomList.tsx")) && /<b className="rl-no">\{r\.code\}<\/b>\s*\{rules\.length > 0 && <span className="rl-rule" data-rl-rule>/.test(src("components/lobby/RoomList.tsx")),
    "玩法標示：RoomRow 標示接在房號後面（.rl-rule），設定那一行不含標示");
}

// 連結（這輪只連網址）
ok(joinHref(by("6244")) === "/mahjong#room=6244" && watchHref(by("5508")) === "/thirteen/watch?code=5508", "加入連 /<遊戲>#room=房號、觀戰連 /<遊戲>/watch?code=房號");

// 真 API 回應轉換（老柯 K4 lib/lobby/list.ts 的 LobbyRoomView）
const api = {
  rooms: [
    { game: "mahjong", code: "1001", status: "waiting", seats: [{ name: "阿瑋", avatarUrl: "https://x/a.png" }, null, null, null], settings: null, progress: null, viewers: { n: 0, cap: 10 } },
    { game: "mahjong", code: "1002", status: "playing", seats: [{ name: "甲", avatarUrl: null }, { name: "乙", avatarUrl: null }, { name: "丙", avatarUrl: null }, { name: "丁", avatarUrl: null }],
      settings: { totalRounds: 4, basePoints: 100, fanPoints: 20 }, progress: { round: 2, game: 3, totalRounds: 4 }, viewers: { n: 10, cap: 10 } },
    { game: "pickred", code: "2001", status: "playing", seats: [{ name: "a", avatarUrl: null }, { name: "b", avatarUrl: null }, { name: "c", avatarUrl: null }, { name: "d", avatarUrl: null }],
      settings: { rounds: 2, baseScore: 10, double130: false }, progress: { hand: 5, total: 8 }, viewers: { n: 1, cap: 10 } },
    { game: "big2", code: "3001", status: "playing", seats: [{ name: "a", avatarUrl: null }, { name: "b", avatarUrl: null }, { name: "c", avatarUrl: null }, { name: "d", avatarUrl: null }],
      settings: { baseScore: 5, totalHands: null }, progress: { hand: 3, total: null }, viewers: { n: 0, cap: 10 } },
    { game: "thirteen", code: "4001", status: "waiting", seats: [null, { name: "小美", avatarUrl: "" }], settings: { baseScore: 100, mode: "ghost", totalHands: 16 }, progress: null, viewers: { n: 2, cap: 10 } },
    { game: "uno", code: "9", status: "waiting", seats: [], settings: {}, progress: null, viewers: { n: 0, cap: 10 } }, // 不認得的遊戲：略過
    { game: "big2", code: 5001, status: "waiting", seats: [], settings: {}, progress: null }, // 房號不是字串：略過
    { game: "thirteen", code: "5002", status: "waiting", seats: [], settings: null, progress: null }, // 只有麻將能沒有設定：略過
  ],
  serverNow: 1,
};
const conv = toLobbyRooms(api);
const c = (code: string) => conv.find((r) => r.code === code)!;
ok(conv.map((r) => r.code).join(",") === "1001,1002,2001,3001,4001", `轉換：格式不對的房間略過、其餘照 API 順序（${conv.map((r) => r.code).join(",")}）`);
ok(conv.every((r) => r.seats.length === 4), "轉換：座位補滿 4 格");
ok(c("4001").seats[0] === null && c("4001").seats[1]!.avatarUrl === null && c("1001").seats[0]!.avatarUrl === "https://x/a.png", "轉換：空位 null、空字串頭像當沒有頭像");
ok(settingsParts(c("1001")).length === 0 && statusText(c("1001")) === "等人中 1/4", "麻將 settings 是 null：不寫設定、狀態照常");
ok(statusText(c("1002")) === "開打中 第 2/4 圈" && !canWatch(c("1002")) && !canJoin(c("1002")), "麻將 progress {round, game, totalRounds}：第 2/4 圈；觀戰 10/10、開打中都變灰");
ok(statusText(c("2001")) === "開打中 第 5/8 局" && settingsParts(c("2001")).join("・") === "底分 10・2 輪", "撿紅點：進度用局（2 輪＝8 局）");
ok(statusText(c("3001")) === "開打中 第 3 局" && settingsParts(c("3001")).join("・") === "底分 5", "大老二沒有總局數：只寫第幾局、設定不寫局數");
ok(sortRooms(conv).map((r) => r.code).slice(0, 2).join(",") === "1001,4001", "轉換後排序：等人中排前面");
let threw = 0;
for (const bad of [null, {}, { rooms: "x" }, "<!doctype html>"]) { try { toLobbyRooms(bad); } catch { threw++; } }
ok(threw === 4, "轉換：外層格式不對就丟錯（畫面留上一次的資料）");
ok(toLobbyRooms({ rooms: [] }).length === 0, "轉換：沒有房間＝空列表");

ok(FAKE_ROOMS.every((r) => r.seats.length === 4 && r.viewers.cap === 10 && (r.status === "waiting") === (r.progress === null)), "假資料照 API 約定：座位固定 4 格、cap 10、等人中 progress＝null");

// 畫面：按鈕的變灰條件、資料來源只有 fetchLobbyRooms 一處
const list = src("components/lobby/RoomList.tsx"), data = src("components/lobby/lobbyRooms.ts");
ok(/disabled=\{!watch\}/.test(list) && /disabled=\{!join\}/.test(list) && /const join = canJoin\(r\) && !joinOff, watch = canWatch\(r\)/.test(list), "畫面：觀戰、加入的變灰就是 canWatch／canJoin");
ok(/sortRooms\(rooms\.filter/.test(list), "畫面：先篩分頁再排序");
ok((list.match(/fetchLobbyRooms\(/g) ?? []).length === 1 && !/FAKE_ROOMS/.test(list), "畫面只呼叫 fetchLobbyRooms，不用假資料");
ok(/mjFetch\(`\/api\/lobby\/rooms\$\{game \? `\?game=\$\{game\}` : ""\}`/.test(data) && /if \(!res\.ok\) throw/.test(data), "fetchLobbyRooms 帶登入問 /api/lobby/rooms（各款帶 ?game=），401／500 丟錯");
ok(/catch \{ if \(alive\) setRooms\(\(prev\) => prev \?\? \[\]\); \}/.test(list), "問失敗：留上一次的；一次都沒拿到就顯示「目前沒有房間」，不出錯誤字");
ok(/useLobbyRooms\(game, /.test(list) && /fetchLobbyRooms\(game\)/.test(list), "各款大廳只問那一款");
ok(/aria-label="房號（4 位數字）"/.test(list), "輸入房號框有讀屏名稱（審伯建議）");
ok(/export async function fetchLobbyRooms\(game\?: LobbyGame\)/.test(data), "資料來源 fetchLobbyRooms 在 lobbyRooms.ts");
ok(/document\.hidden/.test(list) && /POLL_MS = 10_000/.test(list), "每 10 秒問一次，背景時不問");
const home = src("components/lobby/WuxiaHome.tsx"), css = src("components/lobby/roomList.css");
ok(/\{rooms && <RoomList rooms=\{rooms\} onGo=\{\(href\) => router\.push\(href\)\} \/>\}/.test(home) && /const rooms = useLobbyRooms\(\);/.test(home), "首頁放上列表（首頁自己問、傳給列表；換頁用 router.push）");
ok(/useLobbyRooms\(game, given === undefined\)/.test(list) && /if \(!on\) return;/.test(list), "列表有收到首頁給的房間就不自己問（不會問兩次）");

// 首頁標題置中＋沒有房間時入口排一排（決策 278）
ok(/const mode = rooms === null \? "ld" : rooms\.length \? "list" : "none";/.test(home) && /className=\{`lh lh-\$\{mode\}`\}/.test(home), "首頁三種版面：還沒拿到列表／沒有房間／有房間");
ok(/\{mode === "none" && \(/.test(home) && /<nav className="lb-cards n4 lh-cards"/.test(home) && /className=\{`lb-card \$\{g\.key\}`\}/.test(home) && /className="lb-art"/.test(home) && /className="lb-name"/.test(home), "沒有房間：用正式站首頁的入口卡（.lb-cards／.lb-card）");
ok(/\{mode === "list" && <nav className="lh-games"/.test(home), "有房間才畫左欄入口；還沒拿到列表時不畫入口");
ok(/\.lh-none \{ --m: min\(100vw \/ 1440, 100dvh \/ 900\);/.test(css) && /\.lh-none \{ --m: min\(100vw \/ 852, 100dvh \/ 393\);/.test(css), "入口卡的大小算法同正式站（--m 同 lobby.css .lb-home）");
ok(/\.lh-none \.rl \.tabs \{ display: none; \}/.test(css), "沒有房間時底條不放分頁");
ok(/\.lh-title \{ left: 50%; top: calc\(29px - var\(--th\) \/ 2\); height: var\(--th\); transform: translateX\(-50%\); \}/.test(css) && /\.lh \.rc-home-bar \{ max-width: calc\(50vw - var\(--tw\) \/ 2 - 10px - var\(--pr\)\); \}/.test(css), "手機橫拿標題置中，右上角那一列限寬（小宜 v3-A）");
ok(/ROOMS_APPEAR_COOL_MS = 500/.test(list) && /if \(game \? n !== prevN\.current : n > 0 && prevN\.current === 0\) coolUntil\.current = performance\.now\(\) \+ ROOMS_APPEAR_COOL_MS;/.test(list) && /onGo=\{go\} onJoin=\{join\}/.test(list), "首頁：沒有房間→有房間後 0.5 秒內，列表上的按鈕不收點擊");
ok(/onClickCapture=\{bar \? \(e\) => \{ if \(performance\.now\(\) < coolUntil\.current\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); \} \} : undefined\}/.test(list), "各款大廳（v4 15-5）：房間數一變，0.5 秒內整個面板（含上方那一條、連結）都不收點擊");
ok(/createPortal\(/.test(list) && /document\.body,/.test(list), "輸入房號視窗放到 body（不被列表面板框住）");
const glh = src("components/gameLobby/GameLobbyHome.tsx");
ok(/<RoomList game=\{game\} joinOff=\{busy \|\| sus\} onJoin=\{\(r\) => listJoin\(r\.code\)\}\n\s+tail=\{<LobbyBarActions rules=\{game\} /.test(glh) && !/lead=/.test(glh) && /className="lh lg"/.test(glh) && !/lh-side/.test(glh) && /useNotchSide\(screen === "home"\)/.test(glh),
  "十三支、大老二、撿紅點大廳（v4）：沒有左欄，按鈕在列表上方那一條（加入在同一頁入座），內容只躲瀏海那一側");
ok(/className=\{`mjl mjl-lobby lb-game lgr v4 \$\{rootClass\}`\} style=\{lobbyV4Vars\(game\)\}/.test(glh) && /\{error && <GameToast tone="error" role="alert">\{error\}<\/GameToast>\}/.test(glh), "三款大廳根節點 .v4＋招牌比例變數；開房、加入的錯誤用 GameToast");
ok(/if \(joinLock\.current \|\| busy \|\| sus\) return;/.test(glh) && /joinLock\.current = true;\n    onJoin\(code, nameInit\.name\)/.test(glh) && /useEffect\(\(\) => \{ if \(!busy\) joinLock\.current = false; \}, \[busy\]\)/.test(glh),
  "列表加入只送一次：按下就鎖、入座結束才解開；送出中、帳號暫停時不送（審伯 R1）");
ok(!/next\/navigation/.test(list), "列表元件不用 useRouter（大廳在沒有 app router 的測試裡也畫得出來）");
ok(/\.lgr \.lb-bg \{ --cap: \.25 !important; \}/.test(src("components/lobby/roomList.css")), "各款大廳背景 --cap 也調成 .25");
ok(/\.lh \.lb-bg \{ --cap: \.25 !important; \}/.test(src("components/lobby/roomList.css")), "首頁背景 --cap 調成 .25（列表變矮後不露黑底）");

// 麻將大廳（決策 276 M4）：列表＋加入只送一次；網址自動入座被拒（已開打、已滿）不停在空房
const mj = src("app/mahjong/page.tsx");
ok(/<RoomList game="mahjong" joinOff=\{isSubmitting \|\| suspended\} onJoin=\{\(r\) => listJoin\(r\.code\)\}\n\s+tail=\{<LobbyBarActions rules="mahjong" /.test(mj) && /className="mjl mjl-lobby lb-game lgr v4 [^"]*" style=\{lobbyV4Vars\("mahjong"\)\}/.test(mj) && /<div className="lh lg">/.test(mj) && !/lh-side/.test(mj)
  && /board=\{\{ href: "\/mahjong\/ranks", attrs: \{ "data-lobby-board": true \} \}\}/.test(mj) && /\{error && <GameToast tone="error" role="alert">\{error\}<\/GameToast>\}/.test(mj),
  "麻將大廳（v4）：沒有左欄，按鈕（含排行榜）在列表上方那一條；送出中、暫停時加入停用；錯誤用 GameToast");
ok(/if \(listJoinLock\.current \|\| isSubmitting \|\| suspended\) return;/.test(mj) && /listJoinLock\.current = true;\n    void handleJoin\(code, nm\);/.test(mj) && /useEffect\(\(\) => \{ if \(!isSubmitting\) listJoinLock\.current = false; \}, \[isSubmitting\]\)/.test(mj),
  "麻將列表加入：走 handleJoin（joinRoom），按下就鎖、送完才解開");
ok(/else if \(!res\.ok\) onJoinRefused\(code, data\);/.test(mj) && /onJoinRefused\]\);/.test(mj), "網址自動入座被拒：交給 onJoinRefused（effect 依賴它）");
ok(/const handleJoinRefused = useCallback\(/.test(mj) && /window\.location\.href = `\/mahjong\/watch\?code=\$\{encodeURIComponent\(code\)\}`/.test(mj) && /\}, \[isGuest\]\);/.test(mj),
  "已開打轉觀戰頁、其他回大廳顯示伺服器的話；useCallback 穩定（不會重送入座）");
ok(/useNotchSide\(screen === "home" && auth\.status === "in"\)/.test(mj), "麻將大廳：內容只躲瀏海那一側");

// 開房視窗「公開／私人」（決策 279 M1）：預設公開，四款開房都把 isPublic 帶給伺服器
const gl = src("components/gameLobby/GameLobby.tsx");
ok(/const \[pub, setPub\] = useState\(true\);/.test(gl) && /onCreate\(values as Record<string, number>, nm\.valid!, pub, flags\)/.test(gl) && /data-gl-pub=\{v \? "public" : "private"\}/.test(gl),
  "開房視窗有公開／私人，預設公開，按建立把選的值交出去");
ok(/onCreate=\{\(v, name, isPublic\) => onCreate\(v\.sec, v\.hands, v\.base, name, modeOf\(v\.mode\), isPublic\)\}/.test(src("components/thirteen/ThLobby.tsx")) && /\.\.\.\(mode === "ghost" \? \{ mode \} : \{\}\), isPublic \}, name\)/.test(src("app/thirteen/page.tsx")),
  "十三支：isPublic 送進開房");
ok(/onCreate\(\{ \.\.\.toCreate\(v\), isPublic \}, name\)/.test(src("components/pickred/PrLobby.tsx")), "撿紅點：isPublic 併進開房內容");
ok(/\{ \.\.\.createBody\(getMyId\(\), values\), isPublic \}/.test(src("components/big2/useBig2Entry.ts")), "大老二：isPublic 併進開房內容");
ok(/fanPoints: values\.fan, isPublic,/.test(mj) && /onCreate=\{\(v, nm, pub, fl\) => void handleCreate\(v, nm, pub, fl\)\}/.test(mj), "麻將：isPublic 送進開房");

// 大廳右上齒輪（決策 281）：十三支、撿紅點、大老二開自己那款的設定面板（和牌桌 ≡ 同一個）；麻將、總大廳照舊發 openPrefs 給 MjPrefsPanel
const auth = src("components/gameLobby/MjLobbyAuth.tsx");
ok(/onClick=\{\(\) => \(prefs \? setPrefsOpen\(true\) : openPrefs\(\)\)\}/.test(auth) && /\{prefs && prefsOpen && prefs\(\(\) => setPrefsOpen\(false\)\)\}/.test(auth), "齒輪：有這款的面板就開它，沒有才發 openPrefs");
ok(/<AuthBar user=\{user\} onSignOut=\{onSignOut\} prefs=\{prefs\} \/>/.test(glh), "共用大廳把面板交給帳號列（首頁、建立、加入三個畫面都有）");
for (const [g, f, page, fn] of [["十三支", "components/thirteen/ThLobby.tsx", "app/thirteen/page.tsx", "thPrefs"], ["撿紅點", "components/pickred/PrLobby.tsx", "app/pickred/page.tsx", "prPrefs"], ["大老二", "components/big2/Big2Lobby.tsx", "app/big2/page.tsx", "big2Prefs"]]) {
  ok(new RegExp(`prefs=\\{${fn}\\}`).test(src(f)) && new RegExp(`<AuthBar user=\\{auth\\.user!\\} onSignOut=\\{auth\\.signOut\\} prefs=\\{${fn}\\} />`).test(src(page)), `${g}大廳和邀請連結畫面的齒輪接上設定面板`);
}
ok(/<MjPrefsPanel \/>/.test(mj) && /<MjPrefsPanel \/>/.test(src("components/roomCard/HomeAccount.tsx")), "麻將大廳、總大廳照舊掛 MjPrefsPanel 接齒輪");

// v4 上方那一條（LobbyBar.tsx）：順序、回到房間、帳號暫停（小宜 v4 15-3、15-4）
{
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LobbyBarActions, lobbyV4Vars } = await import("../components/lobby/LobbyBar");
  const noop = () => {};
  const bar = (o: { sus?: boolean; resume?: boolean; board?: boolean }) => renderToStaticMarkup(h(LobbyBarActions, { rules: "mahjong", suspended: !!o.sus, onJoin: noop, onCreate: noop, records: { href: "/records?game=big2" },
    board: o.board ? { href: "/mahjong/ranks" } : undefined, resume: o.resume ? { code: "8094", disabled: false, onClick: noop } : null }));
  const words = (x: string) => [...x.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter(Boolean).join("|");
  ok(words(bar({})) === "玩法說明|歷史紀錄|加入房間|建立房間" && words(bar({ board: true })) === "玩法說明|歷史紀錄|排行榜|加入房間|建立房間", "那一條：玩法說明、歷史紀錄、（麻將排行榜）、加入房間、建立房間（v5）");
  const r = bar({ resume: true });
  ok(words(r) === "玩法說明|歷史紀錄|回到房間|8094|建立房間" && (r.match(/btn-gold/g) ?? []).length === 1 && /class="btn-line rl-nav"[^>]*>建立房間/.test(r) && /class="btn-gold rl-nav rl-resume"/.test(r),
    "有未完成的房（決策 295）：「加入房間」本身換成金色「回到房間 8094」，建立房間退成線框，一條只有一顆金色；不放「你在房間等開局，」");
  const s = bar({ sus: true, resume: true });
  ok(words(s) === "玩法說明|歷史紀錄|帳號已暫停|回到房間|8094" && /class="rc-ban" role="status" data-rc-suspended-ban/.test(s), "帳號暫停：紅條取代加入、建立；回到房間照常在最右");
  const v = lobbyV4Vars("thirteen") as Record<string, number>;
  ok(Math.abs(v["--ar"] - 1774 / 887) < 1e-9 && Math.abs(v["--sb"] - 95 / 887) < 1e-9, "根節點變數：背景寬高比、招牌內框下緣比例（LOBBY_BG）");
  const css = src("components/lobby/roomList.css");
  ok(/\.lgr\.v4 \.rl \{ left: 50%; width: min\(860px, calc\(100vw - 64px\)\); \}/.test(css) && /\.lgr\.v4 \.rl \{ width: min\(680px, calc\(100vw - 40px\), calc\(100vw - 2 \* max\(10px, var\(--sa-l\), var\(--sa-r\)\)\)\); \}/.test(css)
    && /top: 62dvh;/.test(css) && /--sign-b: calc\(max\(100vw, min\(100dvh \* var\(--ar\), 100vw \/ \.75\)\) \/ var\(--ar\) \* var\(--sb\)\)/.test(css) && !/\.lh-side/.test(css),
    "收窄：電腦 min(860, 寬−64)、手機 min(680, 寬−40, 寬−2×瀏海)，以整個畫面置中；中心 62%、上緣用招牌下緣算；左欄樣式拿掉");
  // v5（決策 306）：返回首頁到左上角膠囊；面板上緣也不高過頂端那一排（帳號列 12＋46＝58），房間多時不蓋帳號列
  ok(/--row-b: calc\(58px \+ env\(safe-area-inset-top\)\);/.test(css) && /--T: calc\(max\(var\(--sign-b\), var\(--row-b\)\) \+ 12px\);/.test(css) && /\.lgr\.v4 \{ --T: calc\(max\(var\(--sign-b\), var\(--row-b\)\) \+ 8px\);/.test(css),
    "面板上緣＝max(招牌下緣, 頂端那一排下緣)＋間距（電腦 12、手機 8）");
  ok(/\.lb-back \{\n  position: absolute; z-index: 20; left: calc\(14px \+ env\(safe-area-inset-left\)\); top: calc\(15px \+ env\(safe-area-inset-top\)\);/.test(css) && !/\.rl-home/.test(css) && !/\.lgr \.grp-entry/.test(css)
    && /<LobbyBarHome onHome=\{onHome\}/.test(glh) && /<LobbyBarHome onHome=\{goHome\} \/>/.test(mj) && /className="lb-back"/.test(src("components/lobby/LobbyBar.tsx")), "返回首頁：左上角膠囊（.lb-back），四款大廳都放在根節點；舊 .rl-home、.lgr .grp-entry 樣式拿掉");
  const gpp = src("components/gamePrefs/gamePrefsPanel.css");
  ok(/\.gpp-card \.gpp-done \{ position: relative; min-height: 0; height: 36px; min-width: 96px; padding: 0 24px; border-radius: 999px;/.test(gpp) && /\.gpp-card \.gpp-done \{ height: 32px; min-width: 88px; padding: 0 22px; font-size: 14px; \}/.test(gpp)
    && /\.gpp-card \.gpp-done::before \{ content: ""; position: absolute; inset: -4px 0; \}/.test(gpp), "設定「完成」改膠囊：電腦高 36、手機 32，可點高度補到 44（v4 第 17 節）");
}

// 決策 308／309：帳號列不壓匾額（照匾額外框右緣限寬、先縮名字）；登出收進頭像選單（和總大廳同一個 AccountMenu）
{
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LOBBY_BG } = await import("../components/lobby/lobbyArt");
  const { lobbyV4Vars } = await import("../components/lobby/LobbyBar");
  const { AuthBar } = await import("../components/gameLobby/MjLobbyAuth");
  const css = src("components/lobby/roomList.css");
  ok((["mahjong", "thirteen", "big2", "pickred"] as const).every((g) => { const f = LOBBY_BG[g].frame, sg = LOBBY_BG[g].sign; return f[0] < sg[0] && f[2] > sg[2] && (lobbyV4Vars(g) as Record<string, number>)["--fr"] === f[2]; }),
    "四款匾額外框比內框寬，根節點帶外框右緣 --fr");
  ok(/--frame-r: calc\(50vw \+ \(var\(--fr\) - \.5\) \* max\(100vw, min\(100dvh \* var\(--ar\), 100vw \/ \.75\)\)\);/.test(css)
    && /\.lgr\.v4 \.mjl-authbar \{ max-width: calc\(100vw - 14px - env\(safe-area-inset-right, 0px\) - var\(--frame-r\) - 6px\); \}/.test(css)
    && /\.lgr\.v4 \.mjl-authbar \{ max-width: calc\(100vw - max\(10px, var\(--sa-r\)\) - var\(--frame-r\) - 6px\); \}/.test(css)
    && /\.lgr\.v4 \.mjl-authbar > \.rc-menu-anchor \{ flex: 0 1 auto; min-width: 0; \}/.test(css) && !/\.lgr \.lb-box \{ margin-left: -40px; \}/.test(css),
    "帳號列最寬到匾額右緣＋6（電腦、手機），放不下縮名字；小手機招牌不再往左移（置中）");
  const u = { id: "u1", displayName: "今晚打老虎不睡覺" } as Parameters<typeof AuthBar>[0]["user"];
  const bar = renderToStaticMarkup(h(AuthBar, { user: u, onSignOut: () => {} }));
  ok(!/mjl-txtbtn|>登出</.test(bar) && /<div class="rc-menu-anchor"><button type="button" class="mjl-who" aria-haspopup="menu" aria-expanded="false" data-rc-avatar="true">/.test(bar) && /class="mjl-gear"/.test(bar),
    "帳號列沒有獨立登出鈕，頭像是開選單的按鈕（選單收著）");
  const am = src("components/roomCard/AccountMenu.tsx"), mja = src("components/gameLobby/MjLobbyAuth.tsx"), home = src("components/roomCard/HomeAccount.tsx");
  ok(/<AccountMenu user=\{user\} me=\{cards\} go=\{\(href\) => window\.location\.assign\(href\)\} onSignOut=\{onSignOut\} history=\{!user\.isGuest\} \/>/.test(mja)
    && /<AccountMenu user=\{auth\.user\} me=\{me\} go=\{\(href\) => router\.push\(href\)\} onSignOut=\{\(\) => void auth\.signOut\(\)\} \/>/.test(home)
    && /me\?\.isOwner && <button[^\n]*data-rc-menu-admin>房卡後台/.test(am) && /data-rc-menu-signout>登出/.test(am) && !/next\/navigation/.test(am),
    "總大廳和四款大廳共用 AccountMenu（房卡後台只有老闆、歷史紀錄、登出；遊客只有登出）");
}

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
