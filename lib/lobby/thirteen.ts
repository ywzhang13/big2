// 十三支接上等人階段的共用處理（lib/lobby/routes.ts，共用合併 C1、C2）。資料庫函式 th_lobby_*；開局確認見 lib/thirteen/startConfirm.ts
// 房卡：四家都同意、發牌開局存檔後就扣（在 agree 裡面），不經過這裡。只有十三支有「暫停開新局」（THIRTEEN_PAUSE_NEW）
import { loadPlayers, loadRoom, loadRoomByCode, loadSeatsByUser, lobbyJoin, lobbyKick, lobbyLeave } from "@/lib/thirteen/db";
import { emptyLobbyClosed, newGamesPaused, pausedResponse, privateChannel, send, withRoom } from "@/lib/thirteen/server";
import { agree, beginConfirm, cancelByPlayer } from "@/lib/thirteen/startConfirm";
import { lobbyRoutes } from "./routes";

export const thirteenLobby = lobbyRoutes({
  prefix: "th", loadRoom, loadRoomByCode, loadPlayers, loadSeatsByUser, lobbyJoin, lobbyKick, lobbyLeave,
  send, privateChannel, emptyLobbyClosed, withRoom, beginConfirm, agree, cancelByPlayer,
  kickedMessage: "你已被房主請出這間房，不能再加入（可以等開局後申請觀戰）",
  startedHandNo: (room) => room.game_state.handNo,
  paused: () => (newGamesPaused() ? pausedResponse() : null),
});
