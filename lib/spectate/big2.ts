// 大老二接上共用觀戰（lib/spectate/routes.ts，決策 167 B3）。畫面內容見 lib/big2/spectateView.ts。路由在 app/api/game/spectate/（大老二的 API 都在 /api/game）。
//   ・可以觀戰：出牌中（playing）或局間（finished），四個座位都在、整場還沒打完；等人、開局確認中 409 not_started，整場打完 410 room_ended
//   ・只有綁帳號的座位能被觀戰：LINE 登入前入座的舊座位不能同意（查房看不到他、申請 400 bad_target），整桌照常打
//   ・同桌：big2_players 任一個座位是這個帳號
//   ・事件：申請 big2_spectate_request（只送被申請者的座位頻道）、人數 big2_spectators（公開頻道 big2-<房號>）
//   B4：通行票（app/api/realtime/ticket）、讀狀態的人數（spectatorCounts）、聊天特效轉送（lib/big2/social.ts）、關房清資料（lib/records/close.ts clearBig2Social）
import { mjBroadcastBatch } from "@/lib/mahjong/broadcast";
import { isBig2MatchOver } from "@/lib/big2/match";
import { findRoomByCode, loadRoomPlayers, loadRoomState } from "@/lib/big2/roomStore";
import { big2SeatChannel } from "@/lib/big2/social";
import { big2SpectatorView, type Big2SeatRow } from "@/lib/big2/spectateView";
import { viewerCounts } from "@/lib/mahjong/spectate/rules";
import { fail } from "@/lib/mahjong/spectate/server";
import { loadRoomSpectate } from "@/lib/mahjong/spectate/store";
import { endedResponse } from "@/lib/records/close";
import { spectateRoutes, type SpectateSeat, type SpectateTable } from "./routes";

type Room = NonNullable<Awaited<ReturnType<typeof loadRoomState>>>;
/** players＝可以被觀戰的座位（綁帳號的）；rows＝四個座位原樣（畫面、同桌判斷用），和房間同一次請求讀的 */
type Table = { players: SpectateSeat[]; rows: Big2SeatRow[] };

const table: SpectateTable<Room, Table> = {
  prefix: "big2",
  loadRoom: loadRoomState,
  loadRoomByCode: async (code) => { const r = await findRoomByCode(code); return r ? loadRoomState(r.id) : null; },
  started: async (room) => {
    if (!room) return fail(404, "room_not_found");
    if (room.status !== "playing" && room.status !== "finished") return fail(409, "not_started");
    if (isBig2MatchOver(room)) return fail(410, "room_ended");
    const rows = await loadRoomPlayers(room.id);
    if (!rows) throw new Error("查詢大老二座位失敗");
    if (rows.length !== 4) return fail(409, "not_started");
    return { rows, players: rows.filter((p) => p.user_id).map((p) => ({ id: p.player_id, name: p.name, seat: p.seat, userId: p.user_id, avatarUrl: p.avatar_url ?? null })) };
  },
  atTable: async (_room, s, userId) => s.rows.some((p) => p.user_id === userId),
  send: async (room, events) => {
    try {
      await mjBroadcastBatch(room.code, events.flatMap((e) => {
        if (!e.to) return [{ event: e.event, payload: e.payload, channel: `big2-${room.code}` }];
        return e.to.userId ? [{ event: e.event, payload: e.payload, channel: big2SeatChannel(room.id, room.code, e.to.playerId, e.to.userId) }] : [];
      }));
    } catch (err) {
      console.error("[big2-spectate] 廣播失敗（前端保底輪詢會補上）：", err instanceof Error ? err.message : err);
    }
  },
  gone: async (roomId) => (await endedResponse("big2", { roomId })) ?? fail(404, "room_not_found"),
  sv: (room) => Number(room.row_version ?? 0),
  view: (room, s, target) => big2SpectatorView(room, s.rows, target),
};
export const big2Spectate = spectateRoutes(table);

/** 每位玩家的被觀戰人數（讀狀態給名牌眼睛；同十三支、撿紅點）。查不到不擋讀狀態，前端等 big2_spectators 廣播再補 */
export async function spectatorCounts(roomId: string, playerIds: string[]): Promise<Record<string, number> | undefined> {
  try {
    return viewerCounts(await loadRoomSpectate(roomId), playerIds);
  } catch (err) {
    console.error("[big2-spectate] state counts", err instanceof Error ? err.message : err);
    return undefined;
  }
}
