// 十三支改用私人頻道＋通行票（Supabase 方案 B 卡 M2，老馬 2026-12-07）：真的把 useThirteenRoom、useThirteenWatch 掛起來跑
// （React 19＋假的 lib/realtime/client、假 fetch、手動推進的保險輪詢）。M1 的換票、計時在 tests/_realtime-client.ts
// 玩家（useThirteenRoom）
//   P1 joinRoom 帶 { game:"thirteen", roomId, playerId }；拿到票才開 th-<房號> 和座位頻道，收得到事件
//   P2 換新票（onResubscribe）：兩個舊頻道退掉、重開，事件照收
//   P3 換票被拒、狀態回 200 → 照「被踢」（kickEvent.self）；P4 狀態回 403（已不在房裡）→ 也照「被踢」
//   P5 換票被拒、狀態回 410 → 照原本的關房畫面（closed），不當成被踢
//   P6 第一次問到舊版本、500、網路斷：先不決定；下一輪保險輪詢再問到才決定
//   P7 拿票失敗：不開頻道、不當成被踢；卸載：頻道退掉、停止換票
// 觀戰者（useThirteenWatch）
//   W1 joinRoom 帶 { game:"thirteen", roomId, as:"spectator", target }；拿到票開 th-<房號>，觀戰畫面回來後開自己的觀戰頻道
//   W2 換新票：公開頻道、觀戰頻道都重開
//   W3 換票被拒：頻道都退掉、讀一次觀戰畫面；回 403 → 照原本「被收回」離開（onExit("revoked")）；回 200 → 只退頻道、畫面留著靠輪詢
//   W4 整場結束（410 附紀錄）：不再換票，但觀戰頻道留著聽到比牌播完（同現在）
//   W5 卸載：頻道退掉、停止換票
//   W6 最後一局（真的 M1 客戶端、假時鐘）：票剩 36 秒就先換，關房時票夠撐到比牌播完、不再換票，觀戰頻道留著（審伯 R1）
//   W7 之前換票失敗、票剩 20 秒：補換失敗先不動，下一次讀到畫面再換
//   W8 不是最後一局：不提早換票
import { register } from "node:module";
const FAKE_RT = "data:text/javascript," + encodeURIComponent("export const getRealtimeClient = () => globalThis.__rt;");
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
const intervals = new Map<number, () => void>();
let nextTimer = 1;
g.setInterval = ((fn: () => void) => { const id = nextTimer++; intervals.set(id, fn); return id; }) as unknown as typeof setInterval;
g.clearInterval = ((id: number) => void intervals.delete(id)) as unknown as typeof clearInterval;
g.__sb = { auth: { getSession: async () => ({ data: { session: null } }) } };

// ── 假 lib/realtime/client ──
type Handler = (m: { payload: unknown }) => void;
type FakeCh = { topic: string; hs: Record<string, Handler>; removed: boolean };
type JoinOpts = { onRevoked?: () => void; onResubscribe?: () => void };
const rt = { joins: [] as unknown[], opts: null as JoinOpts | null, chans: [] as FakeCh[], left: 0, fail: false };
const live = () => rt.chans.filter((c) => !c.removed).map((c) => c.topic).sort();
const liveCh = (topic: string) => rt.chans.filter((c) => !c.removed && c.topic === topic).at(-1);
g.__rt = {
  joinRoom: async (req: unknown, opts: JoinOpts) => {
    rt.joins.push(req); rt.opts = opts;
    if (rt.fail) throw Object.assign(new Error("realtime ticket 403 forbidden"), { status: 403 });
    return [];
  },
  channel: (topic: string) => {
    const c: FakeCh = { topic, hs: {}, removed: false };
    rt.chans.push(c);
    const ch = { on: (_t: string, f: { event: string }, fn: Handler) => { c.hs[f.event] = fn; return ch; }, subscribe: (cb?: (s: string) => void) => { cb?.("SUBSCRIBED"); return ch; }, __c: c };
    return ch;
  },
  removeChannel: (ch: { __c: FakeCh }) => { ch.__c.removed = true; },
  leaveRoom: () => { rt.left++; },
  getChannels: () => [],
};
const fakeRt = g.__rt;
const resetRt = () => { g.__rt = fakeRt; srv.watchHand = 1; };
const resetFake = () => { rt.joins = []; rt.opts = null; rt.chans = []; rt.left = 0; rt.fail = false; };

