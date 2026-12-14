// 大老二發起解散（左上角選單）：POST { roomId, playerId }，要座位本人登入，開局後才能用（出牌中、局間都可以；等人階段用 leave）。
//   規則、錯誤碼同 /api/pickred/leave-request，見 lib/big2/leave.ts、lib/big2/API.md 第 6.1 節。
//   回 { ok, result: "vote" | "granted", sv?, ...投票狀態 }；廣播 leave_request
import { requestLeave } from "@/lib/big2/leave";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown; seatKey?: unknown } | null;
  if (typeof body?.roomId !== "string" || !body.roomId || typeof body.playerId !== "string" || !body.playerId) return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  try {
    return await requestLeave(request, body.roomId, body.playerId, body.seatKey);
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
