// 撿紅點通殺、拚零分換老闆 12-09 補的素材（決策 78，assets-ready/fx-v2/README §1～§3）
//   V1 特寫、三家反應格用 .v2（手機 .m、桌機 .d）；字樣、全景照用 v1；v1 檔都還在
//   V2 會飛的錢換成古錢、元寶：不再用美金金幣；檔都在、都登記長期快取；預載清單也有
//   V3 大小和調色：最小 26px、古錢提亮、元寶只加陰影且角度限 ±15 度；拚零分不放元寶
import { existsSync, readFileSync } from "node:fs";
import { FINALE_PARTS, finaleSrc } from "../components/pickred/PrFx";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const root = new URL("../", import.meta.url);
const pub = (u: string) => existsSync(new URL(`public${u}`, root));
const list = JSON.parse(readFileSync(new URL("scripts/immutable-assets.json", root), "utf8")) as Record<string, string>;
const src = readFileSync(new URL("components/pickred/PrFx.tsx", root), "utf8");
const css = readFileSync(new URL("components/pickred/pickred.css", root), "utf8");

const want = { hero: "v2", cut1: "v2", cut2: "v2", cut3: "v2", word: "v1" } as const;
const urls = (["tongsha", "zero"] as const).flatMap((k) => FINALE_PARTS.flatMap((p) => [false, true].map((d) => ({ k, p, d, u: finaleSrc(k, p, d) }))));
ok(urls.every(({ p, u }) => u.includes(`.${want[p]}.`)), "V1 特寫、三家反應格是 v2，字樣是 v1");
ok(urls.every(({ d, u }) => u.endsWith(d ? ".d.webp" : ".m.webp")), "V1 手機 .m、桌機 .d");
ok(urls.every(({ u }) => pub(u) && u in list), `V1 用到的 ${urls.length} 個檔都在 public、都登記長期快取`);
const v1 = urls.filter(({ p }) => p !== "word").map(({ u }) => u.replace(".v2.", ".v1."));
// 2026-12-16 舊檔清理：v2 上線確認沒問題，被換掉的 v1 檔已下架
const retired = JSON.parse(readFileSync(new URL("scripts/retired-assets.json", root), "utf8")) as Record<string, string>;
ok(v1.length === 16 && v1.every((u) => !pub(u) && !(u in list) && u in retired), `V1 被換掉的 v1 檔 ${v1.length} 個已刪、長期快取沒有、記進退休清單`);

const money = ["pr-fx-cash", "pr-fx-cash-tilt", "pr-fx-ingot-gold", "pr-fx-ingot-silver"].flatMap((n) => ["m", "d"].map((x) => `/tiles/pickred/fx/${n}.v1.${x}.webp`));
ok(money.every((u) => pub(u) && u in list), "V2 古錢正面、斜面、金元寶、銀元寶 .m／.d 共 8 個檔都在、都登記");
ok(!/cash-coin/.test(src) && !/\bCOIN\b/.test(src), "V2 演出不再用美金金幣（cash-coin.webp）");
ok(/MONEY\.map\(\(n\) => moneySrc\(n, d\)\)/.test(src), "V2 通殺、拚零分預載時一起載古錢元寶");

ok(/\.pr-fvt-coin img, \.pr-fv-suck img \{[^}]*width: 26px/.test(css) && /rain\(12, 2300, 1100, \[26, 26\]\)/.test(src) && /rain\(8, 2600, 700, \[26, 28\]\)/.test(src), "V3 飛的、雨、吸進碗的古錢最小 26px");
ok(/\.pr-fv-suck img \{[^}]*--s1: 1;/.test(css), "V3 吸進碗不再縮小");
ok(/\.pr-coin \{ filter: brightness\(1\.35\) saturate\(1\.3\) drop-shadow\(0 2px 3px rgba\(0,0,0,\.6\)\); \}/.test(css) && /\.pr-ingot \{ filter: drop-shadow\(0 2px 3px rgba\(0,0,0,\.6\)\); \}/.test(css), "V3 古錢提亮加陰影，元寶只加陰影");
ok(/const tip = \(i: number\) => \(\(i \* 7\) % 31\) - 15;/.test(src) && Array.from({ length: 50 }, (_, i) => ((i * 7) % 31) - 15).every((a) => a >= -15 && a <= 15), "V3 元寶角度在 ±15 度內");
const suck = src.slice(src.indexOf("{!ts && Array.from({ length: 14 }"), src.indexOf('<div className="pr-fv-spot" />'));
ok(suck.length > 0 && !/ingot/.test(suck), "V3 拚零分吸進碗只有古錢、不放元寶");

for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
