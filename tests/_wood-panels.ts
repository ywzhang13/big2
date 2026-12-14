// 視窗和面板統一木色（小宜〈視窗和面板統一木色〉第 1～3 節，決策 160）：木色、頁籤、錯誤字都只在 app/globals.css 定義一次，各視窗引用。
import { readFileSync, readdirSync, statSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, root), "utf8");
let bad = 0;
const ok = (v: boolean, n: string) => { if (!v) bad++; console.log(`${v ? "✅" : "❌"} ${n}`); };
const walk = (d: string): string[] => readdirSync(new URL(d, root)).flatMap((f) => { const p = `${d}/${f}`; return statSync(new URL(p, root)).isDirectory() ? walk(p) : p.endsWith(".css") ? [p] : []; });
const css = [...walk("app"), ...walk("components")].map((f) => [f, read(f)] as const);
const G = "app/globals.css";
/** 某個選擇器開頭的那一條樣式（行首，不會抓到別條的後半段） */
const rule = (f: string, sel: string) => { const t = `\n${read(f)}`, i = t.indexOf(`\n${sel} {`); return i < 0 ? "" : t.slice(i, t.indexOf("}", i)); };

const WOOD: Record<string, string> = {
  "--wood-bg": "linear-gradient(160deg, #2A180E, #150B06)", "--wood-line": "1px solid rgba(201,169,110,.6)", "--wood-shadow": "0 20px 60px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,228,170,.1)",
  "--wood-r": "18px", "--wood-mask": "rgba(8,5,3,.72)", "--wood-ink": "#FFF6E0", "--wood-dim": "rgba(255,244,220,.62)", "--wood-rule": "rgba(201,169,110,.16)", "--wood-cell": "rgba(0,0,0,.28)", "--err": "#FF8A7A",
};
for (const [k, v] of Object.entries(WOOD)) {
  const defs = css.flatMap(([f, t]) => [...t.matchAll(new RegExp(`[\\s{;]${k}:\\s*([^;]+);`, "g"))].map((m) => `${f} ${m[1]}`));
  ok(defs.length === 1 && defs[0] === `${G} ${v}`, `W1 ${k} 只定義一次＝${v}`);
}

const PREFS = "components/gamePrefs/gamePrefsPanel.css", LOBBY = "components/gameLobby/gameLobby.css", START = "components/gameLobby/startConfirm.css", RULES = "components/gameRules/gameRules.css", CARD = "components/roomCard/roomCard.css";
const WINDOWS: [string, string, string, string][] = [
  ["設定面板", PREFS, ".gpp-mask", ".gpp-card"], ["紀錄明細、停用通知", G, ".mjl-dmask", ".mjl-detail"], ["踢人確認、離開和解散", LOBBY, ".gl-dmask", ".gl-dlg"],
  ["開局確認", START, ".stc-mask", ".stc-card"], ["玩法說明", RULES, ".grp-mask", ".grp-card"],
];
for (const [n, f, mask, box] of WINDOWS) {
  const r = rule(f, box);
  ok(/background: var\(--wood-mask\)/.test(rule(f, mask)) && ["background: var(--wood-bg)", "border: var(--wood-line)", "border-radius: var(--wood-r)", "box-shadow: var(--wood-shadow)", "color: var(--wood-ink)"].every((x) => r.includes(x)), `W2 ${n}：遮罩、木底、金線、圓角、陰影、字色都引用共用值`);
}
const menu = rule(CARD, ".rc-menu");
ok(menu.includes("background: var(--wood-bg); border: var(--wood-line);") && menu.includes("border-radius: 14px"), "W2 帳號選單：木底、金線；圓角照舊 14");
for (const [n, f, sel] of [["設定面板", PREFS, ".gpp-head"], ["紀錄明細", G, ".mjl-detail .hd b"], ["離開和解散", LOBBY, ".gl-dlg > b"], ["開局確認", START, ".stc-hd b"], ["玩法說明", RULES, ".grp-head b"]] as const) {
  const r = rule(f, sel);
  ok(/font-size: 19px; font-weight: 800/.test(r) && /var\(--gold-l\)/.test(r), `W3 標題 ${n}：19／800／標準淺金`);
}
const vote = read("components/gameLobby/LeaveVote.tsx");
ok((vote.match(/className="gl-dmask"/g) ?? []).length === 2 && (vote.match(/className="gl-dlg"/g) ?? []).length === 2 && vote.includes('import "./gameLobby.css"') && !/1a1408|bg-black|text-white\/|text-red/.test(vote), "W4 離開和解散視窗：和踢人確認框同一個外框，沒有自己的底色");

