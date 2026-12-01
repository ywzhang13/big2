// POST /api/game/kick：大老二房主踢人（老柯 2026-12-02，老闆拍板：只能開局前、還沒進開局確認；被踢的人不能再加入同一房）。
// body { roomId, playerId（房主自己）, seatKey（房主的入座憑證）, targetPlayerId }
//   成功 200 { ok: true, hostId, playerCount }，廣播 player_left { playerId, seat, playerCount, hostId, readyCheckCancelled: false, kicked: true }
//   錯誤：400 缺欄位／cannot_kick_self、403 not_your_seat（憑證不對）／not_host、404 not_in_room／target_not_in_room、409 game_in_progress／start_confirming
// 被踢的玩家 id 記進 big2_rooms.kicked_ids，/api/game/join 看到就回 403 kicked。
// ⚠️ 大老二沒有登入：被踢的人換瀏覽器（新玩家 id）還是能回來，老闆 2026-12-02 接受。
import { isSeatInPerson } from "@/lib/big2/startConfirm";
import { removeWaitingPlayer } from "@/lib/big2/lobbyRemove";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { roomId?: unknown; playerId?: unknown; seatKey?: unknown; targetPlayerId?: unknown } | null;
  const roomId = body?.roomId, playerId = body?.playerId, target = body?.targetPlayerId;
  if (typeof roomId !== "string" || !roomId || typeof playerId !== "string" || !playerId || typeof target !== "string" || !target || target.length > 64)
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  try {
    if (!(await isSeatInPerson(roomId, playerId, body?.seatKey))) return Response.json({ error: "not_your_seat", message: "請重新整理後再操作" }, { status: 403 });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
  return removeWaitingPlayer(roomId, playerId, target);
}
