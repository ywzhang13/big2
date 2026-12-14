// 大老二開局確認畫面（老馬 2026-11-20；hooks/big2StartConfirmView.ts、共用 components/gameLobby/StartConfirm）：
//   C 四家小牌子照座位、誰同意了、自己標「你」；倒數照伺服器截止時間＋時差
//   N 上一次沒開成的提示：沒按的人名（房主／其他人兩種說法）、房主取消、有人退出；確認中或沒有上一次不顯示
//   V 共用視窗在大老二的資料下：非房主「同意」；倒數中房主沒有取消（v3）；倒數結束後四家都有「取消對戰」
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent('export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }'));
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { big2ConfirmSeats, big2ConfirmNote } = await import("../hooks/big2StartConfirmView");
const SC = await import("../components/gameLobby/StartConfirm");

const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const P = [{ id: "pc", name: "阿明", seat: 2 }, { id: "pa", name: "阿華", seat: 0 }, { id: "pb", name: "小美", seat: 1 }, { id: "pd", name: "阿德", seat: 3 }];

{
  const s = big2ConfirmSeats(P, new Set(["pa", "pc"]), "pb");
  ok(s.map((x) => x.name).join() === "阿華,小美,阿明,阿德", "C1 小牌子照座位順序");
  ok(s.map((x) => (x.ok ? 1 : 0)).join("") === "1010" && s[1].me && !s[0].me, "C2 誰同意了照 readyIds；自己標 me");
  ok(SC.secondsLeftOf(20_000, 10_000, 0) === 10 && SC.secondsLeftOf(20_000, 5_000, 5_000) === 10 && SC.secondsLeftOf(20_000, 30_000, 0) === 0, "C3 倒數：10 秒整、本機慢 5 秒加時差一樣 10、過了是 0");
}
{
  const t = (missingIds: string[]) => ({ reason: "timeout" as const, missingIds, at: 1 });
  ok(big2ConfirmNote(t(["pd"]), false, P, "pa", true) === "阿德 沒按同意，可以再按一次開始遊戲", "N1 房主看到誰沒按、可以再按開始");
  ok(big2ConfirmNote(t(["pc", "pd"]), false, P, "pb", false) === "阿明、阿德 沒按同意，等房主重新開始", "N2 其他人看到兩個人名、等房主");
  ok(big2ConfirmNote(t(["pd"]), false, P, "pd", false) === "你 沒按同意，等房主重新開始", "N3 沒按的人自己看到「你」");
  ok(big2ConfirmNote(t(["gone"]), false, P, "pa", true) === "有人 沒按同意，可以再按一次開始遊戲", "N4 已經離開的人寫「有人」");
  ok(big2ConfirmNote({ reason: "host", missingIds: [], at: 1 }, false, P, "pb", false) === "房主取消了開局" && big2ConfirmNote({ reason: "seats_changed", missingIds: [], at: 1 }, false, P, "pb", false) === "有人離開了，這次開局取消", "N5 房主取消、有人退出各一句");
  { const cx = (by: string) => ({ reason: "cancelled" as const, missingIds: ["pc", "pd"], at: 1, by });
    ok(big2ConfirmNote(cx("pb"), false, P, "pa", true) === "小美 取消了對戰" && big2ConfirmNote(cx("pb"), false, P, "pd", false) === "小美 取消了對戰" && big2ConfirmNote(cx("pb"), false, P, "pb", false) === "你 取消了對戰"
      && big2ConfirmNote(cx("gone"), false, P, "pa", true) === "有人 取消了對戰" && big2ConfirmNote(cx("pb"), true, P, "pa", true) === null, "N8 取消對戰（v3c）：其他人看到「小美 取消了對戰」、按的人看到「你」、已離開寫「有人」、確認中不顯示"); }
  ok(big2ConfirmNote(t(["pd"]), true, P, "pa", true) === null && big2ConfirmNote(null, false, P, "pa", true) === null, "N6 確認中、或沒有上一次：不顯示");
}
{
  const html = (myId: string, secondsLeft = 9, canCancel = true) => renderToStaticMarkup(createElement(SC.default, { seats: big2ConfirmSeats(P, new Set(["pa"]), myId), secondsLeft, totalSeconds: 10, canCancel, onAgree: () => {}, onCancel: () => {} }));
  const other = html("pb"), host = html("pa");
  ok(other.includes("data-start-confirm-agree") && other.includes(">取消對戰<") && other.includes("同意 1/4"), "V1 倒數中非房主：「同意」鈕、有「取消對戰」（v3b）、同意 1/4");
  ok(host.includes(">取消對戰<") && host.includes("已同意，等其他人"), "V2 倒數中房主：已同意、有「取消對戰」（v3b）");
  ok(html("pb", 0).includes(">取消對戰<") && html("pa", 0).includes(">取消對戰<") && !html("pb", 0, false).includes("data-start-confirm-cancel"), "V3 倒數結束還沒到齊：非房主、房主都有「取消對戰」（沒有入座憑證就沒有）");
  ok(!html("pb", 9, false).includes("data-start-confirm-cancel"), "V4 倒數中沒有入座憑證：沒有取消");
}

