// 大老二發牌（lib/deal-and-start.ts）的資料存取。大老二資料表只給伺服器讀寫（service role，20261127_big2_rls_enforce.sql）。
// 測試時整個檔案換成 tests/support/stub-big2-deal-store.ts 的記憶體版本。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { Card } from "@/lib/constants";

/** 發牌前先記下房間的 row_version 和狀態（最後改成 playing 時用它做條件） */
export async function loadRoomForDeal(roomId: string): Promise<{ row_version: number; status: string } | null> {
  const { data, error } = await getSupabaseAdmin().from("big2_rooms").select("row_version, status").eq("id", roomId).maybeSingle();
  if (error) throw new Error(`查詢房間失敗：${error.message}`);
  return data ? { row_version: Number(data.row_version), status: String(data.status) } : null;
}

/**
 * 發牌前讀座位，同時清掉上一局的贏家記號（is_finished、finish_order），一定要在 saveHand 之前做：
 * 開下一局是先寫四家新手牌、最後才把房間從 finished 改成 playing，中間讀狀態的人還會看到 finished。
 * /api/game/state 看到贏家記號才回四家剩牌，所以新手牌寫進去之前記號要先不見，下一局的牌才不會外流。
 */
export async function loadSeatedPlayers(roomId: string): Promise<{ id: string; player_id: string; name: string; seat: number }[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_players")
    .update({ is_finished: false, finish_order: null })
    .eq("room_id", roomId)
    .select("id, player_id, name, seat");
  if (error) throw new Error("無法取得玩家資料");
  return (data ?? []).sort((a, b) => a.seat - b.seat);
}

export async function saveHand(playerRowId: string, hand: Card[]): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("big2_players")
    .update({ hand, card_count: 13, is_finished: false, finish_order: null })
    .eq("id", playerRowId);
  if (error) throw new Error("更新玩家手牌失敗");
}

/**
 * 把房間改成 playing：只有 row_version 仍是發牌前讀到的值、而且狀態還在 statuses 裡才寫入。
 * 回傳 true＝寫入了；false＝中間有人動過房間（例如有人退出），呼叫端不能開局。
 */
export async function startRoomIfUnchanged(roomId: string, rowVersion: number, statuses: string[], update: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_rooms")
    .update(update)
    .eq("id", roomId)
    .eq("row_version", rowVersion)
    .in("status", statuses)
    .select("id");
  if (error) throw new Error("更新房間狀態失敗");
  return !!data && data.length > 0;
}
