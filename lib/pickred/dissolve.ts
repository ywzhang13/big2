// 撿紅點解散投票的共用流程（發起、投票、發起者重新確認都走這裡）：判斷 → 成立就原子關房。照抄 lib/mahjong/leave/dissolve.ts 的做法：
//   ・關房用 close_room_with_record，同一個交易裡比對牌局版本、寫中途解散紀錄（只算已經打完的局）、刪房；
//     判斷之後卡住的人剛好出牌（版本變了）→ changed，什麼都沒改 → 丟 StateConflictError，withRoom 重讀重判（他已經恢復投票權）
//   ・投票本身先不存檔：成立就直接關房，所以不會有「投票成立但房還沒關」的中間狀態；關房丟錯 → 這次請求失敗、什麼都沒改，重按就好
//   ・房卡：扣卡只在開打時（saveAndAnnounce），解散不退也不多扣
import { StateConflictError, type PickredGameState, type PrRoom } from "./db";
import { evaluateLeave, leaveView, type LeaveEval } from "./leave";
import { finishMatch } from "./server";
import { clock } from "./startConfirm";

export type Decision =
  | { kind: "closed"; e: LeaveEval }   // 解散成立、這次把房關掉了（紀錄已寫、已廣播）
  | { kind: "gone" }                   // 房間已經不在（別的請求先關了）
  | { kind: "keep"; e: LeaveEval };    // 不解散（投票中或被否決）：呼叫端照常存檔、廣播

/** evalState：這次發起／投票套用後的狀態（含 leaveRequest）；base：讀出來的狀態（版本號用它） */
export async function decideLeave(room: Pick<PrRoom, "id" | "code">, base: PickredGameState, evalState: PickredGameState): Promise<Decision> {
  const e = evaluateLeave(evalState, clock.now())!;
  if (e.result !== "granted") return { kind: "keep", e };
  const lr = evalState.leaveRequest!;
  const r = await finishMatch(room, { ...evalState, leaveRequest: null }, base.stateVersion, "dissolved",
    [{ event: "pr_leave_vote", payload: { ...leaveView(lr, e), voterSeat: null, approve: null, result: "granted" } }]);
  if (r === "changed") throw new StateConflictError();
  if (r === "closed") return { kind: "closed", e };
  return { kind: "gone" };
}
