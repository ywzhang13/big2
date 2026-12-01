// POST /api/mahjong/kick：房主踢人（老柯 2026-12-02，老闆拍板：只能開局前、還沒進開局確認；被踢的人不能再加入同一房，但可以觀戰）。
// body { roomId, targetPlayerId }，用登入身分認房主。
//   成功 200 { ok: true, hostId, playerCount }，廣播 mj_player_left { playerId, seat, playerCount, hostId, kicked: true }
//   錯誤：401 未登入、400 缺欄位／cannot_kick_self、403 not_host、404 not_in_room／target_not_in_room、409 game_in_progress／start_confirming
// 被踢的帳號記進大廳狀態 kickedUserIds，/api/mahjong/join 看到就回 403 kicked。流程和自己離開共用（lib/mahjong/lobbyRemove.ts）。
import { getAuthUser } from "@/lib/auth";
import { notLoggedIn } from "@/lib/mahjong/access";
import { removeLobbySeat } from "@/lib/mahjong/lobbyRemove";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { roomId?: unknown; targetPlayerId?: unknown } | null;
  const roomId = body?.roomId, target = body?.targetPlayerId;
  if (typeof roomId !== "string" || !roomId || typeof target !== "string" || !target || target.length > 64)
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  const user = await getAuthUser(request);
  if (!user) return notLoggedIn();
  return removeLobbySeat(roomId, user.id, target);
}
