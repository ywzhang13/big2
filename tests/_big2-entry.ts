// 大老二進房流程（components/big2/useBig2Entry，審伯 2026-12-14 對 e154624 的兩項必修）：真的把 hook 掛起來跑，
// 假網址列、假 fetch（每個請求由測試決定什麼時候回、回什麼）。
//   F 座位讀不到（403）：只自動重新加入一次，再 403 停在大廳寫原因；被請出的照伺服器說的；自己按「回到房間」重新算；沒登入的舊座位也不循環
//   R 過期回應：A 房還沒回來就換到 B 房／返回大廳／換帳號，A 晚到的成功、410、失敗、斷線都不動畫面和網址
//   O 有效舊憑證沒登入照樣回座；沒有舊憑證不試
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`const mock = (code) => ({ url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true });
export async function resolve(s, c, n) {
  if (s === "@/lib/supabase") return mock("export const getSupabase = () => ({ auth: { getSession: async () => ({ data: { session: null } }) } });");
  if (s === "next/navigation") return mock("const r = { push: (u) => globalThis.__pushes.push(u) }; export const useRouter = () => r;");
  return n(s, c);
}`));

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}

// ── 假瀏覽器 ──
const g = globalThis as unknown as Record<string, unknown>;
g.IS_REACT_ACT_ENVIRONMENT = true;
const store = (init: Record<string, string>) => Object.defineProperties({ ...init }, {
  getItem: { value(this: Record<string, string>, k: string) { return this[k] ?? null; } },
  setItem: { value(this: Record<string, string>, k: string, v: string) { this[k] = v; } },
}) as unknown as Storage;
let hash = "";
const hashFns = new Set<() => void>();
const go = (h: string) => { hash = h; for (const f of [...hashFns]) f(); }; // 上一頁、貼連結
g.window = globalThis;
g.HTMLIFrameElement = class {};
g.document = { activeElement: null, hidden: false, addEventListener() {}, removeEventListener() {} };
g.location = { pathname: "/big2", search: "", get hash() { return hash; }, set hash(h: string) { go(h.startsWith("#") ? h : `#${h}`); } };
g.history = { state: null, replaceState: (_s: unknown, _t: string, url: string) => { hash = url.includes("#") ? url.slice(url.indexOf("#")) : ""; } };
g.addEventListener = (t: string, f: () => void) => { if (t === "hashchange") hashFns.add(f); };
g.removeEventListener = (t: string, f: () => void) => { if (t === "hashchange") hashFns.delete(f); };
g.dispatchEvent = () => true;

const pushes: string[] = [];
g.__pushes = pushes;

