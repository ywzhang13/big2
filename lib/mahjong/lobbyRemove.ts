// 麻將等人階段「把一個人移出房間」：自己離開（/api/mahjong/leave）和房主踢人（/api/mahjong/kick，2026-12-02）共用。
// 判斷和寫入都在資料庫函式 mj_lobby_remove 的同一個交易裡（20261203_mj_lobby_seats.sql）：鎖住房間那一列，檢查、刪座位、交接房主、
// 作廢開局確認、記被踢名單、版本 +1 一次做完，做到一半失敗就整筆取消（原本「刪座位 → 條件寫入 → 失敗補回」的空檔沒有了，審伯 2026-12-03）。
// 開局、開局確認的存檔要版本對得上：離開先做完 → 開局撞到版本、重讀看到 3 人；開局先做完 → 這裡看到已開局、拒絕。
// 房裡沒人了函式直接刪房（一局都沒打，不寫對局紀錄），這裡再清這房的聊天、特效、觀戰資料。
import { lobbyRemove, StateConflictError } from "@/lib/mahjong/db";
import { mjBroadcast } from "@/lib/realtime/roomBroadcast";
import { mahjongLobbyEmptied } from "@/lib/records/close";
import { revokeDeparted } from "@/lib/spectate/waiting";

const ERRORS: Record<string, [number, string?]> = {
  not_in_room: [404],
  target_not_in_room: [404, "這位玩家已經不在房裡"],
  game_in_progress: [409],
  start_confirming: [409, "開局確認中，不能請人離開"],
  not_host: [403, "只有房主可以請人離開"],
  cannot_kick_self: [400, "不能請自己離開"],
};
const MAX_ATTEMPTS = 5;

/** actorUserId＝呼叫的人（登入帳號）；kickPlayerId 有給＝房主踢這個玩家，沒給＝自己離開。回傳要給前端的 Response */
export async function removeLobbySeat(roomId: string, actorUserId: string, kickPlayerId?: string): Promise<Response> {
  const kick = kickPlayerId !== undefined;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const r = await lobbyRemove(roomId, actorUserId, kickPlayerId ?? null);
      if ("error" in r) {
        const [status, message] = ERRORS[r.error] ?? [500];
        return Response.json(message ? { error: r.error, message } : { error: r.error }, { status });
      }
      try {
        if (r.closed) await mahjongLobbyEmptied(roomId, r.code);
        else {
          await mjBroadcast(r.code, "mj_player_left", { playerId: r.player_id, seat: r.seat, playerCount: r.player_count, hostId: r.host_id, ...(kick ? { kicked: true } : {}) });
          if (r.missing_ids) await mjBroadcast(r.code, "mj_start_cancelled", { reason: "seats_changed", missingIds: r.missing_ids });
        }
      } catch (e) {
        console.error(`[mj-leave] 房 ${roomId} ${kick ? "踢人" : "退出"}後清資料／廣播失敗（已成立）：`, e instanceof Error ? e.message : e);
      }
      // 收回所有觀戰者對他的同意、廣播觀戰區（B3，決策 283／285）；最後一人離開時關房已清觀戰資料
      if (!r.closed) {
        try {
          await revokeDeparted("mahjong", roomId, r.player_id, (payload) => mjBroadcast(r.code, "mj_spectators", payload));
        } catch (e) {
          console.error(`[mj-leave] 房 ${roomId} 收回對 ${r.player_id} 的觀戰同意失敗（已成立）：`, e instanceof Error ? e.message : e);
        }
      }
      return Response.json(kick ? { ok: true, hostId: r.host_id, playerCount: r.closed ? 0 : r.player_count } : { ok: true, hostId: r.host_id, closed: r.closed });
    } catch (e) {
      if (e instanceof StateConflictError) continue; // 資料庫因為搶鎖整筆取消：什麼都沒改，重做
      return Response.json({ error: "伺服器錯誤" }, { status: 500 });
    }
  }
  return Response.json({ error: "同時有太多動作，請再試一次" }, { status: 409 });
}
