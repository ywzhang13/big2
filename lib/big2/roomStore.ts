// 大老二加入房間、讀牌桌狀態的資料存取（/api/game/join、/api/game/state 用），查詢內容和原本寫在路由裡的一樣。
// 大老二資料表只給伺服器讀寫（service role，20261127_big2_rls_enforce.sql）。測試時整個檔案換成 tests/support/stub-big2-room-store.ts 的記憶體版本。
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/** 用房號找房間；找不到（或查詢失敗）回 null，和原本一樣當成「找不到房間」 */
export async function findRoomByCode(code: string): Promise<{ id: string; code: string; status: string } | null> {
  const { data, error } = await getSupabaseAdmin().from("big2_rooms").select("id, code, status").eq("code", code).single();
  return error || !data ? null : data;
}

export type Big2JoinResult =
  | { ok: true; rejoined: true; seat: number }
  | { ok: true; rejoined: false; seat: number; player_count: number }
  | { error: "room_not_found" | "started" | "kicked" | "full" };

/**
 * 入座：交給資料庫函式 big2_lobby_join（20261202_big2_room_kick.sql），鎖住房間那一列再檢查（開局沒、被踢名單、滿了沒）、存憑證雜湊、坐下，
 * 和踢人、離開、開局不會交錯。已經坐著的人回原座位，什麼都不改（憑證也不換）。
 */
export async function lobbyJoin(roomId: string, playerId: string, name: string, keyHash: string): Promise<Big2JoinResult> {
  const { data, error } = await getSupabaseAdmin().rpc("big2_lobby_join", { p_room_id: roomId, p_player_id: playerId, p_name: name, p_key_hash: keyHash });
  if (error) throw new Error(`加入大老二房間失敗：${error.message}`);
  return data as Big2JoinResult;
}

export async function loadRoomState(roomId: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_rooms")
    .select("id, code, status, host_id, current_turn, last_play, pass_count, round_starter, scores, ready_players, start_confirm, last_start_confirm, row_version")
    .eq("id", roomId)
    .single();
  return error || !data ? null : data;
}

/** 房裡全部玩家（含手牌，路由只回自己的）；查詢失敗回 null */
export async function loadRoomPlayers(roomId: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_players")
    .select("player_id, name, seat, card_count, is_finished, finish_order, hand")
    .eq("room_id", roomId)
    .order("seat", { ascending: true });
  return error || !data ? null : data;
}
