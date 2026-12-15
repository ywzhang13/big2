// POST /api/realtime/ticket：發 Realtime 通行票（Supabase 方案 B，2026-12-07）。回應一律 { token, topics, expiresAt(毫秒) }，前端照 topics 訂閱（private）。
//   K2a 大老二：{ game: "big2", roomId, playerId, seatKey }
//     ・驗座位本人（lib/big2/seatAuth.ts）：有帳號的座位要座位主人登入（沒登入 401、不是本人 403，不用帶 seatKey）；
//       沒帳號的舊座位照舊認入座憑證，不通過一律 403（seatKey 錯、沒帶、別房的 roomId 都是）
//     ・票上是這間房的公開頻道 big2-<房號>（永遠是第一個）；有帳號的座位再加自己的座位頻道（第二個，收聊天和互動；舊座位沒有）。效期 10 分鐘
//   K2b 麻將、十三支、撿紅點（要登入，沒登入 401；撿紅點 2026-12-09 加入，觀戰 2026-12-15 決策 167 B2 開放）：
//     （大老二的觀戰者也走下面「觀戰者」這段，決策 167 B4：{ game: "big2", roomId, as: "spectator", target }，公開頻道 big2-<房號>）
//     ・玩家 { game, roomId, playerId }：登入帳號要是這個座位的主人（開局後看牌局狀態的座位，等人時看座位表）→
//       公開頻道＋自己的座位頻道，效期 10 分鐘。頻道名跟 join／state 回的一樣（同一支名稱函式）。遊客也是玩家，照樣拿得到
//     ・觀戰者 { game, roomId, as: "spectator", target }：這房有「他觀戰 target」的 approved 紀錄 → 公開頻道＋自己的觀戰頻道，效期 3 分鐘；
//       每次換票都重查同意：沒被同意、申請中、被拒、被收回、遊客（不能申請觀戰）一律 403，收回後下一次換票就換不到
//     ・roomId 不是 uuid：400；別人的座位、不在這房：403；房間不在：404
//   回應不回 seatKey、帳號 id，也不含其他人的資料。
import { getAuthUser } from "@/lib/auth";
import { checkSeat } from "@/lib/big2/seatAuth";
import { loadRoomPlayers, loadRoomState } from "@/lib/big2/roomStore";
import { big2SeatChannel } from "@/lib/big2/social";
import { loadSeatOwner } from "@/lib/big2/startConfirmStore";
import { privateChannelName, spectatorChannelName } from "@/lib/mahjong/access";
import { loadPlayers as loadMjPlayers, loadRoom as loadMjRoom } from "@/lib/mahjong/db";
import { loadRoomSpectate } from "@/lib/mahjong/spectate/store";
import { loadPlayers as loadThPlayers, loadRoom as loadThRoom } from "@/lib/thirteen/db";
import { privateChannel as thPrivateChannel, publicChannel as thPublicChannel } from "@/lib/thirteen/server";
import { loadPlayers as loadPrPlayers, loadRoom as loadPrRoom } from "@/lib/pickred/db";
import { privateChannel as prPrivateChannel, publicChannel as prPublicChannel } from "@/lib/pickred/server";
import { signTicket, TICKET_TTL_SEC } from "@/lib/realtime/ticket";

const res = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const forbidden = () => res({ error: "forbidden" }, 403);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

type Room = { id: string; code: string; seatOwner: (playerId: string) => Promise<string | null>; seatChannel: (playerId: string, userId: string) => string; publicChannel: string };

