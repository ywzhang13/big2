// POST /api/game/kick：大老二房主踢人（老柯 2026-12-02，老闆拍板：只能開局前、還沒進開局確認；被踢的人不能再加入同一房）。
// body { roomId, playerId（房主自己）, seatKey（房主的入座憑證）, targetPlayerId }
//   成功 200 { ok: true, hostId, playerCount }，廣播 player_left { playerId, seat, playerCount, hostId, readyCheckCancelled: false, kicked: true }
//   錯誤：400 缺欄位／cannot_kick_self、403 not_your_seat（憑證不對）／not_host、404 not_in_room／target_not_in_room、409 game_in_progress／start_confirming
// 被踢的玩家 id 記進 big2_rooms.kicked_ids，/api/game/join 看到就回 403 kicked。
// 2026-12-14 起要 LINE 登入才能入座：被踢的帳號也記進 kicked_user_ids，換瀏覽器也回不來。
import { seatDenied } from "@/lib/big2/seatAuth";
import { removeWaitingPlayer } from "@/lib/big2/lobbyRemove";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { roomId?: unknown; playerId?: unknown; seatKey?: unknown; targetPlayerId?: unknown } | null;
  const roomId = body?.roomId, playerId = body?.playerId, target = body?.targetPlayerId;
  if (typeof roomId !== "string" || !roomId || typeof playerId !== "string" || !playerId || typeof target !== "string" || !target || target.length > 64)
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  try {
    const denied = await seatDenied(request, roomId, playerId, body?.seatKey);
    if (denied) return denied;
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
  return removeWaitingPlayer(roomId, playerId, target);
}