// ── 假伺服器 ──
type Mode = "ok" | "stale" | "403" | "404" | "410" | "500" | "net";
const srv = { mode: "ok" as Mode, sv: 10, viewMode: "ok" as Mode | "ended", watchHand: 1 };
let stateCalls = 0, viewCalls = 0;
const ids = ["me", "p1", "p2", "p3"];
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const stateBody = () => ({
  status: "playing", code: "1234", sv: srv.mode === "stale" ? srv.sv - 1 : srv.sv, phase: "arranging", handNo: 1, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: Date.now(), arrangeDeadline: null,
  nextReady: [], players: ids.map((id, seat) => ({ id, name: id, seat, submitted: false })), me: { seat: 0, hand: [], arrangement: null }, reveal: null,
});
const viewBody = () => ({ roomId: "room-1", code: "1234", status: "playing", sv: ++srv.sv, phase: "arranging", handNo: srv.watchHand, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: Date.now(), arrangeDeadline: null,
  players: [], me: null, reveal: null, target: { playerId: "p1", name: "p1", seat: 1 }, spectatorCounts: {}, channels: { public: "th-1234", spectator: "th-spx-1" }, targetHand: null });
const answer = (mode: Mode | "ended", body: () => unknown) => {
  if (mode === "net") throw new TypeError("fetch failed");
  if (mode === "500") return json(500, { error: "server_error" });
  if (mode === "403") return json(403, { error: "forbidden" });
  if (mode === "404") return json(404, { error: "room_not_found" });
  if (mode === "410") return json(410, { error: "room_closed", record: null });
  if (mode === "ended") return json(410, { error: "room_closed", record: { endReason: "completed", players: [], finalHand: { settleAt: Date.now() + 60_000 } } });
  return json(200, body());
};
g.fetch = (async (url: string) => {
  const path = url.split("?")[0];
  if (path === "/api/thirteen/state") { stateCalls++; return answer(srv.mode, stateBody); }
  if (path === "/api/thirteen/spectate/view") { viewCalls++; return answer(srv.viewMode, viewBody); }
  return json(200, { ok: true });
}) as typeof fetch;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useThirteenRoom } = await import("../components/thirteen/useThirteenRoom");
const { useThirteenWatch } = await import("../components/thirteen/useThirteenWatch");
const mkRoot = () => createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
const settle = async () => { await React.act(async () => { await new Promise((r) => setTimeout(r, 200)); }); for (let i = 0; i < 4; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const tick = async () => { await React.act(async () => { for (const f of [...intervals.values()]) f(); }); await settle(); };

// ── 玩家 ──
type RoomApi = ReturnType<typeof useThirteenRoom>;
const join = { roomId: "room-1", code: "1234", playerId: "me", seat: 0, channel: "th-p-me" };
const room: { api?: RoomApi } = {};
function RoomProbe() { const v = useThirteenRoom(join); React.useEffect(() => { room.api = v; }); return null; }
async function mountRoom() {
  resetRt(); resetFake(); srv.mode = "ok"; srv.sv = 10;
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(RoomProbe)); });
  await settle();
  return root;
}

