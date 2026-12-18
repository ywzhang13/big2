// 觀戰：用房號查房，列出四位玩家和「我」對每位的申請狀態。GET ?code=1234
// 只有 LINE 登入、而且不在這桌的人能用。回應不含任何帳號 id。格式見〈觀戰模式-前後端對接格式-2026-10-30.md〉3.1
// 決策 283：多回 status（playing／waiting）和觀戰區 viewers { n, cap, list }；等人中也回 200（lib/spectate/waiting.ts），不再 409 not_started
// 決策 287：多回 hostSeat、settings、round／totalRounds／roundUnit／handInRound（欄位說明見 lib/spectate/waiting.ts roomScreenFields）
// 決策 289：開打中的 hostSeat 改照牌局座位（開局隨機排座位，和入座順序不同）
import { loadRoom, loadRoomByCode } from "@/lib/mahjong/db";
import { atTable, fail, spectatorUser, startedState } from "@/lib/spectate/server";
import { spectateStatus, viewerCounts } from "@/lib/spectate/rules";
import { loadRoomSpectate, nowMs } from "@/lib/spectate/store";
import { viewersOf } from "@/lib/lobby/spectateCap";
import { playingRoomFields, waitingRoomResponse } from "@/lib/spectate/waiting";

export async function GET(request: Request) {
  try {
    // 先驗身分（沒登入 401、遊客 403），才看房號和房間狀態：沒資格的人連「這房存不存在、開局沒」都查不到
    const user = await spectatorUser(request);
    if (user instanceof Response) return user;
    const code = new URL(request.url).searchParams.get("code") ?? "";
    if (!/^\d{4}$/.test(code)) return fail(400, "bad_request");
    const found = await loadRoomByCode(code);
    const room = found ? await loadRoom(found.id) : null;
    const s = startedState(room);
    if (s instanceof Response) return (s.status === 409 && room && (await waitingRoomResponse("mahjong", room, user.id))) || s;
    if (await atTable(room!.id, s, user.id)) return fail(403, "own_table");

    const rows = await loadRoomSpectate(room!.id);
    const now = nowMs();
    const counts = viewerCounts(rows, s.players.map((p) => p.id));
    const mine = rows.filter((r) => r.spectatorId === user.id);
    return Response.json({
      roomId: room!.id,
      code: room!.code,
      serverNow: now,
      status: "playing",
      ...(await playingRoomFields("mahjong", room!.id)), // 房主座位、設定、第幾圈（決策 287）
      // 決策 289：麻將開局會隨機排座位（lib/mahjong/startGame.ts），mj_players.seat 只是入座順序；開打中的房主座位要照牌局座位找，才和下面 players 對得上
      hostSeat: s.players.find((p) => p.id === room!.host_id)?.seat ?? null,
      viewers: viewersOf(rows),
      players: [...s.players].sort((a, b) => a.seat - b.seat).map((p) => ({
        playerId: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl ?? null,
        seat: p.seat,
        ...spectateStatus(mine.find((r) => r.targetPlayerId === p.id), now),
        viewerCount: counts[p.id],
      })),
    });
  } catch (err) {
    console.error("[mj-spectate] room", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
