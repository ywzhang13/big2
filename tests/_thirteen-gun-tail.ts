// 十三支打槍槍位（決策 296，老闆 2026-12-19「槍的位置固定在該家尾墩的中間切齊牌的下緣，然後再朝著他要打槍的玩家射」）：
//   T1 GUN_VIS_CX／GUN_VIS_BOTTOM＝手拿槍 v2 圖看得到的部分（alpha 外框）的水平中心、下緣（兩種解析度都量）
//   T2 照 GunFx 的轉輪算法＋th-gun 的 transform：槍口水平（朝右、朝左鏡射）、1 倍時，看得到的部分水平中心＝尾墩中心、下緣＝尾墩下緣（≤0.01px）
//   T3 GunFx 用尾墩（data-th-row="back" 的牌）定轉輪，轉向還是繞轉輪（老闆 2026-12-01 同一家打不同家位置一樣）；找不到尾墩才退回中墩
//   瀏覽器實測另見 .tmp/m.mjs（四個座位當開槍者、gun／homerun／insidehr、844×390 與 1280×720，80 槍）
import { readFileSync } from "node:fs";
import sharp from "sharp";
const { GUN_ANCHOR, GUN_VIS_CX, GUN_VIS_BOTTOM } = await import("../components/thirteen/ThRevealFx");
const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ---- T1 ----
for (const v of ["d", "m"]) {
  const { data, info } = await sharp(`public/tiles/thirteen/fx/th-fx-gun.v2.${v}.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let l = info.width, r = -1, b = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] > 0) { l = Math.min(l, x); r = Math.max(r, x); b = Math.max(b, y); }
  const cx = (l + r + 1) / 2 / info.width, bot = (b + 1) / info.height; // 像素格右緣／下緣
  ok(Math.abs(cx - GUN_VIS_CX) < 0.006 && Math.abs(bot - GUN_VIS_BOTTOM) < 0.006, `T1 ${v} 版 ${info.width}×${info.height}：看得到的中心 ${cx.toFixed(4)}（常數 ${GUN_VIS_CX.toFixed(4)}）、下緣 ${bot.toFixed(4)}（常數 ${GUN_VIS_BOTTOM.toFixed(4)}）`);
}

// ---- T2 ----
type M = [number, number, number, number, number, number];
const mul = (p: M, q: M): M => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const T = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const R = (deg: number): M => { const r = (deg * Math.PI) / 180; return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; };
const S = (sx: number, sy: number): M => [sx, 0, 0, sy, 0, 0];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const w = 210, h = (210 * 200) / 440, tail = { cx: 400, bottom: 380 };
for (const [name, b] of [["朝右", [700, 200]], ["朝左", [100, 200]], ["往上（對家）", [401, 40]], ["往下", [399, 600]]] as const) {
  // GunFx 的轉輪：先用朝右算方向決定翻不翻，再照翻面放轉輪
  const pivot = (f: number) => ({ x: tail.cx - f * (GUN_VIS_CX - GUN_ANCHOR[0]) * w, y: tail.bottom - (GUN_VIS_BOTTOM - GUN_ANCHOR[1]) * h });
  const toward = (p: { x: number; y: number }) => Math.atan2(b[1] - p.y, b[0] - p.x);
  const flip = Math.abs(toward(pivot(1))) > Math.PI / 2 ? -1 : 1, a = pivot(flip), ang = toward(a), deg = (ang * 180) / Math.PI;
  const turn = ((flip < 0 ? 180 : 0) - deg + 540) % 360 - 180;
  const push = (0.5 - GUN_ANCHOR[0]) * w, lift = (0.5 - GUN_ANCHOR[1]) * h, [ox, oy] = [GUN_ANCHOR[0] * w, GUN_ANCHOR[1] * h];
  // 容器 T(a)R(deg) → gunbox T(push,lift) → 圖（origin＝轉輪）：translate(-50%,-50%) rotate(turn) scaleY(flip)
  const m = mul(mul(mul(T(a.x, a.y), R(deg)), T(push, lift)), mul(T(ox, oy), mul(mul(mul(T(-w / 2, -h / 2), R(turn)), S(1, flip)), T(-ox, -oy))));
  const pts = [[4 / 840, 31 / 382], [810 / 840, 31 / 382], [4 / 840, 352 / 382], [810 / 840, 352 / 382]].map(([u, v]) => apply(m, u * w, v * h));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const vcx = (Math.min(...xs) + Math.max(...xs)) / 2, vb = Math.max(...ys);
  const horiz = Math.abs(((deg + turn) % 180 + 180) % 180) < 1e-9 || Math.abs(((deg + turn) % 180 + 180) % 180 - 180) < 1e-9;
  ok(horiz && Math.abs(vcx - tail.cx) < 0.6 && Math.abs(vb - tail.bottom) < 0.6, `T2 ${name}（${flip > 0 ? "不翻" : "鏡射"}）：槍口水平時看得到的中心 ${vcx.toFixed(2)}／尾墩 ${tail.cx}、下緣 ${vb.toFixed(2)}／${tail.bottom}`);
}

// ---- T3 ----
ok(/querySelectorAll\(`\.th-table \[data-th-pos="\$\{pos\}"\] \[data-th-row="back"\] \.th-fan-card`\)/.test(tsx), "T3a 尾墩＝那一家 data-th-row=\"back\" 的每一張牌的外框");
const gun = /function GunFx[\s\S]*?\n\}\n/.exec(tsx)?.[0] ?? "";
ok(/const tail = tailBox\(from\);/.test(gun) && /x: tail\.cx - f \* \(GUN_VIS_CX - GUN_ANCHOR\[0\]\) \* gunW, y: tail\.bottom - \(GUN_VIS_BOTTOM - GUN_ANCHOR\[1\]\) \* gunH/.test(gun) && /const a = pivot\(flip\), ang = toward\(a\);/.test(gun),
  "T3b GunFx 照尾墩放轉輪（同 T2 的算法），方向從轉輪指向被打那家");
ok(/: seatCenter\(from\) \?\? tableCenter\(\);/.test(gun) && !/const a = seatCenter\(from\)/.test(gun), "T3c 找不到尾墩才退回中墩中間（原本一律中墩）");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
