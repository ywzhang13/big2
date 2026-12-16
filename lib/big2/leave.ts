// 大老二解散投票（決策 136、139，老柯 2026-12-14）。規則直接用撿紅點那一份（lib/pickred/leave.ts），這裡只換成大老二的「現在輪到誰」：
//   ・出牌中：輪到的那家；局間（等下一局）：還沒按下一局的每一家。輪到他超過 3 分鐘沒動作就不計票
//   ・「從什麼時候開始等」＝big2_rooms.last_action_at，資料庫在發牌、出牌、過、按下一局時更新（20261214_big2_vote.sql）；發起、投票不算動作
// 投票存在 big2_rooms.leave_request，寫入都綁 row_version，被別人搶先就重讀重判，所以和出牌、發牌、別人投票同時發生也不會漏票。
// 成立就直接關房（close_room_with_record：同一個交易比對版本、寫中途解散紀錄、刪房），只會成立一次；沒打完的那局不算，已扣的房卡不退。
import { getAuthUser } from "@/lib/auth";
import { finishBig2Match } from "@/lib/big2/finish";
import { big2Final, isBig2MatchOver } from "@/lib/big2/match";
import { loadRoomPlayers, loadRoomState, roomHistory } from "@/lib/big2/roomStore";
import { notLoggedIn, seatDenied } from "@/lib/big2/seatAuth";
import { updateRoomIf } from "@/lib/big2/startConfirmStore";
import { broadcast } from "@/lib/broadcast";
import { evaluateLeave, leaveView, type LeaveEval, type PrLeaveRequest } from "@/lib/pickred/leave";
import { closeBig2Room, endedResponse } from "@/lib/records/close";
import { big2RoomBaseScore } from "@/lib/big2/scoring";

type Room = NonNullable<Awaited<ReturnType<typeof loadRoomState>>>;
type Players = NonNullable<Awaited<ReturnType<typeof loadRoomPlayers>>>;
const MAX_ATTEMPTS = 8;
const fail = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

/** 用撿紅點的規則判斷這次投票：把大老二的房間擺成它看得懂的樣子（它只看輪到誰、誰按了下一局、最後動作時間） */
function evaluate(room: Room, players: Players, lr: PrLeaveRequest, now: number): LeaveEval {
  return evaluateLeave({
    players: players.map((p) => ({ id: p.player_id, name: p.name, seat: p.seat })),
    match: { finished: false },
    hand: { phase: room.status === "playing" ? "play" : "settled", current: room.current_turn },
    nextReady: room.ready_players ?? [],
    lastActionAt: room.last_action_at ? Date.parse(room.last_action_at) : null,
    leaveRequest: lr,
  } as unknown as Parameters<typeof evaluateLeave>[0], now)!;
}

/** 讀狀態用：進行中的投票，沒有（或整場已經打完）＝null */
export function leaveVoteView(room: Room, players: Players) {
  const lr = room.leave_request as PrLeaveRequest | null | undefined;
  return lr && !isBig2MatchOver(room) ? leaveView(lr, evaluate(room, players, lr, Date.now())) : null;
}

/** 發起、投票、重新確認共用：登入 → 座位本人 → 這場還在打，才交給 decide 算出新的投票；被別人搶先就重讀再來 */
async function vote(request: Request, roomId: string, playerId: string, seatKey: unknown,
  decide: (lr: PrLeaveRequest | null, me: Players[number]) => PrLeaveRequest | Response,
  event: "leave_request" | "leave_vote", approve: boolean | null): Promise<Response> {
  if (!(await getAuthUser(request))) return notLoggedIn();
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const denied = await seatDenied(request, roomId, playerId, seatKey);
    if (denied) return (await endedResponse("big2", { roomId })) ?? denied;
    const room = await loadRoomState(roomId), players = await loadRoomPlayers(roomId);
    const me = players?.find((p) => p.player_id === playerId);
    if (!room || !players || !me) continue; // 剛好在這時關房：下一圈回 410
    if (room.status !== "playing" && room.status !== "finished") return fail(409, "not_playing", "還沒開局，請用離開房間");
    if (room.total_hands == null) return fail(409, "old_room", "這間房不能解散"); // 舊版開的房沒有總結算，照舊
    if (isBig2MatchOver(room)) { // 最後一局剛好打完：正常結束，不算解散
      await finishBig2Match(roomId);
      return (await endedResponse("big2", { roomId })) ?? fail(409, "match_over", "這場已經打完了");
    }
    const lr = decide((room.leave_request as PrLeaveRequest | null | undefined) ?? null, me);
    if (lr instanceof Response) return lr;
    const e = evaluate(room, players, lr, Date.now()), view = leaveView(lr, e);
    const rowVersion = Number(room.row_version);
    if (e.result === "granted") {
      if (!(await closeBig2Room(room, players, "dissolved", { rowVersion }))) continue; // 有人搶先動了或先關了：重讀重判
      const history = roomHistory(room);
      const final = history.length ? big2Final(players.map((p) => ({ seat: p.seat, playerName: p.name })), { totalHands: room.total_hands, baseScore: big2RoomBaseScore(room), history }) : undefined;
      return Response.json({ ok: true, result: "granted", ...view, final });
    }
    const check = event === "leave_vote" && approve === null;
    if (check && e.result === "vote") return Response.json({ ok: true, result: "vote", ...view }); // 重新確認、結果沒變：不存、不廣播
    const sv = await updateRoomIf(roomId, rowVersion, ["playing", "finished"], { leave_request: e.result === "denied" ? null : lr });
    if (sv === null) continue;
    const counted = event === "leave_vote" ? { counted: !check && !e.idle.some((x) => x.playerId === playerId) } : {};
    await broadcast(room.code, event, { ...view, result: e.result, ...(event === "leave_vote" ? { voterSeat: me.seat, approve, ...counted } : {}) }, sv);
    return Response.json({ ok: true, result: e.result, ...counted, sv, ...view });
  }
  return fail(409, "busy", "同時有太多動作，請再試一次");
}

/** 發起：發起人算同意；另外三家都卡住時當場成立 */
export const requestLeave = (request: Request, roomId: string, playerId: string, seatKey: unknown) =>
  vote(request, roomId, playerId, seatKey, (lr, me) => lr ? fail(409, "already_requested", "已經有人發起解散投票")
    : { requesterId: me.player_id, requesterName: me.name, requesterSeat: me.seat, approvedBy: [], deniedBy: [] }, "leave_request", null);

/** 投票（每人只留最後一票）；approve＝null 是發起人定時重新確認 */
export const voteLeave = (request: Request, roomId: string, playerId: string, seatKey: unknown, approve: boolean | null) =>
  vote(request, roomId, playerId, seatKey, (lr) => {
    if (!lr) return fail(409, "no_request", "目前沒有解散投票");
    if (approve === null) return lr.requesterId === playerId ? lr : fail(403, "not_requester", "只有發起者可以重新確認");
    if (lr.requesterId === playerId) return fail(403, "cannot_vote_self", "發起者不用投票");
    const rest = (ids: string[]) => ids.filter((x) => x !== playerId);
    return { ...lr, approvedBy: [...rest(lr.approvedBy), ...(approve ? [playerId] : [])], deniedBy: [...rest(lr.deniedBy), ...(approve ? [] : [playerId])] };
  }, "leave_vote", approve);
