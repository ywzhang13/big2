// 觀戰 API 共用的檢查（只在伺服器用）。錯誤碼見〈觀戰模式-前後端對接格式-2026-10-30.md〉第 2 節。
import { getAuthUser, type AuthUser } from "@/lib/auth";
import { loadSeats } from "@/lib/mahjong/db";
import type { MjRoom } from "@/lib/mahjong/db";
import type { MahjongGameState } from "@/lib/mahjong/gameState";
import { seatOwnerError } from "@/lib/account/access";
import { loadWaitingRoom } from "@/lib/lobby/list";

export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => Response.json({ error, ...extra }, { status });

/** 觀戰者：要登入、而且不能是遊客 */
export async function spectatorUser(request: Request): Promise<AuthUser | Response> {
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  if (user.isGuest) return fail(403, "guest_not_allowed");
  return user;
}

/** 房間要存在、已開局、整場還沒打完 */
export function startedState(room: MjRoom | null): MahjongGameState | Response {
  if (!room) return fail(404, "room_not_found");
  const s = room.game_state;
  if (!s || !s.status || !Array.isArray(s.players) || s.players.length !== 4) return fail(409, "not_started");
  if (s.gameOver) return fail(410, "room_ended");
  return s;
}

/** 這位登入使用者在這桌有沒有座位（牌局座位或 mj_players 任一個綁著他就算） */
export async function atTable(roomId: string, s: MahjongGameState, userId: string): Promise<boolean> {
  if (s.players.some((p) => p.userId === userId)) return true;
  return (await loadSeats(roomId)).some((p) => p.user_id === userId);
}

/** 麻將觀戰申請、同意、收回、管理清單用的桌子（B3，決策 283／285）：開打後用牌局（照舊，座位本人檢查也照舊記活動時間）；
 *  本來要回 409 not_started、而且房間在等人中 → 用座位表（mj_players；沒綁帳號的座位不列，沒人能同意）。
 *  同意記在玩家編號上，開打時座位表的玩家編號原樣帶進牌局，同一份同意開打後照樣有效 */
export async function mjSpectateTable(room: MjRoom | null): Promise<{
  playerIds: string[];
  atTable: (userId: string) => Promise<boolean>;
  /** 登入的人是不是這個座位本人：是回 null，不是回錯誤回應 */
  ownerError: (request: Request, playerId: string) => Promise<Response | null>;
} | Response> {
  const s = startedState(room);
  if (!(s instanceof Response)) return {
    playerIds: s.players.map((p) => p.id),
    atTable: (u) => atTable(room!.id, s, u),
    ownerError: (request, playerId) => seatOwnerError(request, s, playerId),
  };
  const w = s.status === 409 && room ? await loadWaitingRoom("mahjong", room.id) : null;
  if (!w) return s;
  const bound = w.seats.filter((p) => p.userId);
  return {
    playerIds: bound.map((p) => p.playerId),
    atTable: async (u) => w.seats.some((p) => p.userId === u),
    ownerError: (request, playerId) => seatOwnerError(request, null, playerId, bound.find((p) => p.playerId === playerId)?.userId ?? null),
  };
}
