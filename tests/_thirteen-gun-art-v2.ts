// 十三支打槍素材 v2（老闆 2026-11-28：漫畫風、黑手套握左輪）；彈孔照老闆 2026-11-29「彈孔不換」維持 hole v2（跟正式站一樣）
//   A1 手槍用 gun v2、彈孔用 hole v2，程式不再引用 hole v3；hole v3、gun v1 已刪並進退休清單（2026-12-06 清理）
//   A2 新檔手機版、電腦版都有，手機版每張 ≤120KB，而且都登記在 scripts/immutable-assets.json
//   A3 GUN_MUZZLE 對準圖上的槍口：槍口點往後一點是槍管（不透明），往前一點是空的（透明）
//   A4 GUN_ANCHOR 在槍身上（轉輪那一帶不透明），而且在槍口後面、同一高度附近
//   A5 去背乾淨：四個角、四邊中點都是全透明（沒有黑框）；幾乎透明（α 1～40）的灰霧像素不到有內容像素的 3%（黑背景沒有殘留成一圈霧）
//      （邊上的黑色是漫畫墨線，本來就是畫的一部分，不用亮度判斷）
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
const { fxSrc, FX_AR, GUN_ANCHOR, GUN_MUZZLE } = await import("../components/thirteen/ThRevealFx");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const pub = path.join(import.meta.dirname, "..", "public");
const table = readFileSync(path.join(import.meta.dirname, "..", "components/thirteen/ThTable.tsx"), "utf8");
const manifest = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "scripts/immutable-assets.json"), "utf8")) as Record<string, string>;

const HOLE = ["/tiles/thirteen/fx/th-fx-hole.v2.m.webp", "/tiles/thirteen/fx/th-fx-hole.v2.d.webp"];
const fxCode = readFileSync(path.join(import.meta.dirname, "..", "components/thirteen/ThRevealFx.tsx"), "utf8");
ok(fxSrc("gun", "m").endsWith("th-fx-gun.v2.m.webp") && HOLE.every((h) => table.includes(`"${h}"`)) && ![table, fxCode].some((c) => c.includes("hole.v3")), `A1 手槍 ${fxSrc("gun", "m")}、彈孔 hole.v2（ThTable，跟正式站一樣；不再引用 hole.v3）`);
// 2026-12-06 清理：撤回的 hole v3、退場滿 7 天的 gun v1（11-29 退場）都已刪，檔名進退休清單
const KEEP = ["hole.v2.m", "hole.v2.d"].map((n) => `/tiles/thirteen/fx/th-fx-${n}.webp`);
const GONE = ["gun.v1.m", "gun.v1.d", "hole.v3.m", "hole.v3.d"].map((n) => `/tiles/thirteen/fx/th-fx-${n}.webp`);
const retired = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "scripts/retired-assets.json"), "utf8")) as Record<string, string>;
const exists = (u: string) => { try { return statSync(path.join(pub, u)).size > 0; } catch { return false; } };
ok(KEEP.every((u) => manifest[u] && exists(u)), "A1 hole v2（ThTable 在用）還在、還在清單裡");
ok(GONE.every((u) => !manifest[u] && !exists(u) && !!retired[u]), "A1 gun v1、hole v3 已刪、不在清單裡、檔名進退休清單（不能再拿來放新內容）");
const NEW = [fxSrc("gun", "m"), fxSrc("gun", "d")];
const sizes = NEW.map((u) => statSync(path.join(pub, u)).size);
ok(NEW.every((u) => !!manifest[u]) && sizes.every((b, i) => !NEW[i].includes(".m.") || b <= 120 * 1024),
  `A2 新檔都登記、手機版 ≤120KB（${NEW.map((u, i) => `${path.basename(u)} ${Math.round(sizes[i] / 1024)}KB`).join("、")}）`);

async function alphaOf(u: string) {
  const { data, info } = await sharp(path.join(pub, u)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, px: (x: number, y: number) => { const i = (Math.round(y) * info.width + Math.round(x)) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; } };
}
for (const s of ["m", "d"] as const) {
  const g = await alphaOf(fxSrc("gun", s));
  const mx = GUN_MUZZLE[0] * g.w, my = GUN_MUZZLE[1] * g.h, step = g.w * 0.02;
  ok(g.px(mx - step, my)[3] > 200 && g.px(mx + step, my)[3] < 20, `A3 ${s}：槍口點往後 2% 是槍管（α ${g.px(mx - step, my)[3]}）、往前 2% 是空的（α ${g.px(mx + step, my)[3]}）`);
  const ax = GUN_ANCHOR[0] * g.w, ay = GUN_ANCHOR[1] * g.h;
  ok(g.px(ax, ay)[3] > 200 && GUN_ANCHOR[0] < GUN_MUZZLE[0] && Math.abs(GUN_ANCHOR[1] - GUN_MUZZLE[1]) < 0.15, `A4 ${s}：轉輪中心點在槍身上（α ${g.px(ax, ay)[3]}）`);
  ok(Math.abs(g.w / g.h - FX_AR.gun[0] / FX_AR.gun[1]) / (FX_AR.gun[0] / FX_AR.gun[1]) < 0.01, `A4 ${s}：FX_AR 長寬比一致（${g.w}×${g.h}）`);
}
for (const u of [fxSrc("gun", "m")]) {
  const g = await alphaOf(u);
  const pts: [number, number][] = [[0, 0], [g.w - 1, 0], [0, g.h - 1], [g.w - 1, g.h - 1], [g.w / 2, 0], [g.w / 2, g.h - 1], [g.w - 1, g.h / 2]];
  if (!u.includes("gun")) pts.push([0, g.h / 2]); // 手槍左邊中間是手臂（漸淡），不算
  let haze = 0, any = 0;
  for (let y = 0; y < g.h; y++) for (let x = u.includes("gun") ? Math.round(g.w * 0.25) : 0; x < g.w; x++) { const a = g.px(x, y)[3]; if (a > 0) any++; if (a > 0 && a <= 40) haze++; } // 手槍左邊 25% 是手臂故意漸淡，不算
  ok(pts.every(([x, y]) => g.px(x, y)[3] === 0) && haze / any < 0.03,
    `A5 ${path.basename(u)}：四角、四邊全透明；幾乎透明的灰霧像素 ${(100 * haze / any).toFixed(1)}%（<3%）`);
}
for (const r of results) console.log(r);
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail}/${results.length} 通過`);
if (fail) process.exit(1);
