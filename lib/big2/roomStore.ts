// 大老二加入房間、讀牌桌狀態的資料存取（/api/game/join、/api/game/state、/api/game/my-room 用），查詢內容和原本寫在路由裡的一樣。
// 大老二資料表只給伺服器讀寫（service role，20261127_big2_rls_enforce.sql）。測試時整個檔案換成 tests/support/stub-big2-room-store.ts 的記憶體版本。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { Big2HandResult } from "@/lib/big2/match";

/** 用房號找房間；找不到（或查詢失敗）回 null，和原本一樣當成「找不到房間」 */
export async function findRoomByCode(code: string): Promise<{ id: string; code: string; status: string } | null> {
  const { data, error } = await getSupabaseAdmin().from("big2_rooms").select("id, code, status").eq("code", code).single();
  return error || !data ? null : data;
}

export type Big2JoinResult =
  | { ok: true; rejoined: true; renamed: boolean; seat: number; player_id: string }
  | { ok: true; rejoined: false; seat: number; player_id: string; player_count: number }
  | { error: "room_not_found" | "started" | "kicked" | "full" | "player_taken" | "host_reserved" };

/**
 * 登入入座：交給資料庫函式 big2_seat_join（20261214_big2_rounds.sql），鎖住房間那一列再檢查（開局沒、被踢名單、滿了沒、房主座位）、坐下，
 * 和踢人、離開、開局不會交錯。同一個帳號已經坐著 → 認回原座位（player_id 是原本那個）；還在等人時順便換名字和大頭照。
 */
export async function lobbyJoin(roomId: string, playerId: string, name: string, userId: string, avatarUrl: string | null): Promise<Big2JoinResult> {
  const { data, error } = await getSupabaseAdmin().rpc("big2_seat_join", { p_room_id: roomId, p_player_id: playerId, p_name: name, p_user_id: userId, p_avatar_url: avatarUrl });
  if (error) throw new Error(`加入大老二房間失敗：${error.message}`);
  return data as Big2JoinResult;
}

export async function loadRoomState(roomId: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_rooms")
    .select("*") // 不列欄位：base_score 還沒加時也讀得到房間
    .eq("id", roomId)
    .single();
  return error || !data ? null : data;
}

/** 每一局的結果（有局數的房才有內容） */
export const roomHistory = (room: { history?: unknown }): Big2HandResult[] => (room.history as Big2HandResult[] | undefined) ?? [];

/** 這個帳號坐著的大老二房間（更新時間新到舊；/api/game/my-room 找回房間用） */
export async function loadSeatsByUser(userId: string) {
  const { data: mine, error } = await getSupabaseAdmin().from("big2_players").select("room_id, player_id, seat").eq("user_id", userId);
  if (error) throw new Error(`查詢大老二座位失敗：${error.message}`);
  if (!mine?.length) return [];
  const { data: rooms, error: e2 } = await getSupabaseAdmin().from("big2_rooms").select("id, code, status, hand_no, total_hands, updated_at")
    .in("id", mine.map((p) => p.room_id)).order("updated_at", { ascending: false });
  if (e2) throw new Error(`查詢大老二房間失敗：${e2.message}`);
  return (rooms ?? []).map((r) => {
    const p = mine.find((x) => x.room_id === r.id)!;
    return { id: r.id as string, code: r.code as string, status: r.status as string, hand_no: Number(r.hand_no), total_hands: r.total_hands as number | null, seat: p.seat as number, player_id: p.player_id as string };
  });
}

/** 房裡全部玩家（含手牌，路由只回自己的）；查詢失敗回 null */
export async function loadRoomPlayers(roomId: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("big2_players")
    .select("player_id, name, seat, card_count, is_finished, finish_order, hand, user_id, avatar_url")
    .eq("room_id", roomId)
    .order("seat", { ascending: true });
  return error || !data ? null : data;
}
