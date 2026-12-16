// 大老二改用私人頻道＋通行票（Supabase 方案 B 卡 M4，老馬 2026-12-06）：真的把 useGame 掛起來跑
// （React 19＋假的 lib/realtime/client、假 fetch、手動推進的輪詢計時器）。M1 的換票、計時在 tests/_realtime-client.ts
//   T1 拿到 roomId、有入座憑證：joinRoom 帶 { game, roomId, playerId, seatKey } 一次；照票上的頻道名開頻道、掛上 13 個事件，收得到出牌事件
//   T2 票過期重新拿到票（onResubscribe）：舊頻道退掉、重開一個，事件照收
//   T3 換票被拒（onRevoked，房間還在）：頻道退掉、讀一次狀態、照「被踢」處理（kickEvent.self）
//   T4 換票被拒、房間已關（state 回 410、404）：顯示「這場已結束」，不當成被踢
//   T8 換票被拒、第一次問到舊版本（快取落後）：先不決定；下一輪問到 410 → 結束，沒有踢人事件（審伯 R1 的重現）
//   T9 第一次 500：先不決定；下一輪 200 → 被踢
//   T10 第一次網路斷：先不決定；下一輪 410 → 結束
//   T11 問不出結果時卸載：之後不再問、不更新畫面
//   T5 登入後入座的座位沒有入座憑證（2026-12-14 起不發了）：照樣拿票、開頻道，只是不帶 seatKey；每一支 API 都帶登入 token
//   T12 換票被拒、狀態回 403（登入帳號的座位被踢之後伺服器不給讀）：照「被踢」處理
//   T13 平常讀狀態回 403：forbidden，頁面照房號重新加入（不當成房間結束）
//   T14 大頭照、局數從狀態和 game_start 來；事件不帶大頭照時留著原本的；舊房沒有局數是 null
//   T6 拿票失敗（403）：不開頻道、不當成被踢，保險輪詢照斷線的 5 秒跑
//   T7 卸載：頻道退掉、叫 M1 停止換票
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, n) { return s === "@/lib/realtime/client" ? { url: "data:text/javascript," + encodeURIComponent("export const getRealtimeClient = () => globalThis.__rt;"), shortCircuit: true } : n(s, c); }`));
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, n) { return s === "@/lib/supabase" ? { url: "data:text/javascript," + encodeURIComponent("export const getSupabase = () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'tok-me' } } }) } });"), shortCircuit: true } : n(s, c); }`)); // 登入 token（mjFetch 每一支都帶）

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}

