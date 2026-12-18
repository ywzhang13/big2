// 觀戰查房：等人中的房間（B1，決策 283 方案 A，老柯 2026-12-18）。四款共用（十三支、撿紅點、大老二走 lib/spectate/routes.ts，麻將走自己的 room 路由）。
// 原本等人中一律 409 not_started；改成回 200：status "waiting"、設定摘要、座位（含 K3 頭像）、觀戰區 viewers。
//   ・只在「本來要回 not_started」時才查：開打中、打完、不在的回應完全照舊
//   ・自己這桌照樣 403 own_table（等人中用座位表判斷）
//   ・等人中沒有手牌，回應只有名字、頭像、座位號、玩家編號（和開打中的查房同一套欄位），沒有帳號編號
//   ・canRequest 先一律 false：等人中的申請、同意是 B3（下一張卡），開放前按了也會 409 not_started
import { loadWaitingRoom, type LobbyGame } from "@/lib/lobby/list";
import { viewersOf } from "@/lib/lobby/spectateCap";
import { spectateStatus, viewerCounts } from "@/lib/spectate/rules";
import { fail } from "@/lib/spectate/server";
import { loadRoomSpectate, nowMs } from "@/lib/spectate/store";

/** 等人中 → 查房回應（200，或自己這桌 403）；不是等人中 → null（呼叫端回原本的錯誤）。userId＝已驗過身分的觀戰者 */
export async function waitingRoomResponse(game: LobbyGame, room: { id: string; code: string }, userId: string): Promise<Response | null> {
  const w = await loadWaitingRoom(game, room.id);
  if (!w) return null;
  if (w.seats.some((p) => p.userId === userId)) return fail(403, "own_table");
  const rows = await loadRoomSpectate(room.id);
  const now = nowMs();
  const counts = viewerCounts(rows, w.seats.map((p) => p.playerId));
  const mine = rows.filter((r) => r.spectatorId === userId);
  return Response.json({
    roomId: room.id, code: room.code, serverNow: now, status: "waiting", settings: w.settings, viewers: viewersOf(rows),
    players: w.seats.map((p) => ({ playerId: p.playerId, name: p.name, avatarUrl: p.avatarUrl, seat: p.seat,
      ...spectateStatus(mine.find((r) => r.targetPlayerId === p.playerId), now), canRequest: false, viewerCount: counts[p.playerId] })),
  });
}
