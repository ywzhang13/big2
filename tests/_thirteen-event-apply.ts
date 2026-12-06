// 十三支「送出、下一局」收到事件直接套用（Supabase 廣播改寫第 4 批卡 M4，老馬 2026-12-06）：真的把 useThirteenRoom 掛起來跑
// （React 19＋假 Realtime 頻道、假 fetch；重抓合併用真的 120ms 計時器）。伺服器的 th_submitted、th_next_ready 帶 { seat, sv }
//   E1 連號的 th_submitted：那家 submitted 改成 true，不打 state
//   E2 跳號：打 state
//   E3 舊號（不是下一號、完整狀態也沒涵蓋）：打 state
//   E4 沒帶 sv：打 state
//   E5 th_next_ready 連號：對的 playerId 加進 nextReady，不打 state
//   E6 完整狀態已涵蓋的事件（自己送出後重抓的先回來）：不抓、不重複套用
//   E7 th_spectators：人數直接套用，不打 state
//   E8 一局 10 個公開事件（開局 1、送出 4、亮牌 1、下一局 4）全部連號，加上自己送出、自己按下一局：這一家 state 最多打 3 次
import { register } from "node:module";
// "@/lib/realtime/client"（方案 B 卡 M2 起頻道走這裡）也換成假的：拿票直接成功，頻道交給同一個 globalThis.__sb
const FAKE_RT = "data:text/javascript," + encodeURIComponent(`export const getRealtimeClient = () => ({ joinRoom: async () => [], channel: (t) => globalThis.__sb.channel(t), removeChannel: (ch) => globalThis.__sb.removeChannel(ch), leaveRoom: () => {}, getChannels: () => [] });`);
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, n) { return s === "@/lib/supabase" ? { url: "data:text/javascript," + encodeURIComponent("export const getSupabase = () => globalThis.__sb;"), shortCircuit: true } : s === "@/lib/realtime/client" ? { url: ${JSON.stringify(FAKE_RT)}, shortCircuit: true } : n(s, c); }`));

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 假瀏覽器 ──
const g = globalThis as unknown as Record<string, unknown>;
g.IS_REACT_ACT_ENVIRONMENT = true;
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
g.window = globalThis;
g.HTMLIFrameElement = class {};
g.sessionStorage = store();
g.localStorage = store();
g.document = { activeElement: null, hidden: false, visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.setInterval = (() => 0) as unknown as typeof setInterval; // 保險輪詢不跑（只算事件帶出的 state）
g.clearInterval = (() => {}) as unknown as typeof clearInterval;

// ── 假 Realtime：每個頻道記下事件監聽 ──
const chans = new Map<string, Record<string, (m: { payload: unknown }) => void>>();
g.__sb = {
  channel: (name: string) => {
    const hs: Record<string, (m: { payload: unknown }) => void> = {};
    chans.set(name, hs);
    const ch = { on: (_t: string, f: { event: string }, fn: (m: { payload: unknown }) => void) => { hs[f.event] = fn; return ch; }, subscribe: (cb: (s: string) => void) => { cb("SUBSCRIBED"); return ch; } };
    return ch;
  },
  removeChannel: () => {},
  auth: { getSession: async () => ({ data: { session: null } }) },
};

// ── 假伺服器 ──
const ids = ["me", "p1", "p2", "p3"];
const srv = { sv: 10, phase: "arranging" as "arranging" | "revealed", handNo: 1, submitted: [false, false, false, false], nextReady: [] as string[] };
let stateCalls = 0;
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const viewBody = () => ({
  status: "playing", code: "1234", sv: srv.sv, phase: srv.phase, handNo: srv.handNo, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: Date.now(), arrangeDeadline: null,
  nextReady: [...srv.nextReady], players: ids.map((id, seat) => ({ id, name: id, seat, submitted: srv.submitted[seat] })), me: { seat: 0, hand: [], arrangement: null }, reveal: null,
});
let submitSv = 0;
g.fetch = (async (url: string) => {
  const path = url.split("?")[0];
  if (path === "/api/thirteen/state") { stateCalls++; return json(200, viewBody()); }
  if (path === "/api/thirteen/submit") return json(200, { ok: true, sv: submitSv, revealed: false });
  if (path === "/api/thirteen/next-game") return json(200, { ok: true, phase: srv.phase, handNo: srv.handNo, sv: srv.sv });
  return json(200, { ok: true });
}) as typeof fetch;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useThirteenRoom } = await import("../components/thirteen/useThirteenRoom");
type Api = ReturnType<typeof useThirteenRoom>;
const join = { roomId: "room-1", code: "1234", playerId: "me", seat: 0, channel: "th-p-me" };
const box: { api?: Api } = {};
function Probe() { const v = useThirteenRoom(join); React.useEffect(() => { box.api = v; }); return null; }
const root = createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
/** 等 120ms 的重抓合併跑完、回應套用 */
const settle = async () => { await React.act(async () => { await new Promise((r) => setTimeout(r, 170)); }); for (let i = 0; i < 4; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const fire = async (ev: string, payload: unknown, ch = "th-1234") => { await React.act(async () => { chans.get(ch)?.[ev]?.({ payload }); }); };
const view = () => box.api!.view as Extract<Api["view"], { status: "playing" | "finished" }>;
/** 伺服器記一次存檔：版本 +1 */
const save = () => ++srv.sv;

await React.act(async () => { root.render(React.createElement(Probe)); });
await settle();
ok(view()?.sv === 10, `前提：掛上後拿到 sv 10 的完整狀態（打了 ${stateCalls} 次）`);

// E1
{
  const n = stateCalls;
  srv.submitted[1] = true; const sv = save();
  await fire("th_submitted", { seat: 1, sv }); await settle();
  ok(view().players[1].submitted === true, "E1 連號的 th_submitted：p1 的 submitted 改成 true");
  ok(stateCalls === n, `E1 連號：沒有打 state（多打 ${stateCalls - n} 次）`);
}
// E2 跳號
{
  const n = stateCalls;
  srv.submitted[2] = true; save(); srv.submitted[3] = true; const sv = save(); // 漏了 seat 2 那一則
  await fire("th_submitted", { seat: 3, sv }); await settle();
  ok(stateCalls === n + 1, `E2 跳號（畫面 ${sv - 2}、事件 ${sv}）：打 state（${stateCalls - n} 次）`);
  ok(view().players[2].submitted && view().players[3].submitted && view().sv === sv, "E2 補抓回來：漏掉的那家也是 submitted");
}
// E3 舊號、E4 沒帶 sv
{
  srv.phase = "revealed"; srv.submitted = [false, false, false, false]; const sv0 = save();
  await fire("th_reveal", { sv: sv0 }); await settle();
  srv.nextReady.push("p1"); const sv1 = save();
  await fire("th_next_ready", { seat: 1, sv: sv1 }); await settle();
  const n = stateCalls;
  await fire("th_next_ready", { seat: 2, sv: sv1 }); await settle(); // 同一號再來一則（不是下一號，完整狀態只到 sv0）
  ok(stateCalls === n + 1, `E3 舊號（畫面已到 ${sv1}、事件 ${sv1}，不是下一號）：打 state（${stateCalls - n} 次）`);
  const n2 = stateCalls;
  await fire("th_next_ready", { seat: 2 }); await settle();
  ok(stateCalls === n2 + 1, `E4 沒帶 sv：打 state（${stateCalls - n2} 次）`);
  const n3 = stateCalls;
  await fire("th_submitted", { seat: 2, sv: srv.sv + 1, extra: 1 }, "th-1234"); await settle(); // 亮牌階段收到送出：階段不對
  ok(stateCalls === n3 + 1, "E3 階段不對（亮牌時收到 th_submitted）：打 state");
  srv.sv++; // 上面那則算伺服器真的存過
}
// E5 th_next_ready
{
  const n = stateCalls;
  await settle();
  const base = view().sv;
  srv.sv = base; srv.nextReady = [...view().nextReady ?? []];
  srv.nextReady.push("p3"); const sv = save();
  await fire("th_next_ready", { seat: 3, sv }); await settle();
  ok((view().nextReady ?? []).includes("p3") && !(view().nextReady ?? []).includes("p2"), `E5 th_next_ready seat 3：nextReady 加進 p3（${JSON.stringify(view().nextReady)}）`);
  ok(stateCalls === n, `E5 連號：沒有打 state（多打 ${stateCalls - n} 次）`);
}
// E6 完整狀態已涵蓋
{
  srv.phase = "arranging"; srv.handNo++; srv.submitted = [false, false, false, false]; srv.nextReady = []; const sv0 = save();
  await fire("th_hand_start", { sv: sv0 }); await settle();
  srv.submitted[0] = true; submitSv = save();
  await React.act(async () => { await box.api!.submit({ front: [], middle: [], back: [] } as never); });
  await settle(); // 自己送出後重抓：拿到 submitSv 的完整狀態
  const n = stateCalls;
  await fire("th_submitted", { seat: 0, sv: submitSv }); await settle(); // 自己那則事件比重抓晚到
  ok(stateCalls === n && view().sv === submitSv, `E6 自己送出：重抓先回來，晚到的 th_submitted（sv ${submitSv}）不抓、不重複套用`);
}
// E7 th_spectators
{
  const n = stateCalls;
  await fire("th_spectators", { counts: { p1: 2 } }); await settle();
  ok(stateCalls === n && box.api!.spectatorCounts.p1 === 2, `E7 th_spectators：人數直接套用（p1＝${box.api!.spectatorCounts.p1}），不打 state（多打 ${stateCalls - n} 次）`);
}
// E8 一局 10 個事件
{
  srv.phase = "revealed"; srv.submitted = [true, true, true, true]; const r0 = save();
  await fire("th_reveal", { sv: r0 }); await settle();
  for (const seat of [1, 2, 3]) { srv.nextReady.push(ids[seat]); const sv = save(); await fire("th_next_ready", { seat, sv }); await settle(); }
  const n = stateCalls;
  // ── 這一局：開局（公開 th_hand_start＋座位頻道發牌，同一號）
  srv.phase = "arranging"; srv.handNo++; srv.submitted = [false, false, false, false]; srv.nextReady = []; const h = save();
  await fire("th_next_ready", { seat: 0, sv: h }); // 第四家按下一局那一次存檔：同一號帶出開局
  await fire("th_hand_start", { sv: h }); await fire("th_deal_hand", { sv: h }, "th-p-me"); await settle();
  // 送出 4 家：別人 3 家直接套用；自己送出重抓一次；最後一家和亮牌同一號
  for (const seat of [1, 2]) { srv.submitted[seat] = true; const sv = save(); await fire("th_submitted", { seat, sv }); await settle(); }
  srv.submitted[0] = true; submitSv = save();
  await React.act(async () => { await box.api!.submit({ front: [], middle: [], back: [] } as never); });
  await fire("th_submitted", { seat: 0, sv: submitSv }); await settle();
  srv.submitted[3] = true; srv.phase = "revealed"; const rv = save();
  await fire("th_submitted", { seat: 3, sv: rv }); await fire("th_reveal", { sv: rv }); await settle();
  // 下一局 4 家：自己按下一局（成功不重抓）、別人直接套用
  for (const seat of [1, 0, 2]) {
    srv.nextReady.push(ids[seat]); const sv = save();
    if (seat === 0) await React.act(async () => { await box.api!.next(); });
    await fire("th_next_ready", { seat, sv }); await settle();
  }
  const total = stateCalls - n;
  ok(total <= 3, `E8 一局（開局、送出 4、亮牌、下一局 3 家都連號＋自己送出、按下一局）：這一家 state 打 ${total} 次（≤3；開局、自己送出、亮牌）`);
  ok(JSON.stringify(view().nextReady) === JSON.stringify(["p1", "me", "p2"]) && view().phase === "revealed", `E8 畫面和伺服器一致：nextReady ${JSON.stringify(view().nextReady)}`);
}

await React.act(async () => { root.unmount(); });
for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
