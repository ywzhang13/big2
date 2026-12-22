// 飛拖鞋（取代潑水，老闆 2026-12-07）：
//   S1 旁觀／發送者：俯視拖鞋旋轉著走拋物線飛到名牌（480ms，和雞蛋一樣）→「啪」(punch1) 在打中那一刻、名牌發光震一下、
//      星星 SLIPPER_STARS 顆在名牌上繞圈、拖鞋彈開往下掉出畫面；整段 2～2.5 秒內、慢 1.2 倍也在保險 4 秒內；完整收尾
//   S2 被丟的人（第二版）：鞋底從丟的人的名牌（右家、對家、左家）飛出、一路旋轉越飛越大，拍到畫面中間 →「啪」(punch2)、整個畫面輕震 → 鞋印先放在同一位置、鞋底再抬走（不會空一格），鞋印停約 1 秒（0.9～1.2 秒）再淡出
//      （12-08 第三版）拍到 → 停頓 0.1 秒（鞋底壓扁定住）、螢幕四邊閃一下 → 黏住 → 往下滑掉出畫面（越滑越快、多歪一點），
//      鞋印只有 1 個：在拍到的原位、在鞋底下面，鞋底開始滑才開始淡，滑完淡掉（老闆 12-08 選慢的 B 版、鞋印只留原位）
//   （12-17 老闆「拖鞋大一點、鞋印深一點、停留久一點」，決策 258）飛的拖鞋寬 26→36.4（1.4 倍）；被丟時鞋底高 ×1.12，歪著時看得到的部分不超出畫面；
//      鞋印濃度 0.6→0.85，鞋底滑完後全濃度再留 1.5 秒、0.8 秒淡完；鞋印放最底層，排隊照舊在滑完後 200ms 換下一則（S9）
//   S9 被拖鞋打完馬上連丟雞蛋：雞蛋開播時間和改前一樣（拍到前 420＋停頓黏住滑 2200＋200＝2820ms），鞋印和雞蛋同時在畫面上
//   S8 手機短震（跟著互動音效開關、iPhone 沒有 vibrate 不報錯）、其他視角不閃不震
//   S6 鞋印角度：＝鞋底拍到那一刻的角度；連播 5 次至少 3 種明顯不同的角度、左歪右歪都有（nextPrintTilt 抽 2000 次，每 5 次一窗都成立）
//   S3 中途取消（飛行中、鞋印停留中）：之後不響、不留圖、震動 class 拿掉
//   S4 上線過渡：伺服器上沿用 "water"。收到 "water"（舊版或新版送的）都播飛拖鞋；送出飛拖鞋時帶 "water"（舊版收到播它的潑水，不會壞）
//   S5 素材：預載拖鞋 4 張，不再載潑水的圖和音效
//   S7 潑水舊素材下架（2026-12-14 上線）：6 個檔已刪、記進退休清單、長期快取清單不再有；收到 "water" 仍播飛拖鞋（S4）
import type { FxKind, FxRunLog } from "../lib/social/fx/engine";
import { el, installFakeDom, liveAnims, type El } from "./support/fake-dom";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321"; // 麻將送出走 mjFetch（沒有登入 session 也會送）
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
const nameOf = new WeakMap<ArrayBuffer, string>();
const asked: string[] = [];
const posts: { url: string; body: Record<string, unknown> }[] = [];
let postReply: Record<string, unknown> = {};
installFakeDom({
  fetch: async (url: string, o?: { method?: string; body?: string }) => {
    asked.push(String(url));
    if (o?.method === "POST") { posts.push({ url: String(url), body: JSON.parse(String(o.body)) }); return { ok: true, status: 200, json: async () => postReply }; }
    return {
      ok: true,
      blob: async () => new Blob(["x"]),
      text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }),
      arrayBuffer: async () => { const ab = new ArrayBuffer(8); nameOf.set(ab, String(url).replace(/^.*\/s\/|\.mp3$/g, "")); return ab; },
    };
  },
});
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
Object.assign(globalThis, { localStorage: mem(), sessionStorage: mem(), location: new URL("http://t/mahjong") });

