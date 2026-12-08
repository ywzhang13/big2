// 撿紅點開始：POST { roomId, playerId }（房主本人）→ 發起開局確認（流程同十三支：倒數 10 秒、四家都同意才開局；見 lib/pickred/startConfirm.ts）。
//   錯誤：403 not_your_seat／not_host／player_suspended、400 started／not_full
import { getAuthUser } from "@/lib/auth";
import { loadPlayers } from "@/lib/pickred/db";
import { fail, withRoom } from "@/lib/pickred/server";
import { beginConfirm } from "@/lib/pickred/startConfirm";
import { startBlockedError } from "@/lib/roomCard/guard";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown } | null;
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  return withRoom(body?.roomId, async (room) => {
    const seats = await loadPlayers(room.id);
    const me = seats.find((p) => p.player_id === body?.playerId);
    if (!me || me.user_id !== user.id) return fail(403, "not_your_seat");
    if (room.host_id !== me.player_id || room.game_state.hostUserId !== user.id) return fail(403, "not_host", "只有房主可以開始");
    if (room.status !== "waiting") return fail(400, "started", "已經開始了");
    if (seats.length < 4) return fail(400, "not_full", "滿 4 人才能開始");
    const blocked = await startBlockedError(seats.map((p) => ({ userId: p.user_id, name: p.name, seat: p.seat })));
    if (blocked) return blocked;
    return beginConfirm(room, seats, me.player_id);
  });
}
