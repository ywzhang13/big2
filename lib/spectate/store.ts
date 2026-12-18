// 觀戰申請的資料庫存取（只在伺服器用 service role）。
// 測試時整個檔案會被換成 tests/support/stub-spectate-store.ts（照樣跑真的 SQL 函式）。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { SPECTATE_KEEP_MS, SPECTATE_WINDOW_MS, toRequestResult, type RequestResult, type SpectateRow } from "./rules";
import { SPECTATE_CAP, toRespondResult, type RespondResult } from "@/lib/lobby/spectateCap";

/** 伺服器現在時間（測試換成可控制的時鐘） */
export const nowMs = () => Date.now();

export async function requestSpectate(roomId: string, spectatorId: string, targetPlayerId: string, name: string, avatarUrl: string | null): Promise<RequestResult> {
  const { data, error } = await getSupabaseAdmin().rpc("mj_spectate_request", {
    p_room_id: roomId, p_spectator_id: spectatorId, p_target_id: targetPlayerId, p_name: name, p_avatar: avatarUrl, p_window_ms: SPECTATE_WINDOW_MS,
  });
  if (error) throw new Error(`觀戰申請失敗：${error.message}`);
  return toRequestResult(data);
}

/** 同意／拒絕（K5：四款都走有上限的 mj_spectate_respond_capped，每桌最多 SPECTATE_CAP 位不同的觀戰者）。
 *  ok＝有改到；gone＝不是有效期內的 pending；full＝同意時這桌已滿（這筆維持 pending） */
export async function respondSpectate(roomId: string, targetPlayerId: string, requestId: string, approve: boolean): Promise<RespondResult> {
  const { data, error } = await getSupabaseAdmin().rpc("mj_spectate_respond_capped", {
    p_room_id: roomId, p_target_id: targetPlayerId, p_request_id: requestId, p_approve: approve, p_window_ms: SPECTATE_WINDOW_MS, p_cap: SPECTATE_CAP,
  });
  if (error) throw new Error(`觀戰回應失敗：${error.message}`);
  return toRespondResult(data);
}

/** 收回（requestId 為 null＝這位玩家的全部）；回傳收回幾位 */
export async function revokeSpectate(roomId: string, targetPlayerId: string, requestId: string | null): Promise<number> {
  const { data, error } = await getSupabaseAdmin().rpc("mj_spectate_revoke", { p_room_id: roomId, p_target_id: targetPlayerId, p_request_id: requestId });
  if (error) throw new Error(`觀戰收回失敗：${error.message}`);
  return Number(data) || 0;
}

/** 這房所有觀戰列 */
export async function loadRoomSpectate(roomId: string): Promise<SpectateRow[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("mj_spectate")
    .select("spectator_id, target_player_id, request_id, status, spectator_name, spectator_avatar, requested_at")
    .eq("room_id", roomId);
  if (error) throw new Error(`讀取觀戰資料失敗：${error.message}`);
  return (data ?? []).map((r) => ({
    spectatorId: String(r.spectator_id),
    targetPlayerId: String(r.target_player_id),
    requestId: String(r.request_id),
    status: r.status,
    name: String(r.spectator_name),
    avatarUrl: r.spectator_avatar ?? null,
    requestedAt: Date.parse(r.requested_at),
  }));
}

/** 房間關閉：刪掉這房的觀戰列（全部同意一併失效） */
export async function deleteRoomSpectate(roomId: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from("mj_spectate").delete().eq("room_id", roomId);
  if (error) throw new Error(`刪除觀戰資料失敗：${error.message}`);
}

/**
 * 清掉關房後留下的舊觀戰列（四款共用這張表）：申請超過 7 天、房間已經不在、而且不是 7 天內才打完的。
 * 還在的房間一筆都不刪；剛打完的也留著（十三支最後一局比牌時還要送互動給觀戰者，申請可能是很久以前的）。
 * 任何一個查詢失敗就丟錯、什麼都不刪。一次最多看最舊的 200 列（房間 id 放在網址裡，不能太長），剩的下次關房再清
 */
export async function deleteOldSpectate(): Promise<void> {
  const db = getSupabaseAdmin();
  const before = new Date(nowMs() - SPECTATE_KEEP_MS).toISOString();
  const old = await db.from("mj_spectate").select("room_id").lt("requested_at", before).order("requested_at", { ascending: true }).limit(200);
  if (old.error) throw new Error(`查詢舊觀戰資料失敗：${old.error.message}`);
  const ids = [...new Set(old.data.map((r) => String(r.room_id)))];
  if (ids.length === 0) return;
  // 先查房間、再查紀錄：兩次查詢中間剛好關掉的房，一定查得到其中一個（寫紀錄和刪房在同一個交易）
  const rooms = await Promise.all(["mj_rooms", "th_rooms", "pr_rooms", "big2_rooms"].map((t) => db.from(t).select("id").in("id", ids)));
  const ended = await db.from("match_records").select("room_id").in("room_id", ids).gte("ended_at", before);
  const failed = rooms.find((r) => r.error)?.error ?? ended.error;
  if (failed) throw new Error(`查詢舊觀戰資料的房間失敗：${failed.message}`);
  const keep = new Set(rooms.flatMap((r) => r.data!).map((r) => String(r.id)).concat(ended.data!.map((r) => String(r.room_id))));
  const gone = ids.filter((id) => !keep.has(id));
  if (gone.length === 0) return;
  const { error } = await db.from("mj_spectate").delete().lt("requested_at", before).in("room_id", gone);
  if (error) throw new Error(`清除舊觀戰資料失敗：${error.message}`);
}
