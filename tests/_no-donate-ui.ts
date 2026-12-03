// 玩家看不到斗內（老闆 2026-12-03 同意拿掉）：玩家的頁面和元件沒有 NT$、斗內、結清、LINE Pay 的文字，也沒有斗內榜和斗內頁。
//   後台（app/mahjong/admin、app/admin、components/roomCard 的流水帳）照舊；資料庫紀錄不動。
//   玩家 API 的回應欄位見 flow-auth C3、flow-donate-overview O1
// 跑法：node --import ./tests/support/register.mjs tests/_no-donate-ui.ts
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const root = join(import.meta.dirname, "..");
let bad = 0;
const ok = (pass: boolean, name: string) => { if (!pass) bad++; console.log(`${pass ? "✅" : "❌"} ${name}`); };

const WORDS = /NT\$|斗內|結清|LINE ?Pay/i;
const ADMIN = /^(app\/api\/|app\/admin\/|app\/mahjong\/admin\/|components\/roomCard\/LedgerAll\.tsx$)/;
/** 畫面會用到的字：字串、樣板字串、JSX 文字（註解不算） */
function texts(file: string): string[] {
  const out: string[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) || ts.isJsxText(n)) out.push(n.text);
    ts.forEachChild(n, walk);
  };
  walk(ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return out;
}
const files = ["app", "components", "hooks"].flatMap((d) => readdirSync(join(root, d), { recursive: true, encoding: "utf8" }).map((f) => `${d}/${f}`))
  .filter((f) => /\.tsx?$/.test(f) && !ADMIN.test(f));
const hits = files.flatMap((f) => texts(f).filter((s) => WORDS.test(s)).map((s) => `${f}：${s.trim().slice(0, 40)}`));
ok(files.length > 100, `檢查 ${files.length} 個玩家用的檔`);
ok(hits.length === 0, `玩家畫面沒有 NT$、斗內、結清、LINE Pay${hits.length ? `：${hits.join("、")}` : ""}`);
ok(!existsSync(join(root, "app/mahjong/donations/page.tsx")), "沒有 /mahjong/donations 頁");
ok(!existsSync(join(root, "app/api/mahjong/donations/leaderboard/route.ts")), "沒有公開的斗內榜 API");
ok(existsSync(join(root, "app/mahjong/admin/page.tsx")) && existsSync(join(root, "app/api/mahjong/admin/donations/route.ts")), "老闆後台的斗內紀錄照舊");

process.exit(bad ? 1 : 0);