/** 房間：座位主人帳號怎麼查、頻道名怎麼算（都跟 join／state 用同一支函式）。大老二只有觀戰者走這裡（玩家走上面 K2a） */
async function loadGameRoom(game: "big2" | "mahjong" | "thirteen" | "pickred", roomId: string): Promise<Room | null> {
  if (game === "big2") {
    const room = await loadRoomState(roomId);
    if (!room) return null;
    return {
      id: room.id, code: room.code, publicChannel: `big2-${room.code}`,
      seatOwner: async (pid) => (await loadRoomPlayers(roomId))?.find((p) => p.player_id === pid)?.user_id ?? null,
      seatChannel: (pid, uid) => big2SeatChannel(room.id, room.code, pid, uid),
    };
  }
  if (game === "pickred") {
    const room = await loadPrRoom(roomId);
    if (!room) return null;
    const gsPlayers = room.game_state?.players;
    return {
      id: room.id, code: room.code, publicChannel: prPublicChannel(room.code),
      seatOwner: async (pid) => gsPlayers?.length
        ? gsPlayers.find((p) => p.id === pid)?.userId ?? null
        : (await loadPrPlayers(roomId)).find((p) => p.player_id === pid)?.user_id ?? null,
      seatChannel: (pid, uid) => prPrivateChannel(room.id, room.code, pid, uid),
    };
  }
  if (game === "mahjong") {
    const room = await loadMjRoom(roomId);
    if (!room) return null;
    const gsPlayers = room.game_state?.players;
    return {
      id: room.id, code: room.code, publicChannel: `mj-${room.code}`,
      // 開局後看牌局狀態的座位，等人時看座位表（同 seatOwnerError、聊天紀錄的判斷）
      seatOwner: async (pid) => gsPlayers?.length
        ? gsPlayers.find((p) => p.id === pid)?.userId ?? null
        : (await loadMjPlayers(roomId)).find((p) => p.player_id === pid)?.user_id ?? null,
      seatChannel: (pid) => privateChannelName(room.code, pid),
    };
  }
  const room = await loadThRoom(roomId);
  if (!room) return null;
  const gsPlayers = room.game_state?.players;
  return {
    id: room.id, code: room.code, publicChannel: thPublicChannel(room.code),
    seatOwner: async (pid) => gsPlayers?.length
      ? gsPlayers.find((p) => p.id === pid)?.userId ?? null
      : (await loadThPlayers(roomId)).find((p) => p.player_id === pid)?.user_id ?? null,
    seatChannel: (pid, uid) => thPrivateChannel(room.id, room.code, pid, uid),
  };
}

function ticket(sub: string, topics: string[], ttlSec: number): Response {
  const t = signTicket({ sub, topics, ttlSec });
  return res({ token: t.token, topics, expiresAt: t.exp * 1000 });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return res({ error: "bad_request" }, 400);
  }
  if (!body || typeof body !== "object") return res({ error: "bad_request" }, 400);
  const { game, roomId, playerId } = body;
  if (game !== "big2" && game !== "mahjong" && game !== "thirteen" && game !== "pickred") return res({ error: "unsupported_game" }, 400);
  if (!str(roomId)) return res({ error: "bad_request" }, 400);
  const asSpectator = body.as === "spectator";
  // 麻將、十三支、撿紅點的房間 id、所有觀戰的房間 id 是 uuid：格式不對直接 400，不拿去查資料庫（真資料庫會因為轉型失敗變 500；同十三支觀戰路由）
  if ((game !== "big2" || asSpectator) && !UUID.test(roomId)) return res({ error: "bad_request" }, 400);
  if (asSpectator ? !str(body.target) : !str(playerId)) return res({ error: "bad_request" }, 400);

  try {
    if (game === "big2" && !asSpectator) {
      const seat = await checkSeat(request, roomId, playerId as string, body.seatKey);
      if (seat === "not_logged_in") return res({ error: "not_logged_in" }, 401);
      if (seat !== "ok") return forbidden();
      const room = await loadRoomState(roomId);
      if (!room) return res({ error: "room_not_found" }, 404); // 剛好在這時關房
      // 座位頻道綁登入的這個帳號（不是綁剛查到的座位主人）：驗完之後座位剛好換人，也拿不到別人的頻道
      const owner = (await loadSeatOwner(roomId, playerId as string))?.userId;
      const mine = !!owner && (await getAuthUser(request))?.id === owner;
      return ticket(`big2:${playerId}`, [`big2-${room.code}`, ...(mine ? [big2SeatChannel(room.id, room.code, playerId as string, owner)] : [])], TICKET_TTL_SEC.player);
    }

    const user = await getAuthUser(request);
    if (!user) return res({ error: "not_logged_in" }, 401);
    const room = await loadGameRoom(game, roomId);
    if (!room) return res({ error: "room_not_found" }, 404);

    if (asSpectator) {
      if (user.isGuest) return forbidden(); // 遊客不能申請觀戰（spectatorUser），也不會有 approved
      const target = body.target as string;
      const ok = (await loadRoomSpectate(room.id)).some((r) => r.spectatorId === user.id && r.targetPlayerId === target && r.status === "approved");
      if (!ok) return forbidden();
      return ticket(user.id, [room.publicChannel, spectatorChannelName(room.code, room.id, user.id)], TICKET_TTL_SEC.spectator);
    }

    if (game === "big2") return forbidden(); // 走不到：大老二玩家在上面 K2a
    const pid = playerId as string;
    if ((await room.seatOwner(pid)) !== user.id) return forbidden();
    return ticket(user.id, [room.publicChannel, room.seatChannel(pid, user.id)], TICKET_TTL_SEC.player);
  } catch (err) {
    // 沒設密鑰、資料庫失敗：不簽票，只記原因（不含密鑰），回 500
    console.error("[realtime/ticket]", err instanceof Error ? err.message : err);
    return res({ error: "server_error" }, 500);
  }
}