// ── 假瀏覽器環境 ──
const g = globalThis as unknown as Record<string, unknown>;
g.IS_REACT_ACT_ENVIRONMENT = true;
const mem = new Map<string, string>([["big2_seat_key:R", "k-me"]]);
g.window = globalThis;
g.sessionStorage = { getItem: () => null, setItem() {} };
g.HTMLIFrameElement = class {};
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
g.document = { activeElement: null, hidden: false, visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
let clock = 1_000_000;
Date.now = () => clock;
const intervals = new Map<number, { fn: () => void; ms: number }>();
let nextTimer = 1;
g.setInterval = ((fn: () => void, ms: number) => { const id = nextTimer++; intervals.set(id, { fn, ms }); return id; }) as unknown as typeof setInterval;
g.clearInterval = ((id: number) => void intervals.delete(id)) as unknown as typeof clearInterval;

// ── 假 lib/realtime/client ──
type Handler = (m: { payload: unknown }) => void;
type FakeCh = { topic: string; handlers: Record<string, Handler>; removed: boolean };
type JoinOpts = { onRevoked?: () => void; onResubscribe?: () => void };
const rt = {
  joins: [] as unknown[],
  opts: null as JoinOpts | null,
  chans: [] as FakeCh[],
  left: 0,
  joinResult: "ok" as "ok" | "403",
};
const live = () => rt.chans.filter((c) => !c.removed);
g.__rt = {
  joinRoom: async (req: unknown, opts: JoinOpts) => {
    rt.joins.push(req);
    rt.opts = opts;
    if (rt.joinResult === "403") throw Object.assign(new Error("realtime ticket 403 forbidden"), { status: 403 });
    return ["big2-1234"];
  },
  channel: (topic: string) => {
    const c: FakeCh = { topic, handlers: {}, removed: false };
    rt.chans.push(c);
    const ch = {
      on: (_t: string, f: { event: string }, fn: Handler) => { c.handlers[f.event] = fn; return ch; },
      subscribe: (cb: (s: string) => void) => { cb("SUBSCRIBED"); return ch; },
      __c: c,
    };
    return ch;
  },
  removeChannel: (ch: { __c: FakeCh }) => { ch.__c.removed = true; },
  leaveRoom: () => { rt.left++; },
};

// ── 假伺服器 ──
const ids = ["me", "p1", "p2", "p3"];
// mode：ok＝200（sv＝srv.sv）；stale＝200 但 sv 比看過的舊（快取落後）；404、410＝房間沒了；500；net＝網路斷
const srv = { status: "playing", currentTurn: 1, mode: "ok" as "ok" | "stale" | "403" | "404" | "410" | "500" | "net", sv: 10, extra: {} as Record<string, unknown> };
const auths: { path: string; token: string | undefined }[] = [];
let stateCalls = 0;
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
g.fetch = (async (url: string, init?: RequestInit) => {
  const path = url.split("?")[0];
  auths.push({ path, token: (init?.headers as Record<string, string> | undefined)?.Authorization });
  if (path === "/api/game/state") {
    stateCalls++;
    if (srv.mode === "net") throw new TypeError("fetch failed");
    if (srv.mode === "500") return json(500, { error: "伺服器錯誤" });
    if (srv.mode === "403") return json(403, { error: "你不在這個房間" });
    if (srv.mode === "404") return json(404, { error: "room_not_found" });
    if (srv.mode === "410") return json(410, { error: "room_closed", record: { endReason: "idle", players: [] } });
    return json(200, {
      status: srv.status, currentTurn: srv.currentTurn, lastPlay: null, passCount: 0, roundStarter: 0, scores: {}, hostId: "me",
      players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 13, isFinished: false, avatarUrl: id === "me" ? "https://x.test/me.png" : null })), ...srv.extra,
      myHand: ["3C", "4D"], mySeat: 0, startConfirm: null, lastStartConfirm: null, sv: srv.mode === "stale" ? srv.sv - 1 : srv.sv,
    });
  }
  return json(200, { success: true });
}) as typeof fetch;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useGame } = await import("./../hooks/useGame");
const { POLL_TICK_MS, OFFLINE_POLL_MS } = await import("../lib/realtime/syncPolicy");

