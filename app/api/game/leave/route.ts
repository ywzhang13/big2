// POST /api/game/leave：大老二等人階段（還沒發牌，含準備確認中）退出房間（老闆 2026-10-24）。
// body { roomId, playerId, seatKey }（大老二不接登入：用玩家 id 認人，並用入座憑證 seatKey 確認是座位本人）。
// 成功 200 { ok: true, hostId, closed }；不在這間房（或房間已關）404 not_in_room；已發牌開打 409 game_in_progress（大老二開局後先不提供離開）。
// 2026-12-02 修漏洞（老闆拍板）：原本只看 body 的 playerId，玩家 id 又會從狀態 API 和推播送出去，任何人都能把別人弄出房間；
//   現在比照出牌、過（pass/route.ts）要帶入座憑證，對不上回 403 not_your_seat。
// 流程在 lib/big2/lobbyRemove.ts（和房主踢人共用），由資料庫函式一次做完，和開局不會交錯（2026-12-03）。
import { isSeatInPerson } from "@/lib/big2/startConfirm";
import { removeWaitingPlayer } from "@/lib/big2/lobbyRemove";
import { loadSeatIds } from "@/lib/big2/startConfirmStore";

export async function POST(request: Request) {
  let body: { roomId?: string; playerId?: string; seatKey?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }
  const { roomId, playerId, seatKey } = body ?? {};
  if (!roomId || !playerId) return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  try {
    if (!(await isSeatInPerson(roomId, playerId, seatKey))) {
      // 不在房裡（或已經退出）的人照舊回 404（前端當成已經離開）；在房裡但憑證不對＝不是本人 403
      return (await isSeated(roomId, playerId)) ? Response.json({ error: "not_your_seat", message: "請重新整理後再操作" }, { status: 403 }) : Response.json({ error: "not_in_room" }, { status: 404 });
    }
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
  return removeWaitingPlayer(roomId, playerId);
}

const isSeated = async (roomId: string, playerId: string) => (await loadSeatIds(roomId)).includes(playerId);
