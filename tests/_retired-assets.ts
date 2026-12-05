// 退休檔名（2026-12-06 清理）：刪掉的長期快取素材記在 scripts/retired-assets.json，檔名不能再拿來放新內容
//   R1 reusedRetired：現有檔案用到退休檔名就抓出來（asset-hashes.mjs 檢查、--write 都會擋）
//   R2 現在 public 裡沒有任何檔案用到退休檔名；退休清單和長期快取清單沒有重疊
//   R3 退休清單的檔案都真的不在了，值是當初的內容雜湊（16 碼）
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const { reusedRetired, currentHashes, RETIRED, LIST } = await import("../scripts/asset-hashes.mjs");
const retired = JSON.parse(readFileSync(RETIRED, "utf8")) as Record<string, string>;
const list = JSON.parse(readFileSync(LIST, "utf8")) as Record<string, string>;

ok(reusedRetired({ "/tiles/a.v1.webp": "x" }, { "/tiles/a.v1.webp": "y", "/tiles/b.webp": "z" }).join() === "/tiles/a.v1.webp", "R1 用到退休檔名會被抓出來");
ok(reusedRetired(retired, currentHashes()).length === 0, `R2 現在沒有檔案用到退休檔名（退休 ${Object.keys(retired).length} 個）`);
ok(Object.keys(retired).every((k) => !(k in list)), "R2 退休清單和長期快取清單沒有重疊");
const pub = path.join(import.meta.dirname, "..", "public");
ok(Object.entries(retired).every(([k, v]) => !existsSync(path.join(pub, k)) && /^[0-9a-f]{16}$/.test(v)), "R3 退休的檔都真的刪了，記的是原本的內容雜湊");
ok(["/tiles/thirteen/fx/th-fx-hole.v3.m.webp", "/tiles/thirteen/fx/th-fx-gun.v1.m.webp", "/tiles/Back.svg"].every((k) => k in retired), "R3 抽查：hole v3、gun v1、舊 SVG 牌背都在退休清單");

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
