// 觀戰：看某位「已同意」玩家的視角。GET ?roomId=…&target=<playerId>
// 每次都重新檢查同意（收回、房間結束後下一次就拿不到）。帶目標玩家的手牌；另外三家只有公開資料（暗槓照樣蓋牌），
// 目標正在眼牌時例外：再帶他看得到的三家手牌 gameState.opponentHands（和他本人 state 同一份；老闆 2026-10-31）。
// 同一位觀戰者、同一房每秒最多 10 次，超過 429 rate_limited（retryAfterMs）。
// 房間已經不在（打完、解散後關房）：照大老二（lib/spectate/big2.ts gone）回 410＋這場紀錄的摘要（名字、名次用的總分、胡放槍自摸次數；
// 沒有牌、沒有帳號 id），沒有紀錄才 404。關房時觀戰資料已刪，這裡不查同意（其他三款也一樣）；身分、限流照舊先擋。
import { loadRoom, toSpectatorGameState } from "@/lib/mahjong/db";
import { fail, spectatorUser, startedState } from "@/lib/spectate/server";
import { takeView, viewerCounts } from "@/lib/spectate/rules";
import { loadRoomSpectate, nowMs } from "@/lib/spectate/store";
import { endedResponse } from "@/lib/records/close";
import { settleSwapOnRead } from "../../swap/expire";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const roomId = q.get("roomId"), target = q.get("target");
    if (!roomId || !target) return fail(400, "bad_request");
    const user = await spectatorUser(request);
    if (user instanceof Response) return user;
    // 限流：在讀房間、讀觀戰資料之前就擋
    const wait = takeView(roomId, user.id, nowMs());
    if (wait > 0) return fail(429, "rate_limited", { retryAfterMs: wait });
    const room = await loadRoom(roomId);
    if (!room) return (UUID.test(roomId) ? await endedResponse("mahjong", { roomId }) : null) ?? fail(404, "room_not_found");
    const started = startedState(room);
    if (started instanceof Response) return started;
    let s = started;
    const t = s.players.find((p) => p.id === target);
    const rows = await loadRoomSpectate(roomId);
    const ok = !!t && rows.some((r) => r.spectatorId === user.id && r.targetPlayerId === target && r.status === "approved");
    if (!ok) return fail(403, "not_approved");
    // 換牌某一步過期了就順便結算（../../swap/expire.ts），和玩家送 timeout 一樣；只有已同意的觀戰者會觸發，失敗不擋觀戰
    try { s = await settleSwapOnRead(room!.id, room!.code, s); } catch (err) { console.error("[mj-spectate] view settle swap", err instanceof Error ? err.message : err); }
    return Response.json({
      roomId: room!.id,
      code: room!.code,
      status: room!.status,
      target: { playerId: t.id, name: t.name, seat: t.seat },
      spectatorCounts: viewerCounts(rows, s.players.map((p) => p.id)),
      gameState: toSpectatorGameState(s, t.id),
    });
  } catch (err) {
    console.error("[mj-spectate] view", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
