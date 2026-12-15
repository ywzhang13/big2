// 十三支接上等人階段的共用處理（lib/lobby/routes.ts，共用合併 C1）。資料庫函式 th_lobby_kick、th_lobby_leave；開局確認見 lib/thirteen/startConfirm.ts
import { loadPlayers, loadRoom, loadSeatsByUser, lobbyKick, lobbyLeave } from "@/lib/thirteen/db";
import { emptyLobbyClosed, send, withRoom } from "@/lib/thirteen/server";
import { cancelByPlayer } from "@/lib/thirteen/startConfirm";
import { lobbyRoutes } from "./routes";

export const thirteenLobby = lobbyRoutes({ prefix: "th", loadRoom, loadPlayers, loadSeatsByUser, lobbyKick, lobbyLeave, send, emptyLobbyClosed, withRoom, cancelByPlayer });