// P1、P2、P3
{
  const root = await mountRoom();
  ok(JSON.stringify(rt.joins) === JSON.stringify([{ game: "thirteen", roomId: "room-1", playerId: "me" }]), `P1 joinRoom 帶 game、roomId、playerId 一次：${JSON.stringify(rt.joins)}`);
  ok(JSON.stringify(live()) === JSON.stringify(["th-1234", "th-p-me"]), `P1 拿到票開公開頻道和座位頻道：${JSON.stringify(live())}`);
  let n = stateCalls;
  await React.act(async () => { liveCh("th-1234")!.hs.th_hand_start({ payload: {} }); });
  await settle();
  ok(stateCalls === n + 1, `P1 收得到公開頻道的事件（補抓 ${stateCalls - n} 次）`);

  const old = rt.chans.filter((c) => !c.removed);
  await React.act(async () => { rt.opts?.onResubscribe?.(); });
  await settle();
  ok(old.every((c) => c.removed) && JSON.stringify(live()) === JSON.stringify(["th-1234", "th-p-me"]) && !old.includes(liveCh("th-1234")!), `P2 onResubscribe：兩個舊頻道退掉、重開：${JSON.stringify(live())}`);
  ok(Object.keys(liveCh("th-p-me")!.hs).sort().join() === Object.keys(old.find((c) => c.topic === "th-p-me")!.hs).sort().join(), "P2 新頻道掛上一樣的事件");
  n = stateCalls;
  await React.act(async () => { liveCh("th-p-me")!.hs.th_hand_start({ payload: {} }); });
  await settle();
  ok(stateCalls === n + 1, `P2 新頻道收得到事件（補抓 ${stateCalls - n} 次）`);

  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(live().length === 0 && room.api!.kickEvent?.self === true && room.api!.closed === null, `P3 換票被拒、狀態回 200：頻道退掉、照「被踢」（kickEvent.self ${room.api!.kickEvent?.self}）`);
  await React.act(async () => { root.unmount(); });
}

// P4、P5
for (const [code, want] of [["403", "kick"], ["410", "closed"], ["404", "closed"]] as const) {
  const root = await mountRoom();
  srv.mode = code;
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  const a = room.api!;
  if (want === "kick") ok(a.kickEvent?.self === true && a.closed === null, `P4 換票被拒、狀態回 403（已不在房裡）：照「被踢」`);
  else ok(a.closed !== null && a.kickEvent === null, `P5 換票被拒、狀態回 ${code}：照原本的關房畫面（${a.closed?.message}），不當成被踢`);
  await React.act(async () => { root.unmount(); });
}

// P6
for (const [first, then, want] of [["stale", "410", "closed"], ["500", "ok", "kick"], ["net", "403", "kick"]] as const) {
  const root = await mountRoom();
  srv.mode = first;
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  const what = first === "stale" ? "舊版本 sv＝9" : first === "500" ? "500" : "網路斷";
  ok(room.api!.kickEvent === null && room.api!.closed === null, `P6 換票被拒、第一次問到${what}：先不決定`);
  srv.mode = then;
  await tick();
  if (want === "closed") ok(room.api!.closed !== null && room.api!.kickEvent === null, `P6 下一輪問到 ${then}：關房畫面，沒有踢人事件`);
  else ok(room.api!.kickEvent?.self === true, `P6 下一輪問到 ${then}：照「被踢」`);
  await React.act(async () => { root.unmount(); });
}

// P7
{
  resetRt(); resetFake(); srv.mode = "ok"; rt.fail = true;
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(RoomProbe)); });
  await settle();
  ok(rt.joins.length === 1 && rt.chans.length === 0 && room.api!.kickEvent === null && room.api!.view !== null, "P7 拿票失敗：不開頻道、不當成被踢，畫面照樣靠讀狀態");
  rt.fail = false;
  const r2 = await mountRoom();
  const left = rt.left;
  await React.act(async () => { r2.unmount(); });
  ok(live().length === 0 && rt.left > left, "P7 卸載：頻道退掉、停止換票");
  await React.act(async () => { root.unmount(); });
}

// ── 觀戰者 ──
const target = { roomId: "room-1", code: "1234", playerId: "p1", seat: 1, name: "p1" };
const watch: { api?: ReturnType<typeof useThirteenWatch>; exits: string[] } = { exits: [] };
function WatchProbe() { const v = useThirteenWatch(target, (why) => watch.exits.push(why)); React.useEffect(() => { watch.api = v; }); return null; }
async function mountWatch() {
  resetRt(); resetFake(); srv.viewMode = "ok"; watch.exits = [];
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(WatchProbe)); });
  await settle();
  return root;
}

