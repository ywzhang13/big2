// 撿紅點開局確認：同意。POST { roomId, playerId, confirmId }（座位本人）。四家都同意 → 開場、洗好第一局的牌等莊家切 { ok, started: true, handNo, dealer }。
// 這時還不扣房卡：切牌、重洗確認都過、正式開打才扣（見 lib/pickred/server.ts saveAndAnnounce）。錯誤碼同十三支（409 no_confirm／stale_confirm／seats_changed、403 player_suspended）
import { getAuthUser } from "@/lib/auth";
import { loadPlayers } from "@/lib/pickred/db";
import { fail, json, withRoom } from "@/lib/pickred/server";
import { agree } from "@/lib/pickred/startConfirm";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown; confirmId?: unknown } | null;
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  return withRoom(body?.roomId, async (room) => {
    const seats = await loadPlayers(room.id);
    const me = seats.find((p) => p.player_id === body?.playerId);
    if (!me || me.user_id !== user.id) return fail(403, "not_your_seat");
    if (room.status !== "waiting") return json({ ok: true, started: true, handNo: room.game_state.hand?.handNo ?? null });
    return agree(room, seats, me.player_id, body?.confirmId);
  });
}
