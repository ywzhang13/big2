// 大老二觀戰者的同步時序（審伯 B10 R1，老馬 2026-12-15）：掛真的 useBig2Watch；假伺服器、假頻道（訂閱何時完成由測試決定）、假時鐘。
//   S1 先讀到版本 N，訂閱完成前伺服器變 N＋1；訂閱完成後沒有任何事件 → 馬上補抓到 N＋1（不等 25 秒保險輪詢）
//   S2 同一時序但同意已被收回：補抓拿到 403 → 清掉牌桌、照「被收回」退出
//   S3 補抓沿用請求合併：第一次讀畫面還沒回來就訂閱好 → 回來後只再抓一次
//   S4 補抓沿用 429 等待：等待時間內訂閱好不抓，時間到才抓
//   S5 斷線重連（CLOSED → SUBSCRIBED）一樣補抓
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); results.push(`${ok ? "✅" : "❌"} ${m}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };

// ── 假時鐘 ──
let now = 1_800_000_000_000, id = 0;
const timers = new Map<number, { at: number; f: () => void; every?: number }>();
Date.now = () => now;
Object.assign(globalThis, {
  setTimeout: (f: () => void, ms = 0) => { timers.set(++id, { at: now + Math.max(0, ms), f }); return id; }, clearTimeout: (i: number) => { timers.delete(i); },
  setInterval: (f: () => void, ms: number) => { timers.set(++id, { at: now + ms, f, every: ms }); return id; }, clearInterval: (i: number) => { timers.delete(i); },
});
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r)); };
async function step(ms: number): Promise<void> {
  const to = now + ms;
  await act(async () => {
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      const [k, t] = next;
      now = Math.max(now, t.at);
      if (t.every) t.at += t.every; else timers.delete(k);
      t.f();
      await flush();
    }
    now = to; await flush();
  });
}

// ── 最小假 DOM：只掛一個不畫東西的元件 ──
const noop = () => {};
const node = (): object => ({ nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", childNodes: [], addEventListener: noop, removeEventListener: noop, appendChild: noop, removeChild: noop, ownerDocument: doc });
const doc = { nodeType: 9, hidden: false, visibilityState: "visible", addEventListener: noop, removeEventListener: noop, createElement: node, documentElement: {}, body: {} };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, activeElement: null, sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }, localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, addEventListener: noop, removeEventListener: noop });

// ── 假伺服器：/api/game/spectate/view ──
type Res = { status: number; body: object };
let server: () => Res = () => ({ status: 200, body: {} });
let hold: Promise<void> | null = null; // 不是 null：讀畫面等它放行才回
let views = 0;
const viewOf = (sv: number, handNo = 1) => ({ status: 200, body: { roomId: "r", code: "1234", status: "playing", sv, target: { playerId: "p0", name: "老闆", seat: 0 }, spectatorCounts: {}, channels: { public: "big2-1234", spectator: "s" },
  currentTurn: 0, lastPlay: null, passCount: 0, roundStarter: 0, scores: {}, baseScore: 10, totalHands: 4, handNo, readyPlayers: [], players: [], targetHand: ["3C"] } });
Object.assign(globalThis, { fetch: async (u: string) => {
  if (!String(u).startsWith("/api/game/spectate/view")) return new Response("{}", { status: 404 });
  views++;
  const r = server();
  if (hold) await hold;
  return new Response(JSON.stringify(r.body), { status: r.status });
} });

// ── 假登入、假頻道：訂閱完成的時間由測試決定 ──
const { getSupabase } = await import("../lib/supabase");
Object.assign(getSupabase().auth, { getSession: async () => ({ data: { session: { access_token: "t" } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) });
class Ch { cb: ((s: string) => void) | null = null; subs: ((m: object) => void)[] = []; on(_: string, __: object, g: (m: object) => void) { this.subs.push(g); return this; } subscribe(f?: (s: string) => void) { this.cb = f ?? null; return this; }
  status(s: string) { return act(async () => { this.cb?.(s); await flush(); }); }
  emit(event: string, payload: object) { return act(async () => { this.subs.forEach((g) => g({ event, payload })); await flush(); }); } }
let chans: Ch[] = [];
const { getRealtimeClient } = await import("../lib/realtime/client");
Object.assign(getRealtimeClient(), { joinRoom: async () => [], leaveRoom: noop, channel: () => { const c = new Ch(); chans.push(c); return c; }, removeChannel: (c: Ch) => { chans = chans.filter((x) => x !== c); } });
const { useBig2Watch } = await import("../components/big2/useBig2Watch");

type W = ReturnType<typeof useBig2Watch>;
let got: W = { view: null, closed: null, over: null };
const exits: string[] = [];
const target = { roomId: "r", code: "1234", playerId: "p0", seat: 0, name: "老闆" };
function Host() { const w = useBig2Watch(target, (why) => exits.push(why)); useEffect(() => { got = w; }); return null; }
let root: ReturnType<typeof createRoot> | null = null;
async function mount(): Promise<Ch> {
  if (root) await act(async () => { root!.unmount(); });
  chans = []; exits.length = 0; views = 0; timers.clear();
  root = createRoot(node() as unknown as Element);
  await act(async () => { root!.render(createElement(Host)); await flush(); });
  await step(0);
  return chans[0];
}

// S1
{
  server = () => viewOf(5);
  const ch = await mount();
  const before = [got.view?.sv, views, !!ch];
  server = () => viewOf(6); // 訂閱完成前有人出牌
  await ch.status("SUBSCRIBED");
  await step(300); // 遠小於保險輪詢
  eq([before, got.view?.sv, views], [[5, 1, true], 6, 2], "S1 讀到 N 後、訂閱完成前變 N＋1：訂閱完成、沒有任何事件，300ms 內就補抓到 N＋1");
  await step(5000);
  eq(views, 2, "S1 之後頻道連著、沒有事件：不會一直重抓（交回保險輪詢）");
}
// S2
{
  server = () => viewOf(5);
  const ch = await mount();
  server = () => ({ status: 403, body: { error: "not_approved" } }); // 訂閱完成前同意被收回
  await ch.status("SUBSCRIBED");
  await step(300);
  eq([got.view, exits], [null, ["revoked"]], "S2 同一時序但同意已被收回：補抓拿到 403，清掉牌桌、照「被收回」退出");
}
// S3
{
  server = () => viewOf(5);
  let open!: () => void; hold = new Promise<void>((r) => { open = r; });
  const ch = await mount();
  server = () => viewOf(6);
  await ch.status("SUBSCRIBED"); // 第一次讀畫面還沒回來
  const mid = views;
  hold = null; open();
  await step(300);
  eq([mid, views, got.view?.sv], [1, 2, 6], "S3 讀畫面途中訂閱好：不另外同時發，回來後只再抓一次（請求合併）");
}
// S4
{
  server = () => ({ status: 429, body: { retryAfterMs: 2000 } });
  const ch = await mount();
  server = () => viewOf(7);
  await ch.status("SUBSCRIBED");
  await step(1000);
  const mid = [views, got.view?.sv ?? null];
  await step(1200);
  eq([mid, views, got.view?.sv], [[1, null], 2, 7], "S4 429 等待中訂閱好：等待時間內不抓，2 秒到才抓（遵守退避）");
}
// S5
{
  server = () => viewOf(5);
  const ch = await mount();
  await ch.status("SUBSCRIBED"); await step(300);
  const a = views;
  server = () => viewOf(9);
  await ch.status("CLOSED"); await ch.status("SUBSCRIBED"); await step(300);
  eq([a, views, got.view?.sv], [2, 3, 9], "S5 斷線重連：重新訂閱好就補抓一次");
}
// S6
{
  server = () => viewOf(5);
  const ch = await mount();
  await ch.status("SUBSCRIBED"); await step(300);
  const hands = { p0: ["3C"], p1: [], p2: ["KS", "2S"], p3: ["4D"] };
  await ch.emit("play_cards", { sv: 6 });
  server = () => ({ status: 410, body: { error: "room_closed", record: { endReason: "completed", players: [], final: { totalHands: 4, handsPlayed: 4, baseScore: 10, rows: [] } } } });
  await ch.emit("game_over", { sv: 6, hands, lastPlay: { cards: ["5C"], comboType: "single", playerName: "小美" }, final: { totalHands: 4, handsPlayed: 4, baseScore: 10, rows: [] } });
  await step(300);
  eq([got.over?.sv, got.over?.handNo, got.over?.hands, !!got.over?.final, got.closed?.endReason, got.view?.sv], [6, 1, hands, true, "completed", 5], "S6 公開頻道的 game_over 交給牌桌（四家剩牌、總結算）；之後 410 照樣關房，view 留著最後一份");
  const kept = chans.includes(ch);
  await step(3500);
  eq([kept, chans.includes(ch)], [true, false], "S6 關房後公開頻道再聽 3 秒才退訂（最後一手、game_over 可能晚到）");
}
// S7–S10 game_over 是哪一局（審伯 B11 R1）：事件沒帶局號，只有頻道沒斷、從確定的那一版一路聽下來才算數
const over = (sv: number) => ({ sv, hands: { p0: ["3C"], p1: [], p2: ["4D"], p3: ["5D"] }, lastPlay: null });
{
  server = () => viewOf(20, 2);
  const ch = await mount();
  await ch.status("SUBSCRIBED"); await step(300);
  server = () => ({ status: 500, body: {} }); // 重連後快照一直讀不到，畫面停在第 2 局
  await ch.status("CLOSED"); await ch.status("SUBSCRIBED"); await step(300);
  await ch.emit("game_over", over(30)); // 斷線中第 2 局打完、第 3 局發牌，這是第 3 局的結算
  eq([got.view?.handNo, got.over?.sv, got.over?.handNo], [2, 30, null], "S7 斷線跨局、快照還停在第 2 局：收到的結算事件不標成第 2 局（分不出是哪一局）");
}
{
  server = () => viewOf(20, 2);
  const ch = await mount();
  await ch.status("SUBSCRIBED"); await step(300);
  server = () => ({ status: 500, body: {} });
  await ch.emit("game_start", { sv: 25, handNo: 3 });
  await ch.emit("game_over", over(30));
  eq([got.view?.handNo, got.over?.handNo], [2, 3], "S8 頻道沒斷、聽到第 3 局發牌：之後的結算事件標第 3 局（快照還在第 2 局也不會被當成第 2 局）");
  await ch.emit("game_over", over(22));
  eq([got.over?.sv, got.over?.handNo], [30, 3], "S9 較舊的結算事件晚到：不蓋掉已經收到的較新那份");
}
{
  server = () => viewOf(5);
  let open!: () => void; hold = new Promise<void>((r) => { open = r; });
  const ch = await mount(); // 第一次讀畫面在訂閱好之前送出
  hold = null;
  server = () => ({ status: 500, body: {} });
  await ch.status("SUBSCRIBED"); open(); await step(300);
  await ch.emit("game_over", over(6));
  eq([got.view?.sv, got.over?.handNo], [5, null], "S10 只有訂閱好之前送出的快照：不拿它確定局號");
}
{
  server = () => viewOf(5);
  const ch = await mount();
  await ch.status("SUBSCRIBED"); await step(300);
  server = () => ({ status: 410, body: { error: "room_closed", record: { endReason: "completed", players: [] } } });
  await ch.emit("play_cards", { sv: 6 }); await step(300); // 先拿到 410
  const closedFirst = got.closed?.endReason;
  await ch.emit("game_over", over(6)); // 最後事件比 410 晚到
  eq([closedFirst, got.over?.sv, got.over?.handNo], ["completed", 6, 1], "S11 最後一局的結算事件比 410 晚到：照樣標這一局");
}
await act(async () => { root!.unmount(); });

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
