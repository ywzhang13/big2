// 大老二聊天、互動特效、音效、提醒（決策 167；小宜〈大老二聊天互動特效音效規格〉2026-12-15）
//   S 音效：照牌局狀態的前後差別決定播什麼（發牌、出牌、Pass、剩一張、贏牌），重新整理、退回、重讀不亂響；靜音全不響、減半音量照比例
//   P 位置：聊天鈕右下角、三家選單，五種螢幕對到規格的表（±2）
//   R 提醒：6 秒、每 6 秒、最多 3 次；關震動不震
//   H 座位頻道：票給兩個頻道就都開、換票兩個都重開、卸載都關；只有一個（舊座位）就沒有聊天
//   W 接線：只有牌桌蓋掉聊天鈕位置、快捷句照字數分寬、沒動十三支預設
import { readFileSync } from "node:fs";
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
const mock = (code) => ({ url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true });
export async function resolve(s, c, n) {
  if (s === "@/lib/realtime/client") return mock("export const getRealtimeClient = () => globalThis.__rt;");
  if (s === "@/lib/supabase") return mock("export const getSupabase = () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } });");
  return n(s === "next/navigation" ? "next/navigation.js" : s, c);
}
export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }`));

const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const x = JSON.stringify(a), y = JSON.stringify(e); results.push(x === y ? `✅ ${m}` : `❌ ${m}\n   預期=${y}\n   實際=${x}`); };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const g = globalThis as unknown as Record<string, unknown>;
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window = globalThis;
g.HTMLIFrameElement = class {};
const mem = new Map<string, string>();
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = { getItem: () => null, setItem() {} };
g.document = { activeElement: null, hidden: false, visibilityState: "visible", addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
  documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {}, setAttribute() {}, removeAttribute() {}, classList: { add() {}, remove() {}, toggle() {} } } };
g.addEventListener = () => {}; g.removeEventListener = () => {};
const buzz: unknown[] = [];
Object.defineProperty(globalThis, "navigator", { value: { vibrate: (p: unknown) => { buzz.push(p); return true; } }, configurable: true });

const { soundCues, big2Remind, SFX, dealCues } = await import("../components/big2/sfx");
const { fitMenu } = await import("../components/big2/Big2Social");
const { fabAnchor, fitStage, fillOf, platePos } = await import("../components/gameTable/layout");
const { placeBesidePlate } = await import("../lib/social/fx/place");
const { menuPlacement } = await import("../components/gameTable/ThSocial");
const { createTurnReminder } = await import("../lib/gameTable/tableSound");
const { setVibrateOn } = await import("../components/gamePrefs/vibrate");
const { __testAudio } = await import("../components/gameTable/thAudio");
const { setPrefs } = await import("../lib/account/prefs");
type S = Parameters<typeof soundCues>[0];

// ---------- S ----------
const st = (o: Partial<S> & { counts?: number[]; hand?: number } = {}): S => ({
  status: "playing", myId: "p0", mySeat: 0, currentTurn: 0, lastPlay: null,
  ...o, players: (o.counts ?? [13, 13, 13, 13]).map((cardCount, seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, cardCount, isFinished: cardCount === 0 })),
  myHand: Array.from({ length: o.hand ?? 13 }, (_, i) => `x${i}`) });
const lp = (seat: number, card = "5H") => ({ seat, cards: [card], combo: { type: "single" }, playerName: `玩家${seat}` }) as unknown as S["lastPlay"];
const say = (a: S, b: S) => soundCues(a, b).map((c) => `${c.s}@${c.at}x${c.vol}`);
const wait = st({ status: "waiting", hand: 0, counts: [0, 0, 0, 0] }), noHand = st({ hand: 0 });
eq([say(wait, noHand), say(noHand, st()).length, say(wait, st())[5]], [[], 6, "deal@400x0.4"], "S1 開局：手牌出現才播發牌，6 聲、間隔 80ms、音量 0.4");
eq(say(st({ hand: 12 }), st({ hand: 13 })), [], "S2 出牌被退回、牌放回手上：不當成發牌");
const b12 = { currentTurn: 1, lastPlay: lp(0), counts: [12, 13, 13, 13], hand: 12 }, base = st(b12);
eq([say(st(), base), say(base, st({ ...b12, currentTurn: 2, lastPlay: lp(1, "6H"), counts: [12, 12, 13, 13] }))], [["play@0x1"], ["play@0x0.7"]], "S3 出牌：自己 1.0、別家 0.7");
eq([say(st({ ...b12, currentTurn: 0 }), st({ ...b12, currentTurn: 1 })), say(base, st({ ...b12, currentTurn: 2 })), say(st({ ...b12, currentTurn: 3 }), st({ ...b12, currentTurn: 0, lastPlay: null }))],
  [["pass@0x0.5"], ["pass@0x0.35"], ["pass@0x0.35"]], "S4 Pass：自己 0.5、別家 0.35；三家都 Pass 換自由出也算");
eq([say(st({ ...b12, counts: [2, 5, 5, 5], currentTurn: 0 }), st({ ...b12, counts: [1, 5, 5, 5], currentTurn: 1, lastPlay: lp(0, "7H") })), say(st({ ...b12, counts: [5, 3, 5, 5] }), st({ ...b12, counts: [5, 1, 5, 5], currentTurn: 2, lastPlay: lp(1, "7H") }))],
  [["play@0x1", "one@150x0.8"], ["play@0x0.7", "one@150x0.6"]], "S5 剩一張：出牌聲照播、咚晚 150ms，自己 0.8、別家 0.6");
const last = st({ counts: [1, 4, 4, 1], hand: 1, lastPlay: lp(3) });
const won = st({ status: "finished", counts: [0, 4, 4, 1], hand: 0, finishedHands: { p0: [], p1: ["3C"] } });
eq([say(last, won), say(last, st({ status: "finished", counts: [1, 4, 4, 0], hand: 1, finishedHands: { p0: ["3C"], p3: [] } })), say(won, { ...won })], [["win@0x0.8"], ["play@0x0.7"], []], "S6 自己贏只播號角、別家贏只有出牌聲、結算之後不再播");
eq([say(base, { ...base }), say(won, noHand), say(st({ ...b12, counts: [3, 3, 3, 3], hand: 3 }), st({ hand: 0, currentTurn: 2 }))], [[], [], []], "S7 重讀同一個狀態、換到下一局（牌還沒到）：不響");
eq(Object.values(SFX).filter((u) => { try { readFileSync(new URL(`../public${u}`, import.meta.url)); return false; } catch { return true; } }), [], "S8 音檔都存在");

// ---------- P ----------
const menuOf = (key: "l" | "r" | "t", vw: number, vh: number, sa: { l: number; r: number }, mw: number, mh: number) => {
  const f = fitStage(vw, vh, sa), fill = fillOf(vw, f, sa);
  const box = (k: "l" | "r" | "t") => { const p = platePos(k, fill); return { left: f.x + p.left * f.s, top: f.y + p.top * f.s, right: f.x + (p.left + 88) * f.s, bottom: f.y + (p.top + 44) * f.s }; };
  const at = placeBesidePlate(key === "t" ? { side: "right", align: "top" } : menuPlacement(key), box(key), mw, mh, vw, vh);
  const r = fitMenu(key, at, mh, { topPlateBottom: box("t").bottom, handTop: f.y + 262 * f.s, stageLeft: f.x, scale: f.s });
  return [r.left, r.top, r.left + mw, r.top + mh];
};
const near = (a: number[], e: number[]) => a.every((v, i) => Math.abs(v - e[i]) <= 2);
const N = { l: 47, r: 47 }, L = { l: 59, r: 0 }, R = { l: 0, r: 59 }, Z = { l: 0, r: 0 };
for (const [name, vw, vh, sa, size, fab, ml, mr, mt] of [
  ["844×390", 844, 390, N, 44, [753, 222, 797, 266], [148, 52, 246, 243], [604, 52, 702, 243], [514, 4, 612, 195]],
  ["852×393 瀏海左", 852, 393, L, 44, [798, 222, 842, 266], [158, 57, 256, 248], [651, 57, 749, 248], [516, 10, 614, 201]],
  ["852×393 瀏海右", 852, 393, R, 44, [749, 222, 793, 266], [103, 57, 201, 248], [602, 57, 700, 248], [516, 10, 614, 201]],
  ["667×375", 667, 375, Z, 44, [586, 198, 630, 242], [118, 45, 216, 236], [455, 45, 553, 236], [406, 37, 504, 228]],
  ["1280×720", 1280, 720, Z, 48, [1161, 424, 1209, 472], [221, 41, 289, 458], [1000, 41, 1068, 458], [780, 41, 848, 458]],
] as const) {
  const f = fitStage(vw, vh, sa), a = fabAnchor({ ...f, fill: fillOf(vw, f, sa) }), btn = [a.x - size, a.y - size, a.x, a.y];
  const [w, h] = size === 48 ? [68, 417] : [98, 191];
  const got = { fab: btn, l: menuOf("l", vw, vh, sa, w, h), r: menuOf("r", vw, vh, sa, w, h), t: menuOf("t", vw, vh, sa, w, h) };
  eq([near(got.fab, [...fab]), near(got.l, [...ml]), near(got.r, [...mr]), near(got.t, [...mt])], [true, true, true, true], `P ${name}：聊天鈕和左、右、對家選單對到規格（±2）`);
}

// ---------- R ----------
{
  let now = 0, count = 0; const q: { at: number; fn: () => void; id: number }[] = [];
  const r = createTurnReminder(() => { count++; }, { setTimeout: (fn: () => void, ms: number) => { const id = q.length + 1; q.push({ at: now + ms, fn, id }); return id; }, clearTimeout: (id: number) => { const i = q.findIndex((x) => x.id === id); if (i >= 0) q[i].at = Infinity; } } as never);
  const to = (ms: number) => { while (now < ms) { now += 1000; for (const x of [...q]) if (x.at <= now) { x.at = Infinity; x.fn(); } } };
  r.set(true); to(5000); const a = count; to(6000); const b = count; to(60000);
  eq([a, b, count], [0, 1, 3], "R1 6 秒沒出才響，每 6 秒一次、最多 3 次");
  big2Remind(); const on = buzz.length; setVibrateOn(false); big2Remind(); const off = buzz.length; setVibrateOn(true);
  eq([on, off], [1, 1], "R2 提醒震 200ms；關掉「震動」就不震");
}
{
  const started: string[] = [];
  const node = () => ({ gain: { value: 1, setTargetAtTime() {} }, connect(x: unknown) { return x; }, disconnect() {}, start() { started.push("x"); } });
  __testAudio({ makeCtx: () => ({ state: "running", currentTime: 0, destination: {}, createGain: node, createWaveShaper: node, createBufferSource: node, decodeAudioData: async () => ({}), resume: async () => {}, addEventListener() {} }) as unknown as AudioContext, fetch: async () => new ArrayBuffer(1) });
  const { playCues } = await import("../components/big2/sfx");
  const all = (["deal", "play", "pass", "one", "win", "remind"] as const).map((s) => ({ s, at: 0, vol: 1 }));
  const tick = () => new Promise((r) => setTimeout(r, 30));
  playCues(all); await tick(); const loud = started.length;
  setPrefs({ fxMuted: true }); playCues(all); await tick(); const muted = started.length - loud; setPrefs({ fxMuted: false });
  eq([loud, muted, dealCues().length], [6, 0, 6], "R3 六種聲音都播得出來；「互動音效」靜音時全部不響");
  __testAudio(null);
}

// ---------- H ----------
{
  type Ch = { topic: string; events: string[]; removed: boolean };
  const chans: Ch[] = []; let opts: { onResubscribe?: () => void; onRevoked?: () => void } = {}, topics = ["big2-1234", "big2-1234-p-abc"];
  g.__rt = {
    joinRoom: async (_r: unknown, o: typeof opts) => { opts = o; return topics; },
    channel: (topic: string) => { const c: Ch = { topic, events: [], removed: false }; chans.push(c); const ch = { c, on: (_: string, f: { event: string }) => { c.events.push(f.event); return ch; }, subscribe: () => ch }; return ch; },
    removeChannel: (ch: { c: Ch }) => { ch.c.removed = true; }, leaveRoom() {},
  };
  g.fetch = async () => new Response(JSON.stringify({ status: "playing", currentTurn: 1, lastPlay: null, passCount: 0, roundStarter: 0, scores: {}, hostId: "me", players: [], myHand: ["3C"], mySeat: 0, sv: 1 }), { status: 200 });
  const React = await import("react"), { createRoot } = await import("react-dom/client"), { useGame } = await import("../hooks/useGame");
  const box: { v?: ReturnType<typeof useGame> } = {};
  const Probe = () => { const v = useGame("1234", "me", "me"); React.useEffect(() => { box.v = v; }); return null; };
  const flush = async () => { for (let i = 0; i < 4; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const live = () => chans.filter((c) => !c.removed).map((c) => c.topic).sort();
  const open = async () => {
    const root = createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
    await React.act(async () => { root.render(React.createElement(Probe)); }); await React.act(async () => { box.v!.setRoomId("R"); }); await flush();
    return root;
  };
  const root = await open();
  eq([live(), box.v!.seatChannel, chans.find((c) => c.topic.includes("-p-"))?.events], [["big2-1234", "big2-1234-p-abc"], "big2-1234-p-abc", ["big2_spectate_request"]], "H1 票給兩個頻道：都開；牌局事件只掛公開頻道（座位頻道只掛觀戰申請，聊天互動由 ThSocial 掛）");
  await React.act(async () => { opts.onResubscribe?.(); });
  eq([live(), chans.length], [["big2-1234", "big2-1234-p-abc"], 4], "H2 換票：兩個頻道都關掉重開");
  await React.act(async () => { root.unmount(); });
  eq(live(), [], "H3 離開：兩個都關");
  topics = ["big2-1234"];
  const old = await open();
  eq([live(), box.v!.seatChannel], [["big2-1234"], ""], "H4 舊座位只有公開頻道：沒有座位頻道，頁面不顯示聊天");
  await React.act(async () => { old.unmount(); });
}

// ---------- W ----------
const page = src("app/big2/page.tsx"), css = src("components/big2/big2.css"), dock = src("components/social/socialDock.css");
eq([/\{seatChannel && account && \(\s*<Big2Social/.test(page), page.indexOf("<Big2Social") > page.indexOf('if (state.status === "waiting")') && page.indexOf("<Big2Social") > page.indexOf("if (ended) return")], [true, true], "W1 有座位頻道才有聊天；等人、總結算、房間已關沒有");
eq([/^\.chat-fab/m.test(css), /html\[data-b2-fab\] \.chat-fab \{/.test(css), src("components/big2/Big2Table.tsx").includes('removeAttribute("data-b2-fab")')], [false, true, true], "W2 聊天鈕位置只在大老二牌桌掛著時蓋掉，進結算拿掉");
eq([/\.ph button \{[^}]*flex: 1 1 auto/.test(dock), /\.ph button \{[^}]*flex: 1 1 0/.test(dock)], [true, false], "W3 快捷句照字數分寬（「等我一下」不超出框）");

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exitCode = 1;
process.exit();
