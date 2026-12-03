// 大老二等人階段離座（自己退出 /api/game/leave、房主踢人 /api/game/kick）的資料存取。
// 整件事交給資料庫函式 big2_lobby_remove（20261202_big2_room_kick.sql）：鎖住房間那一列，檢查、刪座位、交接房主、作廢開局確認、記被踢名單在同一個交易做完，
// 和開局、開局確認、加入不會交錯（審伯 2026-12-03 必修）。
// 測試時整個檔案換成 tests/support/stub-big2-leave-store.ts 的記憶體版本。
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type Big2RemoveResult =
  | { ok: true; closed: true; code: string; host_id: null; player_id: string; seat: number }
  | { ok: true; closed: false; code: string; host_id: string | null; player_id: string; seat: number; player_count: number; confirm_cancelled: boolean }
  | { error: "not_in_room" | "game_in_progress" | "not_host" | "start_confirming" | "cannot_kick_self" | "target_not_in_room" };

/** actorId＝呼叫的人（路由已驗過入座憑證）；kick＝true 時 targetId 是要踢的人，false 時 targetId 就是自己 */
export async function lobbyRemove(roomId: string, actorId: string, targetId: string, kick: boolean): Promise<Big2RemoveResult> {
  const { data, error } = await getSupabaseAdmin().rpc("big2_lobby_remove", { p_room_id: roomId, p_actor_id: actorId, p_target_id: targetId, p_kick: kick });
  if (error) throw new Error(`離開大老二房間失敗：${error.message}`);
  return data as Big2RemoveResult;
}
