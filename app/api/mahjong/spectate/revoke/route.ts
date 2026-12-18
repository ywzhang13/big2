// 觀戰：被觀戰者收回同意。POST { roomId, playerId, requestId? }（沒帶 requestId＝收回全部；要是那個座位本人）
// 收回當下生效：觀戰者下一次讀視角就是 403 not_approved。成功後廣播 mj_spectators（各家人數＋觀戰區 viewers，決策 283 B2）。
import { loadRoom } from "@/lib/mahjong/db";
import { seatOwnerError } from "@/lib/account/access";
import { mjBroadcast } from "@/lib/realtime/roomBroadcast";
import { fail, startedState } from "@/lib/spectate/server";
import { isUuid, viewerCounts } from "@/lib/spectate/rules";
import { loadRoomSpectate, nowMs, revokeSpectate } from "@/lib/spectate/store";
import { viewersOf } from "@/lib/lobby/spectateCap";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const { roomId, playerId, requestId } = body ?? {};
    if (typeof roomId !== "string" || typeof playerId !== "string") return fail(400, "bad_request");
    if (requestId !== undefined && requestId !== null && !isUuid(requestId)) return fail(400, "bad_request");
    const room = await loadRoom(roomId);
    const s = startedState(room);
    if (s instanceof Response) return s;
    const denied = await seatOwnerError(request, s, playerId);
    if (denied) return denied;
    const revoked = await revokeSpectate(roomId, playerId, requestId ?? null);
    const rows = await loadRoomSpectate(roomId);
    const counts = viewerCounts(rows, s.players.map((p) => p.id));
    await mjBroadcast(room!.code, "mj_spectators", { counts, viewers: viewersOf(rows), serverNow: nowMs() }); // viewers：觀戰區（B2）
    return Response.json({ revoked });
  } catch (err) {
    console.error("[mj-spectate] revoke", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