type Shown = { k: string; t: number; frames: Keyframe[][]; opts: KeyframeAnimationOptions[]; w?: string; h?: string; above: string[] };
let shown: Shown[] = [];
const doc = (globalThis as unknown as { document: { createElement: (tag?: string) => El; querySelector: (q: string) => unknown } }).document;
doc.createElement = () => {
  const layer = el(), ap = layer.appendChild as (c: El) => El;
  layer.appendChild = (c: El) => {
    const st = c.style as Record<string, string>, k = String((c.dataset as Record<string, string>).k ?? "?");
    const old = shown.find((s) => s.k === k && layer.children.includes(c));
    if (!old) {
      const rec: Shown = { k, t: performance.now(), frames: [], opts: [], w: st?.width, h: st?.height, above: [] };
      shown.push(rec);
      const an = c.animate as (f: Keyframe[], o: KeyframeAnimationOptions) => unknown;
      c.animate = (f: Keyframe[], o: KeyframeAnimationOptions) => { rec.frames.push(f); rec.opts.push(o); return an(f, o); };
    }
    const r = ap(c);
    // 每次有東西放上來，記下這一刻由下往上的順序
    shown.forEach((s) => { if (s.k === "slipperPrint") s.above = layer.children.slice(layer.children.findIndex((x) => (x.dataset as Record<string, string>).k === "slipperPrint") + 1).map((x) => String((x.dataset as Record<string, string>).k)); });
    return r;
  };
  return layer;
};
// 名牌和畫面（震動看 class）
const PLATE = { left: 372, top: 177, width: 100, height: 36 }, PCX = PLATE.left + PLATE.width / 2, PCY = PLATE.top + PLATE.height / 2;
const cls = (name: string) => { const now = new Set<string>(), added: string[] = []; return { name, now, added, el: { ...el(), getBoundingClientRect: () => PLATE, classList: { add: (c: string) => { now.add(c); added.push(c); }, remove: (c: string) => now.delete(c) } } }; };
const plateEl = cls("plate"), stage = cls("stage");
// S2 用：各家名牌放在不同位置（右家、對家、左家），量起點是不是丟的人的名牌；其他段落所有名牌都是 PLATE
let seatRects: Record<string, typeof PLATE> | null = null;
doc.querySelector = (q: string) => {
  const seat = /data-fx-seat="(\d)"/.exec(q)?.[1];
  if (seat !== undefined && seatRects?.[seat]) return { ...plateEl.el, getBoundingClientRect: () => seatRects![seat] };
  return /data-fx-seat/.test(q) ? plateEl.el : /data-mj-shake/.test(q) ? stage.el : null;
};

type Played = { name: string; when: number; stoppedAt: number | null };
let played: Played[] = [];
const T0 = performance.now();
const acNow = () => (performance.now() - T0) / 1000;
const param = (value = 0) => ({ value, setTargetAtTime(v: number) { this.value = v; } });
const node = () => ({ connect: (x: unknown) => x });
(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
  get currentTime() { return acNow(); }
  state = "running"; destination = node();
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
  createGain() { return { ...node(), gain: param(1) }; }
  async decodeAudioData(ab: ArrayBuffer) { return { name: (nameOf.get(ab) ?? "?").replace(/\.v\d+$/, "") }; }
  createBufferSource() {
    let rec: Played | null = null;
    const s = { buffer: null as { name: string } | null, playbackRate: param(1), connect(g: unknown) { return g; },
      start(when: number) { rec = { name: s.buffer?.name ?? "?", when, stoppedAt: null }; played.push(rec); },
      stop() { if (!rec) throw new Error("InvalidStateError"); rec.stoppedAt ??= acNow(); } };
    return s;
  }
};

const E = await import("../lib/social/fx/engine");
const MT = await import("../lib/mahjong/fx/transport");
const ST = await import("../lib/social/fx/transport");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms: number) { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await sleep(20); } return true; }
const clean = (r?: FxRunLog) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const keys = () => [...new Set(shown.map((s) => s.k))].join("、");
const count = (k: string) => shown.filter((s) => s.k === k).length;
const xy = (k: Keyframe) => { const m = /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(String(k.transform)); return m ? { x: +m[1], y: +m[2] } : { x: NaN, y: NaN }; };
const lastOp = (s: Shown) => Number(s.frames.at(-1)?.at(-1)?.opacity ?? 1);
async function playOne(kind: FxKind, to: number, from = 1) {
  played = []; shown = []; plateEl.added.length = 0; stage.added.length = 0;
  const n0 = E.fxLog.length;
  ok(E.enqueueFx({ kind, from, to, mySeat: 0, crack: true, muted: false }), `收下${E.FX_LABEL[kind]}`);
  await until(() => !E.isFxBusy(), 8000);
  return E.fxLog.slice(n0)[0];
}

