// 大老二入座：POST { code, playerId, name } → { roomId, seat, playerId, rejoined? }。要 LINE 登入（2026-12-14，規則同 /api/pickred/join）。
//   ・同一個帳號已經坐在這房 → 認回原座位，回傳的 playerId 是原本那個（換手機、換瀏覽器時前端要改用它）；還在等人時順便換名字和大頭照
//   ・名字去掉前後空白後 1～8 個字，不合法 400 bad_name；被停權的帳號不能加入新房 403 suspended，已經坐著的不擋
//   ・沒帳號的舊座位（LINE 登入上線前入座）重新整理：照舊用玩家 id 回原座位，不用登入；之後的動作照舊認他手上的入座憑證 seatKey
// 入座的檢查和寫入都在資料庫函式的同一個交易裡（鎖住房間那一列）：和踢人、離開、開局不會交錯（審伯 2026-12-03）。
import { getAuthUser } from "@/lib/auth";
import { findRoomByCode, loadRoomPlayers, lobbyJoin } from "@/lib/big2/roomStore";
import { notLoggedIn } from "@/lib/big2/seatAuth";
import { broadcast } from "@/lib/broadcast";
import { endedResponse } from "@/lib/records/close";
import { suspendedError } from "@/lib/roomCard/guard";
import { NAME_MESSAGE, normalizeName } from "@/lib/thirteen/playerName";

const ERRORS: Record<string, [number, object]> = {
  room_not_found: [404, { error: "找不到房間" }], // 剛好在這時關房
  started: [409, { error: "game_in_progress", message: "房間已開始遊戲，無法加入" }], // 不在房裡的人（含退出後再來的）開局後不能加入
  kicked: [403, { error: "kicked", message: "你已被房主請出這間房，不能再加入" }],
  full: [400, { error: "房間已滿" }],
  player_taken: [409, { error: "player_taken" }],
  host_reserved: [403, { error: "host_reserved", message: "這是房主的座位" }],
};

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { code, name, playerId } = body as { code?: unknown; name?: unknown; playerId?: unknown };
    if (typeof code !== "string" || !code || typeof playerId !== "string" || !playerId || playerId.length > 64) {
      return Response.json({ error: "缺少必要欄位" }, { status: 400 });
    }

    const user = await getAuthUser(request);
    const room = await findRoomByCode(code);
    const players = room ? await loadRoomPlayers(room.id) : [];
    if (!players) return Response.json({ error: "查詢玩家失敗" }, { status: 500 });

    const old = players.find((p) => p.player_id === playerId && !p.user_id);
    if (room && old) return Response.json({ seat: old.seat, roomId: room.id, playerId, rejoined: true });

    if (!user) return notLoggedIn();
    if (!room) {
      const ended = await endedResponse("big2", { code });
      if (ended) return ended;
      return Response.json({ error: "找不到房間" }, { status: 404 });
    }
    const cleanName = normalizeName(name);
    if (!cleanName) return Response.json({ error: "bad_name", message: NAME_MESSAGE }, { status: 400 });
    if (!players.some((p) => p.user_id === user.id)) {
      const suspended = await suspendedError(user.id);
      if (suspended) return suspended;
    }

    const avatarUrl = !user.isGuest && user.pictureUrl?.startsWith("https://") ? user.pictureUrl : null;
    const r = await lobbyJoin(room.id, playerId, cleanName, user.id, avatarUrl);
    if ("error" in r) {
      const [status, error] = ERRORS[r.error];
      return Response.json(error, { status });
    }
    if (!r.rejoined || r.renamed) {
      await broadcast(room.code, "player_joined", {
        playerId: r.player_id,
        name: cleanName,
        seat: r.seat,
        ...(r.rejoined ? { renamed: true } : { playerCount: r.player_count }),
      });
    }
    return Response.json({ seat: r.seat, roomId: room.id, playerId: r.player_id, ...(r.rejoined ? { rejoined: true } : {}) });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
