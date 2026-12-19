// 觀戰：申請看某位玩家的視角。POST { roomId, targetPlayerId }
// 30 秒內沒回應就失效；同一位觀戰者對同一位玩家，30 秒內只能申請一次（資料庫時間，見 20261030_mahjong_spectate.sql）。
// 這桌已滿 10 位不同的觀戰者、而且申請的人還沒在看這桌 → 409 spectate_full（K5）。
// 等人中也能申請（B3，決策 283／285）：被申請的人從座位表找。
// 成功後只通知被申請者（座位頻道 mj_spectate_request，帶申請者 LINE 本名、頭像，不帶帳號 id）。
import { loadRoom } from "@/lib/mahjong/db";
import { mjBroadcast } from "@/lib/realtime/roomBroadcast";
import { fail, mjSpectateTable, spectatorUser } from "@/lib/spectate/server";
import { loadRoomSpectate, nowMs, requestSpectate } from "@/lib/spectate/store";
import { spectateFull } from "@/lib/lobby/spectateCap";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const roomId = body?.roomId, targetPlayerId = body?.targetPlayerId;
    if (typeof roomId !== "string" || typeof targetPlayerId !== "string") return fail(400, "bad_request");
    const user = await spectatorUser(request);
    if (user instanceof Response) return user;
    const room = await loadRoom(roomId);
    const tb = await mjSpectateTable(room);
    if (tb instanceof Response) return tb;
    if (await tb.atTable(user.id)) return fail(403, "own_table");
    if (!tb.playerIds.includes(targetPlayerId)) return fail(400, "bad_target");

    const rows = await loadRoomSpectate(roomId);
    if (spectateFull(rows, user.id)) return fail(409, "spectate_full");

    const name = user.displayName ?? "LINE 使用者";
    const avatarUrl = user.pictureUrl?.startsWith("https://") ? user.pictureUrl : null;
    const r = await requestSpectate(roomId, user.id, targetPlayerId, name, avatarUrl);
    const serverNow = nowMs();
    if (!r.ok) {
      if (r.reason === "already_approved") return fail(409, "already_approved", { serverNow });
      if (r.reason === "already_pending") return fail(409, "already_pending", { expiresAt: r.until, serverNow });
      return fail(429, "cooldown", { cooldownUntil: r.until, serverNow });
    }
    await mjBroadcast(room!.code, "mj_spectate_request", {
      playerId: targetPlayerId, requestId: r.requestId, name, avatarUrl, expiresAt: r.expiresAt, serverNow,
    });
    return Response.json({ status: "pending", expiresAt: r.expiresAt, serverNow });
  } catch (err) {
    console.error("[mj-spectate] request", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