ok(await E.preloadFx(), "假 DOM 上預載完成");
const mainLayer = el();
// 假 DOM 沒有 prepend：照瀏覽器的行為放到最前面（最底層）
mainLayer.prepend = (c: El) => { c.parent?.children.splice(c.parent.children.indexOf(c), 1); c.parent = mainLayer; mainLayer.children.unshift(c); };
E.setFxLayer(mainLayer as unknown as HTMLElement);

// ---------- S5 素材 ----------
ok(["slipper-top.webp", "slipper-sole.webp", "slipper-print.webp", "slipper-star.webp"].every((f) => asked.some((u) => u.endsWith("/mahjong-fx/" + f))), "S5 預載拖鞋 4 張（俯視、鞋底、鞋印、星星）");
ok(!asked.some((u) => /bucket-water|splash-crown-ice|splash-overlay|\/s\/(thud|splash1|splash2)\.mp3$/.test(u)), "S5 不再載潑水的圖和音效");
{
  const { readFileSync, existsSync } = await import("node:fs");
  const pub = import.meta.dirname + "/../public", scr = import.meta.dirname + "/../scripts/";
  const retired = JSON.parse(readFileSync(scr + "retired-assets.json", "utf8")) as Record<string, string>;
  const list = JSON.parse(readFileSync(scr + "immutable-assets.json", "utf8")) as Record<string, string>;
  const WATER = ["bucket-water.webp", "splash-crown-ice.webp", "splash-overlay.webp", "s/thud.mp3", "s/splash1.mp3", "s/splash2.mp3"].map((f) => "/mahjong-fx/" + f);
  ok(WATER.every((k) => k in retired && !(k in list) && !existsSync(pub + k)), "S7 潑水舊素材 6 個已刪、記進退休清單、長期快取清單沒有");
}
ok(E.FX_LABEL.slipper === "飛拖鞋" && !(E.FX_KINDS as string[]).includes("water") && E.FX_COOLDOWN.slipper === 5000 && !E.isLightFx("slipper"), "S5 選單上叫「飛拖鞋」、取代潑水、歸重組（冷卻 5 秒，決策 325）");

// ---------- S1 旁觀（發送者同一套） ----------
for (const [to, from, name] of [[2, 1, "旁觀"], [2, 0, "發送者"]] as const) {
  const r = await playOne("slipper", to, from);
  ok(clean(r) && r!.ms >= 2000 && r!.ms <= 2500 && r!.ms * 1.2 < 3900, `S1 ${name}：完整播完、沒有殘留，整段 2～2.5 秒、慢 1.2 倍也在 4 秒內（${r?.ms}ms、動畫 ${r?.done}/${r?.anims}）`);
  ok(keys() === "slipperTop、star", `S1 ${name}：俯視拖鞋飛過去、名牌上星星（${keys()}）`);
  const top = shown.find((s) => s.k === "slipperTop")!;
  const flyF = top.frames[0], fly = Number(top.opts[0].duration);
  ok(Math.abs(parseFloat(top.w!) - 26 * 1.4) < 0.01 && E.SLIPPER_TOP_W === 26 * 1.4, `S1 ${name}：飛的拖鞋寬 ${parseFloat(top.w!).toFixed(1)}px（改前 26，放大 1.4 倍）`);
  const end = xy(flyF.at(-1)!), w = parseFloat(top.w!), h = parseFloat(top.h!);
  ok(fly === 480 && Math.abs(end.x + w / 2 - PCX) < 1 && Math.abs(end.y + h / 2 - PCY) < 1, `S1 ${name}：飛 480ms（同雞蛋）落在名牌正中間`);
  const rot = (k: Keyframe) => Number(/rotate\(([-\d.]+)deg\)/.exec(String(k.transform))?.[1]);
  ok(Math.abs(rot(flyF.at(-1)!) - rot(flyF[0])) >= 360, `S1 ${name}：飛行中旋轉（轉了 ${Math.abs(rot(flyF.at(-1)!) - rot(flyF[0]))} 度）`);
  const hitAt = top.t + fly, punch1 = played.filter((p) => p.name === "punch1");
  ok(punch1.length === 1 && Math.abs(punch1[0].when * 1000 + T0 - hitAt) < 60 && played.length === 1, `S1 ${name}：「啪」一聲（punch1）在打中那一刻（差 ${punch1[0] ? Math.round(punch1[0].when * 1000 + T0 - hitAt) : "?"}ms），沒有其他聲音`);
  ok(plateEl.added.includes("mjfx-glow-hit") && plateEl.added.includes("mjfx-shk-s") && plateEl.now.size === 0 && stage.added.length === 0, "S1 名牌發光、震一下，播完拿掉；整個畫面不震");
  const drop = top.frames[1], dropEnd = xy(drop.at(-1)!);
  ok(top.frames.length === 2 && dropEnd.y > innerHeight && lastOp(top) === 0, `S1 ${name}：打中後彈開、往下掉出畫面（最後 y=${Math.round(dropEnd.y)}，畫面高 ${innerHeight}）`);
  const stars = shown.filter((s) => s.k === "star" && s.frames[0].length > 3);
  const ang = (s: Shown) => { const p = s.frames[0].map(xy); const c = p.map((q) => Math.atan2(q.y - p[0].y, q.x - p[0].x)); return c.length; };
  ok(stars.length === E.SLIPPER_STARS && stars.every((s) => ang(s) > 10 && Number(s.frames[0][0].opacity) === 0 && lastOp(s) === 0), `S1 ${name}：星星 ${stars.length} 顆在名牌上繞圈、淡入淡出`);
  const xs = stars.flatMap((s) => s.frames[0].map(xy).map((p) => p.x)), ys = stars.flatMap((s) => s.frames[0].map(xy).map((p) => p.y));
  ok(Math.max(...xs) - Math.min(...xs) > 50 && Math.max(...ys) - Math.min(...ys) < Math.max(...xs) - Math.min(...xs), "S1 星星排成扁的一圈（左右寬、上下窄）");
}

