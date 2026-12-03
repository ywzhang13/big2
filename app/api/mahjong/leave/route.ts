// POST /api/mahjong/leave：等人階段（還沒開局）退出房間（老闆 2026-10-24）。
// body { roomId }，用登入身分認座位。成功 200 { ok: true, hostId, closed }；不在這間房（或房間已關）404 not_in_room；
// 已開局 409 game_in_progress（開局後照舊走 leave-request／leave-vote 投票離開）。
// 流程（房主交接、作廢開局確認、最後一人關房）在 lib/mahjong/lobbyRemove.ts，和房主踢人共用，由資料庫函式一次做完（2026-12-03）。
import { getAuthUser } from "@/lib/auth";
import { notLoggedIn } from "@/lib/mahjong/access";
import { removeLobbySeat } from "@/lib/mahjong/lobbyRemove";

export async function POST(request: Request) {
  let body: { roomId?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }
  if (!body?.roomId) return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  const user = await getAuthUser(request);
  if (!user) return notLoggedIn();
  return removeLobbySeat(body.roomId, user.id);
}
