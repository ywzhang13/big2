// 觀戰查房：等人中的房間（B1，決策 283 方案 A，老柯 2026-12-18）。四款共用（十三支、撿紅點、大老二走 lib/spectate/routes.ts，麻將走自己的 room 路由）。
// 原本等人中一律 409 not_started；改成回 200：status "waiting"、設定摘要、座位（含 K3 頭像）、觀戰區 viewers。
//   ・只在「本來要回 not_started」時才查：開打中、打完、不在的回應完全照舊
//   ・自己這桌照樣 403 own_table（等人中用座位表判斷）
//   ・等人中沒有手牌，回應只有名字、頭像、座位號、玩家編號（和開打中的查房同一套欄位），沒有帳號編號
//   ・canRequest 照實際狀態（B3 起等人中也能申請；沒綁帳號的座位沒人能同意，一律 false）
// B3（決策 283／285，老柯 2026-12-18）：等人中也能申請、同意、拒絕、收回、看管理清單——被申請的人改從座位表找（waitingSeats）。
//   同意記在「玩家編號」上，開打時四款都把座位表的玩家編號原樣帶進牌局，所以開打後同一份同意照樣有效。
//   等人中有人離開或被踢：收回所有觀戰者對他的同意並廣播觀戰區（revokeDeparted），不再佔 10 人名額。
//   看手牌（view）照舊只有開打後才行，等人中沒有手牌。
import { loadWaitingRoom, type LobbyGame, type WaitingSeat } from "@/lib/lobby/list";
import { viewersOf } from "@/lib/lobby/spectateCap";
import { spectateStatus, viewerCounts } from "@/lib/spectate/rules";
import { fail } from "@/lib/spectate/server";
import { loadRoomSpectate, nowMs, revokeSpectate } from "@/lib/spectate/store";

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
      ...spectateStatus(mine.find((r) => r.targetPlayerId === p.playerId), now), ...(p.userId ? {} : { canRequest: false }), viewerCount: counts[p.playerId] })),
  });
}

/** 等人中的座位（被申請、同意、收回時找人用）；不是等人中回 null（呼叫端回原本的錯誤） */
export async function waitingSeats(game: LobbyGame, roomId: string): Promise<WaitingSeat[] | null> {
  return (await loadWaitingRoom(game, roomId))?.seats ?? null;
}

/** 等人中有人離開或被踢（離開已成立之後呼叫）：收回所有觀戰者對他的同意；有收回就用 send 廣播觀戰區
 *  （payload 同 <遊戲>_spectators：剩下座位的各家人數＋viewers）。房間已關（座位查不到）就不廣播，關房會清觀戰資料。
 *  丟錯由呼叫端記錄（離開本身已成立，不能因為這裡失敗回錯） */
export async function revokeDeparted(game: LobbyGame, roomId: string, playerId: string,
  send: (payload: Record<string, unknown>) => Promise<void>): Promise<number> {
  const n = await revokeSpectate(roomId, playerId, null);
  if (n === 0) return 0;
  const seats = await waitingSeats(game, roomId);
  if (!seats) return n;
  const rows = await loadRoomSpectate(roomId);
  await send({ counts: viewerCounts(rows, seats.map((p) => p.playerId)), viewers: viewersOf(rows), serverNow: nowMs() });
  return n;
}