const box: { api?: ReturnType<typeof useGame> } = {};
function Probe() { const v = useGame("1234", "me", "me"); React.useEffect(() => { box.api = v; }); return null; }
const api = new Proxy({} as ReturnType<typeof useGame>, { get: (_t, k) => (box.api as unknown as Record<string | symbol, unknown>)[k] });
const flush = async () => { for (let i = 0; i < 5; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const advance = async (ms: number) => {
  const before = stateCalls;
  for (let t = 0; t < ms; t += POLL_TICK_MS) {
    clock += POLL_TICK_MS;
    await React.act(async () => { for (const i of [...intervals.values()]) if (i.ms === POLL_TICK_MS) i.fn(); });
    await flush();
  }
  return stateCalls - before;
};
const emitOn = async (c: FakeCh, event: string, payload: Record<string, unknown>) => {
  await React.act(async () => { c.handlers[event]({ payload }); });
  await flush();
};
const mkRoot = () => createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
const play = (seat: number, nextTurn: number) => ({ seat, cards: ["5H"], combo: { type: "single" }, playerName: ids[seat], cardCount: 12, isFinished: false, nextTurn });
const reset = () => { rt.joins = []; rt.opts = null; rt.chans = []; rt.left = 0; rt.joinResult = "ok"; srv.mode = "ok"; srv.sv = 10; srv.currentTurn = 1; };

// T1、T2、T3
{
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  eq(rt.joins.length, 0, "T1 還沒有 roomId：不拿票");
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  eq(rt.joins, [{ game: "big2", roomId: "R", playerId: "me", seatKey: "k-me" }], "T1 joinRoom 帶 game、roomId、playerId、seatKey 一次");
  eq(live().map((c) => c.topic), ["big2-1234"], "T1 照票上的頻道名開一個頻道");
  const EVENTS = ["player_joined", "player_left", "ready_check", "player_ready", "ready_check_cancelled", "next_game_ready", "game_start", "play_cards", "pass", "game_over", "room_closed", "leave_request", "leave_vote", "big2_spectators"];
  eq(Object.keys(live()[0].handlers).sort(), [...EVENTS].sort(), `T1 頻道掛上 ${EVENTS.length} 個事件（含解散投票 2 個、觀戰人數 1 個）`);
  await emitOn(live()[0], "play_cards", play(1, 2));
  eq(api.state.currentTurn, 2, "T1 收得到出牌事件（輪到 2 號）");

  const first = live()[0];
  await React.act(async () => { rt.opts?.onResubscribe?.(); });
  await flush();
  eq([first.removed, live().length, live()[0] !== first], [true, 1, true], "T2 onResubscribe：舊頻道退掉、重開一個");
  eq(Object.keys(live()[0].handlers).sort(), Object.keys(first.handlers).sort(), `T2 新頻道掛上一樣的 ${Object.keys(first.handlers).length} 個事件`);
  await emitOn(live()[0], "play_cards", play(2, 3));
  eq(api.state.currentTurn, 3, "T2 新頻道收得到事件（輪到 3 號）");

  const before = stateCalls;
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await flush();
  eq([live().length, stateCalls - before >= 1], [0, true], "T3 onRevoked：頻道退掉、讀一次狀態");
  eq([api.kickEvent?.self, api.closed], [true, null], "T3 房間還在：照「被踢」處理（kickEvent.self，頁面回大廳）");
  await React.act(async () => { root.unmount(); });
}

// T4：換票被拒時伺服器直接回 410／404（房間已關）→「這場已結束」，不當成被踢
for (const code of ["410", "404"] as const) {
  reset();
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  srv.mode = code;
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await flush();
  eq([api.closed !== null, api.kickEvent], [true, null], `T4 換票被拒、狀態回 ${code}：顯示「這場已結束」，不當成被踢`);
  await React.act(async () => { root.unmount(); });
}

// T8–T10：換票被拒時第一次問不出結果（舊版本、500、網路斷）→ 先不決定，下一輪保險輪詢再問
for (const [first, then, want] of [["stale", "410", "closed"], ["500", "ok", "kick"], ["net", "410", "closed"]] as const) {
  reset();
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  srv.sv = 100;
  await emitOn(live()[0], "play_cards", { ...play(1, 2), sv: 100 }); // 畫面看過 sv＝100
  srv.mode = first;
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await flush();
  const tag = first === "stale" ? "T8" : first === "500" ? "T9" : "T10";
  const what = first === "stale" ? "回舊版本 sv＝99" : first === "500" ? "回 500" : "網路斷";
  eq([api.kickEvent, api.closed], [null, null], `${tag} 換票被拒、第一次問狀態${what}：先不決定（不回大廳、也不顯示結束）`);
  srv.mode = then;
  await advance(POLL_TICK_MS);
  if (want === "closed") eq([api.closed !== null, api.kickEvent], [true, null], `${tag} 下一輪問到 410：顯示「這場已結束」，沒有踢人事件`);
  else eq([api.kickEvent?.self, api.closed], [true, null], `${tag} 下一輪問到 200：照「被踢」回大廳`);
  await React.act(async () => { root.unmount(); });
}

// T11：換票被拒、還問不出結果就卸載 → 之後不再問、不更新畫面
{
  reset();
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  srv.mode = "500";
  await React.act(async () => { rt.opts?.onRevoked?.(); });
  await flush();
  await React.act(async () => { root.unmount(); });
  srv.mode = "ok";
  const n = await advance(4 * POLL_TICK_MS);
  eq([n, api.kickEvent], [0, null], `T11 問不出結果時卸載：之後不再問狀態（${n} 次）、沒有踢人事件`);
}

// T5
{
  reset();
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("NOKEY"); });
  await flush();
  eq([rt.joins, live().length], [[{ game: "big2", roomId: "NOKEY", playerId: "me" }], 1], "T5 沒有入座憑證（登入後入座）：照樣拿票、開頻道，不帶 seatKey");
  await React.act(async () => { await api.continueGame(); api.pass(); await api.kickPlayer("p1"); await api.leaveWaiting(); });
  await flush();
  const bare = auths.filter((a) => a.token !== "Bearer tok-me").map((a) => a.path);
  eq([bare, ["state", "continue", "kick", "leave"].filter((x) => !auths.some((a) => a.path === `/api/game/${x}`))], [[], []], "T5 讀狀態、下一局、踢人、退出都帶登入 token");
  await React.act(async () => { root.unmount(); });
}

