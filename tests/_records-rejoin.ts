// 決策 294／295（老闆：「歷史紀錄斷行了 調整一下」；「輸入房號那邊就直接改成回到房間，因為正在進行中應該就不用再輸入房號了」）
//   R 總大廳歷史紀錄標題列：標題「歷史紀錄」、頁籤不縮；擠不下時名牌讓位（名字變…），標題不再被壓成兩行
//   B 四款大廳上方那一條：有沒打完的牌局，「加入房間」本身換成金色「回到房間 房號」，沒有另一顆回到房間；沒有就照舊「加入房間」
//   H 首頁「輸入房號」：問四款 my-room（大老二是 /api/game），有房就換成「回到房間 房號」直接回去、不開視窗；好幾款時開打中優先
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LobbyBarActions } from "../components/lobby/LobbyBar";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const noop = () => {};

// ---------- R ----------
const rc = src("components/roomCard/roomCard.css");
const rule = (sel: string) => new RegExp(`(^|\\n)${sel.replace(/[.[\]]/g, "\\$&")} \\{([^}]*)\\}`).exec(rc)?.[2] ?? "";
const h2 = rule(".mjl-rec[data-rc-history] .mjl-rec-head h2");
ok(/flex: 0 0 auto/.test(h2) && /white-space: nowrap/.test(h2), "R1 標題不縮、不換行（不在直拿的 media 裡，橫拿、電腦都生效）");
ok(/flex: 0 0 auto/.test(rule(".mjl-rec[data-rc-history] .rc-tabs")), "R2 頁籤不縮（五顆字不被擠）");
ok(/min-width: 0/.test(rule(".mjl-rec[data-rc-history] .mjl-who")) && /min-width: 0/.test(rule(".mjl-rec[data-rc-history] .mjl-who .nm")), "R3 名牌可以讓位，名字變…");

// ---------- B ----------

const bar = (o: { sus?: boolean; resume?: boolean; busy?: boolean }) => renderToStaticMarkup(createElement(LobbyBarActions, {
  rules: "thirteen", suspended: !!o.sus, onJoin: noop, onCreate: noop, records: { href: "/records" }, goAttrs: (k) => ({ [`data-x-go`]: k }),
  resume: o.resume ? { code: "5311", disabled: !!o.busy, onClick: noop, attrs: { "data-x-resume": true } } : null,
})).replace(/<!-- -->/g, "");
const count = (x: string, re: RegExp) => (x.match(re) ?? []).length;
const none = bar({});
ok(/data-x-go="join">加入房間</.test(none) && !/回到房間/.test(none), "B1 沒有沒打完的牌局：照舊「加入房間」");
const has = bar({ resume: true });
ok(!/加入房間/.test(has) && count(has, /回到房間/g) === 1 && /class="btn-gold rl-nav rl-resume" data-x-resume="true">回到房間 <b>5311<\/b><\/button><button[^>]*class="btn-line rl-nav"[^>]*>建立房間/.test(has),
  "B2 有牌局：加入房間的位置換成金色「回到房間 5311」，只有這一顆；建立房間退線框照舊在後面");
ok(/disabled="" data-x-resume="true">回到房間/.test(bar({ resume: true, busy: true })), "B3 送出中：回到房間停用");
const sus = bar({ sus: true, resume: true });
ok(/data-rc-suspended-ban/.test(sus) && count(sus, /回到房間/g) === 1 && !/加入房間|建立房間/.test(sus), "B4 帳號暫停：紅條取代加入、建立，回到房間照常");
ok(!/加入房間|回到房間/.test(bar({ sus: true })), "B5 帳號暫停、沒牌局：只有紅條");
const glh = src("components/gameLobby/GameLobbyHome.tsx"), mj = src("app/mahjong/page.tsx"), gl = src("components/gameLobby/GameLobby.tsx");
ok(!/resume/.test(gl) && !/<JoinByCode[^>]*resume=/.test(glh) && !/<JoinByCode[\s\S]{0,400}resume=/.test(mj), "B6 加入房間視窗裡沒有回到房間（294 的做法拿掉）");

// ---------- H ----------
const rl = src("components/lobby/RoomList.tsx"), css = src("components/lobby/roomList.css");
ok(/MY_ROOM_API: Record<LobbyGame, string> = \{ mahjong: "mahjong", thirteen: "thirteen", big2: "game", pickred: "pickred" \}/.test(rl) && /mjFetch\(`\/api\/\$\{MY_ROOM_API\[game\]\}\/my-room`\)/.test(rl), "H1 問四款 my-room（帶登入，大老二走 /api/game）");
ok(/ROOM_CODE_RE\.test\(room\.code\)/.test(rl) && /\.catch\(\(\) => null\)/.test(rl), "H2 沒房、房號不對、問失敗都當沒有");
ok(/const mine = useMyRoom\(!game\)/.test(rl), "H3 只有首頁問（各款大廳用自己上方那一條）");
ok(/\{mine\n\s*\? <button type="button" className="btn-gold rl-code rl-resume" onClick=\{\(\) => onGo\(joinHref\(mine\)\)\}[^>]*>回到房間 <b>\{mine\.code\}<\/b><\/button>\n\s*: <button type="button" className="btn-line rl-code" onClick=\{\(\) => setDlg\(true\)\} data-rl-code>輸入房號<\/button>\}/.test(rl),
  "H4 有房：「輸入房號」本身換成「回到房間 房號」，按下直接換到那一款（不開視窗）；沒房照舊開視窗");
ok(/has\.find\(\(x\) => !x\.waiting\) \?\? has\[0\]/.test(rl), "H5 好幾款都有：開打中的優先，再照四款順序");
ok(!/回到房間|mine/.test(/function CodeDialog[\s\S]*?\n\}\n/.exec(rl)?.[0] ?? "x") && !/\.rl-resume \{ display/.test(css), "H6 輸入房號視窗裡沒有回到房間（294 的做法拿掉）");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
