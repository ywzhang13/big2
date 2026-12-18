// 大老二等人階段「把一個人移出房間」：自己退出（/api/game/leave）和房主踢人（/api/game/kick，2026-12-02）共用。
// 判斷和寫入都在資料庫函式 big2_lobby_remove 的同一個交易裡（lib/big2/leaveStore.ts）：
//   要嘛人已經離開、房間回到等人（之後開局要重新確認，不會用舊的 4 人名單），要嘛牌局已經開始、這次離開被拒；做到一半失敗就整筆取消。
// 誰在呼叫（本人／房主本人）由路由先用入座憑證 seatKey 驗過；是不是房主在函式裡鎖住房間之後才判斷。
import { lobbyRemove } from "@/lib/big2/leaveStore";
import { broadcast } from "@/lib/broadcast";
import { clearBig2Social } from "@/lib/records/close";
import { mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import { revokeDeparted } from "@/lib/spectate/waiting";

const ERRORS: Record<string, [number, string?]> = {
  not_in_room: [404],
  target_not_in_room: [404, "這位玩家已經不在房裡"],
  game_in_progress: [409],
  start_confirming: [409, "開局確認中，不能請人離開"],
  not_host: [403, "只有房主可以請人離開"],
  cannot_kick_self: [400, "不能請自己離開"],
};

/** actorId＝呼叫的人（已驗過 seatKey）；kickId 有給＝房主踢這個玩家，沒給＝自己退出 */
export async function removeWaitingPlayer(roomId: string, actorId: string, kickId?: string): Promise<Response> {
  const kick = kickId !== undefined;
  try {
    const r = await lobbyRemove(roomId, actorId, kickId ?? actorId, kick);
    if ("error" in r) {
      const [status, message] = ERRORS[r.error] ?? [500];
      return Response.json(message ? { error: r.error, message } : { error: r.error }, { status });
    }
    if (r.closed) await clearBig2Social(roomId); // 最後一個人離開，房間已經刪掉
    else {
      await broadcast(r.code, "player_left", {
        playerId: r.player_id,
        seat: r.seat,
        playerCount: r.player_count,
        hostId: r.host_id,
        readyCheckCancelled: r.confirm_cancelled,
        ...(kick ? { kicked: true } : {}),
      });
      // 收回所有觀戰者對他的同意、廣播觀戰區 big2_spectators（B3，決策 283／285；頻道同 lib/spectate/big2.ts）。失敗只記錄，離開已成立
      try {
        await revokeDeparted("big2", roomId, r.player_id, (payload) => mjBroadcastBatch(r.code, [{ event: "big2_spectators", payload, channel: `big2-${r.code}` }]));
      } catch (e) {
        console.error(`[big2-leave] 房 ${roomId} 收回對 ${r.player_id} 的觀戰同意失敗（已成立）：`, e instanceof Error ? e.message : e);
      }
    }
    return Response.json(kick ? { ok: true, hostId: r.host_id, playerCount: r.closed ? 0 : r.player_count } : { ok: true, hostId: r.host_id, closed: r.closed });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