// W1、W2、W3
{
  const root = await mountWatch();
  ok(JSON.stringify(rt.joins) === JSON.stringify([{ game: "thirteen", roomId: "room-1", as: "spectator", target: "p1" }]), `W1 joinRoom 帶 game、roomId、as、target：${JSON.stringify(rt.joins)}`);
  ok(JSON.stringify(live()) === JSON.stringify(["th-1234", "th-spx-1"]), `W1 開公開頻道和自己的觀戰頻道：${JSON.stringify(live())}`);
  const n = viewCalls;
  await React.act(async () => { liveCh("th-1234")!.hs["*"]({ payload: {} }); });
  await settle();
  ok(viewCalls > n, `W1 公開頻道的事件會補抓觀戰畫面（${viewCalls - n} 次）`);

  const old = rt.chans.filter((c) => !c.removed);
  await React.act(async () => { rt.opts?.onResubscribe?.(); });
  await settle();
  ok(old.every((c) => c.removed) && JSON.stringify(live()) === JSON.stringify(["th-1234", "th-spx-1"]), `W2 onResubscribe：公開頻道、觀戰頻道都重開：${JSON.stringify(live())}`);
  ok(typeof liveCh("th-spx-1")!.hs.th_draft === "function", "W2 新的觀戰頻道掛上 th_draft");

  srv.viewMode = "403";
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(live().length === 0 && JSON.stringify(watch.exits) === '["revoked"]', `W3 換票被拒、觀戰畫面回 403：頻道退掉、照「被收回」離開（${JSON.stringify(watch.exits)}）`);
  await React.act(async () => { root.unmount(); });
}

// W3：換票被拒、但觀戰畫面還讀得到（200）：頻道照樣退掉、不離開，只靠保險輪詢
{
  const root = await mountWatch();
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await settle();
  ok(live().length === 0 && watch.exits.length === 0 && watch.api!.view !== null, `W3 換票被拒、觀戰畫面回 200：頻道都退掉、畫面留著（${JSON.stringify(live())}）`);
  await React.act(async () => { root.unmount(); });
}

// W4
{
  const root = await mountWatch();
  const left = rt.left;
  srv.viewMode = "ended";
  await tick(); // 保險輪詢讀到 410（附紀錄）
  await React.act(async () => { liveCh("th-1234")?.hs["*"]?.({ payload: {} }); });
  await settle();
  ok(watch.api!.closed !== null, "W4 前提：讀到整場結束");
  ok(rt.left > left && JSON.stringify(live()) === JSON.stringify(["th-spx-1"]), `W4 不再換票、公開頻道退掉，觀戰頻道留著聽比牌：${JSON.stringify(live())}`);
  await React.act(async () => { root.unmount(); });
  ok(live().length === 0, "W5 卸載：觀戰頻道也退掉");
}

// W5
{
  const root = await mountWatch();
  const left = rt.left;
  await React.act(async () => { root.unmount(); });
  ok(live().length === 0 && rt.left > left, "W5 卸載：頻道退掉、停止換票");
}

