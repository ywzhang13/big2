// 麻將觀戰換成中式賭坊風格（老闆 2026-12-02「申請觀戰 UI 也換一下風格」；小宜〈觀戰-麻將換風格與十三支觀戰〉A 部分）：只換樣式，流程不變
//   E 入口、選玩家：麻將大廳背景＋面板；錯誤取代說明和小字；收回提示後面的壓暗不擋點擊
//   C 申請卡：提醒併成一行、名字金色；觀戰管理：名單自己捲，底下按鈕不會被擠出去
//   S 樣式數字：字最小 14、視角鈕和四家按鈕可點 44、視角鈕加高但名牌列高度不變
import { readFileSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const page = read("components/spectate/SpectatePicker.tsx"), watch = read("app/mahjong/watch/page.tsx"), host = read("components/spectate/SpectateHost.tsx");
const css = read("components/spectate/spectate.css"), sw = read("components/mahjong/spectate/seatSwitch.css");

ok(/<div className="spx gl gl-st" data-spectate-page>\s*<LobbyStage game=\{game\} shade="task" \/>/.test(page) && /<SpectatePicker\s+game="mahjong"/.test(watch) && /className="gl-pn spx-entry"/.test(page)
  && /<div className="spx" data-spectate-page data-spectate-list[^>]*>\s*<SpectateRoomView game=\{game\}/.test(page),
  "E1 入口：麻將大廳背景（表單頁遮罩）＋同建立房間的面板；選玩家改成房間畫面 SpectateRoom（決策 283 F2）");
ok(/\{!err && lede && <p className="lede">/.test(page) && !/className="foot"/.test(page), "E2 有錯誤時，錯誤框取代說明；沒有說明就不留空行；底部小字拿掉（決策 157）");
ok(/\.spx-revoked-mask \{[^}]*pointer-events: none/.test(css), "E3 被收回提示：後面壓暗不擋點擊，照舊可以直接選別人或返回");
const roomView = read("components/spectate/SpectateRoom.tsx");
ok(["spectate-lookup", "spectate-error", "spectate-list", "spectate-revoked", "spectate-exit"].every((a) => page.includes(`data-${a}`))
  && ["spectate-target", "spectate-watch", "spectate-apply"].every((a) => roomView.includes(`data-${a}`)), "E4 原本的 data-spectate-* 都還在（座位的三個搬到 SpectateRoom）");

ok(/同意後對方會即時看到你的手牌，可以隨時收回/.test(host) && !/className="sub"/.test(host) && /<em>\{req\.name\}<\/em>想觀戰你的視角/.test(host), "C1 申請卡：兩行提醒併成一行，名字金色");
ok(/<div className="list">\{viewers\.map/.test(host) && /\.spx-manage \.list \{[^}]*overflow-y: auto/.test(css) && /\.spx-manage \{ max-height: 250px; \}/.test(css), "C2 觀戰管理：手機限高 250（不蓋手牌），人多只捲名單");

// 名牌旁的觀戰人數（.spx-badge）在牌桌名牌上，跟牌桌同一套，不在這次範圍
const small = (s: string) => [...s.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^{}]*font-size:\s*(\d+)px/g)].filter((m) => Number(m[2]) < 14 && !m[1].includes(".spx-badge")).map((m) => `${m[1].trim()} ${m[2]}`);
ok(small(css).length === 0 && small(sw).length === 0, `S1 觀戰、視角切換的字都 ≥14px（${[...small(css), ...small(sw)].join("；") || "無"}）`);
ok(/\.mss-pick \.mss-btn \{[^}]*height: 44px/.test(sw) && /height: 26px; margin: -2px 0;/.test(sw) && /\.mss-toggle::before \{[^}]*inset: -10px -2px/.test(sw), "S2 手機四家按鈕 44；視角鈕 26（可點 44），名牌列裡照舊佔 22，牌桌高度不變");
ok(!/#0e2b1e|#071a12|#103e28|#173326|#10241a|rgba\(14, ?43, ?30/.test(css + sw), "S3 沒有殘留舊的深綠色");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