// ---------- S2 被丟的人 ----------
const rot = (k: Keyframe) => Number(/rotate\(([-\d.]+)deg\)/.exec(String(k.transform))?.[1]);
const scl = (k: Keyframe) => Number(/scale\(([-\d.]+)\)/.exec(String(k.transform))?.[1]);
const tilts: number[] = [];
seatRects = { 0: { left: 590, top: 620, width: 100, height: 36 }, 1: { left: 740, top: 170, width: 90, height: 36 }, 2: { left: 372, top: 40, width: 100, height: 36 }, 3: { left: 14, top: 170, width: 90, height: 36 } };
for (const [from, name] of [[1, "右家丟"], [2, "對家丟"], [3, "左家丟"], [2, "再一次"], [1, "再一次"]] as const) {
  const r = await playOne("slipper", 0, from);
  const sole = shown.find((s) => s.k === "slipperSole")!, pr = shown.find((s) => s.k === "slipperPrint")!;
  if (!sole || !pr) { ok(false, `S2 ${name}：鞋底、鞋印都有出現（${keys()}）`); continue; }
  const pf = pr.frames[0], tilt = rot(pf[0]);
  tilts.push(tilt);
  const sf = sole.frames[0];
  ok(Math.abs(rot(sf.at(-1)!) - tilt) < 0.01 && pf.every((k) => rot(k) === tilt), `S6 ${name}：鞋印角度 ${tilt.toFixed(1)}° ＝ 鞋底拍到那一刻的角度`);
  if (name === "再一次") continue;
  const stick = E.SLAP_STICK, slide = E.SLAP_SLIDE, t1 = E.SLIPPER_HITSTOP + stick, total = t1 + slide;
  ok(clean(r) && stick === 800 && slide === 1300 && r!.ms >= 2600 && r!.ms <= 3000 && r!.ms * 1.2 < 3900, `S2 ${name}：完整播完，黏 ${stick}ms、滑 ${slide}ms，整段約 2.8 秒、慢 1.2 倍也在 4 秒內（${r?.ms}ms）`);
  ok(keys() === "slipperSole、edgeFlash、slipperPrint" && count("slipperPrint") === 1 && count("edgeFlash") === 1, `S2 ${name}：鞋底飛過來拍下、四邊閃一下、只留 1 個鞋印（${keys()}、鞋印 ${count("slipperPrint")} 個）`);
  const R = seatRects[from], AX = R.left + R.width / 2, AY = R.top + R.height / 2;
  const C = { x: innerWidth / 2, y: innerHeight * 0.5 }, sw = parseFloat(sole.w!), sh = parseFloat(sole.h!);
  const st = xy(sf[0]), en = xy(sf.at(-1)!);
  ok(Math.abs(st.x + sw / 2 - AX) < 1 && Math.abs(st.y + sh / 2 - AY) < 1, `S2 ${name}：起點在丟的人名牌正中間（${Math.round(st.x + sw / 2)},${Math.round(st.y + sh / 2)}）`);
  ok(scl(sf[0]) * sh < 80 && scl(sf[0]) * sh > 30, `S2 ${name}：起點和名牌上的拖鞋差不多大（${Math.round(scl(sf[0]) * sh)}px 高）`);
  const ss = sf.map(scl), step = ss.slice(1).map((v, i) => v - ss[i]);
  ok(step.every((d) => d > 0) && step.at(-1)! > step[0] * 3 && Math.abs(ss.at(-1)! - 1) < 1e-6, `S2 ${name}：越飛越大、越近長越快（第一格 +${step[0].toFixed(3)}、最後一格 +${step.at(-1)!.toFixed(3)}）`);
  const rs = sf.map(rot), turn = Math.abs(rs.at(-1)! - rs[0]), mono = rs.slice(1).every((v, i) => Math.sign(v - rs[i]) === Math.sign(rs.at(-1)! - rs[0]));
  ok(turn >= 360 && mono, `S2 ${name}：一路旋轉（轉了 ${Math.round(turn)} 度，方向不變）`);
  ok(Math.abs(en.x + sw / 2 - C.x) < 1 && Math.abs(en.y + sh / 2 - C.y) < 1 && Number(sole.opts[0].duration) >= 350 && Number(sole.opts[0].duration) <= 500, `S2 ${name}：${Number(sole.opts[0].duration)}ms 拍到畫面中間`);
  {
    const r = Math.abs(tilt) * Math.PI / 180, visH = sh * (1278 / 1280) * Math.cos(r) + sw * (615 / 690) * Math.sin(r), old = innerHeight * 0.82;
    ok(visH <= innerHeight * 0.99 + 0.01 && sh >= old * 1.09 && sh <= old * 1.12 + 0.01 && Math.abs(sh / sw - 1280 / 690) < 0.01,
      `S2 ${name}：鞋底高 ${sh.toFixed(0)}px＝改前 ${old.toFixed(0)} 的 ${(sh / old).toFixed(3)} 倍；歪 ${tilt.toFixed(0)}° 時看得到的部分高 ${visH.toFixed(0)}px，不超出畫面 ${innerHeight}、比例不變形`);
  }
  const hit = sole.t + Number(sole.opts[0].duration), p2 = played.filter((p) => p.name === "punch2");
  ok(p2.length === 1 && Math.abs(p2[0].when * 1000 + T0 - hit) < 60 && played.length === 1, `S2 ${name}：「啪」一聲（punch2）在拍到那一刻`);
  ok(stage.added.includes("mjfx-shk-s") && stage.now.size === 0 && plateEl.added.length === 0, `S2 ${name}：整個畫面輕震、播完拿掉；名牌不動`);
  // 黏住、滑下去：鞋底第二段動畫＝停頓＋黏住＋滑下
  const sk = sole.frames[1] ?? [], sdur = Number(sole.opts[1]?.duration), tAt = (k: Keyframe) => Number(k.offset) * sdur;
  const sq = (k: Keyframe) => (/scale\(([-\d.]+),([-\d.]+)\)/.exec(String(k.transform)) ?? [0, NaN, NaN]).slice(1).map(Number);
  const center = (k: Keyframe) => { const p = xy(k); return { x: p.x + sw / 2, y: p.y + sh / 2 }; };
  ok(sole.frames.length === 2 && sdur === total && lastOp(sole) === 1, `S2 ${name}：拍到後鞋底停頓＋黏住＋滑下共 ${sdur}ms（停 ${E.SLIPPER_HITSTOP}＋黏 ${stick}＋滑 ${slide}）`);
  const hs = sk.filter((k) => tAt(k) < E.SLIPPER_HITSTOP);
  ok(hs.length >= 2 && hs.every((k) => { const [x, y] = sq(k); return x > 1.04 && y < 0.93; }) && hs.every((k) => Math.hypot(center(k).x - C.x, center(k).y - C.y) < 0.5 && rot(k) === tilt),
    `S2 ${name}：停頓 ${E.SLIPPER_HITSTOP}ms：鞋底壓扁（寬 ${hs[0] ? sq(hs[0])[0] : "?"}、高 ${hs[0] ? sq(hs[0])[1] : "?"}）定在原地`);
  const stuck = sk.filter((k) => tAt(k) >= E.SLIPPER_HITSTOP && tAt(k) <= t1);
  ok(stuck.every((k) => Math.hypot(center(k).x - C.x, center(k).y - C.y) < 0.5) && sk.filter((k) => tAt(k) >= E.SLIPPER_HITSTOP + 150).every((k) => sq(k).every((v) => Math.abs(v - 1) < 1e-9)),
    `S2 ${name}：黏住 ${stick}ms 不動、壓扁彈回原狀`);
  const sl = sk.filter((k) => tAt(k) >= t1), ys = sl.map((k) => center(k).y), dy = ys.slice(1).map((v, i) => v - ys[i]);
  const endC = sk.length ? center(sk.at(-1)!) : { x: NaN, y: NaN }, side = Math.sign(tilt);
  ok(dy.length > 1 && dy.every((d) => d > 0) && dy.at(-1)! > dy[0] * 5 && endC.y - Math.hypot(sw, sh) / 2 >= innerHeight, `S2 ${name}：往下滑、越滑越快，最後整隻掉出畫面下緣（中心 y ${Math.round(endC.y)}）`);
  ok(sk.length > 0 && Math.abs(rot(sk.at(-1) ?? {}) - (tilt + side * 8)) < 0.01 && Math.sign(endC.x - C.x) === side, `S2 ${name}：滑下時往歪的那邊多歪 8 度、往旁邊飄`);
  // 鞋印 1 個：原位
  const prs = shown.filter((s) => s.k === "slipperPrint");
  // 這一則已收尾（鞋底的子層已拿掉），鞋印還留在最底層：特效層第一個子層（之後的特效子層都疊在它上面）
  const under = mainLayer.children[0];
  ok(prs.length === 1 && pr.t - hit < 30 && pr.frames.length === 1 && !!under && under.children.some((x) => (x.dataset as Record<string, string>).k === "slipperPrint"),
    `S2 ${name}：整段只有 1 個鞋印，在拍到那一刻放在最底層（特效層第一個子層，鞋底在它上面），這一則收尾後還留著`);
  // 鞋印大小（老闆 12-08：盡量跟拖鞋一樣大、不超出去）：用圖上看得到的部分比（PIL 量的透明度 > 8 範圍，這裡自己寫一份，不拿引擎的常數）
  const pw = parseFloat(pr.w!), ph = parseFloat(pr.h!);
  const soleVis = { w: sw * 615 / 690, h: sh * 1278 / 1280 }, prVis = { w: pw * 399 / 683, h: ph * 927 / 1024 };
  const rw = prVis.w / soleVis.w, rh = prVis.h / soleVis.h;
  ok(rw >= 0.9 && rw <= 1 && rh >= 0.9 && rh <= 1, `S2 ${name}：鞋印看得到的部分 ${prVis.w.toFixed(0)}×${prVis.h.toFixed(0)}px＝鞋底 ${soleVis.w.toFixed(0)}×${soleVis.h.toFixed(0)}px 的 ${(rw * 100).toFixed(0)}%×${(rh * 100).toFixed(0)}%（90～100%）`);
  // 看得到部分的中心＝圖中心＋照角度轉過去的偏移（圖裡往左 8、往下 5.5 px／683×1024）
  const rad = tilt * Math.PI / 180, ox = (333.5 - 341.5) / 683 * pw, oy = (517.5 - 512) / 1024 * ph;
  const vc = (k: Keyframe) => { const q = xy(k); return { x: q.x + pw / 2 + ox * Math.cos(rad) - oy * Math.sin(rad), y: q.y + ph / 2 + ox * Math.sin(rad) + oy * Math.cos(rad) }; };
  ok(pf.every((k) => { const q = vc(k); return Math.abs(q.x - C.x) < 0.5 && Math.abs(q.y - C.y) < 0.5; }) && Number(pf[0].opacity) === E.PRINT_OP && E.PRINT_OP >= 0.8 && E.PRINT_OP <= 0.9,
    `S2 ${name}：鞋印看得到部分的中心一直在拍下的原位（和鞋底中心對齊）、不跟著滑、濃度 ${pf[0].opacity}（改前 0.6）`);
  const pdur = Number(pr.opts[0].duration), fadeFrom = Number(pf[1]?.offset) * pdur;
  ok(Math.abs(fadeFrom - (total + 1500)) < 1 && Math.abs(pdur - fadeFrom - 800) < 1 && pdur - t1 >= 3000 && lastOp(pr) === 0 && pr.opts[0].easing === "linear",
    `S2 ${name}：鞋底滑完（${total}ms）後鞋印全濃度再留 ${Math.round(fadeFrom - total)}ms、${Math.round(pdur - fadeFrom)}ms 淡完；從鞋底開始滑到淡完共 ${pdur - t1}ms（≥3 秒）`);
  const fl = shown.find((s) => s.k === "edgeFlash");
  ok(!!fl && Math.abs(fl.t - hit) < 30 && Number(fl.opts[0]?.duration) === E.EDGE_FLASH_MS && !!fl.frames[0]?.some((k) => Number(k.opacity) === 1) && lastOp(fl) === 0, `S2 ${name}：螢幕四邊閃一下（${E.EDGE_FLASH_MS}ms）`);
}
seatRects = null;
// ---------- S6 鞋印角度隨機 ----------
{
  const distinct = (xs: number[]) => xs.filter((v, i) => xs.slice(0, i).every((u) => Math.abs(u - v) >= 5)).length; // 差 5 度以上才算不同
  ok(distinct(tilts) >= 3 && tilts.some((t) => t < -4) && tilts.some((t) => t > 4), `S6 連播 5 次：鞋印角度 ${tilts.map((t) => t.toFixed(0)).join("、")}，${distinct(tilts)} 種明顯不同、左右都有`);
  const seq = Array.from({ length: 2000 }, () => E.nextPrintTilt());
  let bad = 0;
  for (let i = 0; i + 5 <= seq.length; i++) { const w = seq.slice(i, i + 5); if (distinct(w) < 3 || !w.some((t) => t < 0) || !w.some((t) => t > 0)) bad++; }
  ok(bad === 0 && seq.every((t) => Math.abs(t) >= 5 && Math.abs(t) <= 35), `S6 抽 2000 次：每連續 5 次都有 3 種以上、左右都有（不合格 ${bad} 窗），角度都在 5～35 度`);
  const left = seq.filter((t) => t < 0).length / seq.length;
  ok(left > 0.4 && left < 0.6, `S6 左右各半（往左 ${(left * 100).toFixed(0)}%）`);
}