// W6–W8：最後一局要撐到比牌播完（審伯 M2 R1）。用真的 M1 換票客戶端（假時鐘、假票 API、假 Realtime），
// 亮牌就關房、關房後拿不到新票，所以最後一局每次讀到畫面都確認票至少剩 LAST_HAND_TICKET_MS
{
  const { createRealtimeTicketClient } = await import("../lib/realtime/client");
  const { LAST_HAND_TICKET_MS } = await import("../components/thirteen/useThirteenWatch");
  const { NEXT_HAND_MAX_MS, SETTLE_WAIT_MS } = await import("../lib/thirteen/flow");
  const longestShow = NEXT_HAND_MAX_MS - SETTLE_WAIT_MS + 5000; // 最長的比牌演出＋尾巴
  ok(LAST_HAND_TICKET_MS > longestShow + 25_000 && LAST_HAND_TICKET_MS < 180_000, `W6 前提：最後一局票至少剩 ${LAST_HAND_TICKET_MS / 1000} 秒（最長演出加尾巴 ${longestShow / 1000} 秒＋保險輪詢間隔 25 秒；票 180 秒）`);
  const fake = fakeRt as { channel: (t: string) => ReturnType<typeof import("@supabase/supabase-js")["createClient"]>["channel"] extends (...a: never[]) => infer R ? R : never; removeChannel: (c: unknown) => void };
  async function mountReal(plan: number[], hand: number) {
    resetFake(); srv.viewMode = "ok"; srv.watchHand = hand; watch.exits = [];
    const st = { clock: 5_000_000, tickets: [] as number[] };
    const timers = new Set<number>();
    let seq = 0;
    const client = createRealtimeTicketClient({
      realtime: { setAuth: () => {}, channel: (topic) => fake.channel(topic), removeChannel: (ch) => fake.removeChannel(ch) },
      fetch: async () => {
        const status = plan.shift() ?? 200;
        const exp = st.clock + 180_000;
        if (status === 200) st.tickets.push(exp);
        return new Response(JSON.stringify(status === 200 ? { token: `t${st.tickets.length}`, topics: ["th-1234", "th-spx-1"], expiresAt: exp } : { error: "server_error" }), { status });
      },
      now: () => st.clock,
      setTimeout: () => { const id = ++seq; timers.add(id); return id; }, // 不會自己跑：模擬換票計時器在背景被節流
      clearTimeout: (id) => { timers.delete(id as number); },
      onWake: () => () => {},
    });
    g.__rt = client;
    const root = mkRoot();
    await React.act(async () => { root.render(React.createElement(WatchProbe)); });
    await settle();
    return { root, st, timers, left: () => (st.tickets.at(-1) ?? 0) - st.clock };
  }
  /** 公開頻道來一個事件：觀戰畫面讀一次 */
  const poke = async () => { await React.act(async () => { liveCh("th-1234")?.hs["*"]?.({ payload: {} }); }); await settle(); };

  // W6 最後一局、票剩 36 秒（剛到 80% 換票點、計時器沒跑）：讀到畫面就先換；關房時票夠撐到比牌播完、不再換票，觀戰頻道留著
  {
    const m = await mountReal([], 8);
    const first = m.st.tickets.length;
    m.st.clock += 144_000;
    await poke();
    ok(first === 1 && m.st.tickets.length === 2 && m.left() >= LAST_HAND_TICKET_MS, `W6 最後一局票剩 36 秒：讀到畫面就換票（換了 ${m.st.tickets.length - first} 次，剩 ${m.left() / 1000} 秒）`);
    srv.viewMode = "ended";
    await poke();
    ok(watch.api!.closed !== null && m.timers.size === 0 && m.left() > longestShow, `W6 關房：不再換票（計時器 ${m.timers.size} 個），手上的票還剩 ${m.left() / 1000} 秒 > 最長演出 ${longestShow / 1000} 秒`);
    ok(JSON.stringify(live()) === JSON.stringify(["th-spx-1"]), `W6 關房後觀戰頻道留著聽比牌：${JSON.stringify(live())}`);
    await React.act(async () => { m.root.unmount(); });
  }

  // W7 之前換票失敗、票只剩 20 秒：最後一局補換又回 500 → 先不動；下一次讀到畫面再換成功
  {
    const plan: number[] = [];
    const m = await mountReal(plan, 8);
    m.st.clock += 160_000;
    const first = m.st.tickets.length;
    plan.push(500);
    await poke();
    ok(m.st.tickets.length === first && watch.exits.length === 0 && live().includes("th-spx-1"), `W7 票剩 20 秒、補換回 500：還沒換到、畫面和頻道照舊`);
    await poke();
    ok(m.st.tickets.length === first + 1 && m.left() >= LAST_HAND_TICKET_MS, `W7 下一次讀到畫面再換：成功（剩 ${m.left() / 1000} 秒）`);
    await React.act(async () => { m.root.unmount(); });
  }

  // W8 不是最後一局：票剩 36 秒也不提早換（照 M1 平常的計時）
  {
    const m = await mountReal([], 3);
    const first = m.st.tickets.length;
    m.st.clock += 144_000;
    await poke();
    ok(m.st.tickets.length === first, `W8 不是最後一局：讀到畫面不提早換票（換了 ${m.st.tickets.length - first} 次）`);
    await React.act(async () => { m.root.unmount(); });
  }
  g.__rt = fakeRt;
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
