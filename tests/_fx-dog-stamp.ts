// 互動加兩款「狗叫 dog」「蓋章 stamp」的前端接線（老闆 2026-12-26；小宜〈互動-狗叫-蓋章-設計規格〉；阿妍程式地圖）。狗叫、蓋章的正式動畫另見 _fx-dog.ts、_fx-stamp.ts：
//   K1 種類、名稱、輕重組、冷卻：狗叫輕組 3.5 秒、蓋章重組 5 秒
//   K2 兩份選單（三款共用 lib/social/fx/index.ts、麻將自己 components/mahjong/MjFx.tsx）都是 8 款、順序照規格 1-1，圖示檔都在
//   K3 兩份名稱對照（共用、麻將）都認得 dog／stamp；不認得的種類（unicorn、toString 這類內建名稱）安靜略過：不通知、不丟錯
//   K4 播放：狗叫走輕組、蓋章走重組（正式動畫），不會被當成拳擊；不認得的種類 enqueueFx 回 false、不記紀錄、不排隊
//   K5 新素材載不到（狗的跑步圖 404）：互動照樣準備好，原本 6 款照常播；狗叫只亮名牌、不留東西；蓋章照常
import { readFileSync, existsSync } from "node:fs";
import type { FxKind, FxRunLog } from "../lib/social/fx/engine";
import { el, installFakeDom } from "./support/fake-dom";