// ---------- S3 中途取消 ----------
for (const [to, at, name] of [[2, 250, "飛行中"], [2, 900, "星星繞圈中"], [0, 120, "鞋底拍下來途中"], [0, 800, "鞋印停留中"], [0, 3600, "這一則播完、鞋印還留著"]] as const) {
  played = []; shown = []; plateEl.added.length = 0; stage.added.length = 0;
  E.enqueueFx({ kind: "slipper", from: 1, to, mySeat: 0, crack: true, muted: false });
  await sleep(at);
  const n = played.length;
  E.abortFx();
  await until(() => !E.isFxBusy(), 3000);
  await sleep(700);
  const r = E.fxLog.at(-1)!;
  ok((r.aborted || at > 3000) && r.left === 0 && liveAnims() === 0 && mainLayer.children.length === 0 && played.length === n && played.every((p) => p.stoppedAt !== null || p.when * 1000 + T0 <= performance.now()) && plateEl.now.size === 0 && stage.now.size === 0,
    `S3 ${name}取消：圖和動畫都清掉、之後不再響、名牌和畫面的震動拿掉（殘留 ${r.left}、動畫 ${liveAnims()}）`);
}

// ---------- S9 排隊不被鞋印拖住 ----------
{
  played = []; shown = [];
  const n0 = E.fxLog.length;
  E.enqueueFx({ kind: "slipper", from: 1, to: 0, mySeat: 0, crack: true, muted: false });
  E.enqueueFx({ kind: "egg", from: 2, to: 0, mySeat: 0, crack: true, muted: false });
  let printLive = false;
  await until(() => { if (E.fxLog.length > n0 && !printLive) printLive = (mainLayer.children[0]?.children.length ?? 0) === 1; return E.fxLog.length >= n0 + 1; }, 8000);
  await sleep(150); // 雞蛋已經開始播
  const printDuringEgg = (mainLayer.children[0]?.children.length ?? 0) === 1 && mainLayer.children.length >= 2;
  await until(() => !E.isFxBusy(), 8000);
  const [sl, eg] = E.fxLog.slice(n0);
  const gap = eg && sl ? eg.at - sl.at : NaN, OLD = 420 + 100 + 800 + 1300 + 200; // 改前：拍到前 420＋停頓 100＋黏 800＋滑 1300＋200
  ok(!!sl && !!eg && sl.kind === "slipper" && eg.kind === "egg" && clean(sl) && clean(eg) && Math.abs(gap - OLD) < 80,
    `S9 被拖鞋打完馬上連丟雞蛋：雞蛋在拖鞋開始後 ${Math.round(gap)}ms 開播（改前 ${OLD}ms，差 ${Math.round(gap - OLD)}ms），兩則都乾淨收尾`);
  ok(printLive && printDuringEgg, "S9 雞蛋開播時，上一個鞋印還在最底層（可以同時在畫面上）");
  await sleep(2600);
  ok(mainLayer.children.length === 0 && liveAnims() === 0, "S9 鞋印淡完後自己拿掉（最底層也拿掉，特效層回到空的）、沒有留下動畫");
}