{ // K 舊座位的入座憑證（lib/big2/API.md 第 0 節）：不再發新的，這台存過的照帶；依房間分開；沒有就是 null
  const mem = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = { localStorage: new Proxy({ getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }, { ownKeys: () => [...mem.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }) };
  const { loadSeatKey, hasOldSeat, NO_SEAT_KEY_MSG } = await import("../hooks/useGame");
  mem.set("big2_pid", "pa");
  ok(loadSeatKey("r1") === null && !hasOldSeat(), "K1 沒有舊座位：沒有憑證，沒登入時不試著回座位");
  mem.set("big2_seat_key:r1", "k-abc"); // 上線前存的
  ok(loadSeatKey("r1") === "k-abc" && hasOldSeat(), "K2 存過舊座位：讀得到憑證，沒登入也先試著回座位");
  ok(loadSeatKey("r2") === null && loadSeatKey(null) === null, "K4 別的房間、沒有房間：沒有憑證");
  ok(NO_SEAT_KEY_MSG.includes("退出") && NO_SEAT_KEY_MSG.length <= 24, "K5 不是本人、不是房主的提示是一句短話（請他退出再入座）");
}

{ // P 等人畫面的提示條（老闆 2026-11-27：取消後的提示條蓋到「等待玩家加入」和房號）。
  // 2026-12-02 大老二換成三款共用的等人畫面（小宜〈賭坊風格四畫面〉）：沒有標題了，房號在招牌下面的面板裡；提示條照共用的固定在畫面上方，不會蓋到面板
  const { readFileSync } = await import("node:fs");
  const page = readFileSync("app/big2/page.tsx", "utf8");
  const wait = page.slice(page.indexOf('if (state.status === "waiting")'), page.indexOf("// Game Over"));
  ok(/<WaitingRoom game="big2"/.test(wait) && wait.includes("data-big2-start-note") && !/等待玩家加入<\/h2>/.test(page), "P1 大老二等人用共用的 WaitingRoom（大老二大廳背景），提示條在等人畫面裡；沒有舊的「等待玩家加入」標題");
  const gl = readFileSync("components/gameLobby/gameLobby.css", "utf8"), stc = readFileSync("components/gameLobby/startConfirm.css", "utf8");
  // 手機橫拿：提示條在 top 6px、高 36px（底 42px）；面板從招牌下緣 66×--m（852×393 是 66px）開始，提示條碰不到房號
  ok(/\.gl\.gl-st \{ padding-top: calc\(66 \* var\(--m\)\); \}/.test(gl) && /\.stc-note \{ top: calc\(6px \+ env\(safe-area-inset-top, 0px\)\); \}/.test(stc) && /min-height: 36px/.test(stc),
    "P2 提示條（上 6、高 36）在面板上方（面板從招牌下緣 66px 開始），不會蓋到房號");
  ok((page.match(/data-big2-start-note/g) ?? []).length === 1, "P3 只畫一條提示（開局確認視窗那邊不再另外畫）");
}

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
