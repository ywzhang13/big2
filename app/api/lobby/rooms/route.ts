// 大廳房間列表（K4，老柯 2026-12-18，決策 266／272）：GET /api/lobby/rooms?game=mahjong|thirteen|big2|pickred（不帶＝全部）
// 要登入（遊客也行）；沒登入 401 not_logged_in，game 不是這四個 400 bad_game。
// → { rooms: [{ game, code, status, seats, settings, progress, viewers }], serverNow }，格式和規則見 lib/lobby/list.ts。
// 每台伺服器暫存 3 秒（內容和誰在問無關）：查詢進行中的請求共用同一次查詢，完成後 3 秒內回同一份；查失敗不暫存（lib/lobby/list.ts cachedLobbyRooms）。
import { getAuthUser } from "@/lib/auth";
import { cachedLobbyRooms, LOBBY_GAMES, type LobbyGame } from "@/lib/lobby/list";

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return Response.json({ error: "not_logged_in" }, { status: 401 });
  const game = new URL(request.url).searchParams.get("game");
  if (game !== null && !LOBBY_GAMES.includes(game as LobbyGame)) return Response.json({ error: "bad_game" }, { status: 400 });
  try {
    const all = await cachedLobbyRooms();
    const rooms = game ? all.filter((r) => r.game === game) : all;
    return Response.json({ rooms, serverNow: Date.now() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[lobby-rooms] 讀取失敗：", err instanceof Error ? err.message : err);
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
