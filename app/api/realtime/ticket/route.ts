// POST /api/realtime/ticket：發 Realtime 通行票（Supabase 方案 B，2026-12-07）。
//   K2a 大老二：{ game: "big2", roomId, playerId, seatKey } → { token, topics, expiresAt }
//     ・驗座位本人（isSeatInPerson：入座憑證對得上這間房、這個玩家 id 的座位）；不通過一律 403（seatKey 錯、沒帶、別房的 roomId 都是）
//     ・票上只有這間房的公開頻道 big2-<房號>（大老二沒有座位頻道），效期 10 分鐘，前端到期前再來換
//     ・回應只有票、頻道名、到期時間（毫秒）；不回 seatKey、不回其他玩家的任何資料
//   麻將、十三支（K2b）之後加在同一支路由。
import { isSeatInPerson } from "@/lib/big2/startConfirm";
import { loadRoomState } from "@/lib/big2/roomStore";
import { signTicket, TICKET_TTL_SEC } from "@/lib/realtime/ticket";

const res = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return res({ error: "bad_request" }, 400);
  }
  if (!body || typeof body !== "object") return res({ error: "bad_request" }, 400);
  const { game, roomId, playerId, seatKey } = body;
  if (game !== "big2") return res({ error: "unsupported_game" }, 400);
  if (typeof roomId !== "string" || !roomId || typeof playerId !== "string" || !playerId) return res({ error: "bad_request" }, 400);

  try {
    if (!(await isSeatInPerson(roomId, playerId, seatKey))) return res({ error: "forbidden" }, 403);
    const room = await loadRoomState(roomId);
    if (!room) return res({ error: "room_not_found" }, 404); // 剛好在這時關房
    const topics = [`big2-${room.code}`];
    const t = signTicket({ sub: `big2:${playerId}`, topics, ttlSec: TICKET_TTL_SEC.player });
    return res({ token: t.token, topics, expiresAt: t.exp * 1000 });
  } catch (err) {
    // 沒設密鑰、資料庫失敗：不簽票，只記原因（不含密鑰），回 500
    console.error("[realtime/ticket]", err instanceof Error ? err.message : err);
    return res({ error: "server_error" }, 500);
  }
}
