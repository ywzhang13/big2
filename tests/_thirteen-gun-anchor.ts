// 十三支打槍：同一個開槍者打不同家，手槍轉輪（錨點）位置要一樣，只有方向不同（老闆 2026-12-01）。
// 原本手槍的動畫（0～0.12 秒出現時轉向、放大、翻面）繞圖片中心轉，轉輪會隨目標不同偏 50～145px（瀏覽器實測）；改成全部繞轉輪轉。
//   G1 手槍圖的 transform-origin＝GUN_ORIGIN（由 GUN_ANCHOR 算出）
//   G2 翻面也繞轉輪，所以 lift 不能再乘 flip（乘了會讓朝左打的槍整支偏掉）
//   G3 照 GunFx 的算法和 th-gun 關鍵影格逐格算錨點的畫面座標：同一個開槍者、三個方向、每個關鍵影格，錨點都在同一點（≤0.01px）
//   G4 反證：如果繞圖片中心轉（舊做法），同樣的算法錨點會差很多（>20px），代表 G3 擋得住回歸
import { readFileSync } from "node:fs";
const { GUN_ANCHOR, GUN_ORIGIN } = await import("../components/thirteen/ThRevealFx");
const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

ok(GUN_ORIGIN === `${GUN_ANCHOR[0] * 100}% ${GUN_ANCHOR[1] * 100}%` && /className="th-fx th-fx-gun" style=\{\{[^}]*transformOrigin: GUN_ORIGIN/.test(tsx), `G1 手槍繞轉輪動畫：transform-origin ${GUN_ORIGIN}`);
ok(/lift = \(0\.5 - GUN_ANCHOR\[1\]\) \* gunH;/.test(tsx) && !/lift = [^;]*\* flip/.test(tsx), "G2 lift＝(0.5−錨點y)×圖高，不乘 flip");

// 2D 仿射：[a,b,c,d,e,f]（同 DOMMatrix）
type M = [number, number, number, number, number, number];
const mul = (p: M, q: M): M => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const T = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const R = (deg: number): M => { const r = (deg * Math.PI) / 180; return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; };
const S = (sx: number, sy: number): M => [sx, 0, 0, sy, 0, 0];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// 照 GunFx：容器在 a、轉 deg；gunbox 在 (push, lift)；圖 left/top 0，寬 w 高 h；transform 照 th-gun 關鍵影格
function anchorAt(a: [number, number], b: [number, number], frame: (turn: number, flip: number) => M, origin: "anchor" | "center") {
  const w = 210, h = (210 * 200) / 440;
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), deg = (ang * 180) / Math.PI;
  const flip = Math.abs(ang) > Math.PI / 2 ? -1 : 1, turn = ((flip < 0 ? 180 : 0) - deg + 540) % 360 - 180;
  const push = (0.5 - GUN_ANCHOR[0]) * w, lift = origin === "anchor" ? (0.5 - GUN_ANCHOR[1]) * h : (0.5 - GUN_ANCHOR[1]) * h * flip;
  const [ox, oy] = origin === "anchor" ? [GUN_ANCHOR[0] * w, GUN_ANCHOR[1] * h] : [w / 2, h / 2];
  const m = mul(mul(mul(mul(mul(T(a[0], a[1]), R(deg)), T(push, lift)), T(ox, oy)), frame(turn, flip)), T(-ox, -oy));
  return apply(m, GUN_ANCHOR[0] * w, GUN_ANCHOR[1] * h);
}
// th-gun 關鍵影格（thReveal.css）：translate(-50%,-50%) 之後的部分；translate(-50%,-50%) 本身用 w、h 算
const W = 210, H = (210 * 200) / 440, half = T(-W / 2, -H / 2);
const FRAMES: [string, (turn: number, flip: number) => M][] = [
  ["0% 出現（水平、0.6 倍）", (turn, flip) => mul(mul(mul(half, R(turn)), S(1, flip)), S(0.6, 0.6))],
  ["7% 轉一半", (turn, flip) => mul(mul(mul(half, R(turn / 2)), S(1, flip)), S(0.8, 0.8))],
  ["15%～19% 對準", (_t, flip) => mul(half, S(1, flip))],
  ["22% 後座只上揚（不算往後 8px）", (_t, flip) => mul(mul(half, S(1, flip)), R(-6))],
];
const shooter: [number, number] = [426, 305], targets: [number, number][] = [[690, 185], [426, 70], [160, 185]]; // 下方開槍者 → 右、對、左
const spread = (origin: "anchor" | "center") => {
  const pts = FRAMES.flatMap(([, f]) => targets.map((t) => anchorAt(shooter, t, f, origin)));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};
const sNew = spread("anchor"), sOld = spread("center");
ok(sNew <= 0.01, `G3 繞轉輪：三個方向 × ${FRAMES.length} 個關鍵影格，錨點差 ${sNew.toFixed(4)}px（≤0.01）`);
ok(sOld > 20, `G4 反證：繞圖中心（舊做法）錨點差 ${sOld.toFixed(1)}px（>20，G3 擋得住回歸）`);

for (const r of results) console.log(r);
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
