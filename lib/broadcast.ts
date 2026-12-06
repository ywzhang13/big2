import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "./supabase-admin";

/**
 * 私人頻道（Supabase 方案 B 卡 K3，老柯 2026-12-07）：伺服器送出的每一則即時事件都送到私人頻道，
 *   前端要帶伺服器簽的通行票（/api/realtime/ticket）才訂閱得到。私人頻道和同名的公開頻道是兩個頻道，
 *   所以這個改動要跟前端改訂閱私人頻道（M2～M4）同一批上線。
 *   送出端用 service role（getSupabaseAdmin，略過 RLS）：K1 的規則只開放 SELECT、沒有 INSERT，
 *   用 anon 金鑰送私人頻道，Realtime 照樣回 202 但事件會被丟掉（K0 實測）。
 */
export const PRIVATE_CHANNEL = { config: { private: true } } as const;

let authedClient: SupabaseClient | null = null;
/**
 * 送廣播用的 client；少了 SUPABASE_SERVICE_ROLE_KEY 時跟送出失敗一樣只記 warn、回 null，不讓 API 因為廣播而 500。
 * setAuth()：httpSend 預設只帶 apikey 標頭；這裡讓它也帶 Authorization: Bearer <service role>（admin client 沒有登入 session，
 *   supabase-js 會拿 client 自己的金鑰）。本機沙盒只帶 apikey 會被 Realtime 回 500（K3 實測），明確帶 Bearer 兩邊都不靠閘道轉換。
 */
export async function getBroadcastClient(): Promise<SupabaseClient | null> {
  let client: SupabaseClient;
  try {
    client = getSupabaseAdmin();
  } catch (err) {
    console.warn("[broadcast] 無法送出：", err instanceof Error ? err.message : err);
    return null;
  }
  if (authedClient !== client) {
    await client.realtime.setAuth();
    authedClient = client;
  }
  return client;
}

/**
 * 伺服器送一則廣播（三款共用；麻將、十三支的 mjBroadcastBatch 也走這裡）。
 * 用 httpSend 明確走 REST（2026-11-27 廣播改寫第 1 批）：伺服器的頻道從來沒有訂閱，
 * 舊的 channel.send() 每次都被自動退回 REST，還印「即將淘汰」警告。送出的內容一樣：
 * 同一個頻道名、事件名、payload。
 * 失敗照舊不丟錯：舊的 send() 失敗只回 'error'／'timed out'、不 throw，呼叫的 API 照常回應；
 * httpSend 失敗會 reject，所以這裡接住，只記一行 warn（前端有輪詢和版本號補抓）。
 */
export async function sendBroadcast(channel: RealtimeChannel, event: string, payload: Record<string, unknown>): Promise<void> {
  try {
    await channel.httpSend(event, payload);
  } catch (err) {
    console.warn(`[broadcast] 送出失敗 ${event}：`, err instanceof Error ? err.message : err);
  }
}

/**
 * Broadcast an event to a room's Realtime channel.
 * sv（2026-12-06 廣播改寫第 2 批卡 K2）：有給才加進 payload，是那次房間存檔後的 row_version（前端拿來判斷有沒有漏事件、比新舊）。
 */
export async function broadcast(
  roomCode: string,
  event: string,
  payload: Record<string, unknown>,
  sv?: number
): Promise<void> {
  const supabase = await getBroadcastClient();
  if (!supabase) return;
  const channel = supabase.channel(`big2-${roomCode}`, PRIVATE_CHANNEL);
  await sendBroadcast(channel, event, sv === undefined ? payload : { ...payload, sv });
  supabase.removeChannel(channel);
}