// ---------- S8 短震 ----------
{
  const buzzes: unknown[] = [];
  const setNav = (vibrate: unknown) => Object.defineProperty(globalThis, "navigator", { value: { vibrate }, configurable: true });
  setNav((ms: number) => { buzzes.push(ms); return true; });
  let r = await playOne("slipper", 0, 2);
  ok(clean(r) && buzzes.length === 1 && buzzes[0] === E.BUZZ_MS, `S8 支援震動的手機：拍到那一下短震一次（${buzzes.join()}ms）`);
  E.setFxVolume(0); buzzes.length = 0;
  r = await playOne("slipper", 0, 2);
  ok(clean(r) && buzzes.length === 0, "S8 互動音效關掉（音量 0）：不震、特效照播");
  E.setFxVolume(1);
  played = []; shown = []; buzzes.length = 0;
  const n0 = E.fxLog.length;
  E.enqueueFx({ kind: "slipper", from: 2, to: 0, mySeat: 0, crack: true, muted: true });
  await until(() => !E.isFxBusy(), 8000);
  ok(clean(E.fxLog[n0]) && buzzes.length === 0, "S8 這一則靜音（muted）：不震");
  for (const [to, from] of [[2, 1], [2, 0]] as const) { buzzes.length = 0; await playOne("slipper", to, from); ok(buzzes.length === 0 && count("edgeFlash") === 0, `S8 ${from === 0 ? "我丟別人" : "旁觀"}：不震、不閃`); }
  setNav(undefined);
  r = await playOne("slipper", 0, 2);
  ok(clean(r), "S8 iPhone（沒有 vibrate）：不震、不報錯、完整播完");
  setNav(() => { throw new Error("NotAllowed"); });
  r = await playOne("slipper", 0, 2);
  ok(clean(r), "S8 vibrate 丟錯（沒按過畫面等）：照樣完整播完");
  setNav(undefined);
}

