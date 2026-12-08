// 撿紅點發起中途解散（左上角選單）：POST { roomId, playerId }（座位本人，開局後才能用；等人階段請用 leave）。規則同麻將（lib/pickred/leave.ts）：
//   ・發起人算同意；其他三家裡「輪到他卻超過 3 分鐘沒動作」的人不計票；其餘的人都同意才解散
//   ・其他三家都卡住、發起者本人沒卡住 → 發起當下就成立：寫中途解散紀錄（只算打完的局）、關房
//   回 { ok, result: "vote" | "granted", sv?, ...投票狀態 }；廣播 pr_leave_request（投票中）或 pr_leave_vote＋pr_room_closed（成立）
//   錯誤：400 bad_request、401、403 not_your_seat、409 not_playing／already_requested；房已關 410 ended
//   發起不是牌局動作：不會讓卡住的人恢復投票權
import { getAuthUser } from "@/lib/auth";
import { saveGameStateIfUnchanged } from "@/lib/pickred/db";
import { decideLeave } from "@/lib/pickred/dissolve";
import { leaveView, type PrLeaveRequest } from "@/lib/pickred/leave";
import { fail, goneResponse, json, retryFinish, seatOf, send, withRoom } from "@/lib/pickred/server";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown } | null;
  if (!(await getAuthUser(request))) return fail(401, "not_logged_in");
  return withRoom(body?.roomId, async (room) => {
    const s = room.game_state;
    if (room.status !== "playing" || !s.match) return fail(409, "not_playing", "還沒開局，請用離開房間");
    const who = await seatOf(request, s, body?.playerId);
    if (who instanceof Response) return who;
    if (s.match.finished) return retryFinish(room);
    if (s.leaveRequest) return fail(409, "already_requested", "已經有人發起解散投票");
    const me = s.players.find((p) => p.id === who.playerId)!;
    const lr: PrLeaveRequest = { requesterId: me.id, requesterName: me.name, requesterSeat: me.seat, approvedBy: [], deniedBy: [] };
    const d = await decideLeave(room, s, { ...s, leaveRequest: lr });
    if (d.kind === "gone") return goneResponse(room.id);
    if (d.kind === "closed") return json({ ok: true, result: "granted", ...leaveView(lr, d.e) });
    const base = s.stateVersion;
    s.leaveRequest = lr;
    const sv = await saveGameStateIfUnchanged(room.id, base, s, "playing");
    const view = leaveView(lr, d.e);
    await send(room, [{ event: "pr_leave_request", payload: { ...view, result: "vote" } }], sv);
    return json({ ok: true, result: "vote", sv, ...view });
  });
}
