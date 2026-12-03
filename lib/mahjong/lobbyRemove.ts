// 麻將等人階段「把一個人移出房間」：自己離開（/api/mahjong/leave）和房主踢人（/api/mahjong/kick，2026-12-02）共用。
// 原本寫在 leave 路由裡（老闆 2026-10-24、審伯 2026-10-24），搬過來後行為不變：
// 和開局同時送時只能有一邊成功，順序是「先刪座位、再用大廳狀態版本做條件寫入」：
//   ・開局在刪座位之前讀到 4 個座位 → 它存檔用的是舊版本；我們先寫入，它就衝突重讀、看到 3 人而不開局；
//     它先寫入（已開局），我們的條件寫入失敗 → 把座位補回去、回 409，牌局 4 人都在。
//   ・開局在刪座位之後才讀座位 → 只看到 3 人，不會開局。
// 房主離開就把房主交給最早加入、還在房裡的人（同一個條件寫入一起換）；房裡沒人了就關房（一局都沒打，不寫對局紀錄）。
// 沒有成功（錯誤、連續衝突、開局搶先）一律先補回座位再回錯誤，房主不變。
// 踢人多的規則（老闆 2026-12-02）：只有房主能踢、不能踢自己、只能在等人而且還沒進開局確認時踢；
//   被踢的帳號記進大廳狀態 kickedUserIds（join 看到就回 403 kicked；開局後可以照常申請觀戰），廣播 mj_player_left 多帶 kicked: true。
import { claimLobbyForLeave, deletePlayer, insertPlayer, loadLobbySeats, loadRoom, StateConflictError } from "@/lib/mahjong/db";
import { mjBroadcast } from "@/lib/mahjong/broadcast";
import { closeMahjongRoom } from "@/lib/records/close";
import type { MahjongGameState } from "@/lib/mahjong/gameState";

const err = (status: number, error: string, message?: string) => Response.json(message ? { error, message } : { error }, { status });
const notInRoom = () => err(404, "not_in_room");
const inProgress = () => err(409, "game_in_progress");
const MAX_ATTEMPTS = 5;

type Seat = { player_id: string; name: string; seat: number; user_id: string | null };
type RemovedSeat = Seat & { room_id: string };

/**
 * 把一個座位移出等人房。actorUserId＝呼叫的人（登入帳號）；kickPlayerId 有給＝房主踢這個玩家，沒給＝自己離開。
 * 回傳要給前端的 Response。
 */
