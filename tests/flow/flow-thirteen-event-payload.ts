// 十三支事件內容契約（Supabase 廣播改寫第 4 批卡 K4，2026-12-06）：前端要靠 th_submitted／th_next_ready 直接改畫面（卡 M4），
// 所以這兩個事件的內容要固定成 { seat, sv }，sv 要等於那次存檔的版本號。只加測試，不改程式。
//   E1 th_submitted：payload 剛好是 { seat, sv }，seat 是送出那家的座位（亂序送出也對得上），sv 等於 submit 回應的 sv，每次 +1
//   E2 送出最後一家：th_submitted 和 th_reveal 同一次存檔、帶同一個 sv
//   E3 th_next_ready：payload 剛好是 { seat, sv }，sv 等於 next-game 回應的 sv，每次 +1；最後一家和 th_hand_start 同一個 sv
//   E4 /api/thirteen/state 的 sv 等於最後一個事件的 sv（前端拿來比新舊）
import { setupThirteenDb } from "../support/thirteen-pg";
import { tokens } from "../support/stub-auth";
import { sent } from "../support/stub-broadcast";
import { POST as createRoute } from "../../app/api/thirteen/create/route";
import { POST as joinRoute } from "../../app/api/thirteen/join/route";
import { POST as startRoute } from "../support/thirteen-start-all";
import { GET as stateRoute } from "../../app/api/thirteen/state/route";
import { POST as submitRoute } from "../../app/api/thirteen/submit/route";
import { POST as nextRoute } from "../../app/api/thirteen/next-game/route";
import { clock } from "../../lib/thirteen/flow";
import { publicChannel } from "../../lib/thirteen/server";
import { autoArrange } from "../../lib/thirteen/arrange";
import { ruleOf } from "../support/thirteen-rule";
import type { Card } from "../../lib/thirteen/cards";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
const db = await setupThirteenDb();
const NOW = Date.parse("2026-12-06T12:00:00Z");
clock.now = () => NOW;

const PIDS = ["p0", "p1", "p2", "p3"];
const uid = (i: number) => `00000000-0000-4000-8000-0000000000e${i}`;
PIDS.forEach((p, i) => { tokens[`tk-${p}`] = { id: uid(i), displayName: `玩家${i}`, pictureUrl: null, isGuest: false }; });
const auth = (as: string) => ({ authorization: `Bearer tk-${as}` });
async function post(fn: (r: Request) => Promise<Response>, body: object, as: string) {
  const r = await fn(new Request("http://x", { method: "POST", headers: { "content-type": "application/json", ...auth(as) }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function state(roomId: string, p: string) {
  const r = await stateRoute(new Request(`http://x/?roomId=${roomId}&playerId=${p}`, { headers: auth(p) }));
  return r.json();
}
const ids = (cs: Card[]) => cs.map((c) => c.id);
const keys = (o: Record<string, unknown>) => Object.keys(o).sort();

const c = await post(createRoute, { hostId: "p0", arrangeSec: 120, totalHands: 8 }, "p0");
for (const [i, p] of PIDS.entries()) await post(joinRoute, { code: c.body.code, playerId: p, name: `玩家${i}` }, p);
await post(startRoute, { roomId: c.body.roomId, playerId: "p0" }, "p0");
const roomId = c.body.roomId as string, pub = publicChannel(c.body.code);
const pubSince = (b: number) => sent.slice(b).filter((e) => e.channel === pub);

// ---------- E1／E2 送出（亂序：p2、p0、p3、p1） ----------
const order = ["p2", "p0", "p3", "p1"];
const sub: { seat: number; resSv: number; evs: { event: string; payload: Record<string, unknown> }[] }[] = [];
for (const p of order) {
  const a = autoArrange((await state(roomId, p)).me.hand as Card[], await ruleOf(db, roomId));
  const b = sent.length;
  const r = await post(submitRoute, { roomId, playerId: p, front: ids(a.front), middle: ids(a.middle), back: ids(a.back) }, p);
  sub.push({ seat: PIDS.indexOf(p), resSv: r.body.sv, evs: pubSince(b) });
}
const subEv = sub.map((s) => s.evs.find((e) => e.event === "th_submitted")!);
eq(subEv.map((e) => keys(e.payload)), order.map(() => ["seat", "sv"]), "E1 th_submitted 的 payload 剛好是 { seat, sv }，沒有多也沒有少");
eq(subEv.map((e) => e.payload.seat), sub.map((s) => s.seat), "E1 seat 是送出那家的座位（亂序送出 p2、p0、p3、p1 → 2、0、3、1）");
eq(subEv.map((e) => e.payload.sv), sub.map((s) => s.resSv), "E1 sv 等於 submit 回應的 sv（同一次存檔）");
const sv0 = sub[0].resSv;
eq(sub.map((s) => s.resSv), [sv0, sv0 + 1, sv0 + 2, sv0 + 3], "E1 每次送出存一次檔，sv 每次 +1（前端靠連號判斷沒漏事件）");
const last = sub[3].evs;
const reveal = last.find((e) => e.event === "th_reveal");
eq([sub.slice(0, 3).map((s) => s.evs.map((e) => e.event)), last.map((e) => e.event).slice(0, 2), reveal?.payload.sv === subEv[3].payload.sv, reveal?.payload.sv],
  [[["th_submitted"], ["th_submitted"], ["th_submitted"]], ["th_submitted", "th_reveal"], true, sv0 + 3],
  "E2 前三家只有 th_submitted；最後一家送出時 th_submitted 和 th_reveal 同一次存檔、同一個 sv");

// ---------- E3 下一局（亂序：p1、p3、p0、p2） ----------
const nOrder = ["p1", "p3", "p0", "p2"];
const nx: { seat: number; resSv: number; evs: { event: string; payload: Record<string, unknown> }[] }[] = [];
for (const p of nOrder) {
  const b = sent.length;
  const r = await post(nextRoute, { roomId, playerId: p }, p);
  nx.push({ seat: PIDS.indexOf(p), resSv: r.body.sv, evs: pubSince(b) });
}
const nEv = nx.map((s) => s.evs.find((e) => e.event === "th_next_ready")!);
eq(nEv.map((e) => keys(e.payload)), nOrder.map(() => ["seat", "sv"]), "E3 th_next_ready 的 payload 剛好是 { seat, sv }");
eq(nEv.map((e) => e.payload.seat), nx.map((s) => s.seat), "E3 seat 是按下一局那家的座位（亂序 p1、p3、p0、p2 → 1、3、0、2）");
eq(nEv.map((e) => e.payload.sv), nx.map((s) => s.resSv), "E3 sv 等於 next-game 回應的 sv（同一次存檔）");
const nv0 = nx[0].resSv;
eq([nv0, nx.map((s) => s.resSv)], [sv0 + 4, [nv0, nv0 + 1, nv0 + 2, nv0 + 3]], "E3 接著亮牌那次存檔 +1，之後每按一次 +1");
const start = nx[3].evs.find((e) => e.event === "th_hand_start");
eq([nx.slice(0, 3).map((s) => s.evs.map((e) => e.event)), start?.payload.sv, start?.payload.handNo],
  [[["th_next_ready"], ["th_next_ready"], ["th_next_ready"]], nv0 + 3, 2],
  "E3 前三家只有 th_next_ready；第四家按下去時 th_next_ready 和 th_hand_start（第 2 局）同一個 sv");

// ---------- E4 ----------
const st = await state(roomId, "p0");
eq([st.sv, st.handNo, st.phase], [nv0 + 3, 2, "arranging"], "E4 /api/thirteen/state 的 sv 等於最後一個事件的 sv");

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
