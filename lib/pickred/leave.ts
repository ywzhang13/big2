// 撿紅點解散投票的規則（老柯 2026-12-09；老闆決策第 3 條「跟麻將一樣」）。照抄 lib/mahjong/leave/rules.ts 的判斷，只把「輪到誰」換成撿紅點的。純函式。
//   ・輪到某位玩家做牌局動作，從輪到他開始超過 IDLE_VOTE_MS（3 分鐘）還沒做，他就失去投票權；乖乖等別人出牌的人不算卡住（不用十三支「看自己最後動作」的算法）
//   ・「輪到他的牌局動作」（阿妍程式地圖 ④）：
//       切牌：莊家
//       重洗確認：有資格重洗、還沒回覆的人
//       出牌、選吃哪一張：輪到的那家
//       這局結算、整場還沒打完：還沒按「下一局」的每一家
//       異常局：沒有人（伺服器記錄後停住，只能解散；要全員同意）
//   ・「從輪到他開始」＝牌局最後一次有效動作的時間 lastActionAt（開場時設好；切牌、重洗回覆、出牌、選牌、按下一局都會更新）。
//     輪到他之後牌局就停在等他，所以最後一次動作的時間就是輪到他的時間；有好幾家同時要決定時，任何一家先動都會重新起算（只會更晚判卡住）
//   ・卡住的人一做牌局動作，lastActionAt 更新、立刻恢復投票權；發起、投票、聊天、互動都不算牌局動作
//   ・只在發起、投票、發起者重新確認時判斷；時間到了不會自己解散。至少要有一位有投票權的人同意（發起者本人有投票權就算）
//   ・有投票權的人按不同意 → 取消；卡住的人投的同意、不同意都不計
import type { PickredGameState } from "./db";
import type { Seat } from "./score";

/** 輪到他超過多久沒動作就不計票（毫秒）：3 分鐘（同麻將） */
export const IDLE_VOTE_MS = 3 * 60 * 1000;

export interface PrLeaveRequest {
  requesterId: string;
  requesterName: string;
  requesterSeat: Seat;
  approvedBy: string[]; // 不含發起者（發起者本人算同意，另外看 requesterIdle）
  deniedBy: string[];
}

export interface LeaveEval {
  result: "granted" | "denied" | "vote";
  needed: number;            // 需要同意的人數（有投票權的其他玩家）
  approvedCount: number;     // 其中已經同意的
  deniedCount: number;       // 有投票權的人裡按不同意的
  idle: { playerId: string; seat: number; name: string; idleMs: number }[]; // 輪到他超過時間沒動作、不計票的其他玩家
  requesterIdle: boolean;
  activityUnknown: boolean;  // 沒有牌局動作時間（不會發生：開場就設好；保留欄位和麻將一樣）
}

type S = Pick<PickredGameState, "players" | "match" | "hand" | "nextReady" | "lastActionAt" | "leaveRequest">;

/** 現在輪到這位玩家做牌局動作嗎 */
export function owesAction(s: S, playerId: string): boolean {
  const p = s.players.find((x) => x.id === playerId);
  const h = s.hand;
  if (!p || !h || !s.match || s.match.finished) return false;
  switch (h.phase) {
    case "cut": return h.dealer === p.seat;
    case "redeal": return !!h.redeal?.eligible[p.seat] && !h.redeal.continued.includes(p.seat);
    case "play":
    case "choose": return h.current === p.seat;
    case "settled": return !(s.nextReady ?? []).includes(playerId);
    default: return false; // anomaly
  }
}

export function evaluateLeave(s: S, now: number): LeaveEval | null {
  const lr = s.leaveRequest;
  if (!lr) return null;
  const last = s.lastActionAt ?? null;
  const waited = last === null ? 0 : now - last;
  const stuck = (pid: string) => last !== null && waited > IDLE_VOTE_MS && owesAction(s, pid);
  const others = s.players.filter((p) => p.id !== lr.requesterId);
  const idle = others.filter((p) => stuck(p.id)).map((p) => ({ playerId: p.id, seat: p.seat, name: p.name, idleMs: waited }));
  const eligible = others.filter((p) => !stuck(p.id));
  const approved = eligible.filter((p) => lr.approvedBy.includes(p.id));
  const deniedCount = eligible.filter((p) => lr.deniedBy.includes(p.id)).length;
  const requesterIdle = stuck(lr.requesterId);
  let result: LeaveEval["result"] = "vote";
  if (deniedCount > 0) result = "denied";
  else if (approved.length === eligible.length && (!requesterIdle || approved.length > 0)) result = "granted";
  return { result, needed: eligible.length, approvedCount: approved.length, deniedCount, idle, requesterIdle, activityUnknown: last === null };
}

/** 回給前端的投票狀態（回應、廣播、state 都用這個形狀；同麻將 leave-vote 的 view） */
export const leaveView = (lr: PrLeaveRequest, e: LeaveEval) => ({
  requesterSeat: lr.requesterSeat, requesterName: lr.requesterName,
  approvedIds: lr.approvedBy, deniedIds: lr.deniedBy,
  needed: e.needed, approvedCount: e.approvedCount, deniedCount: e.deniedCount,
  idleSeats: e.idle.map((x) => ({ seat: x.seat, name: x.name, idleSec: Math.floor(x.idleMs / 1000) })),
  idleAfterSec: IDLE_VOTE_MS / 1000, requesterIdle: e.requesterIdle,
});
