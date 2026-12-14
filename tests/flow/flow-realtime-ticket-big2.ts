// 大老二 Realtime 通行票 API（Supabase 方案 B 卡 K2a，2026-12-07）：POST /api/realtime/ticket
//   R1 本人（入座憑證對）→ 200，topics 是 ["big2-<房號>"]；票上的 rt_topics 一樣、sub 是 big2:<玩家 id>、效期 600 秒、密鑰驗得過
//   R2 seatKey 錯、沒帶、拿別人的 → 403，沒有票
//   R3 別房的 roomId（自己沒坐在那間；或拿 B 房的憑證問 A 房）→ 403
//   R4 回應只有 token、topics、expiresAt：不含 seatKey，也不含別人的玩家 id、名字
//   R5 沒設 SUPABASE_JWT_SECRET → 500，沒有票
//   R6 game 不對、缺欄位、不是 JSON、麻將的 roomId 不是 uuid → 400
//   R1 也確認：舊座位（上線 LINE 登入前入座）完全沒有登入 token、cookie 也拿得到票
//   R7 有帳號的座位（2026-12-14 起）：本人登入 → 200，不用 seatKey；沒登入 401、別人的帳號 403。topics 第一個還是公開頻道，第二個是自己的座位頻道（2026-12-15 起，收聊天和互動）；舊座位沒有第二個
import { createHmac } from "node:crypto";
import { legacyJoin as join } from "../support/big2-legacy"; // 上線 LINE 登入前入座的舊座位：新版後端照舊規則跑
import { POST as ticket } from "../../app/api/realtime/ticket/route";
import * as rs from "../support/stub-records-store";
import { extra } from "../support/stub-big2-leave-store";

