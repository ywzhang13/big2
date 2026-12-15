// 撿紅點開房畫面「限時免費開房」（老闆決策 71，2026-12-09）：
//   P1 開關 true：「建立房間」正上方有一行 NEW 小標樣式（.lb-new）的「限時免費開房」
//   P2 開關 false：沒有這一行（共用開房畫面不給 notice 就跟原本一模一樣）
//   P3 只有撿紅點：PrLobby 讀老柯的 PICKRED_FREE_PROMO 傳 notice；麻將、十三支、大老二開房畫面沒傳
//   P4 樣式：小標不浮在角落（position: static）、手機直拿攤平時也排在建立按鈕前面
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CreateRoomShell } from "../components/gameLobby/GameLobby";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const { promoNotice, PR_SECTIONS } = await import("../components/pickred/PrLobby");
const { PICKRED_FREE_PROMO } = await import("../lib/roomCard/rules");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const noop = () => {};
const shell = (notice: ReturnType<typeof promoNotice>) => html(createElement(CreateRoomShell, {
  game: "pickred", brand: null, sections: PR_SECTIONS, initialName: { name: "阿瑋", fromLine: false }, busy: false, error: "", onCreate: noop, onBack: noop, ...(notice ? { notice } : {}),
}));
const on = shell(promoNotice(true)), off = shell(promoNotice(false));
const base = html(createElement(CreateRoomShell, { game: "pickred", brand: null, sections: PR_SECTIONS, initialName: { name: "阿瑋", fromLine: false }, busy: false, error: "", onCreate: noop, onBack: noop }));

ok(/<div class="gl-notice" data-gl-notice="true"><span class="lb-new" data-pr-promo="true">限時免費開房<\/span><\/div><button type="button" class="gl-btn gl-go" data-gl-go="create"/.test(on),
  "P1 開關 true：「建立房間」正上方緊接著一行 .lb-new 的「限時免費開房」");
ok(promoNotice(false) === undefined && !off.includes("限時免費開房") && !off.includes("data-gl-notice") && off === base, "P2 開關 false：沒有這一行，畫面和不給 notice 一模一樣");
ok(PICKRED_FREE_PROMO === true && on.includes("限時免費開房"), `P2 現在老柯的開關是 ${PICKRED_FREE_PROMO}（活動中）→ 顯示`);

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const pr = src("components/pickred/PrLobby.tsx");
// 共用合併 C8：三款大廳合成 GameLobbyHome，開房畫面由它畫、notice 照各款傳進去（只有撿紅點給）
ok(/import \{ PICKRED_FREE_PROMO \} from "@\/lib\/roomCard\/rules";/.test(pr) && /<GameLobbyHome game="pickred"[^\n]*notice=\{promoNotice\(PICKRED_FREE_PROMO\)\}/.test(pr)
  && /<CreateRoomShell [^\n]*notice=\{notice\}/.test(src("components/gameLobby/GameLobbyHome.tsx")), "P3 撿紅點開房畫面讀 PICKRED_FREE_PROMO 傳 notice");
const others = ["app/mahjong/page.tsx", "components/thirteen/ThLobby.tsx", "components/big2/Big2Lobby.tsx"];
ok(others.every((p) => { const s = src(p); return (s.includes("<CreateRoomShell") || s.includes("<GameLobbyHome")) && !/notice=/.test(s) && !s.includes("限時免費"); }), "P3 麻將、十三支、大老二開房畫面沒傳 notice（不會出現這一行）");
const th = html(createElement(CreateRoomShell, { game: "thirteen", brand: null, sections: [], initialName: { name: "阿瑋", fromLine: false }, busy: false, error: "", onCreate: noop, onBack: noop }));
ok(!th.includes("data-gl-notice"), "P3 共用開房畫面不給 notice 時沒有提示列");

const css = src("components/gameLobby/gameLobby.css");
ok(/\.gl-notice \.lb-new \{ position: static; \}/.test(css) && /\.gl\.has-set \.gl-notice \{ order: 3; \} \.gl\.has-set \.gl-go \{ order: 3; \}/.test(css), "P4 小標跟著排版（不浮在角落）；直拿攤平時和建立按鈕同一順位、排在它前面");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
