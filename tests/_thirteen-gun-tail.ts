// 十三支打槍槍位（老闆 2026-12-19 決策 298「手腕的部分跟尾墩下緣切齊置中」，取代決策 296 的槍置中、槍下緣切齊；
//   決策 300「左側那位玩家的手臂還是沒在他的尾墩展開的中央，現在是偏下」：邊緣照每一家自己的座向，不照螢幕上下）：
//   T1 GUN_ANCHOR（手腕）在手套最窄那段：那一欄的不透明高度比拳頭、槍身那邊窄，而且在那一欄的上下中間
//   T2 照 GunFx 的算法＋th-gun 的 transform：手腕在 0、15%（轉完）、60% 每一格都在尾墩下緣中點（≤0.01px），朝左（鏡射）、往上、往下都一樣
//   T3 GunFx 把手腕（GUN_ANCHOR，transform-origin）放在尾墩（data-th-row="back" 牌外框）靠那一家自己那側的邊緣中點：
//      自己＝下緣左右中點、對家＝上緣左右中點、左家＝左緣上下中點、右家＝右緣上下中點；方向從手腕指向被打那家；找不到尾墩才退回中墩
//   瀏覽器實測另見 .tmp/m2.mjs（四個座位當開槍者、gun／homerun／insidehr、844×390 與 1280×720；手腕逐格、手和槍不出畫面）
import { readFileSync } from "node:fs";
import sharp from "sharp";
const { GUN_ANCHOR, GUN_ORIGIN } = await import("../components/thirteen/ThRevealFx");
const tsx = readFileSync("components/thirteen/ThRevealFx.tsx", "utf8");
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ---- T1 ----
{
  const { data, info } = await sharp("public/tiles/thirteen/fx/th-fx-gun.v2.d.webp").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const col = (x: number) => { const ys: number[] = []; for (let y = 0; y < info.height; y++) if (data[(y * info.width + Math.round(x)) * 4 + 3] > 128) ys.push(y); return { top: ys[0], bot: ys[ys.length - 1], n: ys.length }; };
  const wx = GUN_ANCHOR[0] * info.width, wy = GUN_ANCHOR[1] * info.height, c = col(wx), fist = col(0.36 * info.width);
  ok(c.n > 0 && c.n < fist.n && Math.abs((c.top + c.bot) / 2 - wy) < 8, `T1 手腕 (${wx.toFixed(0)}, ${wy.toFixed(0)})：那一欄不透明 ${c.top}～${c.bot}（中間 ${((c.top + c.bot) / 2).toFixed(0)}），比拳頭那欄 ${fist.n} 窄`);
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
  const a = { x: tail.cx, y: tail.bottom }, ang = Math.atan2(b[1] - a.y, b[0] - a.x), deg = (ang * 180) / Math.PI;
  const flip = Math.abs(ang) > Math.PI / 2 ? -1 : 1, turn = ((flip < 0 ? 180 : 0) - deg + 540) % 360 - 180;
  const push = (0.5 - GUN_ANCHOR[0]) * w, lift = (0.5 - GUN_ANCHOR[1]) * h, [ox, oy] = [GUN_ANCHOR[0] * w, GUN_ANCHOR[1] * h];
  // th-gun：0% rotate(turn) scaleY(flip) scale(.6)、15% rotate(0) scaleY(flip) scale(1)、60% scaleY(flip) scale(1)；前面都有 translate(-50%,-50%)
  const frames: [string, M][] = [["0%", mul(mul(R(turn), S(1, flip)), S(0.6, 0.6))], ["15%", S(1, flip)], ["60%", S(1, flip)]];
  const off = frames.map(([f, k]) => {
    const m = mul(mul(mul(T(a.x, a.y), R(deg)), T(push, lift)), mul(T(ox, oy), mul(mul(T(-w / 2, -h / 2), k), T(-ox, -oy))));
    const [x, y] = apply(m, ox, oy); return `${f} ${Math.hypot(x - a.x, y - a.y).toFixed(3)}`;
  });
  ok(off.every((o) => +o.split(" ")[1] < 0.01), `T2 ${name}（${flip > 0 ? "不翻" : "鏡射"}）：手腕離尾墩邊緣中點 ${off.join("、")} px`);
}

// ---- T3 ----
ok(GUN_ORIGIN === `${GUN_ANCHOR[0] * 100}% ${GUN_ANCHOR[1] * 100}%` && /className="th-fx th-fx-gun" style=\{\{[^}]*transformOrigin: GUN_ORIGIN/.test(tsx), "T3a 所有動畫繞手腕（transform-origin＝GUN_ANCHOR）");
ok(/querySelectorAll\(`\.th-table \[data-th-pos="\$\{pos\}"\] \[data-th-row="back"\] \.th-fan-card`\)/.test(tsx), "T3b 尾墩＝那一家 data-th-row=\"back\" 每張牌的外框");
ok(/return pos === "bottom" \? \{ x: cx, y: b \} : pos === "top" \? \{ x: cx, y: t \} : pos === "left" \? \{ x: l, y: cy \} : \{ x: r, y: cy \};/.test(tsx),
  "T3c 邊緣照座向：自己下緣、對家上緣（左右中點）；左家左緣、右家右緣（上下中點）");
const gun = /function GunFx[\s\S]*?\n\}\n/.exec(tsx)?.[0] ?? "";
ok(/const a: Pt = tailEdge\(from\) \?\? seatCenter\(from\) \?\? tableCenter\(\);\n\s*const ang = Math\.atan2\(b\.y - a\.y, b\.x - a\.x\);/.test(gun),
  "T3d 手腕放開槍那一家的尾墩邊緣中點、方向從手腕指向被打那家；找不到尾墩才退回中墩");
ok(!/GUN_VIS/.test(tsx), "T3e 決策 296 的槍置中、槍下緣切齊做法已拿掉");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
