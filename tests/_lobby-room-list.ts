// 大廳房間列表（決策 266／269／272）：排序、加入／觀戰能不能按、狀態和設定字、連結、假資料切換、資料來源只有一處
import { readFileSync } from "node:fs";
import {
  FAKE_ROOMS, canJoin, canWatch, fakeRooms, joinHref, settingsParts, sortRooms, statusText, watchHref, type LobbyRoom,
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
ok(statusText(by("2417")) === "開打中 第 11/16 局" && statusText(by("4402")) === "開打中 第 2/8 圈" && statusText(by("8130")) === "開打中 第 1/4 輪",
  "狀態：開打中 第 n/m 局（麻將圈、撿紅點輪）");
// 分數設定（小宜規格第 6 節）
ok(settingsParts(by("6244")).join("・") === "底 100・台 20・4 圈", "設定：麻將 底・台・圈");
ok(settingsParts(by("7079")).join("・") === "底分 100・鬼牌模式・16 局" && settingsParts(by("5508")).join("・") === "底分 50・彩金模式・8 局", "設定：十三支 底分・模式・局");
ok(settingsParts(by("3518")).join("・") === "底分 5・8 局", "設定：大老二 底分・局");
ok(settingsParts(by("9026")).join("・") === "底分 10・2 輪・130 加倍" && settingsParts(by("8130")).join("・") === "底分 5・4 輪", "設定：撿紅點 130 加倍關閉時不寫");

// 連結（這輪只連網址）
ok(joinHref(by("6244")) === "/mahjong#room=6244" && watchHref(by("5508")) === "/thirteen/watch?code=5508", "加入連 /<遊戲>#room=房號、觀戰連 /<遊戲>/watch?code=房號");

// 假資料：?rooms= 切換間數、names=long 換 8 個字
ok([0, 1, 3, 10].every((n) => fakeRooms(`?rooms=${n}`).length === n) && fakeRooms("").length === 3, "?rooms=0／1／3／10 切換間數，沒帶＝3 間");
ok(fakeRooms("?rooms=10&names=long").flatMap((r) => r.seats).filter(Boolean).every((s) => Array.from(s!.name).length === 8), "?names=long：名字都是 8 個字");
ok(FAKE_ROOMS.every((r) => r.seats.length === 4 && r.viewers.cap === 10 && (r.status === "waiting") === (r.progress === null)), "假資料照 API 約定：座位固定 4 格、cap 10、等人中 progress＝null");

// 畫面：按鈕的變灰條件、資料來源只有 fetchLobbyRooms 一處
const list = src("components/lobby/RoomList.tsx"), data = src("components/lobby/lobbyRooms.ts");
ok(/disabled=\{!watch\}/.test(list) && /disabled=\{!join\}/.test(list) && /const join = canJoin\(r\), watch = canWatch\(r\)/.test(list), "畫面：觀戰、加入的變灰就是 canWatch／canJoin");
ok(/sortRooms\(rooms\.filter/.test(list), "畫面：先篩分頁再排序");
ok((list.match(/fetchLobbyRooms\(/g) ?? []).length === 1 && !/fakeRooms|FAKE_ROOMS/.test(list), "畫面只呼叫 fetchLobbyRooms，不直接用假資料（換真 API 只改一處）");
ok(/export async function fetchLobbyRooms\(\)/.test(data), "資料來源 fetchLobbyRooms 在 lobbyRooms.ts");
ok(/document\.hidden/.test(list) && /POLL_MS = 10_000/.test(list), "每 10 秒問一次，背景時不問");
ok(/<RoomList \/>/.test(src("components/lobby/WuxiaHome.tsx")), "首頁放上列表");
ok(/\.lh \.lb-bg \{ --cap: \.25 !important; \}/.test(src("components/lobby/roomList.css")), "首頁背景 --cap 調成 .25（列表變矮後不露黑底）");

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