// T12、T13
{
  for (const revoked of [true, false]) {
    reset();
    const root = mkRoot();
    await React.act(async () => { root.render(React.createElement(Probe)); });
    await React.act(async () => { api.setRoomId("R"); });
    await flush();
    srv.mode = "403";
    if (revoked) {
      await React.act(async () => { rt.opts?.onRevoked?.(); });
      await flush();
      eq([api.kickEvent?.self, api.closed], [true, null], "T12 換票被拒、狀態回 403：照「被踢」回大廳");
    } else {
      await React.act(async () => { api.refreshState(); });
      await flush();
      eq([api.forbidden, api.closed, api.kickEvent], [true, null, null], "T13 平常讀狀態回 403：forbidden，不當成房間結束");
    }
    await React.act(async () => { root.unmount(); });
  }
}

// T14
{
  reset();
  srv.extra = { totalHands: 8, handNo: 1 };
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  const faces = () => api.state.players.map((p) => p.avatarUrl);
  eq([api.state.handNo, api.state.totalHands, faces()], [1, 8, ["https://x.test/me.png", null, null, null]], "T14 狀態帶 8 局、第 1 局、大頭照");
  srv.mode = "500"; // 接著的補抓失敗，只看事件本身
  const start = { currentTurn: 1, roundStarter: 1, players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 13 })) };
  await emitOn(live()[0], "game_start", { ...start, sv: 11, handNo: 2, totalHands: 8 });
  eq([api.state.handNo, api.state.totalHands, faces()], [2, 8, ["https://x.test/me.png", null, null, null]], "T14 game_start：換成第 2 局，大頭照留著");
  await emitOn(live()[0], "game_start", { ...start, sv: 12 });
  eq([api.state.handNo, api.state.totalHands], [null, null], "T14 舊房的 game_start 沒有局數：是 null");
  srv.extra = {};
  await React.act(async () => { root.unmount(); });
}

// T6
{
  reset();
  rt.joinResult = "403";
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  eq([rt.joins.length, rt.chans.length, api.kickEvent], [1, 0, null], "T6 拿票 403：不開頻道、不當成被踢");
  const n = await advance(OFFLINE_POLL_MS);
  eq(n >= 1, true, `T6 保險輪詢照斷線的 ${OFFLINE_POLL_MS / 1000} 秒跑（抓了 ${n} 次）`);
  await React.act(async () => { root.unmount(); });
}

// T7
{
  reset();
  const root = mkRoot();
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); });
  await flush();
  const leftBefore = rt.left;
  await React.act(async () => { root.unmount(); });
  eq([live().length, rt.left > leftBefore, [...intervals.values()].length], [0, true, 0], "T7 卸載：頻道退掉、停止換票、計時器清掉");
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