// ---------- S4 上線過渡：伺服器名稱沿用 "water" ----------
{
  const ev = (id: string, effect: string) => ({ id, effect, from: "p1", fromName: "阿明", fromSeat: 1, to: "p0", toName: "我", toSeat: 0, ts: 0 });
  const mj: string[] = [], so: string[] = [];
  const off1 = MT.subscribeFx((m) => mj.push(m.kind)), off2 = ST.subscribeSocialFx((m) => so.push(m.kind));
  MT.receiveFx(ev("w1", "water")); ST.receiveSocialFx(ev("w2", "water"));
  ok(mj.join() === "slipper" && so.join() === "slipper", `S4 收到舊的「潑水」（water）：麻將、十三支都當成飛拖鞋播（${mj.join()}／${so.join()}）`);
  MT.receiveFx(ev("w3", "bucket")); ok(mj.length === 1, "S4 不認得的名稱照樣略過，不報錯");
  // 收到之後真的播得完
  const r = await playOne(mj[0] as FxKind, 0, 1);
  ok(clean(r) && r!.kind === "slipper", "S4 舊的潑水事件：完整播成飛拖鞋、收尾乾淨");
  // 送出：伺服器名稱用 water（後端、冷卻規則、舊版都認得）
  MT.setFxRoom("room-1"); MT.setFxTable([0, 1, 2, 3].map((s) => ({ id: `p${s}`, seat: s })), 0);
  postReply = { effect: ev("s1", "water"), cooldownMs: 5000 };
  const sent = await MT.sendFx("slipper", 2);
  ok(sent.ok && posts.at(-1)!.url === "/api/mahjong/effect" && posts.at(-1)!.body.effect === "water" && mj.at(-1) === "slipper", "S4 麻將送出飛拖鞋：伺服器名稱帶 water，自己這邊播飛拖鞋");
  ST.__testSocialFx({ now: () => 0, post: async (url, body) => { posts.push({ url, body: body as Record<string, unknown> }); return { status: 200, body: { ok: true, effect: ev("s2", "water"), cooldownMs: 5000 } }; } });
  ST.bindSocialFxTable({ effectUrl: "/api/thirteen/effect", roomId: "room-2", players: [0, 1, 2, 3].map((s) => ({ id: `p${s}`, seat: s })), mySeat: 0 });
  const s2 = await ST.sendSocialFx("slipper", 1);
  ok(s2.ok && posts.at(-1)!.url === "/api/thirteen/effect" && posts.at(-1)!.body.effect === "water", "S4 十三支送出飛拖鞋：伺服器名稱也帶 water");
  off1(); off2();
  await until(() => !E.isFxBusy(), 8000);
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
