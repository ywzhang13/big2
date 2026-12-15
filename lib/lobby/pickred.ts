// 撿紅點接上等人階段的共用處理（lib/lobby/routes.ts，共用合併 C1、C2）。資料庫函式 pr_lobby_*；開局確認見 lib/pickred/startConfirm.ts
// 房卡：同意開局、開場時還不扣，切牌、重洗確認都過、正式開打才扣（lib/pickred/server.ts saveAndAnnounce），不經過這裡
import { loadPlayers, loadRoom, loadRoomByCode, loadSeatsByUser, lobbyJoin, lobbyKick, lobbyLeave } from "@/lib/pickred/db";
import { emptyLobbyClosed, privateChannel, send, withRoom } from "@/lib/pickred/server";
import { agree, beginConfirm, cancelByPlayer } from "@/lib/pickred/startConfirm";
import { lobbyRoutes } from "./routes";

export const pickredLobby = lobbyRoutes({
  prefix: "pr", loadRoom, loadRoomByCode, loadPlayers, loadSeatsByUser, lobbyJoin, lobbyKick, lobbyLeave,
  send, privateChannel, emptyLobbyClosed, withRoom, beginConfirm, agree, cancelByPlayer,
  kickedMessage: "你已被房主請出這間房，不能再加入",
  startedHandNo: (room) => room.game_state.hand?.handNo ?? null,
});
