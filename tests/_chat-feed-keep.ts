// useSocialChatFeed 的 keepOnClose（審伯 12-07 R2）：十三支切進最後一局之前送出的聊天紀錄請求，晚回 404 時不能清掉清單、也不能停止收聊天。
// 掛真的 hook（元件只回 null，不需要 DOM 節點）；假 fetch 可以一個一個放行。
//   K1 切進最後一局前掛著的請求，切進來後收到新聊天、再讓舊請求回 404：清單留著、狀態不是「已關閉」、之後的聊天照收
//   K2 一開始就是最後一局（keepOnClose）時讀紀錄回 404：一樣不清
//   K3 沒傳 keepOnClose（麻將、大老二、十三支非最後一局）：舊請求回 404 → 照原本清掉、顯示已關閉、之後的聊天不收
//   K4 沒傳 keepOnClose 時送出回 410（subscribeSocialChatClosed）照原本清掉；有傳時不清
//   K5 emptyOn403（撿紅點觀戰頁，老馬 2026-12-15）：讀紀錄 200＝列出開始觀戰前的聊天；403（還沒同意、全部被收回）＝當沒有紀錄、照樣列即時收到的，
//      不顯示「聊天暫時無法載入」；已有清單時再讀回 403 不清掉；沒傳的照舊（403 → error）
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ChatMessage } from "../lib/social/events";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// ── 最小瀏覽器環境：hook 會掛 document／window 的事件；createRoot 只要一個容器 ──
const noop = () => {};
const store = new Map<string, string>();
const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0 };
const doc = { hidden: false, activeElement: null, defaultView: null as unknown, addEventListener: noop, removeEventListener: noop, createElement: () => ({ style: {} }), documentElement: { style: {} } };
Object.assign(globalThis, {
  document: doc, localStorage: storage, sessionStorage: storage,
  HTMLIFrameElement: class {}, window: { HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop, document: doc, location: { href: "http://localhost/", search: "", pathname: "/" }, localStorage: storage, sessionStorage: storage },
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc, addEventListener: noop, removeEventListener: noop, childNodes: [], firstChild: null, removeChild: noop, appendChild: noop };

// ── 假 fetch：每個請求掛著，測試決定什麼時候、回什麼 ──
type Pending = { url: string; done: (status: number, body?: unknown) => void };
const pending: Pending[] = [];
globalThis.fetch = ((url: string) => new Promise((resolve) => {
  pending.push({ url: String(url), done: (status, body) => resolve({ status, ok: status >= 200 && status < 300, json: async () => body } as Response) });
})) as typeof fetch;

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r)); };
const msg = (id: string, ts: number): ChatMessage => ({ id, ts, kind: "text", text: id, from: "p2", fromSeat: 1, fromName: "B" } as ChatMessage);

const { useSocialChatFeed } = await import("../components/social/useSocialChatFeed");
const { __peekChatLog, __resetChatLog } = await import("../components/social/chatLog");
const { bindSocialChat, receiveSocialChat, sendSocialText, __testSocialChat } = await import("../lib/social/chatClient");
// 送出走假 io：一律回 410 room_closed（K4 用）；計時器用真的就好（這裡不推時間）
__testSocialChat({ now: () => Date.now(), setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (t) => clearTimeout(t), postJSON: async () => ({ status: 410, body: { error: "room_closed" } }) });

type Props = { url: string | null; keep?: boolean; e403?: boolean };
function Feed({ url, keep, e403 }: Props) { useSocialChatFeed({ account: "acc", roomId: "room-1", me: "p1", historyUrl: url, ...(keep === undefined ? {} : { keepOnClose: keep }), ...(e403 === undefined ? {} : { emptyOn403: e403 }) }); return null; }
const URL = "/api/thirteen/chat/history?roomId=room-1";

async function scenario(first: Props, then: Props): Promise<{ root: Root; old: Pending | undefined }> {
  __resetChatLog();
  bindSocialChat(null);
  bindSocialChat({ account: "acc", roomId: "room-1", roomCode: "1234", myId: "p1", mySeat: 0, chatUrl: "/api/thirteen/chat" });
  pending.length = 0;
  const root = createRoot(container as unknown as Element);
  await act(async () => { root.render(h(Feed, first)); });
  await flush();
  const old = pending.find((p) => p.url === URL);
  await act(async () => { root.render(h(Feed, then)); }); // 切進最後一局：不讀紀錄（url null）＋ keepOnClose
  await flush();
  return { root, old };
}
const ids = () => __peekChatLog().entries.map((e) => e.id).join(",");

