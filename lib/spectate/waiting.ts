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
import { loadRoomSummary, loadWaitingRoom, type LobbyGame, type WaitingSeat } from "@/lib/lobby/list";
import { viewersOf } from "@/lib/lobby/spectateCap";
import { spectateStatus, viewerCounts } from "@/lib/spectate/rules";
import { fail } from "@/lib/spectate/server";
import { loadRoomSpectate, nowMs, revokeSpectate } from "@/lib/spectate/store";

/** 房間畫面要的欄位（決策 287，四款同一組名字；等人中、開打中的查房都帶）：
 *   hostSeat     房主坐的座位號（0～3；找不到 null）
 *   settings     設定摘要，和大廳列表同一份
 *   round／totalRounds  第幾／共幾（等人中 null）；單位看 roundUnit：
 *                "hand"＝局（十三支、大老二、撿紅點：第 3/8 局）；"wind"＝圈（麻將：第 2/4 圈，連莊會多打，總局數沒有定數）
 *   handInRound  麻將圈內第幾局（其他款、等人中 null）
 *  summary 是 null（查不到摘要）時全部給 null，不擋查房 */
export function roomScreenFields(summary: Awaited<ReturnType<typeof loadRoomSummary>>, game: LobbyGame) {
  const p = summary?.progress ?? null;
  const mj = p && "game" in p ? p : null, hand = p && "hand" in p ? p : null;
  return {
    hostSeat: summary?.hostSeat ?? null,
    settings: summary?.settings ?? null,
    round: mj ? mj.round : hand ? hand.hand : null,
    totalRounds: mj ? mj.totalRounds : hand ? hand.total : null,
    roundUnit: game === "mahjong" ? "wind" : "hand",
    handInRound: mj ? mj.game : null,
  };
}

/** 開打中的查房多帶的欄位（同 roomScreenFields）。只是畫面資訊：查失敗記錄、全部給 null，查房照常回（觀戰申請不受影響） */
export async function playingRoomFields(game: LobbyGame, roomId: string) {
  try {
    return roomScreenFields(await loadRoomSummary(game, roomId), game);
  } catch (err) {
    console.error(`[spectate-room] ${game} 房 ${roomId} 讀房間摘要失敗（欄位先給 null）：`, err instanceof Error ? err.message : err);
    return roomScreenFields(null, game);
  }
}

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
    roomId: room.id, code: room.code, serverNow: now, status: "waiting", ...roomScreenFields(w, game), viewers: viewersOf(rows),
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
