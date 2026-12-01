// 十三支房主踢人（老柯 2026-12-02，老闆拍板）：POST { roomId, targetPlayerId }，用登入身分認房主。
//   只能在等人階段、還沒進開局確認時踢；不能踢自己；被踢的帳號記進房間的 kickedUserIds，之後 join 回 403 kicked（開局後可以照常申請觀戰）。
//   成功 200 { ok: true, hostId, playerCount }，廣播 th_player_left { playerId, seat, playerCount, hostId, kicked: true }（被踢的人前端看到自己的 playerId 就回大廳）
//   錯誤：401 not_logged_in、400 bad_request／cannot_kick_self、403 not_host、404 not_in_room／target_not_in_room、409 game_in_progress／start_confirming
// 檢查和寫入都在資料庫函式 th_lobby_kick 的同一個交易裡（鎖住房間那一列），和入座、離開、開局存檔不會交錯。
import { getAuthUser } from "@/lib/auth";
import { loadRoom, lobbyKick } from "@/lib/thirteen/db";
import { fail, json, send } from "@/lib/thirteen/server";

const ERRORS: Record<string, [number, string]> = {
  not_in_room: [404, "你不在這間房"],
  target_not_in_room: [404, "這位玩家已經不在房裡"],
  game_in_progress: [409, "已經開局，不能請人離開"],
  start_confirming: [409, "開局確認中，不能請人離開"],
  not_host: [403, "只有房主可以請人離開"],
  cannot_kick_self: [400, "不能請自己離開"],
};

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  const body = await request.json().catch(() => null) as { roomId?: unknown; targetPlayerId?: unknown } | null;
  const roomId = body?.roomId, target = body?.targetPlayerId;
  if (typeof roomId !== "string" || !/^[0-9a-f-]{36}$/i.test(roomId) || typeof target !== "string" || !target || target.length > 64)
    return fail(400, "bad_request");
  try {
    const room = await loadRoom(roomId); // 只用來拿房號（廣播用）；踢人的判斷全在 th_lobby_kick 裡
    if (!room) return fail(404, "not_in_room");
    const r = await lobbyKick(roomId, user.id, target);
    if ("error" in r) { const [status, message] = ERRORS[r.error] ?? [500, "伺服器錯誤"]; return fail(status, r.error, message); }
    try {
      await send(room, [{ event: "th_player_left", payload: { playerId: r.player_id, seat: r.seat, playerCount: r.player_count, hostId: r.host_id, kicked: true } }], r.state_version);
    } catch (err) {
      console.error(`[th-kick] 房 ${roomId} 踢人後廣播失敗（踢人已成立）：`, err instanceof Error ? err.message : err);
    }
    return json({ ok: true, hostId: r.host_id, playerCount: r.player_count });
  } catch (err) {
    return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
  }
}