// K1
{
  const { root, old } = await scenario({ url: URL }, { url: null, keep: true });
  ok(!!old, "K1 進最後一局前送出了讀紀錄的請求（還掛著）");
  await act(async () => { receiveSocialChat(msg("m1", 1)); });
  ok(ids() === "m1", `K1 切進最後一局後收到新聊天（${ids()}）`);
  await act(async () => { old?.done(404, { error: "room_not_found" }); });
  await flush();
  const s = __peekChatLog();
  ok(s.status !== "closed" && ids() === "m1", `K1 舊請求晚回 404：清單留著、不是已關閉（status=${s.status}、${ids()}）`);
  await act(async () => { receiveSocialChat(msg("m2", 2)); });
  ok(ids() === "m1,m2", `K1 之後的聊天照收（${ids()}）`);
  await act(async () => { root.unmount(); });
}
// K2
{
  const { root } = await scenario({ url: URL, keep: true }, { url: URL, keep: true });
  await act(async () => { receiveSocialChat(msg("m1", 1)); });
  const p = pending.find((x) => x.url === URL);
  await act(async () => { p?.done(404, {}); });
  await flush();
  ok(!!p && __peekChatLog().status !== "closed" && ids() === "m1", `K2 一開始就 keepOnClose，讀紀錄回 404 也不清（status=${__peekChatLog().status}、${ids()}）`);
  await act(async () => { root.unmount(); });
}
// K3
{
  const { root, old } = await scenario({ url: URL }, { url: null });
  await act(async () => { receiveSocialChat(msg("m1", 1)); });
  await act(async () => { old?.done(404, {}); });
  await flush();
  ok(__peekChatLog().status === "closed" && ids() === "", `K3 沒傳 keepOnClose：舊請求回 404 照原本清掉、顯示已關閉（status=${__peekChatLog().status}、${ids()}）`);
  await act(async () => { receiveSocialChat(msg("m2", 2)); });
  ok(ids() === "", `K3 沒傳 keepOnClose：關閉後的聊天照原本不收（${ids()}）`);
  await act(async () => { root.unmount(); });
}
// K4：送出回 410 的通知（chatClient 的 closedTaps）
{
  for (const keep of [false, true]) {
    const { root } = await scenario({ url: null, keep }, { url: null, keep });
    await act(async () => { receiveSocialChat(msg("m1", 1)); });
    await act(async () => { await sendSocialText("hi"); });
    const s = __peekChatLog();
    ok(keep ? s.status !== "closed" && ids() === "m1" : s.status === "closed" && ids() === "", `K4 送出回 410：${keep ? "keepOnClose 不清" : "沒傳照原本清掉"}（status=${s.status}、${ids()}）`);
    await act(async () => { root.unmount(); });
  }
}
// K5
{
  const open = async (e403: boolean | undefined, status: number, body: unknown) => {
    __resetChatLog(); bindSocialChat(null);
    bindSocialChat({ account: "acc", roomId: "room-1", roomCode: "1234", myId: "p1", mySeat: 0, chatUrl: "/api/thirteen/chat" });
    pending.length = 0;
    const root = createRoot(container as unknown as Element);
    await act(async () => { root.render(h(Feed, { url: URL, e403 })); });
    await flush();
    const p = pending.find((x) => x.url === URL);
    await act(async () => { p?.done(status, body); });
    await flush();
    return root;
  };
  let root = await open(true, 200, { roomId: "room-1", limit: 50, role: "spectator", messages: [msg("h1", 1), msg("h2", 2)], spectatorChannel: "x" });
  ok(__peekChatLog().status === "ready" && ids() === "h1,h2", `K5 觀戰者讀紀錄 200：列出開始觀戰前的聊天（status=${__peekChatLog().status}、${ids()}）`);
  await act(async () => { root.unmount(); });
  root = await open(true, 403, { error: "not_allowed" });
  ok(__peekChatLog().status === "ready" && ids() === "", `K5 emptyOn403：回 403 不是「讀不到」（status=${__peekChatLog().status}）`);
  await act(async () => { receiveSocialChat(msg("m1", 3)); });
  ok(ids() === "m1" && __peekChatLog().status === "ready", `K5 emptyOn403：之後即時收到的照列（${ids()}）`);
  await act(async () => { root.unmount(); });
  root = await open(undefined, 403, { error: "not_allowed" });
  ok(__peekChatLog().status === "error", `K5 沒傳 emptyOn403（十三支、麻將、大老二）：403 照舊是讀不到（status=${__peekChatLog().status}）`);
  await act(async () => { root.unmount(); });
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - failed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0); // Supabase 用戶端留著計時器，不主動結束會掛著
