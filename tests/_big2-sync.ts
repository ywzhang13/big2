// 大老二改用 SyncPolicy（Supabase 廣播改寫第 2 批卡 M2a，老馬 2026-12-06）：真的把 hooks/useGame 掛起來跑
// （React 19＋假 Realtime 頻道、假 fetch、手動推進的輪詢計時器和時鐘）。老柯 K2 起出牌、過、開局、結束事件和 GET state 都帶房間版本 sv。
//   S1 事件版本連號：不多抓；跳號（漏了一個）：馬上補抓一次完整狀態
//   S2 亂序晚到的舊事件（sv 比看過的小）：不蓋掉新狀態；已被完整狀態涵蓋就不補抓、沒涵蓋就補抓
//   S3 完整狀態比畫面舊：不套用、再抓一次
//   S4 連線正常：25 秒內不會多抓、滿 25 秒抓一次；斷線：每 5 秒抓
//   S5 沒帶 sv 的事件（入座、離開、被踢、開局確認）照舊重抓
//   S6 輪到自己但手上沒牌：照樣每 4 秒補讀（不等 25 秒）
//   S7 分頁在背景：不抓；回前景馬上抓
//   S12 觀戰（阿妍規劃 B9）：讀狀態的 spectatorCounts 套用；公開頻道 big2_spectators 換人數、座位頻道 big2_spectate_request 讓觀戰清單重抓（tick +1）；兩種都不多抓 state
//   S8 最後一手：同一 sv 的 play_cards（gameOver）和 game_over 正序、倒序、重送，四家剩牌都和伺服器 hands 一樣；下一局不殘留（審伯 M2a R1）
import { register } from "node:module";
// "@/lib/realtime/client"（方案 B 卡 M4 起 useGame 走這裡）換成假的：拿票直接回頻道名，頻道物件放在 globalThis.__sb，測試能改訂閱狀態（SUBSCRIBED／CLOSED）
const FAKE_RT = "data:text/javascript," + encodeURIComponent(`export const getRealtimeClient = () => ({ joinRoom: async () => ["big2-1234", "big2-1234-p-me"], channel: (t) => globalThis.__sb.channel(t), removeChannel: (ch) => globalThis.__sb.removeChannel(ch), leaveRoom: () => {} });`);
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, n) { return s === "@/lib/realtime/client" ? { url: ${JSON.stringify(FAKE_RT)}, shortCircuit: true } : n(s, c); }`));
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
const docListeners = new Map<string, (() => void)[]>();
const doc = {
  activeElement: null, hidden: false, visibilityState: "visible",
  addEventListener(t: string, fn: () => void) { docListeners.set(t, [...(docListeners.get(t) ?? []), fn]); },
  removeEventListener(t: string, fn: () => void) { docListeners.set(t, (docListeners.get(t) ?? []).filter((f) => f !== fn)); },
};
g.document = doc;
// 時鐘：SyncPolicy 用 Date.now 判斷多久沒抓
let clock = 1_000_000;
Date.now = () => clock;
// 輪詢計時器：記下來，測試手動推進
const intervals = new Map<number, { fn: () => void; ms: number }>();
let nextTimer = 1;
g.setInterval = ((fn: () => void, ms: number) => { const id = nextTimer++; intervals.set(id, { fn, ms }); return id; }) as unknown as typeof setInterval;
g.clearInterval = ((id: number) => void intervals.delete(id)) as unknown as typeof clearInterval;

// ── 假 Realtime ──
const handlers: Record<string, (m: { payload: unknown }) => void> = {};
let subCb: ((s: string) => void) | null = null;
g.__sb = {
  channel: () => {
    const ch = {
      on: (_t: string, f: { event: string }, fn: (m: { payload: unknown }) => void) => { handlers[f.event] = fn; return ch; },
      subscribe: (cb?: (s: string) => void) => { if (cb) { subCb = cb; cb("SUBSCRIBED"); } return ch; }, // 座位頻道訂閱時不帶 cb
    };
    return ch;
  },
  removeChannel: () => {},
};

// ── 假伺服器 ──
const ids = ["me", "p1", "p2", "p3"];
const H = ["3C", "4D", "5H", "6S", "7C", "8D", "9H", "10S", "JC", "QD", "KH", "AS", "2C"];
const srv = { counts: undefined as undefined | Record<string, number>, status: "playing", currentTurn: 1, hand: [...H], sv: 10 as number | undefined, lastPlay: null as null | Record<string, unknown>, finishedHands: undefined as undefined | Record<string, string[]>, continueStatus: 200 };
const stateModes: ("ok" | "500")[] = [];
let stateCalls = 0;
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
g.fetch = (async (url: string) => {
  const path = url.split("?")[0];
  if (path === "/api/game/state") {
    stateCalls++;
    if ((stateModes.shift() ?? "ok") === "500") return json(500, { error: "伺服器錯誤" });
    return json(200, {
      status: srv.status, currentTurn: srv.currentTurn, lastPlay: srv.lastPlay, passCount: 0, roundStarter: 0, scores: {}, hostId: "me",
      players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 13, isFinished: false })),
      myHand: [...srv.hand], mySeat: 0, startConfirm: null, lastStartConfirm: null, sv: srv.sv, finishedHands: srv.finishedHands, spectatorCounts: srv.counts,
    });
  }
  if (path === "/api/game/continue") return json(srv.continueStatus, srv.continueStatus === 200 ? { success: true, ready: 1 } : { error: "x" });
  return json(200, { success: true });
}) as typeof fetch;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useGame } = await import("./../hooks/useGame");
const { POLL_TICK_MS, SAFETY_POLL_MS, OFFLINE_POLL_MS } = await import("../lib/realtime/syncPolicy");

const box: { api?: ReturnType<typeof useGame> } = {};
function Probe() { const v = useGame("1234", "me", "me"); React.useEffect(() => { box.api = v; }); return null; }
const api = new Proxy({} as ReturnType<typeof useGame>, { get: (_t, k) => (box.api as unknown as Record<string | symbol, unknown>)[k] });
const root = createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
const flush = async () => { for (let i = 0; i < 5; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const runTimers = async (ms: number) => { await React.act(async () => { for (const t of [...intervals.values()]) if (t.ms === ms) t.fn(); }); await flush(); };
/** 時間往前走 ms，期間保險輪詢每 POLL_TICK_MS 檢查一次；回傳這段時間抓了幾次 */
const advance = async (ms: number) => {
  const before = stateCalls;
  for (let t = 0; t < ms; t += POLL_TICK_MS) { clock += POLL_TICK_MS; await runTimers(POLL_TICK_MS); }
  return stateCalls - before;
};
const emit = async (event: string, payload: Record<string, unknown>) => {
  const before = stateCalls;
  await React.act(async () => { handlers[event]({ payload }); });
  await flush();
  return stateCalls - before;
};
const play = (seat: number, cards: string[], nextTurn: number, sv?: number) =>
  emit("play_cards", { seat, cards, combo: { type: "single" }, playerName: ids[seat], cardCount: 12, isFinished: false, nextTurn, ...(sv === undefined ? {} : { sv }) });
const refresh = async () => { await React.act(async () => { api.refreshState(); }); await flush(); };

await React.act(async () => { root.render(React.createElement(Probe)); });
await React.act(async () => { api.setRoomId("R"); });
await flush();
eq([api.state.status, api.state.myHand.length, api.state.currentTurn], ["playing", 13, 1], "前提：進房讀到牌局（sv=10，輪到下家）");

// S1 連號／跳號
{
  eq(await play(1, ["4H"], 2, 11), 0, "S1 事件 sv=11 接著 10（連號）：不多抓");
  eq(api.state.currentTurn, 2, "S1 連號事件照常套用（輪到 2 號）");
  srv.sv = 13; srv.currentTurn = 0; srv.lastPlay = { seat: 3, cards: ["6D"], combo: { type: "single" }, playerName: "p3" };
  eq(await play(3, ["6D"], 0, 13), 1, "S1 收到 sv=13、漏了 sv=12（跳號）：馬上補抓一次完整狀態");
  eq(api.state.currentTurn, 0, "S1 補抓後輪到我");
}

// S2 舊事件不蓋新狀態
{
  eq(await emit("pass", { seat: 2, passCount: 1, nextTurn: 3, clearRound: false, sv: 12 }), 0, "S2 晚到的 sv=12（完整狀態 sv=13 已涵蓋）：不補抓");
  eq(api.state.currentTurn, 0, "S2 晚到的舊事件不蓋掉新狀態（還是輪到我，沒變回 3 號）");
  srv.sv = 15;
  await play(0, ["3C"], 1, 15); // 我出牌：sv 13→15 跳號會補抓（拿到 15）
  srv.sv = 17; srv.currentTurn = 2;
  await play(1, ["9S"], 2, 17); // 再跳號補抓到 17
  // 這時事件看過 17、完整狀態也是 17；送一個比 17 舊、但比完整狀態舊的事件：已涵蓋
  eq(await emit("pass", { seat: 1, passCount: 1, nextTurn: 2, clearRound: false, sv: 16 }), 0, "S2 sv=16 已被完整狀態 sv=17 涵蓋：不補抓");
}

// S3 完整狀態比畫面舊
{
  srv.sv = 18; srv.currentTurn = 3;
  await play(2, ["10D"], 3, 18);
  srv.sv = 16; // 伺服器快取落後
  const before = stateCalls;
  await refresh();
  eq([stateCalls - before >= 2, api.state.currentTurn], [true, 3], "S3 完整狀態 sv=16 比看過的 18 舊：不套用（還是輪到 3 號）、再抓一次");
  srv.sv = 18;
  await refresh();
}

// S4 保險輪詢的間隔
{
  await refresh(); // 剛抓過
  eq(await advance(SAFETY_POLL_MS - POLL_TICK_MS), 0, "S4 連線正常：25 秒內不會多抓（輪到別人也不抓）");
  eq(await advance(POLL_TICK_MS), 1, "S4 滿 25 秒沒拿過完整狀態：補抓一次");
  await React.act(async () => { subCb?.("CLOSED"); }); await flush();
  eq(await advance(OFFLINE_POLL_MS * 2), 2, "S4 即時連線斷了：每 5 秒抓一次（10 秒 2 次）");
  const before = stateCalls;
  await React.act(async () => { subCb?.("SUBSCRIBED"); }); await flush();
  eq(stateCalls - before, 1, "S4 重新訂閱上：補抓一次");
  eq(await advance(SAFETY_POLL_MS - POLL_TICK_MS), 0, "S4 恢復連線後回到 25 秒保險");
}

// S5 沒帶 sv 的事件照舊重抓
{
  srv.status = "waiting"; srv.sv = 20;
  await emit("game_over", { winner: "p1", hands: {}, sv: 19 }); // 結束（帶 sv、連號不抓）
  eq(await emit("player_joined", { playerId: "p9", name: "p9", seat: 2 }), 1, "S5 入座（沒帶 sv）：重抓");
  eq(await emit("player_left", { playerId: "p9", hostId: "me" }), 1, "S5 離開（沒帶 sv）：重抓");
  eq(await emit("player_left", { playerId: "p2", hostId: "me", kicked: true }), 1, "S5 被踢（沒帶 sv）：重抓");
  eq(await emit("ready_check", { readyIds: ["me"] }), 1, "S5 開局確認（沒帶 sv）：重抓");
  eq(await emit("ready_check_cancelled", {}), 1, "S5 開局確認取消（沒帶 sv）：重抓");
}

// S6 輪到自己但沒牌：每 4 秒補讀
{
  srv.status = "playing"; srv.currentTurn = 0; srv.sv = 21; srv.lastPlay = null;
  stateModes.push("500");
  await emit("game_start", { currentTurn: 0, roundStarter: 0, players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 13 })), sv: 21 });
  eq([api.isMyTurn, api.state.myHand.length], [true, 0], "S6 開局輪到我、拿牌請求 500：手上沒牌");
  const before = stateCalls;
  await runTimers(4000);
  eq([stateCalls - before, api.state.myHand.length], [1, 13], "S6 不等 25 秒保險：4 秒那一輪就補讀拿到 13 張");
  const b2 = stateCalls;
  await runTimers(4000);
  eq(stateCalls - b2, 0, "S6 有牌了就不再每 4 秒讀");
}

// S7 背景分頁
{
  doc.hidden = true; doc.visibilityState = "hidden";
  eq(await advance(SAFETY_POLL_MS * 2), 0, "S7 分頁在背景：50 秒都不抓");
  doc.hidden = false; doc.visibilityState = "visible";
  const before = stateCalls;
  await React.act(async () => { for (const fn of docListeners.get("visibilitychange") ?? []) fn(); }); await flush();
  eq(stateCalls - before, 1, "S7 回前景：馬上抓一次");
}

// S8 最後一手的兩個事件（同一個 sv）不論先後、重送，結算的四家剩牌都和伺服器一樣
{
  const { compareCardsDisplay } = await import("../lib/big2/card");
  const mine = [...H].sort(compareCardsDisplay);
  let sv = 30;
  const newGame = async () => {
    sv += 10; srv.status = "playing"; srv.currentTurn = 1; srv.sv = sv; srv.hand = [...H];
    await emit("game_start", { currentTurn: 1, roundStarter: 1, players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 13 })), sv });
  };
  /** winnerSeat 出最後一張；hands＝伺服器 game_over 帶的四家剩牌 */
  const lastPlay = (winnerSeat: number) => () => emit("play_cards", { seat: winnerSeat, cards: ["2S"], combo: { type: "single" }, playerName: ids[winnerSeat], cardCount: 0, isFinished: true, finishOrder: 1, nextTurn: -1, gameOver: true, winner: ids[winnerSeat], sv: sv + 1 });
  const handsFor = (winnerSeat: number) => Object.fromEntries(ids.map((id, seat) => [id, seat === winnerSeat ? [] : seat === 0 ? mine : [`${seat}H`, `${seat}D`]]));
  const over = (winnerSeat: number) => () => emit("game_over", { winner: ids[winnerSeat], hands: handsFor(winnerSeat), sv: sv + 1 });
  const fh = () => JSON.stringify(Object.fromEntries(Object.entries(api.state.finishedHands ?? {}).sort()));
  const want = (winnerSeat: number) => JSON.stringify(Object.fromEntries(Object.entries(handsFor(winnerSeat)).sort()));
  const cases: [string, number, (() => Promise<number>)[]][] = [];
  for (const w of [1, 0]) {
    const who = w === 0 ? "我是贏家" : "別人是贏家";
    cases.push([`${who}、正序（play_cards → game_over）`, w, [lastPlay(w), over(w)]]);
    cases.push([`${who}、倒序（game_over → play_cards）`, w, [over(w), lastPlay(w)]]);
    cases.push([`${who}、倒序後 play_cards 重送`, w, [over(w), lastPlay(w), lastPlay(w)]]);
    cases.push([`${who}、正序後 game_over 重送`, w, [lastPlay(w), over(w), over(w)]]);
    cases.push([`${who}、正序後 play_cards 重送`, w, [lastPlay(w), over(w), lastPlay(w)]]);
  }
  for (const [name, w, steps] of cases) {
    await newGame();
    eq([api.state.status, api.state.myHand.length, api.state.finishedHands === undefined], ["playing", 13, true], `S8 ${name}：前提，新的一局、手上 13 張、沒有上一局的剩牌`);
    let fetched = 0;
    for (const step of steps) fetched += await step();
    eq([api.state.status, api.state.winner, fh(), fetched], ["finished", ids[w], want(w), 0], `S8 ${name}：四家剩牌和伺服器一樣（含自己和贏家），不靠補抓`);
  }
  // S9 結算停留時保險輪詢重抓狀態（GET state 不帶剩牌）：四家剩牌還在，分數才不會變 0
  await newGame(); await lastPlay(1)(); await over(1)(); srv.status = "finished"; srv.sv = undefined;
  const polled = await advance(SAFETY_POLL_MS);
  eq([polled > 0, api.state.status, fh()], [true, "finished", want(1)], "S9 結算停 25 秒、保險輪詢抓過狀態：四家剩牌還在");
  // S10 結算時重新整理（畫面上沒有推播帶來的東西，只靠 GET state）：四家剩牌、贏家最後一手都在；下一局清掉
  await newGame(); srv.status = "finished"; srv.sv = sv; srv.finishedHands = handsFor(1); srv.lastPlay = { seat: 1, cards: ["2S"], combo: { type: "single" }, playerName: "p1" };
  eq([api.state.finishedHands === undefined, api.state.winnerLastPlay === undefined], [true, true], "S10 前提：還沒有剩牌和最後一手");
  await refresh();
  eq([api.state.status, fh(), api.state.winnerLastPlay], ["finished", want(1), { cards: ["2S"], comboType: "single", playerName: "p1" }], "S10 只靠 GET state：四家剩牌、贏家最後一手都在");
  // S11 按下一局：成功＝沒有訊息；憑證不對、伺服器錯誤要顯示；已經開下一局（409）不當成錯誤；每次都重讀一次狀態
  const press = async (status: number) => { srv.continueStatus = status; const b = stateCalls; let r: string | null = "?"; await React.act(async () => { r = await api.continueGame(); }); await flush(); return [r, stateCalls - b]; };
  eq([await press(200), await press(409), await press(403), await press(500)], [[null, 1], [null, 1], ["請重新整理後再操作", 1], ["送出失敗，請再按一次", 1]], "S11 按下一局的結果和訊息");
  srv.finishedHands = undefined; srv.lastPlay = null;
  srv.status = "playing"; srv.sv = 10;
  await newGame();
  eq([api.state.status, api.state.finishedHands === undefined, api.state.winner === undefined && api.state.winnerLastPlay === undefined], ["playing", true, true], "S8 下一局開始：不殘留上一局的剩牌、贏家和最後一手");
}

// S12 觀戰事件
{
  srv.counts = { me: 2, p1: 0, p2: 1, p3: 0 };
  await refresh();
  eq(api.spectatorCounts, srv.counts, "S12 讀狀態帶的觀戰人數套用");
  const t0 = api.spectateTick;
  eq(await emit("big2_spectators", { counts: { me: 3, p1: 1, p2: 1, p3: 0 }, serverNow: 1 }), 0, "S12 公開頻道 big2_spectators：不多抓 state");
  eq([api.spectatorCounts, api.spectateTick - t0], [{ me: 3, p1: 1, p2: 1, p3: 0 }, 1], "S12 big2_spectators：人數直接換、tick +1");
  eq(await emit("big2_spectate_request", { playerId: "me", requestId: "r1", name: "觀戰者", expiresAt: 2, serverNow: 1 }), 0, "S12 座位頻道 big2_spectate_request：不多抓 state");
  eq([api.spectatorCounts.me, api.spectateTick - t0], [3, 2], "S12 big2_spectate_request：tick +1、人數不動");
  srv.counts = undefined;
  await refresh();
  eq(api.spectatorCounts.me, 3, "S12 讀狀態沒帶人數（開局前、查不到）：不清掉畫面上的");
}

await React.act(async () => { root.unmount(); });
eq([...intervals.values()].length, 0, "卸載後計時器都清掉");

console.log(results.join("\n"));
process.exit(results.some((x) => x.startsWith("❌")) ? 1 : 0);
