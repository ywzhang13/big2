// 踢人確認框從打開到送出都是同一個人（審伯〈三包審查-A6f82a05〉A-R1：名字會重複、座位會換人，用「座位＋名字」認人會踢到替補的另一個人）
// 真的把十三支等人畫面（裡面就是三款共用的 WaitingRoom）掛起來點：React 19＋最小假 DOM。大老二、麻將送出的接法在 _wuxia-room-pages KA6
//   K1 原人還在（換位子、別人進出、資料重抓）：照常踢，送出的是他的 playerId
//   K2 甲直接換成同名、同座位的乙：確認框關閉，送不出踢乙的請求
//   K3 甲→空位→同名乙：關閉後不會再冒出來
//   K4 確認框開著時進了開局確認：關閉，取消開局後不會再冒出來；開局確認中、非房主看不到「踢出」
//   K5 換成乙以後重新按「踢出」：踢的是乙
import type { ThWaitingView } from "../components/thirteen/useThirteenRoom";

const results: string[] = [];
const eq = (a: unknown, e: unknown, m: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); results.push(`${ok ? "✅" : "❌"} ${m}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };

// ── 最小假 DOM：只夠 React 建、插、拿掉節點 ──
class N {
  childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; style = { setProperty() {} }; nodeValue = ""; namespaceURI = "http://www.w3.org/1999/xhtml";
  constructor(public nodeType: number, public nodeName: string) {}
  get tagName() { return this.nodeName; }
  get ownerDocument() { return doc; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): N | null { const c = this.parentNode?.childNodes; return c?.[c.indexOf(this) + 1] ?? null; }
  set textContent(t: string) { this.childNodes = []; if (t) this.appendChild(text(t)); }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  insertBefore(c: N, b: N | null) { c.parentNode?.removeChild(c); this.childNodes.splice(b ? this.childNodes.indexOf(b) : this.childNodes.length, 0, c); c.parentNode = this; return c; }
  appendChild(c: N) { return this.insertBefore(c, null); }
  removeChild(c: N) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
  addEventListener() {} removeEventListener() {} focus() {}
}
const text = (t: string) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const doc = Object.assign(new N(9, "#document"), { createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t), createTextNode: text, activeElement: null, documentElement: new N(1, "HTML") });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {}, location: { origin: "http://t" }, addEventListener() {}, removeEventListener() {} });

const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: ThWaiting } = await import("../components/thirteen/ThWaiting");

const all = (n: N): N[] => [n, ...n.childNodes.flatMap(all)];
type P = { playerId: string; seat: number; name: string };
const HOST: P = { playerId: "h", seat: 0, name: "房主" }, A: P = { playerId: "old", seat: 1, name: "阿明" }, B: P = { playerId: "new", seat: 1, name: "阿明" }, C: P = { playerId: "c", seat: 2, name: "小美" };
const SC = { id: "x", deadline: Date.now() + 10000, readyIds: ["h"] } as ThWaitingView["startConfirm"];

/** 掛一間房：show＝換一份房間資料；click＝按某個按鈕（不在畫面上就不按，回 false） */
async function room(me = "h") {
  const box = new N(1, "DIV"), sent: string[] = [], root = createRoot(box as unknown as Element);
  const find = (a: string) => all(box).find((n) => a in n.attrs);
  const show = (seats: P[], startConfirm: ThWaitingView["startConfirm"] = null) => act(async () => {
    root.render(createElement(ThWaiting, { myPlayerId: me, onStart: async () => ({ ok: true }), onLeave: async () => ({ ok: true }), onKick: async (id: string) => { sent.push(id); return { ok: true }; },
      view: { status: "waiting", code: "1234", hostId: "h", settings: { arrangeSec: 60, totalHands: 8 }, seats, startConfirm } }));
  });
  const click = async (a: string) => {
    const n = find(a); if (!n) return false;
    const props = (n as unknown as Record<string, { onClick: () => void }>)[Object.keys(n).find((k) => k.startsWith("__reactProps$"))!];
    await act(async () => { props.onClick(); }); return true;
  };
  return { sent, show, click, open: () => !!find("data-gl-kick-confirm"), kicks: () => all(box).filter((n) => "data-gl-kick" in n.attrs).length, end: () => act(async () => root.unmount()) };
}

{
  const r = await room(); await r.show([HOST, A]); await r.click("data-gl-kick");
  await r.show([HOST, { ...A }, C]); await r.show([HOST, { ...A, seat: 3 }]);
  const still = r.open(); await r.click("data-gl-kick-ok");
  eq([still, r.sent, r.open()], [true, ["old"], false], "K1 原人還在（別人進出、他換位子）：確認框留著，踢的是他，成功後關掉"); await r.end();
}
{
  const r = await room(); await r.show([HOST, A]); await r.click("data-gl-kick"); const before = r.open();
  await r.show([HOST, B]); const after = r.open(); await r.click("data-gl-kick-ok");
  eq([before, after, r.sent], [true, false, []], "K2 甲直接換成同名、同座位的乙：確認框關閉，沒有送出踢人");
  await r.click("data-gl-kick"); await r.click("data-gl-kick-ok");
  eq(r.sent, ["new"], "K5 換人以後重新按「踢出」：踢的是乙（新確認的對象）"); await r.end();
}
{
  const r = await room(); await r.show([HOST, A]); await r.click("data-gl-kick");
  await r.show([HOST]); const empty = r.open(); await r.show([HOST, B]); const after = r.open(); await r.click("data-gl-kick-ok");
  eq([empty, after, r.sent], [false, false, []], "K3 甲→空位→同名乙：確認框不會再冒出來，沒有送出踢人"); await r.end();
}
{
  const r = await room(); await r.show([HOST, A]); await r.click("data-gl-kick");
  await r.show([HOST, A], SC); const during = [r.open(), r.kicks()]; await r.show([HOST, A]);
  eq([during, r.open(), r.kicks()], [[false, 0], false, 1], "K4 進了開局確認：確認框關閉、沒有「踢出」；取消開局後「踢出」回來，舊確認框不會冒出來"); await r.end();
  const g = await room("old"); await g.show([HOST, A, C]);
  eq(g.kicks(), 0, "K4b 非房主：看不到「踢出」"); await g.end();
}

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