// 頁籤
const use = ["components/gamePrefs/GamePrefsPanel.tsx", "components/gameRules/GameRulesPanel.tsx", "components/gameResult/GameResultFrame.tsx"].every((f) => /className="tabs [a-z-]+" role="tablist"/.test(read(f)));
ok(use && read("components/roomCard/HistoryPage.tsx").includes('className="tabs lg rc-tabs" role="tablist"'), "W5 設定、玩法、結算用小頁籤；紀錄頁首用大頁籤");
ok(/height: 30px;[^}]*font-size: 14px/.test(rule(G, ".tabs.tabs button")) && /height: 38px;[^}]*font-size: 15px/.test(rule(G, ".tabs.lg button")) && rule(G, ".tabs.tabs button.on").includes("background: var(--btn-gold); color: var(--gold-ink)"), "W5 頁籤 30／14、頁首 38／15、選中統一金");
ok(!css.some(([, t]) => /\.(gpp|grp|gr|rc|mjp)-tabs[^{}]*\{[^}]*(background|color|font-size|height):/.test(t)), "W5 各畫面的頁籤只管位置和寬度，顏色和大小不再各寫一份");

// 錯誤字
ok(/\.gl-err, \.stc-err, \.gr-err, \.fxs-err, \.rc-red \{ font-size: 14px; font-weight: 700; color: var\(--err\); \}/.test(read(G)), "W6 錯誤字一份：14／700／共用紅");
ok(rule("components/gameResult/gameResult.css", ".gr-err").includes("line-height: 18px") && rule(G, ".mjl-err").includes("color: var(--err)"), "W6 結算錯誤字行高 18；有框的錯誤列只換紅色");

// 設定面板「自摸特效」頁的重新播放：看得出是線框鈕，而且蓋得過 .gpp-card button 的重設（決策 161）
const replay = rule(G, ".mjp-fx-stage .mjp-replay");
ok(["background: var(--btn-line-bg)", "border: var(--btn-line-border)", "color: var(--gold-l)", "border-radius: var(--btn-r)"].every((x) => replay.includes(x)) && !/\n\s*\.mjp-replay \{/.test(read(G)), "W8 重新播放用共用線框鈕，權重蓋過設定面板的按鈕重設");

// 互動特效選單（麻將 MjFx、十三支 SocialFxMenu 共用同一份樣式，決策 162）
const fxMenu = rule(G, ".mjfx-menu"), fxCss = read(G).split("\n").filter((l) => /^\.(mjfx-menu|mjp-switch)\b/.test(l)).join("\n");
ok(fxMenu.includes("background: var(--wood-bg); border: var(--wood-line)") && rule(G, ".mjp-switch.on").includes("background: var(--btn-gold)"), "W9 互動選單：木底、金線、開關統一金");
ok(!/#20321f|#101c14|#182a1b|#e8c97a/i.test(fxCss) && ["components/mahjong/MjFx.tsx", "components/social/SocialFxMenu.tsx"].every((f) => /`mjfx-menu /.test(read(f)) && /`mjp-switch /.test(read(f))), "W9 互動選單沒有墨綠和舊金；兩個元件用同一份");

// 舊色號：整檔都屬於規格範圍的樣式檔裡不能再出現
const OLD = /#20321f|#101c14|#153a25|#0b2115|#1a1408|#0f2a1a|#0b1d14|#d7b554|#f3d68a|#d9b25f|#e8c97a|#8b6914|#be9530|#ff9b92|rgba\(217, ?178, ?95|rgba\(3, ?12, ?7/i;
for (const f of [PREFS, LOBBY, START, RULES, "components/lobby/lobby.css", "components/gameResult/gameResult.css", "components/mahjong/spectate/spectate.css"]) {
  const hit = read(f).split("\n").findIndex((l) => OLD.test(l));
  ok(hit < 0, `W7 ${f} 沒有舊色號${hit < 0 ? "" : `（第 ${hit + 1} 行）`}`);
}
console.log(bad ? `失敗 ${bad}` : "全部通過");
process.exit(bad ? 1 : 0);
