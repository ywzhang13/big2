// 後台三頁（房卡後台、斗內後台、輸贏排行榜）木色（小宜〈視窗和面板統一木色〉第 4 節，決策 160）
import { readFileSync } from "node:fs";
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
let bad = 0;
const ok = (v: boolean, n: string) => { if (!v) bad++; console.log(`${v ? "✅" : "❌"} ${n}`); };
const fxs = read("components/mahjong/fxshop/fxshop.css"), card = read("components/roomCard/roomCard.css");
const rule = (t: string, sel: string) => { const s = `\n${t}`, i = s.indexOf(`\n${sel} {`); return i < 0 ? "" : s.slice(i, s.indexOf("}", i)); };

const page = rule(fxs, ".fxs");
ok(page.includes("#140B06") && page.includes("rgba(201,161,74,.16)"), "A1 頁底深木＋金色光暈");
ok(rule(fxs, "body:has(.fxs)").includes("background: #140B06") && read("app/globals.css").includes("background: var(--felt-green)"), "A1 安全區（瀏海兩側、上下）也是深木色；只有後台頁有效，其他頁的底照舊");
for (const [n, r] of [["確認視窗", rule(fxs, ".fxs-dlg")], ["明細視窗", rule(fxs, ".fxs-sheet")], ["充值、回收視窗", rule(card, ".rc-form")]]) {
  ok(["background: var(--wood-bg)", "border: var(--wood-line)", "border-radius: var(--wood-r)", "box-shadow: var(--wood-shadow)"].every((x) => r.includes(x)), `A2 ${n}：外框引用共用木色`);
}
ok(rule(fxs, ".fxs-mask").includes("var(--wood-mask)") && rule(fxs, ".fxs-dlg > b").includes("font-size: 19px; font-weight: 800; color: var(--gold-l)"), "A2 遮罩共用；確認視窗標題 19／800／淺金");
ok(rule(fxs, ".fxs-btn.gold").includes("background: var(--btn-gold); color: var(--gold-ink)") && rule(fxs, ".fxs-seg button.on").includes("background: var(--btn-gold); color: var(--gold-ink)"), "A3 金鈕、期間切換選中：統一金");
ok(["app/admin/cards/page.tsx", "app/admin/cards/preview/page.tsx", "app/mahjong/admin/page.tsx", "app/mahjong/ranks/page.tsx"].every((f) => read(f).includes('className="tabs lg fxs-tabs" role="tablist"')) && !/\.fxs-tabs[^{}]*\{[^}]*(background|color):/.test(fxs), "A4 後台頁籤用共用的大頁籤");
const GREEN = /#071411|#11221e|#12261d|#0f2119|#183a2a|#163428|#1f3424|#2b4a3c|#0a1a14|#0e2219|rgba\(30, ?110, ?80|rgba\(3, ?12, ?7/i;
const OLD = /#d7b554|rgba\(215, ?181, ?84|#f8f2df|#aebdb7|#ff7667|rgba\(255, ?118, ?103|#e8c97a|#be9530|#10241a/i;
ok(!GREEN.test(fxs + card), "A5 沒有墨綠底");
ok(!OLD.test(fxs + card + read("components/roomCard/RevenueTab.tsx")), "A5 沒有舊金、偏綠的灰、舊危險紅");
ok(card.includes(".rc-g.big2 { background: rgba(255,140,140,.16); color: #fca5a5; }"), "A6 遊戲別標籤的四個顏色照舊");
console.log(bad ? `失敗 ${bad}` : "全部通過");
process.exit(bad ? 1 : 0);
