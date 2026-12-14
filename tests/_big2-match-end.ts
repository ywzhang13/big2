// 大老二整場結束、解散投票（決策 135、136、142）：
//   V 解散投票：真的把 hooks/useGame 掛起來跑（假 Realtime、假 fetch）——廣播和讀狀態都會出現投票視窗、不同意就關掉、成立直接拿到總結算、錯誤怎麼顯示
//   E 關房：解散後晚到的開局不理；整場打完但關房通知先到，最後一手還收得到；同一次關房來好幾次不會把總結算蓋掉
//   C closedView：什麼時候看最後一局結算、什麼時候直接總結算
//   R 畫面：每局結算副標和「看整場結算」、總結算（同分並列、自己那列、中途解散副標）、一局都沒打完、舊房
//   W 接線：選單、音樂、自動換新版、桌布鋪滿；預覽頁正式環境 404
import { readFileSync } from "node:fs";
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }
export async function resolve(s, c, n) { return n(s === "next/navigation" ? "next/navigation.js" : s, c); }`));
// "@/lib/realtime/client"（方案 B 卡 M4 起 useGame 走這裡）換成假的：拿票直接回頻道名，頻道物件放在 globalThis.__sb，測試能改訂閱狀態（SUBSCRIBED／CLOSED）
const FAKE_RT = "data:text/javascript," + encodeURIComponent(`export const getRealtimeClient = () => ({ joinRoom: async () => ["big2-1234"], channel: (t) => globalThis.__sb.channel(t), removeChannel: (ch) => globalThis.__sb.removeChannel(ch), leaveRoom: () => {} });`);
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

// ── 假 Realtime、假伺服器 ──
const handlers: Record<string, (m: { payload: unknown }) => void> = {};
g.__sb = {
  channel: () => { const ch = { on: (_t: string, f: { event: string }, fn: (m: { payload: unknown }) => void) => { handlers[f.event] = fn; return ch; }, subscribe: (cb: (s: string) => void) => { cb("SUBSCRIBED"); return ch; } }; return ch; },
  removeChannel: () => {},
};
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const ids = ["me", "p1", "p2", "p3"];
const VOTE = { requesterSeat: 1, requesterName: "小美", approvedIds: [], deniedIds: [], needed: 3, approvedCount: 0, deniedCount: 0, idleSeats: [], idleAfterSec: 180 };
const FINAL = { totalHands: 4, handsPlayed: 2, baseScore: 5, rows: [
  { seat: 1, playerName: "小美", totalScore: 30, rank: 1, wins: 1, doubled: 0 }, { seat: 3, playerName: "阿國", totalScore: 30, rank: 1, wins: 1, doubled: 1 },
  { seat: 0, playerName: "小宜", totalScore: -20, rank: 3, wins: 0, doubled: 2 }, { seat: 2, playerName: "阿明", totalScore: -40, rank: 4, wins: 0, doubled: 0 }] };
const srv = { sv: 10, status: "playing", handNo: 2, leaveVote: null as unknown, final: undefined as unknown, closed: null as null | { status: number; body: unknown } };
let stateCalls = 0, sent: { path: string; body: Record<string, unknown> }[] = [], answer: { status: number; body: unknown } = { status: 200, body: { ok: true, result: "vote" } };
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status });
g.fetch = (async (url: string, init?: RequestInit) => {
  const path = url.split("?")[0];
  if (path === "/api/game/state") {
    stateCalls++;
    if (srv.closed) return json(srv.closed.status, srv.closed.body);
    return json(200, { status: srv.status, currentTurn: 1, lastPlay: null, passCount: 0, roundStarter: 0, scores: {}, hostId: "me", baseScore: 5, totalHands: 4, handNo: srv.handNo, leaveVote: srv.leaveVote, final: srv.final,
      players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 3, isFinished: false })), myHand: ["3C", "4D", "5H"], mySeat: 0, startConfirm: null, lastStartConfirm: null, sv: srv.sv });
  }
  sent.push({ path, body: JSON.parse(String(init?.body)) });
  return json(answer.status, answer.body);
}) as typeof fetch;
g.setInterval = (() => 0) as unknown as typeof setInterval;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { useGame } = await import("../hooks/useGame");
const { closedView, isLastHand, big2ClosedOfResponse } = await import("../components/big2/room");
const { default: Big2Result } = await import("../components/big2/Big2Result");
const { default: Big2Ended } = await import("../components/big2/Big2Ended");

type Api = ReturnType<typeof useGame>;
let api = null as unknown as Api;
function Probe() { const v = useGame("1234", "me", "me"); React.useEffect(() => { api = v; }); return null; }
const flush = async () => { for (let i = 0; i < 5; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function open(o: Partial<typeof srv> = {}) {
  Object.assign(srv, { sv: 10, status: "playing", handNo: 2, leaveVote: null, final: undefined, closed: null }, o);
  sent = []; answer = { status: 200, body: { ok: true, result: "vote" } };
  const root = createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
  await React.act(async () => { root.render(React.createElement(Probe)); });
  await React.act(async () => { api.setRoomId("R"); }); await flush();
  return async () => { await React.act(async () => { root.unmount(); }); };
}
const emit = async (event: string, payload: Record<string, unknown>) => { await React.act(async () => { handlers[event]({ payload }); }); await flush(); };
async function run<T>(f: () => Promise<T>): Promise<T> { let r!: T; await React.act(async () => { r = await f(); }); await flush(); return r; }
const count = () => (api.leaveVote ? `${api.leaveVote.requesterName} ${api.leaveVote.approvedCount}/${api.leaveVote.needed}` : null);

// ---------- V ----------
{
  const close = await open({ leaveVote: VOTE });
  eq(count(), "小美 0/3", "V1 重新整理回來：讀狀態就有進行中的投票");
  await close();
}
{
  const close = await open();
  const before = stateCalls;
  await emit("leave_request", { ...VOTE, result: "vote", sv: 11 });
  eq([count(), stateCalls - before], ["小美 0/3", 0], "V2 別人發起的廣播：馬上出現，連號不用重抓");
  await emit("leave_vote", { ...VOTE, approvedIds: ["p2"], approvedCount: 1, result: "vote", voterSeat: 2, approve: true, counted: true, sv: 12 });
  eq([count(), api.leaveVote?.approvedIds], ["小美 1/3", ["p2"]], "V2 有人同意：人數跟著變");
  await emit("play_cards", { seat: 1, cards: ["6D"], combo: { type: "single" }, playerName: "p1", cardCount: 2, isFinished: false, nextTurn: 2, sv: 13 });
  eq([count(), api.state.currentTurn], ["小美 1/3", 2], "V3 投票中有人出牌：牌局照走、投票還在");
  await emit("leave_vote", { ...VOTE, deniedIds: ["p3"], deniedCount: 1, result: "denied", voterSeat: 3, approve: false, counted: true, sv: 14 });
  eq([count(), api.closed, api.state.status], [null, null, "playing"], "V4 有人不同意：視窗關掉、繼續打");
  await close();
}
{
  const close = await open({ leaveVote: VOTE });
  eq([await run(() => api.voteLeave({ approve: true })), await run(() => api.voteLeave({ approve: false })), await run(() => api.voteLeave({ check: true })), await run(() => api.requestLeave())].map((r) => r.ok), [true, true, true, true], "V5 投票、重新確認、發起都送成功");
  eq(sent, [["leave-vote", { approve: true }], ["leave-vote", { approve: false }], ["leave-vote", { check: true }], ["leave-request", {}]].map(([p, x]) => ({ path: `/api/game/${p as string}`, body: { roomId: "R", playerId: "me", ...(x as object) } })), "V5 送出的內容照 API 說明");
  answer = { status: 409, body: { error: "already_requested", message: "已經有人發起解散投票" } };
  eq(await run(() => api.requestLeave()), { ok: true }, "V6 別人先發起了：不顯示錯誤（會換成投票視窗）");
  answer = { status: 409, body: { error: "busy", message: "同時有太多動作，請再試一次" } };
  eq(await run(() => api.voteLeave({ approve: true })), { ok: false, message: "同時有太多動作，請再試一次" }, "V6 沒存成：顯示伺服器說的話");
  srv.leaveVote = null; answer = { status: 409, body: { error: "no_request" } };
  eq([await run(() => api.voteLeave({ approve: true })), count()], [{ ok: true }, null], "V6 投票剛好結束：重讀狀態、視窗關掉");
  await close();
}
{
  const close = await open({ leaveVote: VOTE });
  answer = { status: 200, body: { ok: true, result: "granted", ...VOTE, final: FINAL } };
  await run(() => api.voteLeave({ approve: true }));
  eq([api.closed?.endReason, api.closed?.final], ["dissolved", FINAL], "V7 我是最後一個同意的：回應就有總結算，不用等廣播");
  await emit("room_closed", { endReason: "dissolved", recorded: true, players: [], final: FINAL });
  eq(api.closed?.final, FINAL, "V7 廣播再來一次：總結算還在");
  await close();
}

// ---------- E ----------
{
  const close = await open();
  await emit("room_closed", { endReason: "dissolved", recorded: true, players: [], final: FINAL });
  await emit("game_start", { currentTurn: 0, roundStarter: 0, players: [], handNo: 3, totalHands: 4, sv: 11 });
  eq([api.closed?.final, api.state.handNo, api.state.players.length], [FINAL, 2, 4], "E1 解散後才到的開局不理");
  await close();
}
{
  const close = await open();
  await emit("room_closed", { endReason: "dissolved", recorded: false, players: [] });
  srv.closed = { status: 404, body: { error: "找不到房間" } };
  await React.act(async () => { api.markClosed({ players: [] }); });
  eq([api.closed?.endReason, api.closed?.final], ["dissolved", null], "E2 一局都沒打完就解散：沒有總結算；後到的 404 不會蓋掉「解散」");
  await close();
}
{
  const close = await open({ handNo: 4 });
  await emit("room_closed", { endReason: "completed", recorded: true, players: [], final: { ...FINAL, handsPlayed: 4 } });
  await emit("game_over", { winner: "p1", hands: { me: ["3C"], p1: [], p2: ["4C"], p3: ["5C"] }, sv: 11 });
  eq([api.state.status, api.state.finishedHands?.p2, api.closed?.endReason], ["finished", ["4C"], "completed"], "E3 關房通知比最後一手先到：最後一局的剩牌照樣收得到");
  await close();
}
{
  const close = await open({ handNo: 4 });
  await emit("game_over", { winner: "p1", hands: { me: ["3C"], p1: [], p2: ["4C"], p3: ["5C"] }, sv: 11 });
  srv.closed = { status: 500, body: { error: "伺服器錯誤" } };
  eq([await run(() => api.loadFinal()), api.closed], [false, null], "E4 關房通知沒到、讀取失敗：還不能看總結算");
  srv.closed = { status: 410, body: { ended: true, record: { endReason: "completed", players: [], final: FINAL } } };
  eq([await run(() => api.loadFinal()), api.closed?.final], [true, FINAL], "E4 再按一次：讀到 410 裡的總結算");
  await close();
}
{
  const close = await open({ handNo: 4, status: "finished", final: FINAL });
  eq([api.closed?.endReason, api.closed?.final], ["completed", FINAL], "E5 整場打完但房間還沒關好：讀狀態帶的總結算也能用");
  await close();
}
eq([big2ClosedOfResponse({ record: { endReason: "dissolved", players: [{ seat: 0, playerName: "舊", totalScore: 5 }] } }).final, big2ClosedOfResponse(null).final], [null, null], "E6 舊房的紀錄沒有總結算");

// ---------- C ----------
const cv = (o: Partial<Parameters<typeof closedView>[0]>) => closedView({ status: "finished", stateLoaded: true, handNo: 4, totalHands: 4, seen: false, endReason: "completed", ...o });
eq([cv({}), cv({ seen: true }), cv({ endReason: "dissolved" }), cv({ endReason: undefined }), cv({ stateLoaded: false }), cv({ status: "playing" }), cv({ handNo: 3 }), cv({ totalHands: null })],
  ["last-result", "ended", "ended", "ended", "ended", "catching-up", "catching-up", "ended"], "C1 打完＝先看最後一局；按過、解散、重新整理、舊房＝直接結束；漏了最後一手＝等一下");
eq([[4, 4], [3, 4], [0, 4], [null, null]].map(([handNo, totalHands]) => isLastHand({ handNo, totalHands } as Parameters<typeof isLastHand>[0])), [true, false, false, false], "C2 最後一局");

// ---------- R ----------
const draw = (el: React.ReactElement) => renderToStaticMarkup(el);
const noop = () => {};
const st = { players: ids.map((id, seat) => ({ id, name: id, seat, cardCount: 1, isFinished: seat === 1, finishOrder: seat === 1 ? 1 : undefined })), myId: "me", mySeat: 0, scores: {}, readyPlayers: new Set(["p1"]), finishedHands: { me: ["3C"], p1: [], p2: ["4C"], p3: ["5C"] } } as unknown as Parameters<typeof Big2Result>[0]["state"];
const res = (o: object) => draw(React.createElement(Big2Result, { state: st, baseScore: 5, onNext: async () => null, onLobby: noop, ...o }));
const sub = (h: string) => /class="gr-sub">([^<]*)</.exec(h)?.[1];
const btn = (h: string) => /data-big2-next=""[^>]*>([^<]*)</.exec(h)?.[1];
eq([res({ handNo: 3 }), res({ handNo: 4, last: true }), res({})].map((h) => [sub(h), btn(h), /class="gr-chip /.test(h), /還在等/.test(h)]),
  [["第 3 局・底分 5", "下一局", true, true], ["第 4 局・底分 5", "看整場結算", false, false], ["底分 5", "下一局", true, true]], "R1 每局結算：第幾局和底分；最後一局換「看整場結算」、不用等人；舊房照舊");
const end = (o: object, rounds = true, mySeat = 0) => draw(React.createElement(Big2Ended, { closed: { endReason: "dissolved", players: [], ...o }, rounds, mySeat, onLobby: noop, onHome: noop } as Parameters<typeof Big2Ended>[0]));
const f = end({ final: FINAL });
const rows = [...f.matchAll(/<div class="gr-row([^"]*)" data-b2-fin-seat="(\d)">.*?class="gr-rank r\d">(\d)<.*?gr-fname">([^<]*)<(.*?)class="gr-delta"><b[^>]*>([^<]*)</g)].map((m) => [m[2], m[3], m[4], [...m[5].matchAll(/gr-stat">([^<]*)<b>(\d+)/g)].map((x) => x[1] + x[2]).join(), m[6], / me/.test(m[1])]);
eq(rows, [["1", "1", "小美", "贏1,被加倍0", "+30", false], ["3", "1", "阿國", "贏1,被加倍1", "+30", false], ["0", "3", "小宜", "贏0,被加倍2", "−20", true], ["2", "4", "阿明", "贏0,被加倍0", "−40", false]], "R2 總結算：同分並列第 1、贏幾局、被加倍幾局、總分、自己那列金框");
eq([sub(f), sub(end({ final: { ...FINAL, handsPlayed: 4 } }))], ["4 局・打了 2 局・底分 5", "4 局・底分 5"], "R3 副標：中途解散寫打了幾局，打完只寫共幾局");
ok(/總結算/.test(f) && />回大廳</.test(f), "R3 標題「總結算」、按鈕「回大廳」");
const none = end({});
ok(/data-room-gone/.test(none) && /房間已解散/.test(none) && !/不留紀錄|總結算/.test(none) && />回大老二大廳</.test(none) && /class="[^"]*btn-gold/.test(none), "R4 第 1 局沒打完就解散：共用的「房間已解散」，統一金鈕回大老二大廳，沒有總結算和說明小字");
ok(/data-room-gone/.test(end({ endReason: null }, false)) && /房間已經關閉/.test(end({ endReason: null }, false)), "R4 重新整理時房間不在、沒有分數可列：同一頁，寫「房間已經關閉」");
{
  const use = ["app/thirteen/page.tsx", "components/pickred/PrRoom.tsx", "components/big2/Big2Ended.tsx"].map((x) => readFileSync(x, "utf8"));
  ok(use.every((x) => /RoomGone[^"]*from "@\/components\/RoomClosed"/.test(x) && /<RoomGone title=/.test(x) && !/mjl-btn primary w-full/.test(x)), "R4 十三支、撿紅點、大老二都用同一個關房畫面，沒有各寫一份");
}
ok(/這場已結束/.test(end({ players: [{ seat: 0, playerName: "舊", totalScore: 5 }] }, false)), "R5 舊房：照舊「這場已結束」");

// ---------- W ----------
const page = readFileSync("app/big2/page.tsx", "utf8"), css = readFileSync("components/big2/big2.css", "utf8");
ok(/menuItems=\{rounds && !closed \? \[\{ label: "解散房間"/.test(page), "W1 選單「解散房間」只有有局數的房才有");
ok(/useBgm\(ended \? \(rounds \? "end" : "lobby"\) : state\.status === "waiting" \? "lobby" : !rounds && state\.status === "finished" \? "end" : last \? "final" : "game"\)/.test(page), "W2 音樂：最後一局換最後一局的、整場結束換結算的、每局結算不換；舊房照舊");
ok(/status: last && !ended \? "playing" : state\.status/.test(page), "W3 最後一局的結算還在看時不自動重新整理");
ok(/\.b2-root \{[^}]*background: var\(--b2-mat\) center \/ cover no-repeat, var\(--b2-mat-out\)/.test(css) && !/\.b2-stage \{[^}]*background/.test(css), "W4 桌布鋪滿整個螢幕，不跟著牌桌縮放");
{
  const env = process.env as Record<string, string | undefined>;
  const Page = (await import("../app/big2/preview/flow/page")).default;
  const openPage = async (flag?: string) => {
    const old = { n: env.NODE_ENV, f: env.THIRTEEN_PREVIEW };
    env.NODE_ENV = "production"; if (flag) env.THIRTEEN_PREVIEW = flag; else delete env.THIRTEEN_PREVIEW;
    try { await Page({ searchParams: Promise.resolve({}) }); return "開"; } catch (e) { return String((e as { digest?: string }).digest); }
    finally { if (old.n === undefined) delete env.NODE_ENV; else env.NODE_ENV = old.n; if (old.f === undefined) delete env.THIRTEEN_PREVIEW; else env.THIRTEEN_PREVIEW = old.f; }
  };
  const off = await openPage(), on = await openPage("1");
  ok(/404/.test(off) && on === "開", `W5 預覽頁：正式環境 404（${off}／${on}）`);
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
