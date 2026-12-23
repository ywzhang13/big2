// 美國麻將換三張（決策 334 第二批）：選牌、拿牌、時間到。規則和狀態機在 lib/mahjong/swap.ts
//   POST { roomId, playerId, action: "pick", tileIds: [3 個 id] }   選 3 張蓋出
//   POST { roomId, playerId, action: "take", fromSeat, index }       輪到我時，從 fromSeat 前面拿第 index 張（0～2）
//   POST { roomId, playerId, action: "timeout" }                     前端倒數到 0 時送：伺服器結算過期的步驟（隨機補），沒過期就什麼都不做
// 每個請求都先用受理時刻結算過期的步驟，再處理這次的動作。斷線的人不送也沒關係，別人的請求會替他補。
// 廣播：公開 mj_swap（進度，沒有牌面）＋私人 mj_swap_hand（各家只收到自己的手牌、蓋出的牌、拿到的牌）
import { loadRoom, saveGameStateIfUnchanged, findSeatByPlayerId, retryOnConflict } from "@/lib/mahjong/db";
import { seatOwnerError } from "@/lib/account/access";
import { mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import { paceClock } from "@/lib/mahjong/pace";
import { pickTiles, settleSwap, swapPrivate, swapPublic, SwapError, takeTile } from "@/lib/mahjong/swap";
import type { MahjongGameState } from "@/lib/mahjong/gameState";

type Body = { roomId?: string; playerId?: string; action?: string; tileIds?: number[]; fromSeat?: number; index?: number };

export async function POST(request: Request) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }
  return retryOnConflict((fresh) => handleSwap(request, body, fresh));
}

async function handleSwap(request: Request, body: Body, fresh: boolean): Promise<Response> {
  const { roomId, playerId, action } = body;
  if (!roomId || !playerId || !["pick", "take", "timeout"].includes(action ?? "")) {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }
  const room = await loadRoom(roomId, { fresh });
  if (!room || !room.game_state) return Response.json({ error: "找不到遊戲" }, { status: 404 });
  const denied = await seatOwnerError(request, room.game_state, playerId);
  if (denied) return denied;

  const before = room.game_state as MahjongGameState;
  if (!before.swap) {
    // 已經換完（或這房沒開美國麻將）：時間到的請求晚到不算錯
    return action === "timeout" ? Response.json({ success: true, phase: "done" }) : Response.json({ error: "現在不是換牌階段" }, { status: 409 });
  }
  const seat = findSeatByPlayerId(before, playerId);
  if (seat === -1) return Response.json({ error: "玩家不在此房間" }, { status: 403 });

  const s = structuredClone(before); // 讀進來的可能是快取裡的物件：複製一份再改
  const now = paceClock.now();
  const settled = settleSwap(s, now);
  let error: string | null = null;
  try {
    if (action === "pick") pickTiles(s, seat, body.tileIds ?? [], now);
    else if (action === "take") takeTile(s, seat, Number(body.fromSeat), Number(body.index), now);
  } catch (e) {
    if (!(e instanceof SwapError)) throw e;
    error = e.message;
  }
  const changed = settled || (action !== "timeout" && !error);
  if (changed) {
    const sv = await saveGameStateIfUnchanged(roomId, before.stateVersion, s);
    await mjBroadcastBatch(room.code, [
      { event: "mj_swap", payload: swapPublic(s, now) },
      ...[0, 1, 2, 3].map((k) => ({ event: "mj_swap_hand", payload: swapPrivate(s, k) as Record<string, unknown> })),
    ], sv);
  }
  if (error) return Response.json({ error }, { status: 400 });
  return Response.json({ success: true, phase: s.swap?.phase ?? "done" });
}