const SECRET = "flow-test-jwt-secret-0123456789abcdef";
process.env.SUPABASE_JWT_SECRET = SECRET;
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role"; // 座位頻道名稱用它算
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const eq = (a: unknown, e: unknown, m: string) => {
  const c = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${c ? "✅" : "❌"} ${m}${c ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
};
type Res = { status: number; body: Record<string, any>; raw: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (fn: (r: Request) => Promise<Response>, url: string, body: unknown): Promise<Res> => {
  const r = await fn(new Request(`http://x${url}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  const raw = await r.text();
  return { status: r.status, body: JSON.parse(raw), raw };
};
const ask = (b: unknown) => post(ticket, "/api/realtime/ticket", b);
const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());
const verify = (t: string) => { const [h, p, s] = t.split("."); return createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") === s; };

// 兩間房：A（房號 8101，a1～a3 入座）、B（房號 8102，b1 入座）
const keys: Record<string, string> = {};
async function room(id: string, code: string, ps: string[]) {
  rs.big2Rooms[id] = { room: { id, code, status: "waiting", created_at: "2026-12-07T08:00:00Z", records_enabled: true, scores: null, updated_at: "2026-12-07T08:00:00Z", row_version: 1 }, players: [] };
  extra[id] = { host_id: ps[0], ready_players: [] };
  for (const p of ps) keys[p] = (await post(join, "/api/game/join", { code, playerId: p, name: "名字" + p })).body.seatKey;
}
await room("RTA", "8101", ["a1", "a2", "a3"]);
await room("RTB", "8102", ["b1"]);
ok(["a1", "a2", "a3", "b1"].every((p) => typeof keys[p] === "string" && keys[p].length > 10), "準備：四個人都拿到入座憑證");

// R1、R4
{
  const r = await ask({ game: "big2", roomId: "RTA", playerId: "a1", seatKey: keys.a1 });
  eq(r.status, 200, "R1 本人 → 200");
  eq(r.body.topics, ["big2-8101"], "R1 topics 是 [\"big2-<房號>\"]");
  const c = claims(r.body.token);
  eq(c.rt_topics, ["big2-8101"], "R1 票上的 rt_topics 跟 topics 一樣");
  eq([c.sub, c.role, c.exp - c.iat], ["big2:a1", "authenticated", 600], "R1 sub 是 big2:<玩家 id>、role authenticated、效期 600 秒");
  ok(verify(r.body.token), "R1 票用伺服器的密鑰驗得過");
  eq(r.body.expiresAt, c.exp * 1000, "R1 expiresAt 是票的到期時間（毫秒）");
  eq(Object.keys(r.body).sort(), ["expiresAt", "token", "topics"], "R4 回應只有 token、topics、expiresAt");
  // token 本身是 base64，可能碰巧含「a2」這種短字：短字只看 token 以外的欄位和解開後的票內容；seatKey 夠長，連 token 原文也查
  const visible = JSON.stringify({ ...r.body, token: undefined }) + JSON.stringify(c);
  const leak = [...["a2", "a3", "b1", "名字"].filter((s) => visible.includes(s)), ...Object.values(keys).filter((k) => r.raw.includes(k) || visible.includes(k))];
  eq(leak, [], "R4 回應和票上都沒有 seatKey、別人的玩家 id 或名字");

  const r2 = await ask({ game: "big2", roomId: "RTA", playerId: "a2", seatKey: keys.a2 });
  eq([r2.status, r2.body.topics, claims(r2.body.token).sub], [200, ["big2-8101"], "big2:a2"], "R1 同房另一位本人也拿得到，sub 是自己");

  // 舊座位不看登入：完全沒有 Authorization、cookie 也拿得到（上面的請求都沒帶）；帶了亂七八糟的登入資訊也不影響，只看 seatKey
  const bare = new Request("http://x/api/realtime/ticket", { method: "POST", body: JSON.stringify({ game: "big2", roomId: "RTA", playerId: "a3", seatKey: keys.a3 }) });
  const noAuth = [bare.headers.get("authorization"), bare.headers.get("cookie")];
  eq([noAuth, (await ticket(bare)).status], [[null, null], 200], "R1 舊座位：完全沒有登入 token、沒有 cookie 也拿得到票");
  const junk = await ticket(new Request("http://x/api/realtime/ticket", { method: "POST", headers: { authorization: "Bearer not-a-real-token", cookie: "sb-access-token=junk" },
    body: JSON.stringify({ game: "big2", roomId: "RTA", playerId: "a3", seatKey: keys.a3 }) }));
  eq(junk.status, 200, "R1 舊座位：帶了無效的登入 token、cookie 也照樣 200（不看登入，只看 seatKey）");
}

// R2
{
  const bad = await ask({ game: "big2", roomId: "RTA", playerId: "a1", seatKey: keys.a1 + "x" });
  eq([bad.status, "token" in bad.body], [403, false], "R2 seatKey 錯 → 403、沒有票");
  const none = await ask({ game: "big2", roomId: "RTA", playerId: "a1" });
  eq([none.status, "token" in none.body], [403, false], "R2 沒帶 seatKey → 403");
  const other = await ask({ game: "big2", roomId: "RTA", playerId: "a1", seatKey: keys.a2 });
  eq([other.status, "token" in other.body], [403, false], "R2 拿同房別人的 seatKey → 403");
  const nonStr = await ask({ game: "big2", roomId: "RTA", playerId: "a1", seatKey: 12345 });
  eq(nonStr.status, 403, "R2 seatKey 不是字串 → 403");
}

// R3
{
  const notSeated = await ask({ game: "big2", roomId: "RTB", playerId: "a1", seatKey: keys.a1 });
  eq([notSeated.status, "token" in notSeated.body], [403, false], "R3 別房的 roomId（自己沒坐在那間）→ 403");
  const crossKey = await ask({ game: "big2", roomId: "RTA", playerId: "b1", seatKey: keys.b1 });
  eq(crossKey.status, 403, "R3 拿 B 房的憑證問 A 房 → 403");
  const noRoom = await ask({ game: "big2", roomId: "NOPE", playerId: "a1", seatKey: keys.a1 });
  eq(noRoom.status, 403, "R3 不存在的房間 → 403");
}

// R7
{
  const { POST: loginJoin } = await import("../../app/api/game/join/route");
  const { asUser } = await import("../support/stub-auth");
  await loginJoin(new Request("http://x", { method: "POST", headers: asUser("n1"), body: JSON.stringify({ code: "8102", playerId: "n1", name: "新" }) }));
  const ask2 = async (as: string | null, seatKey?: string) => {
    const r = await ticket(new Request("http://x", { method: "POST", headers: as ? asUser(as) : {}, body: JSON.stringify({ game: "big2", roomId: "RTB", playerId: "n1", seatKey }) }));
    const b = await r.json();
    if (!b.topics) return [r.status, b.error];
    const same = JSON.stringify(claims(b.token).rt_topics) === JSON.stringify(b.topics);
    return [r.status, b.topics[0], b.topics.length, /^big2-8102-p-[\w-]{32}$/.test(b.topics[1]), same];
  };
  eq([await ask2("n1"), await ask2(null), await ask2("b1"), await ask2("b1", keys.b1)], [[200, "big2-8102", 2, true, true], [401, "not_logged_in"], [403, "forbidden"], [403, "forbidden"]],
    "R7 有帳號的座位：本人登入拿得到票、不用 seatKey，票上是公開頻道（第一個）＋自己的座位頻道；沒登入 401、別人的帳號（帶不帶自己的 seatKey）403");
}

// R5
{
  delete process.env.SUPABASE_JWT_SECRET;
  const errs: string[] = []; const orig = console.error; console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
  const r = await ask({ game: "big2", roomId: "RTA", playerId: "a1", seatKey: keys.a1 });
  console.error = orig;
  eq([r.status, "token" in r.body, r.body.error], [500, false, "server_error"], "R5 沒設密鑰 → 500、沒有票");
  ok(errs.some((e) => e.includes("SUPABASE_JWT_SECRET")), "R5 伺服器紀錄寫明是密鑰沒設");
  process.env.SUPABASE_JWT_SECRET = SECRET;
}

// R6
{
  eq((await ask({ game: "mahjong", roomId: "RTA", playerId: "a1", seatKey: keys.a1 })).status, 400, "R6 game 是 mahjong、roomId 不是 uuid → 400（麻將、十三支的房間 id 是 uuid，格式不對不查資料庫）");
  eq((await ask({ roomId: "RTA", playerId: "a1", seatKey: keys.a1 })).status, 400, "R6 沒帶 game → 400");
  eq((await ask({ game: "big2", playerId: "a1", seatKey: keys.a1 })).status, 400, "R6 沒帶 roomId → 400");
  eq((await ask({ game: "big2", roomId: "RTA", seatKey: keys.a1 })).status, 400, "R6 沒帶 playerId → 400");
  eq((await ask("{not json")).status, 400, "R6 不是 JSON → 400");
  eq((await ask("null")).status, 400, "R6 body 是 null → 400");
}

console.log(results.join("\n"));
