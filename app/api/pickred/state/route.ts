// 撿紅點讀狀態：GET ?roomId=&playerId=（要登入、playerId 必須是本人座位；觀戰者請用 /api/pickred/spectate/view）。重連、輪詢都用這支，伺服器不會因為讀狀態推進牌局（沒有計時器）。
//   等人：{ status: "waiting", code, hostId, settings, seats, startConfirm, lastStartConfirm }
//   開局後：{ status, code, sv, spectatorCounts, settings, me, players, match, nextReady, hand }（spectatorCounts＝每位玩家被幾人觀戰，名牌眼睛用；查不到時沒有這欄）。等人、開局後都多一欄 viewers＝觀戰區（決策 288，格式同觀戰查房；查不到時沒有這欄），hand＝lib/pickred/view.ts 的 viewFor（只有自己的手牌；切到的牌只有莊家）
//   房間已關：410 { error: "ended", record }；沒有紀錄 404。整場打完但關房還沒成功：這裡會重試收尾，成功也回 410（審伯 R1）
import { getAuthUser, getPictureUrls } from "@/lib/auth";
import { loadPlayers } from "@/lib/pickred/db";
import { fail, json, playerView, retryFinish, seatOf, withRoom } from "@/lib/pickred/server";
import { clock, confirmView, settleStartConfirm } from "@/lib/pickred/startConfirm";
import { spectatorCounts } from "@/lib/spectate/pickred";
import { roomViewers } from "@/lib/spectate/viewers";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const playerId = q.get("playerId");
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  return withRoom(q.get("roomId"), async (room) => {
    const s = room.game_state;
    if (room.status === "waiting") {
      const seats = await loadPlayers(room.id);
      if (!seats.some((p) => p.player_id === playerId && p.user_id === user.id)) return fail(403, "not_your_seat");
      const pics = await getPictureUrls(seats.map((p) => p.user_id));
      const confirm = await settleStartConfirm(room, seats);
      return json({ status: "waiting", code: room.code, hostId: room.host_id, settings: s.settings,
        seats: seats.map((p, i) => ({ seat: p.seat, name: p.name, playerId: p.player_id, avatarUrl: pics[i] })),
        startConfirm: confirmView(confirm, clock.now()), lastStartConfirm: s.lastStartConfirm ?? null, viewers: await roomViewers("pickred", room.id) }); // viewers：觀戰區（決策 288）
    }
    const who = await seatOf(request, s, playerId);
    if (who instanceof Response) return who;
    if (s.match?.finished) return retryFinish(room); // 整場打完但還沒關房：讀狀態時重試收尾，關好回 410 附最終紀錄（審伯 R1）
    return json({ ...playerView(room, s, who.seat, s.stateVersion), spectatorCounts: await spectatorCounts(room.id, s), viewers: await roomViewers("pickred", room.id) });
  });
}
