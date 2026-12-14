// 大老二解散投票：POST { roomId, playerId, approve: boolean } 投票（可以改票）；POST { roomId, playerId, check: true } 發起者定時重新確認。
//   規則、錯誤碼同 /api/pickred/leave-vote，見 lib/big2/leave.ts、lib/big2/API.md 第 6.1 節。
//   回 { ok, result: "vote" | "denied" | "granted", counted?, sv?, final?, ...投票狀態 }；廣播 leave_vote，成立時只廣播 room_closed
import { voteLeave } from "@/lib/big2/leave";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown; seatKey?: unknown; approve?: unknown; check?: unknown } | null;
  const check = body?.check === true;
  if (typeof body?.roomId !== "string" || !body.roomId || typeof body.playerId !== "string" || !body.playerId || (!check && typeof body.approve !== "boolean"))
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  try {
    return await voteLeave(request, body.roomId, body.playerId, body.seatKey, check ? null : body.approve as boolean);
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