// ── 假伺服器：請求先掛著，測試用 reply 回 ──
type Req = { path: string; body: { code?: string; playerId?: string }; done: boolean; reply: (status: number, b: unknown) => Promise<void>; fail: () => Promise<void> };
let reqs: Req[] = [];
g.fetch = ((path: string, init?: RequestInit) => new Promise<Response>((res, rej) => {
  const r: Req = { path, body: JSON.parse(String(init?.body ?? "{}")), done: false,
    reply: async (status, b) => { r.done = true; res(new Response(JSON.stringify(b), { status })); await flush(); },
    fail: async () => { r.done = true; rej(new TypeError("fetch failed")); await flush(); } };
  reqs.push(r);
})) as typeof fetch;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useBig2Entry } = await import("../components/big2/useBig2Entry");
const flush = async () => { for (let i = 0; i < 5; i++) await React.act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
type Entry = ReturnType<typeof useBig2Entry>;
type Auth = Parameters<typeof useBig2Entry>[0];
const user = (id: string): Auth => ({ status: "in", user: { id, displayName: `LINE${id}`, pictureUrl: null } });
const OUT: Auth = { status: "out", user: null };

let cur = null as unknown as Entry;
function Probe({ auth }: { auth: Auth }) { const e = useBig2Entry(auth); React.useEffect(() => { cur = e; }); return null; }
async function open(auth: Auth, at: string, local: Record<string, string> = { game_name: "阿明" }) {
  reqs = []; hash = at; hashFns.clear();
  g.localStorage = store(local); g.sessionStorage = store({});
  const root = createRoot({ nodeType: 1, tagName: "DIV", nodeName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as Element);
  const draw = async (a: Auth) => { await React.act(async () => { root.render(React.createElement(Probe, { auth: a })); }); await flush(); };
  await draw(auth);
  return { draw, close: async () => { await React.act(async () => { root.unmount(); }); } };
}
const act = async (f: () => void) => { await React.act(async () => { f(); }); await flush(); };
const joins = () => reqs.filter((r) => r.path === "/api/game/join");
const wait = (code?: string) => reqs.find((r) => !r.done && (code ? r.body.code === code : r.path === "/api/game/my-room"))!;
const seat = (code: string) => ({ roomId: `R${code}`, seat: 1, playerId: `p${code}` });
/** 畫面：在哪間房、網址、忙不忙、錯誤、是不是顯示已結束 */
const view = () => [cur.join?.code ?? null, hash, cur.busy, cur.error, cur.closed !== null];

// ── F ──
for (const [who, auth, local] of [["登入的座位", user("u1"), undefined], ["沒登入的舊座位", OUT, { big2_name: "舊", big2_pid: "old", "big2_seat_key:別房": "k" }]] as const) {
  const p = await open(auth, "#room=1111", local ? { ...local } : undefined);
  await wait("1111").reply(200, seat("1111"));
  await act(() => cur.onForbidden());
  eq([joins().length, hash], [2, "#room=1111"], `F1 ${who}：第一次 403 自動重新加入一次`);
  await wait("1111").reply(200, seat("1111"));
  await act(() => cur.onForbidden());
  eq([joins().length, ...view()], [2, null, "", false, "房間 1111 的座位已經失效", false], `F2 ${who}：加入成功又 403 → 不再試，回大廳（登入畫面）寫原因、網址沒有房號`);
  await p.close();
}
{
  const p = await open(user("u1"), "#room=1111");
  await wait("1111").reply(200, seat("1111"));
  await act(() => cur.onForbidden());
  await wait("1111").reply(403, { error: "kicked", message: "你已被房主請出這間房，不能再加入" });
  eq([joins().length, ...view()], [2, null, "", false, "你已被房主請出這間房，不能再加入", false], "F3 被請出的新座位：重新加入一次，伺服器說原因，回大廳");
  await p.close();
}
{
  const p = await open(user("u1"), "#room=1111");
  await wait("1111").reply(200, seat("1111"));
  await act(() => cur.onForbidden()); await wait("1111").reply(200, seat("1111")); await act(() => cur.onForbidden());
  await wait().reply(200, { room: { code: "1111", status: "playing" } });
  eq(cur.resume, { code: "1111", waiting: false }, "F4 停下來之後大廳照樣有「回到房間」");
  await act(() => cur.resumeRoom("1111")); await wait("1111").reply(200, seat("1111"));
  eq(view(), ["1111", "#room=1111", false, "", false], "F4 自己按「回到房間」可以再進，錯誤清掉");
  await act(() => cur.onForbidden()); await wait("1111").reply(200, seat("1111")); await act(() => cur.onForbidden());
  eq(joins().length, 4, "F4 自己按的那次也只自動重試一次");
  await p.close();
}

// ── R ──
const A_LATE: [string, (r: Req) => Promise<void>][] = [
  ["成功", (r) => r.reply(200, seat("1111"))], ["410", (r) => r.reply(410, { ended: true, record: { players: [] } })],
  ["房滿", (r) => r.reply(400, { error: "房間已滿" })], ["401", (r) => r.reply(401, { error: "not_logged_in", message: "請先用 LINE 登入" })], ["斷線", (r) => r.fail()],
];
for (const [name, late] of A_LATE) {
  const p = await open(user("u1"), "#room=1111");
  const a = wait("1111");
  await act(() => go("#room=2222"));
  await late(a);
  eq(view(), [null, "#room=2222", true, "", false], `R1 A 先回（${name}）、B 還在等：畫面還是進 B 房中`);
  await wait("2222").reply(200, seat("2222"));
  eq([view(), cur.join?.playerId], [["2222", "#room=2222", false, "", false], "p2222"], `R1 A 先回（${name}）：最後在 B 房`);
  await p.close();

  const q = await open(user("u1"), "#room=1111");
  const a2 = wait("1111");
  await act(() => go("#room=2222"));
  await wait("2222").reply(200, seat("2222"));
  await late(a2);
  eq(view(), ["2222", "#room=2222", false, "", false], `R2 B 先回、A 晚回（${name}）：留在 B 房，網址不變`);
  await q.close();

  const z = await open(user("u1"), "");
  await wait().reply(200, { room: null });
  await act(() => cur.joinRoom("1111", "阿明"));
  const a3 = wait("1111");
  await act(() => cur.backToLobby());
  eq([cur.busy, reqs.filter((r) => !r.done).length], [false, 1], `R3 加入送出中按返回（${name}）：馬上能再操作，先等那個請求回來才查房間`);
  await late(a3);
  eq(view(), [null, "", false, "", false], `R3 返回大廳後才回（${name}）：停在大廳、網址沒有房號`);
  await wait().reply(200, { room: name === "成功" ? { code: "1111", status: "waiting" } : null });
  eq(cur.resume, name === "成功" ? { code: "1111", waiting: true } : null, `R3 大廳的「回到房間」照伺服器說的（${name}）`);
  await z.close();

  const w = await open(user("u1"), "#room=1111");
  const a4 = wait("1111");
  await w.draw(user("u2"));
  const b4 = reqs.filter((r) => r.path === "/api/game/join" && !r.done).at(-1)!;
  await late(a4);
  eq([b4 !== a4, view()], [true, [null, "#room=1111", true, "", false]], `R4 換帳號後上一個帳號的入座才回（${name}）：不算，等新帳號自己的`);
  await b4.reply(200, { ...seat("1111"), playerId: "u2-seat" });
  eq([cur.join?.playerId, cur.busy], ["u2-seat", false], `R4 用新帳號的座位（${name}）`);
  await w.close();
}
{
  const p = await open(user("u1"), "");
  await act(() => cur.createRoom({ hands: 4, base: 10 }, "阿明"));
  const c = reqs.find((r) => r.path === "/api/game/create")!;
  await act(() => cur.backToLobby());
  await c.reply(200, { code: "3333", roomId: "R3333" });
  eq([joins().length, ...view()], [0, null, "", false, "", false], "R5 開房送出中按返回：開好了也不會把人拉進房");
  await p.close();
}
{
  const p = await open(user("u1"), "#room=1111");
  const a = wait("1111");
  await act(() => go("#room=2222"));
  await a.reply(409, { error: "player_taken" });
  eq(joins().map((r) => r.body.code), ["1111", "2222"], "R6 過期的 A 回 player_taken：不再換 id 重送");
  await wait("2222").reply(409, { error: "player_taken" });
  const again = wait("2222");
  eq([joins().length, again.body.playerId !== joins()[1].body.playerId], [3, true], "R6 現在的 B 回 player_taken：換一個 id 再試");
  await again.reply(200, seat("2222"));
  await p.draw(OUT);
  eq(cur.join, null, "R7 在房裡登出：離開上一個帳號的房間");
  await p.close();
}

// ── O ──
{
  const p = await open(OUT, "#room=1111", { big2_name: "舊", big2_pid: "old", "big2_seat_key:R1111": "k" });
  eq(wait("1111").body.playerId, "old", "O1 沒登入、有舊憑證：用存著的 playerId 回座");
  await wait("1111").reply(200, { ...seat("1111"), playerId: "old" });
  eq(view(), ["1111", "#room=1111", false, "", false], "O1 回到舊座位");
  await p.close();
  const q = await open(OUT, "#room=1111");
  eq([reqs.length, ...view()], [0, null, "#room=1111", false, "", false], "O2 沒登入、沒有舊憑證：不送請求，停在登入畫面，房號留著");
  await q.draw(user("u1"));
  eq(joins().length, 1, "O2 登入後接著進那間房");
  await q.close();
  const r = await open(OUT, "#room=1111", { "big2_seat_key:別房": "k" });
  await wait("1111").reply(401, { error: "not_logged_in", message: "請先用 LINE 登入" });
  eq(view(), [null, "#room=1111", false, "", false], "O3 舊憑證是別間房的（401）：停在登入畫面，不重試、不另外寫字");
  await r.close();
}

// ── W 加入已經開局的房（409 game_in_progress）──
{
  const p = await open(user("u1"), "#room=1111");
  await wait("1111").reply(409, { error: "game_in_progress", message: "房間已開始遊戲，無法加入" });
  eq([pushes.splice(0), ...view()], [["/big2/watch?code=1111"], null, "", false, "", false], "W1 登入的人：轉到觀戰頁，網址的房號清掉、不寫錯誤");
  await p.close();
  const q = await open({ status: "in", user: { id: "g1", displayName: "訪客", pictureUrl: null, isGuest: true } } as Auth, "#room=1111");
  await wait("1111").reply(409, { error: "game_in_progress", message: "房間已開始遊戲，無法加入" });
  eq([pushes.splice(0), ...view()], [[], null, "", false, "需要 LINE 登入才能觀戰", false], "W2 遊客：不轉頁，寫要 LINE 登入");
  await q.close();
}

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
