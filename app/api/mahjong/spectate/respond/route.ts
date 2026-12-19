// 觀戰：被觀戰者同意／拒絕。POST { roomId, playerId, requestId, approve }（要是那個座位本人）
// 成功後在房間公開頻道廣播 mj_spectators（每位玩家的被觀戰人數＋觀戰區 viewers，決策 283 B2），觀戰者收到後重新查狀態。
// 同意時這桌已滿 10 位不同的觀戰者 → 409 spectate_full，申請維持 pending（K5，資料庫函式 mj_spectate_respond_capped 鎖桌再數）
import { loadRoom } from "@/lib/mahjong/db";
import { mjBroadcast } from "@/lib/realtime/roomBroadcast";
import { fail, mjSpectateTable } from "@/lib/spectate/server";
import { isUuid, viewerCounts } from "@/lib/spectate/rules";
import { loadRoomSpectate, nowMs, respondSpectate, revokeSpectate } from "@/lib/spectate/store";
import { viewersOf } from "@/lib/lobby/spectateCap";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const { roomId, playerId, requestId, approve } = body ?? {};
    if (typeof roomId !== "string" || typeof playerId !== "string" || typeof approve !== "boolean") return fail(400, "bad_request");
    const room = await loadRoom(roomId);
    const tb = await mjSpectateTable(room); // 開打後或等人中（B3）
    if (tb instanceof Response) return tb;
    const denied = await tb.ownerError(request, playerId);
    if (denied) return denied;
    if (!isUuid(requestId)) return fail(409, "not_pending");
    const r = await respondSpectate(roomId, playerId, requestId, approve);
    if (r === "full") return fail(409, "spectate_full");
    if (r !== "ok") return fail(409, "not_pending");
    // 審伯 B3 R1：同意寫進去之後再查一次座位（同 lib/spectate/routes.ts respond）：檢查通過後、寫入前他離開或被踢 → 收回剛寫的同意
    if (approve) {
      const seated = await mjSpectateTable(await loadRoom(roomId));
      if (seated instanceof Response || !seated.playerIds.includes(playerId)) {
        await revokeSpectate(roomId, playerId, requestId);
        return fail(403, "not_your_seat");
      }
    }
    const rows = await loadRoomSpectate(roomId);
    const counts = viewerCounts(rows, tb.playerIds);
    await mjBroadcast(room!.code, "mj_spectators", { counts, viewers: viewersOf(rows), serverNow: nowMs() }); // viewers：觀戰區（B2）
    return Response.json({ status: approve ? "approved" : "rejected" });
  } catch (err) {
    console.error("[mj-spectate] respond", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
