// 大老二等人階段「把一個人移出房間」：自己退出（/api/game/leave）和房主踢人（/api/game/kick，2026-12-02）共用。
// 原本寫在 leave 路由裡（老闆 2026-10-24、審伯 2026-10-24），搬過來後流程不變：
//   先用 row_version 做條件寫入佔住房間（同時開始發牌時只有一邊成功）；房主退出就交給最早加入、還在房裡的人；
//   準備確認中有人退出 → 取消準備確認、回到等人；再刪掉座位、廣播 player_left。房裡沒人了就關房（不寫對局紀錄）。
// 踢人多的規則（老闆 2026-12-02）：只能在等人（waiting）而且還沒進開局確認（ready_check）時踢；只有房主能踢、不能踢自己；
//   被踢的玩家 id 記進 big2_rooms.kicked_ids，join 看到就回 403 kicked；廣播 player_left 多帶 kicked: true。
// 誰在呼叫（本人／房主本人）由路由先用入座憑證 seatKey 驗過；這裡在每次重讀後再確認房主沒換人。
import { claimRoom, deletePlayer, loadPlayers, loadRoom } from "@/lib/big2/leaveStore";
import { closeRoom } from "@/lib/records/store";
import { broadcast } from "@/lib/broadcast";

const res = (status: number, body: Record<string, unknown>) => Response.json(body, { status });
const MAX_ATTEMPTS = 5;

/** actorId＝呼叫的人（已驗過 seatKey）；kickId 有給＝房主踢這個玩家，沒給＝自己退出 */
export async function removeWaitingPlayer(roomId: string, actorId: string, kickId?: string): Promise<Response> {
  const kick = kickId !== undefined;
  const targetId = kick ? kickId : actorId;
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const room = await loadRoom(roomId);
      if (!room) return res(404, { error: "not_in_room" });
      const players = await loadPlayers(roomId);
      if (!players.some((p) => p.player_id === actorId)) return res(404, { error: "not_in_room" });
      const played = room.scores && Object.keys(room.scores).length > 0; // 已經打過至少一場
      if ((room.status !== "waiting" && room.status !== "ready_check") || played) return res(409, { error: "game_in_progress" });
      if (kick) {
        if (room.host_id !== actorId) return res(403, { error: "not_host", message: "只有房主可以請人離開" });
        if (room.status === "ready_check") return res(409, { error: "start_confirming", message: "開局確認中，不能請人離開" });
        if (kickId === actorId) return res(400, { error: "cannot_kick_self", message: "不能請自己離開" });
      }
      const target = players.find((p) => p.player_id === targetId);
      if (!target) return res(404, { error: kick ? "target_not_in_room" : "not_in_room" });

      const rest = players.filter((p) => p.player_id !== targetId); // 最早加入的在前
      const wasHost = room.host_id === targetId;
      const hostId = wasHost ? (rest[0]?.player_id ?? null) : room.host_id;
      const patch: Record<string, unknown> = { status: "waiting", ready_players: [], start_confirm: null }; // 準備確認中有人走 → 回到等人
      const c = room.status === "ready_check" ? room.start_confirm : null;
      if (c) patch.last_start_confirm = { reason: "seats_changed", missingIds: c.seatIds.filter((id) => !c.readyIds.includes(id)), at: Date.now() }; // 開局確認作廢的原因
      if (wasHost && hostId) patch.host_id = hostId;
      if (kick) {
        const list = Array.isArray(room.kicked_ids) ? room.kicked_ids : [];
        patch.kicked_ids = list.includes(targetId) ? list : [...list, targetId];
      }
      const newVersion = await claimRoom(roomId, room.row_version, patch);
      if (newVersion === null) continue; // 中間有人動過（例如開始發牌、發起開局確認）：重讀再判斷

      await deletePlayer(roomId, targetId);
      if (rest.length === 0) {
        await closeRoom("big2", roomId, null, { rowVersion: newVersion }); // 最後一個人走了：關房，不寫紀錄（踢人時房主還在，不會走到這裡）
      } else {
        await broadcast(room.code, "player_left", {
          playerId: targetId,
          seat: target.seat,
          playerCount: rest.length,
          hostId,
          readyCheckCancelled: room.status === "ready_check",
          ...(kick ? { kicked: true } : {}),
        });
      }
      return Response.json(kick ? { ok: true, hostId, playerCount: rest.length } : { ok: true, hostId, closed: rest.length === 0 });
    }
    return res(409, { error: "同時有太多動作，請再試一次" });
  } catch {
    return res(500, { error: "伺服器錯誤" });
  }
}
