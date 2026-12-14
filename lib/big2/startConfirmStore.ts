// 大老二開局確認（lib/big2/startConfirm.ts）的資料存取。大老二資料表只給伺服器讀寫（service role，20261127_big2_rls_enforce.sql）。
// 確認狀態存在 big2_rooms.start_confirm、上一次沒開成的原因存在 last_start_confirm（20261120_big2_start_confirm.sql）。
// 寫入一律帶 row_version 條件（trigger 每次更新 +1）：同時按同意、同時退出、同時發牌，只會成功一個，輸的重讀再做。
// 測試時整個檔案換成 tests/support/stub-big2-start-confirm-store.ts 的記憶體版本。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { StartConfirm } from "@/lib/lobby/startConfirm";

/** 存在資料庫的確認（和十三支、麻將同一個格式） */
export type Big2StartConfirm = StartConfirm;
export type Big2CancelReason = "host" | "timeout" | "seats_changed" | "suspended" | "cancelled"; // "cancelled"＝有人按取消對戰（v3c，by＝誰）
export interface Big2LastStartConfirm { reason: Big2CancelReason; missingIds: string[]; at: number; by?: string }
export interface Big2ConfirmRoom {
  id: string;
  code: string;
  status: string;
  host_id: string | null;
  row_version: number;
  start_confirm: Big2StartConfirm | null;
  last_start_confirm: Big2LastStartConfirm | null;
}

export async function loadConfirmRoom(roomId: string): Promise<Big2ConfirmRoom | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_rooms")
    .select("id, code, status, host_id, row_version, start_confirm, last_start_confirm")
    .eq("id", roomId)
    .maybeSingle();
  if (error) throw new Error(`查詢房間失敗：${error.message}`);
  return data ? { ...(data as Big2ConfirmRoom), row_version: Number(data.row_version) } : null;
}

/** 房裡的玩家 id，依座位 */
export async function loadSeatIds(roomId: string): Promise<string[]> {
  const { data, error } = await getSupabaseAdmin().from("big2_players").select("player_id, seat").eq("room_id", roomId).order("seat", { ascending: true });
  if (error) throw new Error(`查詢玩家失敗：${error.message}`);
  return (data ?? []).map((p) => String(p.player_id));
}

/** 開局前檢查有沒有人被停權用：座位、名字、帳號 */
export async function loadSeatAccounts(roomId: string): Promise<{ userId: string | null; name: string; seat: number }[]> {
  const { data, error } = await getSupabaseAdmin().from("big2_players").select("user_id, name, seat").eq("room_id", roomId).order("seat", { ascending: true });
  if (error) throw new Error(`查詢玩家失敗：${error.message}`);
  return (data ?? []).map((p) => ({ userId: (p.user_id as string | null) ?? null, name: String(p.name), seat: Number(p.seat) }));
}

// 入座憑證的雜湊放在 big2_seat_keys：只有伺服器（service_role）讀寫，公開金鑰讀不到也改不了（審伯複審 R4 的資料庫路徑）。登入入座的座位（2026-12-14 起）認帳號，不再發憑證。

/** 這個座位是誰的（lib/big2/seatAuth.ts）：userId＝登入入座的帳號；沒帳號的舊座位看 keyHash（入座憑證雜湊，沒有＝null）。不在這間房＝null */
export async function loadSeatOwner(roomId: string, playerId: string): Promise<{ userId: string | null; keyHash: string | null } | null> {
  const seated = await getSupabaseAdmin().from("big2_players").select("user_id").eq("room_id", roomId).eq("player_id", playerId).maybeSingle();
  if (seated.error) throw new Error(`查詢玩家失敗：${seated.error.message}`);
  if (!seated.data) return null; // 已經離座：舊憑證不算
  if (seated.data.user_id) return { userId: String(seated.data.user_id), keyHash: null };
  const { data, error } = await getSupabaseAdmin().from("big2_seat_keys").select("key_hash").eq("room_id", roomId).eq("player_id", playerId).maybeSingle();
  if (error) throw new Error(`查詢入座憑證失敗：${error.message}`);
  return { userId: null, keyHash: (data?.key_hash as string | null | undefined) ?? null };
}

/**
 * 只有 row_version 還是讀到的值、狀態還在 statuses 裡才寫入。
 * 寫入了回寫入後的 row_version（trigger +1；發牌要綁定這個版本，審伯 R2），被別人搶先回 null（呼叫端重讀再做）
 */
export async function updateRoomIf(roomId: string, rowVersion: number, statuses: string[], patch: Record<string, unknown>): Promise<number | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_rooms")
    .update(patch)
    .eq("id", roomId)
    .eq("row_version", rowVersion)
    .in("status", statuses)
    .select("row_version");
  if (error) throw new Error(`更新房間失敗：${error.message}`);
  return data && data.length > 0 ? Number(data[0].row_version) : null;
}
