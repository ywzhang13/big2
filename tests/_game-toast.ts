// 樣式統一第二段（小宜〈四款遊戲樣式統一方案〉第 2、5 節，決策 147、149）：四款共用短提示、麻將「輪到誰」膠囊、LINE 標籤不蓋名字、歷史紀錄撿紅點標籤
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import GameToast from "../components/gameLobby/GameToast";
import { NameField } from "../components/gameLobby/GameLobby";
import { SpxToast } from "../components/mahjong/spectate/SpectateHost";
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
let bad = 0;
const ok = (v: boolean, n: string) => { if (!v) bad++; console.log(`${v ? "✅" : "❌"} ${n}`); };

const css = src("components/gameLobby/gameToast.css"), base = /\.game-toast \{([^}]*)\}/.exec(css)?.[1] ?? "", err = /\.game-toast\.is-err \{([^}]*)\}/.exec(css)?.[1] ?? "";
const has = (t: string, ...xs: string[]) => xs.every((x) => t.includes(x));
ok(has(base, "position: fixed", "top: calc(6px + env(safe-area-inset-top, 0px))", "left: 50%", "min-height: 36px", "padding: 6px 16px", "border-radius: 999px", "max-width: min(520px, calc(100vw - 32px))", "font-size: 14px", "font-weight: 700"), "A1 位置、大小、字照規格第 2 節");
ok(has(base, "background: rgba(42,24,14,.95)", "border: 1px solid rgba(217,178,95,.6)", "color: #FFE9B8", "box-shadow: 0 6px 16px rgba(0,0,0,.5)") && has(err, "background: rgba(140,36,31,.95)", "border-color: rgba(255,138,122,.6)", "color: #fff"), "A2 一般、錯誤兩種底色照規格");
ok(has(base, "width: max-content", "pointer-events: none") && has(css, ".game-toast.is-tap { pointer-events: auto; }"), "A3 長句不會提早折行；不能點掉的不擋牌桌");
ok(renderToStaticMarkup(createElement(GameToast, { tone: "error", role: "alert", onClick: () => {} }, "現在不能解散")) === '<div class="game-toast is-err is-tap" role="alert">現在不能解散</div>', "A4 錯誤語氣、可以點掉");
ok(/aria-live="polite"[^>]*><div class="game-toast" data-spectate-toast="true">小美的申請已失效</.test(renderToStaticMarkup(createElement(SpxToast, { text: "小美的申請已失效" }))), "A5 觀戰通知用同一個元件，讀屏播報照舊");

const files = ["app/mahjong/page.tsx", "app/thirteen/page.tsx", "app/big2/page.tsx", "components/pickred/PrRoom.tsx", "components/gameLobby/GameWaiting.tsx" /* C7：撿紅點 PrWaiting、十三支 ThWaiting 的等人頁合成這一份 */, "components/gameLobby/GameLobby.tsx", "components/mahjong/spectate/SpectateHost.tsx", "components/big2/Big2Table.tsx"];
ok(files.every((f) => /<GameToast /.test(src(f))), "B1 四款的等人、牌桌、觀戰都用共用元件");
const old = /stc-note|spx-toast|th-toast|pr-toast/;
ok([...files, "components/gameLobby/startConfirm.css", "components/mahjong/spectate/spectate.css", "components/thirteen/thRoom.css", "components/pickred/pickred.css"].every((f) => !old.test(src(f))), "B2 四份舊的短提示樣式都拿掉了");
ok([["app/thirteen/page.tsx", "{notice}"], ["components/pickred/PrRoom.tsx", "{nextErr}"], ["components/pickred/PrRoom.tsx", "{leaveMsg}"], ["app/big2/page.tsx", "{leaveMsg}"], ["components/big2/Big2Table.tsx", "{playError}"]].every(([f, v]) => new RegExp(`<GameToast tone="error" role="alert"[^\\n]*>${v.replace(/[{}]/g, "\\$&")}</GameToast>`).test(src(f))), "B3 錯誤訊息都是錯誤語氣");
const tbl = src("components/big2/Big2Table.tsx");
ok(tbl.indexOf("data-b2-error") > tbl.indexOf("{children}") && /\{children\}\s*<\/div>\s*\{\/\*[^\n]*\n\s*\{playError/.test(tbl), "B4 大老二的提示在舞台外面（不跟著牌桌縮放）");

const g = src("app/globals.css"), pill = /\.turn-pill \{([^}]*)\}/.exec(g)?.[1] ?? "", on = /\.turn-pill\.on \{([^}]*)\}/.exec(g)?.[1] ?? "";
ok(has(pill, "height: 26px", "line-height: 24px", "padding: 0 14px", "border-radius: 13px", "font-size: 13px", "white-space: nowrap", "background: rgba(0,0,0,.3)", "border: 1px solid transparent", "color: rgba(255,255,255,.75)", "font-weight: 400") && has(on, "background: rgba(232,195,106,.2)", "border-color: rgba(255,217,112,.7)", "color: #FFE08A", "font-weight: 700"), "C1 輪到誰的膠囊照規格第 5 節");
const mj = src("components/mahjong/MjBoardMobile.tsx");
ok((mj.match(/mjm-status turn-pill/g) ?? []).length === 4 && !/mjm-status (me|\$)/.test(mj) && tbl.includes("b2-turn turn-pill"), "C2 麻將手機牌桌四處狀態列、大老二用同一顆");
ok(!/turn-pill/.test(src("components/pickred/PrTable.tsx") + src("components/pickred/desk.tsx")), "C3 撿紅點不加膠囊");

const field = (fromLine: boolean) => renderToStaticMarkup(createElement(NameField, { value: "一二三四五六七八", fromLine, onChange: () => {} }));
ok(/class="gl-field gl-name is-line"/.test(field(true)) && /class="gl-field gl-name"/.test(field(false)) && /\.gl-field\.is-line \.gl-in \{ padding-left: 6px; padding-right: 72px; \}/.test(src("components/gameLobby/gameLobby.css")), "D1 有 LINE 標籤時名字讓出標籤那一塊；沒有標籤照舊置中");
ok(["mahjong", "thirteen", "big2", "pickred"].every((k) => new RegExp(`\\.rc-g\\.${k} \\{ background: rgba\\([^)]*\\); color: #`).test(src("components/roomCard/roomCard.css")) && new RegExp(`\\.lb-rec \\.rc-g\\.${k} \\{ background: rgba\\([^)]*\\); color: #`).test(src("components/lobby/lobby.css"))), "E1 歷史紀錄四款標籤都有自己的底色和字色");
console.log(bad ? `失敗 ${bad}` : "全部通過");
process.exit(bad ? 1 : 0);
