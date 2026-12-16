// 大老二發牌（lib/big2/deal-and-start.ts）的資料存取。大老二資料表只給伺服器讀寫（service role，20261127_big2_rls_enforce.sql）。
// 測試時整個檔案換成 tests/support/stub-big2-deal-store.ts 的記憶體版本。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { Card } from "@/lib/big2/constants";

/** 發牌前先記下房間的 row_version 和狀態（發牌時用它做條件）；hand_no＝已經發到第幾局，total_hands null＝舊版開的房，沒有局數 */
export async function loadRoomForDeal(roomId: string): Promise<{ row_version: number; status: string; hand_no: number; total_hands: number | null } | null> {
  const { data, error } = await getSupabaseAdmin().from("big2_rooms").select("row_version, status, hand_no, total_hands").eq("id", roomId).maybeSingle();
  if (error) throw new Error(`查詢房間失敗：${error.message}`);
  return data ? { row_version: Number(data.row_version), status: String(data.status), hand_no: Number(data.hand_no), total_hands: data.total_hands as number | null } : null;
}

export async function loadSeatedPlayers(roomId: string): Promise<{ player_id: string; name: string; seat: number; user_id: string | null }[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_players")
    .select("player_id, name, seat, user_id")
    .eq("room_id", roomId)
    .order("seat", { ascending: true });
  if (error) throw new Error("無法取得玩家資料");
  return data ?? [];
}

/**
 * 發牌開局：交給資料庫函式 big2_deal（20261213_big2_deal.sql），鎖住房間那一列，四家手牌、房間狀態、總分在同一個交易寫完。
 * 只有 row_version 仍是發牌前讀到的值、而且狀態還在 statuses 裡才發：同時送出兩次只會發一副牌，沒搶到的完全不會動到手牌。
 * 四家剩牌（/api/game/state 的 finishedHands）看贏家記號才回，記號和新手牌同時換掉，所以下一局的牌不會外流。
 * 有局數的房每發一次 hand_no +1（20261214_big2_rounds.sql），打滿局數就不發。
 * 回傳寫入後的 row_version；null＝中間有人動過房間（別的請求先發了牌、有人退出）或局數已滿，這次沒有開局。scores 沒給＝不動總分。
 */
export async function dealRoomIf(roomId: string, rowVersion: number, statuses: string[], hands: Record<string, Card[]>, starterSeat: number, scores?: Record<string, number>): Promise<number | null> {
  const { data, error } = await getSupabaseAdmin().rpc("big2_deal", {
    p_room_id: roomId, p_row_version: rowVersion, p_statuses: statuses, p_hands: hands, p_starter: starterSeat, p_scores: scores ?? null,
  });
  if (error) throw new Error(`大老二發牌失敗：${error.message}`);
  return data == null ? null : Number(data);
}
