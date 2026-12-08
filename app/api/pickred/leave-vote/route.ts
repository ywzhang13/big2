// 撿紅點解散投票（規則同麻將，lib/pickred/leave.ts）：
//   POST { roomId, playerId, approve: boolean }：投票（發起者不能投；每人只留最後一票）
//   POST { roomId, playerId, check: true }：發起者「重新確認」——等待期間有人卡住超過 3 分鐘，用這個重新判斷能不能解散（結果沒變就不存檔、不廣播）
//   ・卡住的人（輪到他超過 3 分鐘沒動作）投的同意、不同意都不計；投票不是牌局動作，投了也不會恢復投票權
//   ・有投票權的人不同意 → 取消；沒卡住的其他人都同意 → 寫中途解散紀錄（只算打完的局）、關房
//   回 { ok, result: "vote" | "denied" | "granted", counted?, sv?, ...投票狀態 }；廣播 pr_leave_vote（成立時再加 pr_room_closed）
//   錯誤：400 bad_request、401、403 not_your_seat／cannot_vote_self／not_requester、409 no_request；房已關 410 ended
import { getAuthUser } from "@/lib/auth";
import { saveGameStateIfUnchanged } from "@/lib/pickred/db";
import { decideLeave } from "@/lib/pickred/dissolve";
import { leaveView } from "@/lib/pickred/leave";
import { fail, goneResponse, json, retryFinish, seatOf, send, withRoom } from "@/lib/pickred/server";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown; approve?: unknown; check?: unknown } | null;
  const check = body?.check === true;
  if (!check && typeof body?.approve !== "boolean") return fail(400, "bad_request");
  if (!(await getAuthUser(request))) return fail(401, "not_logged_in");
  return withRoom(body!.roomId, async (room) => {
    const s = room.game_state;
    if (room.status !== "playing" || !s.match) return fail(409, "no_request", "目前沒有解散投票");
    const who = await seatOf(request, s, body!.playerId);
    if (who instanceof Response) return who;
    if (s.match.finished) return retryFinish(room);
    if (!s.leaveRequest) return fail(409, "no_request", "目前沒有解散投票");
    const lr = { ...s.leaveRequest, approvedBy: [...s.leaveRequest.approvedBy], deniedBy: [...s.leaveRequest.deniedBy] };
    const me = s.players.find((p) => p.id === who.playerId)!;
    if (check) {
      if (lr.requesterId !== me.id) return fail(403, "not_requester", "只有發起者可以重新確認");
    } else {
      if (lr.requesterId === me.id) return fail(403, "cannot_vote_self", "發起者不用投票");
      // 每人只留最後一票：換票就拿掉先前那一票（卡住時按的不同意，恢復投票權後才不會變成撤不掉的否決）
      lr.approvedBy = lr.approvedBy.filter((x) => x !== me.id);
      lr.deniedBy = lr.deniedBy.filter((x) => x !== me.id);
      (body!.approve ? lr.approvedBy : lr.deniedBy).push(me.id);
    }
    const d = await decideLeave(room, s, { ...s, leaveRequest: lr });
    if (d.kind === "gone") return goneResponse(room.id);
    if (d.kind === "closed") return json({ ok: true, result: "granted", ...leaveView(lr, d.e) });
    const e = d.e;
    const counted = !check && !e.idle.some((x) => x.playerId === me.id);
    if (check && e.result === "vote") return json({ ok: true, result: "vote", ...leaveView(lr, e) }); // 重新確認、結果沒變：不存、不廣播
    const base = s.stateVersion;
    s.leaveRequest = e.result === "denied" ? null : lr;
    const sv = await saveGameStateIfUnchanged(room.id, base, s, "playing");
    const view = leaveView(lr, e);
    await send(room, [{ event: "pr_leave_vote", payload: { ...view, voterSeat: me.seat, approve: check ? null : body!.approve, counted, result: e.result } }], sv);
    return json({ ok: true, result: e.result, counted, sv, ...view });
  });
}
