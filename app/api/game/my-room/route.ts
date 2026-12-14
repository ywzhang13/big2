// GET /api/game/my-room：登入的帳號目前坐著的大老二房間（中途回大廳、關掉網頁後找回房間；同 /api/pickred/my-room）。
// 只看登入身分，不收任何參數。回 { room: { roomId, code, status, seat, playerId, handNo, totalHands } | null }；
// 前端拿房號照常呼叫 join：同一個帳號會認回原座位（rejoined: true），再用 state 拿回手牌和牌桌。遊客回 null。
// 整場已經打完、只是還沒關好的房不算進行中。
import { getAuthUser } from "@/lib/auth";
import { isBig2MatchOver } from "@/lib/big2/match";
import { loadSeatsByUser } from "@/lib/big2/roomStore";
import { notLoggedIn } from "@/lib/big2/seatAuth";

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return notLoggedIn();
  if (user.isGuest) return Response.json({ room: null });
  try {
    const r = (await loadSeatsByUser(user.id)).find((x) => !isBig2MatchOver(x));
    return Response.json({ room: r ? { roomId: r.id, code: r.code, status: r.status, seat: r.seat, playerId: r.player_id, handNo: r.hand_no, totalHands: r.total_hands } : null });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
