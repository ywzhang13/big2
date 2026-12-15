// 撿紅點接上共用觀戰（lib/spectate/routes.ts，決策 167）。畫面內容見 lib/pickred/spectateView.ts。
//   ・可以觀戰：已開局（有四個座位）、整場還沒打完；局間也可以
//   ・同桌：牌局座位或 pr_players 任一個是這個帳號
//   ・事件：申請 pr_spectate_request（只送被申請者的座位頻道）、人數 pr_spectators（公開頻道）
//   B2：通行票（app/api/realtime/ticket）、讀狀態的人數（spectatorCounts）、聊天特效轉送和關房清資料（lib/pickred/server.ts）
import { loadPlayers, loadRoom, loadRoomByCode, type PickredGameState, type PrRoom } from "@/lib/pickred/db";
import { viewerCounts } from "@/lib/mahjong/spectate/rules";
import { loadRoomSpectate } from "@/lib/mahjong/spectate/store";
import { fail, goneResponse, send } from "@/lib/pickred/server";
import { spectatorView } from "@/lib/pickred/spectateView";
import { spectateRoutes, type SpectateTable } from "./routes";

const table: SpectateTable<PrRoom, PickredGameState> = {
  prefix: "pr", loadRoom, loadRoomByCode, send,
  started: (room) => {
    if (!room) return fail(404, "room_not_found");
    const s = room.game_state;
    if (!s || room.status === "waiting" || s.players?.length !== 4) return fail(409, "not_started");
    if (s.match?.finished) return fail(410, "room_ended");
    return s;
  },
  atTable: async (room, s, userId) => s.players.some((p) => p.userId === userId) || (await loadPlayers(room.id)).some((p) => p.user_id === userId),
  gone: goneResponse,
  sv: (_room, s) => s.stateVersion,
  view: (_room, s, target) => spectatorView(s, s.players.find((p) => p.id === target)!.seat),
};
export const pickredSpectate = spectateRoutes(table);

/** 每位玩家的被觀戰人數（讀狀態給名牌眼睛；同十三支）。查不到不擋讀狀態，前端等 pr_spectators 廣播再補 */
export async function spectatorCounts(roomId: string, s: PickredGameState): Promise<Record<string, number> | undefined> {
  try {
    return viewerCounts(await loadRoomSpectate(roomId), s.players.map((p) => p.id));
  } catch (err) {
    console.error("[pr-spectate] state counts", err instanceof Error ? err.message : err);
    return undefined;
  }
}
