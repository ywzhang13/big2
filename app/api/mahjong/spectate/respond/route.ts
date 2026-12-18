// 觀戰：被觀戰者同意／拒絕。POST { roomId, playerId, requestId, approve }（要是那個座位本人）
// 成功後在房間公開頻道廣播 mj_spectators（每位玩家的被觀戰人數＋觀戰區 viewers，決策 283 B2），觀戰者收到後重新查狀態。
// 同意時這桌已滿 10 位不同的觀戰者 → 409 spectate_full，申請維持 pending（K5，資料庫函式 mj_spectate_respond_capped 鎖桌再數）
import { loadRoom } from "@/lib/mahjong/db";
import { seatOwnerError } from "@/lib/account/access";
import { mjBroadcast } from "@/lib/realtime/roomBroadcast";
import { fail, startedState } from "@/lib/spectate/server";
import { isUuid, viewerCounts } from "@/lib/spectate/rules";
import { loadRoomSpectate, nowMs, respondSpectate } from "@/lib/spectate/store";
import { viewersOf } from "@/lib/lobby/spectateCap";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const { roomId, playerId, requestId, approve } = body ?? {};
    if (typeof roomId !== "string" || typeof playerId !== "string" || typeof approve !== "boolean") return fail(400, "bad_request");
    const room = await loadRoom(roomId);
    const s = startedState(room);
    if (s instanceof Response) return s;
    const denied = await seatOwnerError(request, s, playerId);
    if (denied) return denied;
    if (!isUuid(requestId)) return fail(409, "not_pending");
    const r = await respondSpectate(roomId, playerId, requestId, approve);
    if (r === "full") return fail(409, "spectate_full");
    if (r !== "ok") return fail(409, "not_pending");
    const rows = await loadRoomSpectate(roomId);
    const counts = viewerCounts(rows, s.players.map((p) => p.id));
    await mjBroadcast(room!.code, "mj_spectators", { counts, viewers: viewersOf(rows), serverNow: nowMs() }); // viewers：觀戰區（B2）
    return Response.json({ status: approve ? "approved" : "rejected" });
  } catch (err) {
    console.error("[mj-spectate] respond", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
