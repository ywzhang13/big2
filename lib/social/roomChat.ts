// 大老二、十三支、撿紅點共用的聊天存取（只在伺服器）：和麻將同一套聊天紀錄（mj_chat_messages）、冷卻（mj_chat_rate）和 SQL 函式。
// SQL 認得哪些房間：th_rooms（20261117_thirteen_chat.sql）、pr_rooms（20261209_pickred_rooms.sql）、big2_rooms（20261215_big2_chat.sql）。
// 「誰在這桌」「送到哪個頻道」由各款自己給（lib/social/roomRoutes.ts 的 SocialTable）。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { CHAT_HISTORY_LIMIT, RATE } from "@/lib/mahjong/chat/rules";
import { fromStored, toStored, type StoredMessage } from "@/lib/mahjong/chat/history";
import { deleteRoomEffects } from "@/lib/mahjong/effects/store";
import type { ChatMessage } from "@/lib/social/events";

/** postRoomText 回傳：房間已經關掉，什麼都沒寫（和麻將 ROOM_CLOSED 一樣） */
export const ROOM_CLOSED = -1;

/** 檢查冷卻＋記下＋存進這房的聊天紀錄，一次完成；回 0＝已存、> 0＝冷卻中還要等幾毫秒、ROOM_CLOSED＝房間已關 */
export async function postRoomText(roomId: string, userId: string, message: ChatMessage): Promise<number> {
  const r = RATE.text;
  const { data, error } = await getSupabaseAdmin().rpc("mj_chat_post", {
    p_room: roomId, p_user: userId, p_kind: "text",
    p_cooldown_ms: r.cooldownMs, p_burst_count: r.burstCount, p_burst_window_ms: r.burstWindowMs, p_burst_cooldown_ms: r.burstCooldownMs,
    p_msg: toStored(message), p_keep: CHAT_HISTORY_LIMIT,
  });
  if (error) throw new Error(`送出聊天失敗：${error.message}`);
  return Number(data) || 0;
}

/**
 * 只檢查冷卻＋記下，不存紀錄（最後一局關房後的寬限用：房間已經不在，mj_chat_post 會回 ROOM_CLOSED、不寫）。
 * 冷卻表和關房前同一份。回 0＝可以送、> 0＝冷卻中還要等幾毫秒（寬限送出的冷卻列由 mj_chat_take 自己清超過一天的）
 */
export async function takeRoomTextRate(roomId: string, userId: string): Promise<number> {
  const r = RATE.text;
  const { data, error } = await getSupabaseAdmin().rpc("mj_chat_take", {
    p_room_id: roomId, p_user_id: userId, p_kind: "text",
    p_cooldown_ms: r.cooldownMs, p_burst_count: r.burstCount, p_burst_window_ms: r.burstWindowMs, p_burst_cooldown_ms: r.burstCooldownMs,
    p_commit: true,
  });
  if (error) throw new Error(`聊天冷卻檢查失敗：${error.message}`);
  return Number(data) || 0;
}

/** 這房保存的聊天（舊到新，最多 CHAT_HISTORY_LIMIT 則） */
export async function loadRoomChat(roomId: string): Promise<ChatMessage[]> {
  const { data, error } = await getSupabaseAdmin().rpc("mj_chat_history", { p_room: roomId });
  if (error) throw new Error(`讀取聊天紀錄失敗：${error.message}`);
  return ((data ?? []) as { msg: StoredMessage }[]).map((r) => fromStored(r.msg, () => null));
}

/** 關房：刪掉這房的聊天紀錄和聊天冷卻（失敗只記錄；聊天孤兒由下一則任何房的寫入 mj_chat_append 清掉）。tag＝紀錄開頭，例如 "th" */
export async function deleteRoomChat(tag: string, roomId: string): Promise<void> {
  const db = getSupabaseAdmin();
  for (const t of ["mj_chat_messages", "mj_chat_rate"]) {
    const { error } = await db.from(t).delete().eq("room_id", roomId);
    if (error) console.error(`[${tag}-chat] 關房刪除 ${t} 失敗：`, error.message);
  }
}

/**
 * 關房（撿紅點、大老二）：聊天加上特效冷卻一起刪。
 * keepEffects：整場打完、還在寬限內時特效冷卻先留著，關房前後連著算（mj_effect_take 自己清超過一天的）
 */
export async function deleteRoomSocial(tag: string, roomId: string, keepEffects = false): Promise<void> {
  await deleteRoomChat(tag, roomId);
  if (!keepEffects) try { await deleteRoomEffects(roomId); } catch (err) { console.error(`[${tag}-chat] 關房刪除特效冷卻失敗：`, err instanceof Error ? err.message : err); }
}
