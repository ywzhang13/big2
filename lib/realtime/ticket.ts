// Realtime 通行票（Supabase 方案 B，2026-12-07 卡 K2a）：
//   伺服器照現有規則確認身份後，簽一張短效 JWT，rt_topics 寫明這張票可以收哪幾個頻道。
//   Realtime 拿票跑 realtime.messages 的規則 rt_read_ticket_topics（20261207_realtime_authz.sql）：頻道名在票上才收得到。
//   票上沒有寫入權限：資料庫沒有 INSERT 規則，有票也送不出私人頻道的訊息。
// 密鑰：SUPABASE_JWT_SECRET（Supabase 舊式 JWT secret，HS256），只放在 Vercel 正式環境的加密變數，不進程式、不進 git。
//   沒設或是空字串就丟錯：絕不簽出空密鑰的票。
import { createHmac } from "node:crypto";

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");

/** 效期（秒）：玩家 10 分鐘、觀戰者 3 分鐘（規格 ②）；前端到期前換新 */
export const TICKET_TTL_SEC = { player: 600, spectator: 180 } as const;

export type SignedTicket = { token: string; iat: number; exp: number };

/**
 * 簽一張通行票。sub 是持票人（Supabase user id，或大老二的 "big2:<playerId>"），topics 是可以收的頻道名，ttlSec 是效期（秒）。
 * nowSec 只給測試固定時間用。
 */
export function signTicket({ sub, topics, ttlSec, nowSec }: { sub: string; topics: string[]; ttlSec: number; nowSec?: number }): SignedTicket {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("SUPABASE_JWT_SECRET 沒有設定，不能簽通行票");
  if (!sub) throw new Error("通行票缺少 sub");
  if (!Array.isArray(topics) || topics.length === 0 || topics.some((t) => typeof t !== "string" || !t)) throw new Error("通行票的頻道名不對");
  if (!Number.isInteger(ttlSec) || ttlSec <= 0) throw new Error("通行票的效期不對");
  const iat = nowSec ?? Math.floor(Date.now() / 1000);
  const exp = iat + ttlSec;
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ role: "authenticated", aud: "authenticated", sub, iat, exp, rt_topics: [...topics] }));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return { token: `${head}.${body}.${sig}`, iat, exp };
}