const failed: string[] = []; // 假 fetch 回 404 的檔
installFakeDom({
  fetch: async (url: string) => {
    const bad = String(url).includes("dog-run.v2.webp");
    if (bad) failed.push(String(url));
    return { ok: !bad, status: bad ? 404 : 200, blob: async () => new Blob(["x"]), text: async () => JSON.stringify({ w: 700, h: 525, fr: 30, op: 121 }), arrayBuffer: async () => new ArrayBuffer(8) };
  },
});
const param = (value = 0) => ({ value, setTargetAtTime(v: number) { this.value = v; } });
const node = () => ({ connect: (x: unknown) => x });
class FakeAC {
  currentTime = 0; state = "running"; destination = node();
  resume() { return Promise.resolve(); }
  createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
  createGain() { return { ...node(), gain: param(1) }; }
  async decodeAudioData() { return {}; }
  createBufferSource() { return { buffer: null, playbackRate: param(1), connect: (g: unknown) => g, start() {}, stop() {} }; }
}
(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAC;

const E = await import("../lib/social/fx/engine");
const SI = await import("../lib/social/fx/index");
const ST = await import("../lib/social/fx/transport");
const MT = await import("../lib/mahjong/fx/transport");
const results: string[] = [];
const ok = (cond: boolean, msg: string) => results.push(`${cond ? "✅" : "❌"} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms: number) { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await sleep(20); } return true; }
const idle = () => until(() => !E.isFxBusy(), 8000);
const job = (kind: FxKind, from = 1, to = 0) => ({ kind, from, to, mySeat: 0, crack: true, muted: true });
const clean = (r: FxRunLog | undefined) => !!r && !r.dropped && !r.aborted && r.done === r.anims && r.left === 0 && r.notReady === 0;
const ORDER = ["love", "cash", "clap", "dog", "egg", "slipper", "punch", "stamp"];

// ---------- K1 ----------
ok(E.FX_KINDS.length === 8 && E.FX_LABEL.dog === "狗叫" && E.FX_LABEL.stamp === "幹", "K1 共 8 種，新的兩款叫「狗叫」「幹」（蓋章顯示「幹」，老闆 2026-12-26；代號仍是 stamp）");
ok(E.isLightFx("dog") && E.FX_COOLDOWN.dog === 3500 && !E.isLightFx("stamp") && E.FX_COOLDOWN.stamp === 5000, "K1 狗叫歸輕組（冷卻 3.5 秒）、蓋章歸重組（冷卻 5 秒）");

// ---------- K2 ----------
const mjSrc = readFileSync(new URL("../components/mahjong/MjFx.tsx", import.meta.url), "utf8");
const mjOrder = /const MENU_ORDER: FxKind\[\] = \[([^\]]*)\]/.exec(mjSrc)?.[1].match(/"(\w+)"/g)?.map((x) => x.slice(1, -1)) ?? [];
ok(JSON.stringify(SI.MENU_ORDER) === JSON.stringify(ORDER), `K2 三款共用選單 8 顆、順序：愛心、砸錢、拍手、狗叫｜丟雞蛋、飛拖鞋、拳擊、蓋章（實際 ${SI.MENU_ORDER.join("、")}）`);
ok(JSON.stringify(mjOrder) === JSON.stringify(ORDER), `K2 麻將自己那份選單一樣 8 顆、同順序（實際 ${mjOrder.join("、")}）`);
ok(SI.FX_LABEL === E.FX_LABEL && /FX_LABEL\[k\]/.test(mjSrc), "K2 三款共用選單、聊天紀錄（lib/social/fx）和麻將選單、聊天紀錄（engine）讀同一份名稱，蓋章那顆都顯示「幹」");
const mjIcons = [...mjSrc.matchAll(/(\w+): "(\/mahjong-fx\/[^"]+)"/g)].map((m) => [m[1], m[2]] as const);
ok(ORDER.every((k) => existsSync(new URL(`../public${SI.FX_ICON[k as FxKind]}`, import.meta.url))) && ORDER.every((k) => mjIcons.some(([kk, u]) => kk === k && existsSync(new URL(`../public${u}`, import.meta.url)))),
  "K2 兩份選單 8 款都有圖示、檔案都在（蓋章用小宜轉好的 icon-stamp.v2.webp、狗叫用小宜的 icon-dog.v2.webp）");

// ---------- K3 ----------
{
  const ev = (effect: string, id: string) => ({ id, effect, from: "p1", fromName: "A", fromSeat: 1, to: "p0", toName: "B", toSeat: 0, ts: 0 });
  const got: string[] = [], gotMj: string[] = [];
  const u1 = ST.subscribeSocialFx((m) => got.push(m.kind)), u2 = MT.subscribeFx((m) => gotMj.push(m.kind));
  let threw = false;
  try {
    for (const [i, e] of ["dog", "stamp", "unicorn", "toString", "constructor", "__proto__"].entries()) {
      ST.receiveSocialFx(ev(e, `s${i}`) as never);
      MT.receiveFx(ev(e, `m${i}`));
    }
  } catch { threw = true; }
  u1(); u2();
  ok(ST.API_NAME.dog === "dog" && ST.API_NAME.stamp === "stamp" && got.join() === "dog,stamp", `K3 共用對照：送出叫 dog／stamp，收到的 dog／stamp 播對的種類（實際 ${got.join()}）`);
  ok(gotMj.join() === "dog,stamp", `K3 麻將對照也認得 dog／stamp（漏改麻將那份，麻將桌就收不到；實際 ${gotMj.join()}）`);
  ok(!threw && got.length === 2 && gotMj.length === 2, "K3 不認得的種類（unicorn、toString、constructor、__proto__）：兩份都安靜略過，不通知、不丟錯");
}

// ---------- K4、K5 ----------
ok(await E.preloadFx() && E.isFxReady(), "K5 狗的跑步圖 404：互動照樣準備好（新素材是選配，不連累原本 6 款）");
ok(failed.some((u) => u.includes("dog-run.v2.webp")), "K5 （確認假 fetch 真的讓狗的跑步圖載失敗）");
const layer = el();
E.setFxLayer(layer as unknown as HTMLElement);
{
  const n0 = E.fxLog.length;
  for (const k of ["love", "cash", "clap", "egg", "slipper", "punch"] as FxKind[]) { E.enqueueFx(job(k)); await idle(); }
  const logs = E.fxLog.slice(n0);
  ok(logs.length === 6 && logs.every(clean), `K5 原本 6 款照常完整播完（${logs.map((r) => `${r.kind}${clean(r) ? "✓" : "✗"}`).join(" ")}）`);
}
{
  const n0 = E.fxLog.length;
  let seenKinds: string[] = [];
  type N = { children: N[]; dataset?: { k?: string } };
  const walk = (n: N): string[] => n.children.flatMap((c) => [c.dataset?.k ?? "", ...walk(c)]);
  const watch = setInterval(() => { seenKinds = [...new Set([...seenKinds, ...walk(layer as unknown as N)])]; }, 10);
  ok(E.enqueueFx(job("stamp")), "K4 蓋章：收下");
  await idle();
  const st = E.fxLog.slice(n0)[0];
  ok(st?.kind === "stamp" && st.lane === "heavy" && st.view === "victim" && clean(st) && st.imgs === 2 && st.ms >= 2300 && st.ms < 4000,
    `K4 蓋章走重組、播自己的動畫（底面＋印痕 2 張圖，${st?.ms}ms 收完、沒留東西；拳擊會用好幾張圖＋裂痕）`);
  ok(seenKinds.includes("stampBottom") && seenKinds.includes("stampPrint") && !seenKinds.some((k) => /glove|crack/.test(k)), `K4 蓋章畫面上是印章底面和印痕、沒有拳套和裂痕（看到 ${seenKinds.filter(Boolean).join("、") || "無"}）`);
  const n1 = E.fxLog.length;
  ok(E.enqueueFx(job("dog", 2, 3)), "K4 狗叫：收下");
  await idle();
  clearInterval(watch);
  const dg = E.fxLog.slice(n1)[0];
  ok(dg?.kind === "dog" && dg.lane === "light" && dg.view === "bystander" && !dg.dropped && !dg.aborted && dg.left === 0 && dg.imgs === 0,
    `K4／K5 狗叫走輕組；狗的圖沒載到時只亮名牌、不放圖、不留東西（imgs ${dg?.imgs}、left ${dg?.left}）`);
  const n2 = E.fxLog.length;
  const r = E.enqueueFx({ ...job("punch"), kind: "unicorn" as FxKind });
  await sleep(50);
  ok(r === false && E.fxLog.length === n2 && !E.isFxBusy(), "K4 不認得的種類：enqueueFx 回 false、不記紀錄、不排隊、不會被當成拳擊播");
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
