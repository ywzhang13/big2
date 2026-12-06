// Realtime 通行票簽發（Supabase 方案 B 卡 K2a，2026-12-07）：lib/realtime/ticket.ts
//   T1 簽出的票用同一個密鑰（HS256）驗得過；換一個密鑰驗不過
//   T2 exp − iat 等於 TTL（600、180 都試）；票頭是 HS256
//   T3 rt_topics 剛好是傳進去的名稱（順序一樣、不多不少）；role、aud 是 authenticated，sub 照傳入
//   T4 沒設 SUPABASE_JWT_SECRET、或是空字串：丟錯，不會簽出空密鑰的票
//   T5 頻道名空的、效期不對：丟錯
import { createHmac } from "node:crypto";
import { signTicket, TICKET_TTL_SEC } from "../lib/realtime/ticket";

const SECRET = "test-jwt-secret-for-realtime-ticket-0123456789";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const eq = (a: unknown, e: unknown, m: string) => {
  const c = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${c ? "✅" : "❌"} ${m}${c ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
};
const part = (t: string, i: number) => JSON.parse(Buffer.from(t.split(".")[i], "base64url").toString());
/** 獨立驗章（不用被測的程式）：HS256 */
const verify = (t: string, secret: string) => {
  const [h, p, s] = t.split(".");
  return createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url") === s;
};
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };

process.env.SUPABASE_JWT_SECRET = SECRET;

// T1、T2、T3
{
  const topics = ["th-1234", "th-1234-p-abcdef12"];
  const t = signTicket({ sub: "user-1", topics, ttlSec: 600, nowSec: 1765000000 });
  ok(t.token.split(".").length === 3, "T1 票是三段式 JWT");
  ok(verify(t.token, SECRET), "T1 用同一個密鑰驗得過");
  ok(!verify(t.token, SECRET + "x"), "T1 換一個密鑰驗不過");
  eq(part(t.token, 0), { alg: "HS256", typ: "JWT" }, "T2 票頭是 HS256");
  const p = part(t.token, 1);
  eq(p.exp - p.iat, 600, "T2 exp − iat ＝ 600");
  eq([p.iat, p.exp, t.iat, t.exp], [1765000000, 1765000600, 1765000000, 1765000600], "T2 iat、exp 照傳入的時間，回傳值跟票上一樣");
  eq(p.rt_topics, topics, "T3 rt_topics 剛好是傳進去的名稱");
  eq([p.role, p.aud, p.sub], ["authenticated", "authenticated", "user-1"], "T3 role、aud 是 authenticated，sub 照傳入");
  eq(Object.keys(p).sort(), ["aud", "exp", "iat", "role", "rt_topics", "sub"], "T3 票上沒有多餘的欄位");
  topics.push("mj-9999");
  eq(part(t.token, 1).rt_topics.length, 2, "T3 簽完再改傳入的陣列，不影響票");

  const s = signTicket({ sub: "big2:p1", topics: ["big2-5678"], ttlSec: TICKET_TTL_SEC.spectator });
  const q = part(s.token, 1);
  eq(q.exp - q.iat, 180, "T2 exp − iat ＝ 180（觀戰者效期）");
  ok(Math.abs(q.iat - Math.floor(Date.now() / 1000)) <= 1, "T2 沒給時間就用現在");
  eq(q.rt_topics, ["big2-5678"], "T3 單一頻道也剛好一個");
  eq(TICKET_TTL_SEC, { player: 600, spectator: 180 }, "效期常數：玩家 600 秒、觀戰者 180 秒");
}

// T4
{
  delete process.env.SUPABASE_JWT_SECRET;
  ok(throws(() => signTicket({ sub: "u", topics: ["th-1"], ttlSec: 600 })), "T4 沒設密鑰：丟錯");
  process.env.SUPABASE_JWT_SECRET = "";
  ok(throws(() => signTicket({ sub: "u", topics: ["th-1"], ttlSec: 600 })), "T4 密鑰是空字串：丟錯");
  process.env.SUPABASE_JWT_SECRET = SECRET;
}

// T5
{
  ok(throws(() => signTicket({ sub: "u", topics: [], ttlSec: 600 })), "T5 沒有頻道：丟錯");
  ok(throws(() => signTicket({ sub: "u", topics: [""], ttlSec: 600 })), "T5 頻道名是空字串：丟錯");
  ok(throws(() => signTicket({ sub: "u", topics: ["th-1"], ttlSec: 0 })), "T5 效期 0：丟錯");
  ok(throws(() => signTicket({ sub: "u", topics: ["th-1"], ttlSec: 1.5 })), "T5 效期不是整數：丟錯");
  ok(throws(() => signTicket({ sub: "", topics: ["th-1"], ttlSec: 600 })), "T5 沒有 sub：丟錯");
}

console.log(results.join("\n"));
