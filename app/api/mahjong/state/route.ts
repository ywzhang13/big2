import { loadRoom, loadPlayers, StateConflictError, toPlayerGameState, toPublicGameState } from "@/lib/mahjong/db";
import { confirmView, lobbyOf, settleMjConfirm } from "@/lib/mahjong/startConfirm";
import { endedResponse } from "@/lib/records/close";
import { getPictureUrls } from "@/lib/auth";
import { MahjongGameState } from "@/lib/mahjong/gameState";
import { privateChannelName, seatOwnerError } from "@/lib/account/access";
import { viewerCounts } from "@/lib/spectate/rules";
import { loadRoomSpectate } from "@/lib/spectate/store";
import { roomViewers } from "@/lib/spectate/viewers";
import { settleSwapOnRead } from "../swap/expire";

/** 每位玩家的被觀戰人數（名牌旁的眼睛；同桌每個人都看得到）。查不到不擋 state，前端等 mj_spectators 廣播再補 */
async function spectatorCounts(roomId: string, state: MahjongGameState): Promise<Record<string, number> | undefined> {
  try {
    return viewerCounts(await loadRoomSpectate(roomId), state.players.map((p) => p.id));
  } catch (err) {
    console.error("[mj-spectate] state counts", err instanceof Error ? err.message : err);
    return undefined;
  }
}

/** 換牌某一步過期了就順便結算（../swap/expire.ts）；只有座位本人的讀取會觸發。結算失敗不擋讀狀態，照讀到的回 */
async function settleSwapOnReadSafe(roomId: string, code: string, state: MahjongGameState): Promise<MahjongGameState> {
  try {
    return await settleSwapOnRead(roomId, code, state);
  } catch (err) {
    console.error("[mj-swap] 讀狀態結算過期失敗：", err instanceof Error ? err.message : err);
    return state;
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const roomId = searchParams.get("roomId");
    const playerId = searchParams.get("playerId");

    if (!roomId) {
      return Response.json({ error: "缺少 roomId" }, { status: 400 });
    }

    const room = await loadRoom(roomId);
    if (!room) {
      // 房間已在這場結束後刪除：回「這場已結束」和總結算（410），前端不要顯示錯誤畫面
      const ended = await endedResponse("mahjong", { roomId });
      if (ended) return ended;
      return Response.json({ error: "找不到房間" }, { status: 404 });
    }

    // If no game state yet (still in lobby), return players from DB
    if (!room.game_state || !(room.game_state as unknown as Record<string, unknown>).status) {
      const dbPlayers = await loadPlayers(roomId);
      // 開局確認：時間到、或座位變了就先作廢（回到等人），保底輪詢、前端倒數到 0 時讀一次都會觸發；寫入衝突就照讀到的回，下次再處理
      const now = Date.now();
      let lobby = lobbyOf(room);
      try { lobby = await settleMjConfirm(room, dbPlayers ?? [], now); } catch (err) { if (!(err instanceof StateConflictError)) throw err; }
      // Extract roomSettings if they were saved at room creation
      const savedSettings = (room.game_state as unknown as Record<string, unknown>)?.roomSettings;
      const pics = await getPictureUrls((dbPlayers || []).map((p) => p.user_id ?? null)); // 等人畫面的大頭照：照帳號查（開局後改讀牌局狀態裡存好的）
      // 觀戰區（決策 288）：等人中這支不驗身分，所以只給「帶自己座位 playerId、登入的是座位本人」的人；其他人沒有這欄（不擋讀狀態）
      const mine = playerId ? (dbPlayers ?? []).find((p) => p.player_id === playerId) : undefined;
      const viewers = mine && !(await seatOwnerError(request, null, playerId!, mine.user_id ?? null)) ? await roomViewers("mahjong", room.id) : undefined;
      return Response.json({
        roomId: room.id,
        code: room.code,
        status: room.status,
        hostId: room.host_id,
        lobbyPlayers: (dbPlayers || []).map((p: { player_id: string; name: string; seat: number }, i: number) => ({
          id: p.player_id,
          name: p.name,
          seat: p.seat,
          avatarUrl: pics[i] ?? null,
        })),
        roomSettings: savedSettings ?? null,
        startConfirm: confirmView(lobby.startConfirm, now),       // 開局確認：誰已同意、截止時間、這一輪的編號
        lastStartConfirm: lobby.lastStartConfirm ?? null,         // 上一次為什麼沒開成、誰沒按
        viewers,
        gameState: null,
      });
    }

    let state = room.game_state as MahjongGameState;

    if (playerId) {
      // 只有座位本人看得到這個座位的手牌
      const denied = await seatOwnerError(request, state, playerId);
      if (denied) return denied;
      state = await settleSwapOnReadSafe(room.id, room.code, state);
      const playerView = toPlayerGameState(state, playerId);
      // 本人的座位頻道（重新整理後重新訂閱）
      Object.assign(playerView, { myChannel: privateChannelName(room.code, playerId), spectatorCounts: await spectatorCounts(room.id, state), viewers: await roomViewers("mahjong", room.id) }); // viewers：觀戰區（決策 288）
      return Response.json({
        roomId: room.id,
        code: room.code,
        status: room.status,
        hostId: room.host_id,
        gameState: playerView,
      });
    }

    const publicView = { ...toPublicGameState(state), spectatorCounts: await spectatorCounts(room.id, state) };
    return Response.json({
      roomId: room.id,
      code: room.code,
      status: room.status,
      hostId: room.host_id,
      gameState: publicView,
    });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
