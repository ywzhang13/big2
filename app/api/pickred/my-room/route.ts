// GET /api/pickred/my-room：登入的帳號目前坐著的撿紅點房間（斷線、關掉網頁後重新進站找回房間；照抄 /api/thirteen/my-room）。
// 只看登入身分，不收任何參數。回 { room: { roomId, code, status, seat, playerId } | null }；
// 前端拿房號照常呼叫 join：同一個帳號會認回原座位（rejoined: true）和座位頻道，再用 state 拿回手牌、海底、牌堆張數、回合和階段。遊客回 null。
import { getAuthUser } from "@/lib/auth";
import { loadSeatsByUser } from "@/lib/pickred/db";
import { fail, json } from "@/lib/pickred/server";

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  if (user.isGuest) return json({ room: null });
  try {
    const [latest] = await loadSeatsByUser(user.id);
    return json({ room: latest ?? null });
  } catch (err) {
    return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
  }
}
