// 撿紅點接上等人階段的共用處理（lib/lobby/routes.ts，共用合併 C1）。資料庫函式 pr_lobby_kick、pr_lobby_leave；開局確認見 lib/pickred/startConfirm.ts
import { loadPlayers, loadRoom, loadSeatsByUser, lobbyKick, lobbyLeave } from "@/lib/pickred/db";
import { emptyLobbyClosed, send, withRoom } from "@/lib/pickred/server";
import { cancelByPlayer } from "@/lib/pickred/startConfirm";
import { lobbyRoutes } from "./routes";

export const pickredLobby = lobbyRoutes({ prefix: "pr", loadRoom, loadPlayers, loadSeatsByUser, lobbyKick, lobbyLeave, send, emptyLobbyClosed, withRoom, cancelByPlayer });