export async function removeLobbySeat(roomId: string, actorUserId: string, kickPlayerId?: string): Promise<Response> {
  const kick = kickPlayerId !== undefined;
  // 座位刪掉之後、條件寫入成功之前，任何一條沒走到成功回應的路（一般錯誤、連續版本衝突、開局搶先、踢人條件變了）
  // 都要先把座位補回去再回錯誤；房主（host_id）只在條件寫入成功時才會換，失敗時不會被改（審伯 2026-10-24）
  let removed: RemovedSeat | null = null;
  const restoreSeat = async () => {
    if (!removed) return;
    const row = removed;
    removed = null;
    await insertPlayer(row).catch((e) => console.error(`[mj-leave] 房 ${row.room_id} 補回座位失敗：`, e instanceof Error ? e.message : e));
  };
  /** 踢人才有的檢查（房主本人、還沒進開局確認）；不符合回錯誤 Response，符合回 null */
  const kickBlock = (cur: { host_id: string | null; game_state: unknown }, me: Seat): Response | null => {
    if (!kick) return null;
    if (cur.host_id !== me.player_id) return err(403, "not_host", "只有房主可以請人離開");
    if ((cur.game_state as { startConfirm?: unknown } | null)?.startConfirm) return err(409, "start_confirming", "開局確認中，不能請人離開");
    return null;
  };
  try {
    const room = await loadRoom(roomId, { fresh: true });
    if (!room) return notInRoom();
    const seats = await loadLobbySeats(roomId);
    const me = seats.find((p) => p.user_id === actorUserId);
    if (!me) return notInRoom();
    if (room.status !== "waiting") return inProgress();
    const blocked = kickBlock(room, me);
    if (blocked) return blocked;
    let target: Seat = me;
    if (kick) {
      if (kickPlayerId === me.player_id) return err(400, "cannot_kick_self", "不能請自己離開");
      const t = seats.find((p) => p.player_id === kickPlayerId);
      if (!t) return err(404, "target_not_in_room", "這位玩家已經不在房裡");
      target = t;
    }

    if ((await deletePlayer(roomId, target.player_id)) === 0) return kick ? err(404, "target_not_in_room", "這位玩家已經不在房裡") : notInRoom(); // 同時有另一個動作已經刪了
    removed = { room_id: roomId, player_id: target.player_id, name: target.name, seat: target.seat, user_id: target.user_id };

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const cur = attempt === 0 ? room : await loadRoom(roomId, { fresh: true });
      if (!cur) return Response.json({ ok: true, hostId: null, closed: true }); // 房間已被關掉（最後一個人同時退出）
      if (cur.status !== "waiting") {
        // 開局搶先存檔了（讀到的還是 4 人）：座位補回去，讓牌局和座位一致
        await restoreSeat();
        return inProgress();
      }
      const kb = attempt === 0 ? null : kickBlock(cur, me); // 重讀後房主換人、或開局確認剛成立：這次踢人不成立
      if (kb) { await restoreSeat(); return kb; }
      const rest = (await loadLobbySeats(roomId)).filter((p) => p.player_id !== target.player_id); // 最早加入的在前
      const newHost = cur.host_id === target.player_id ? rest[0]?.player_id : undefined;
      const lobby = { ...((cur.game_state as unknown as Record<string, unknown> | null) ?? {}) };
      // 開局確認中有人退出：這次確認作廢（座位變了），記下原因和還沒按的人，房主要重新按開始（lib/mahjong/startConfirm.ts）
      const sc = lobby.startConfirm as { seatIds: string[]; readyIds: string[] } | null | undefined;
      if (sc) { lobby.startConfirm = null; lobby.lastStartConfirm = { reason: "seats_changed", missingIds: sc.seatIds.filter((id) => !sc.readyIds.includes(id)), at: Date.now() }; }
      if (kick && target.user_id) {
        const list = Array.isArray(lobby.kickedUserIds) ? (lobby.kickedUserIds as string[]) : [];
        if (!list.includes(target.user_id)) lobby.kickedUserIds = [...list, target.user_id];
      }
      try {
        await claimLobbyForLeave(roomId, lobby.stateVersion as number | undefined, lobby, newHost);
      } catch (e) {
        if (e instanceof StateConflictError) continue; // 版本被別的動作改了：重讀再判斷
        throw e;
      }
      removed = null; // 條件寫入成功：已經成立，之後的關房、廣播失敗也不補回座位、照樣回成功
      const hostId = newHost ?? (cur.host_id === target.player_id ? null : cur.host_id);
      try {
        if (rest.length === 0) {
          // 最後一個人走了：關房（還在大廳、一局都沒打 → 不寫對局紀錄；關房失敗之後由閒置清理再關）
          await closeMahjongRoom(roomId, room.code, lobby as unknown as MahjongGameState, "dissolved", { stateVersion: lobby.stateVersion as number });
        } else {
          await mjBroadcast(room.code, "mj_player_left", { playerId: target.player_id, seat: target.seat, playerCount: rest.length, hostId, ...(kick ? { kicked: true } : {}) });
          if (sc) await mjBroadcast(room.code, "mj_start_cancelled", { reason: "seats_changed", missingIds: (lobby.lastStartConfirm as { missingIds: string[] }).missingIds });
        }
      } catch (e) {
        console.error(`[mj-leave] 房 ${roomId} ${kick ? "踢人" : "退出"}後關房／廣播失敗（已成立）：`, e instanceof Error ? e.message : e);
      }
      return kick ? Response.json({ ok: true, hostId, playerCount: rest.length }) : Response.json({ ok: true, hostId, closed: rest.length === 0 });
    }
    await restoreSeat(); // 連續版本衝突：沒有成立
    return Response.json({ error: "同時有太多動作，請再試一次" }, { status: 409 }); // 回應內容和搬過來之前一樣
  } catch {
    await restoreSeat();
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
