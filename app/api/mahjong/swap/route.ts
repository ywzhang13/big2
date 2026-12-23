// 美國麻將換三張（決策 334 第二批）：選牌、拿牌、時間到。規則和狀態機在 lib/mahjong/swap.ts
//   POST { roomId, playerId, action: "pick", tileIds: [3 個 id] }   選 3 張蓋出
//   POST { roomId, playerId, action: "take", fromSeat, index }       輪到我時，從 fromSeat 前面拿第 index 張（0～2）
//   POST { roomId, playerId, action: "decide", again: true|false }   第一輪換完，莊家決定要不要換第二輪（10 秒，超時＝不換；最多兩輪）
//   POST { roomId, playerId, action: "timeout" }                     前端倒數到 0 時送：伺服器結算過期的步驟（隨機補／不換），沒過期就什麼都不做
// 每個請求都先用受理時刻結算過期的步驟，再處理這次的動作。斷線的人不送也沒關係，別人的請求會替他補。
// 廣播：公開 mj_swap（進度，沒有牌面）＋私人 mj_swap_hand（各家只收到自己的手牌、蓋出的牌、拿到的牌）；
//   全部換完那一次，mj_swap_hand 另外帶用換完的手牌判定的開局選項：眼牌（同時地聽／MIGI）、天胡、暗槓（只有莊家會有）
import { loadRoom, saveGameStateIfUnchanged, findSeatByPlayerId, retryOnConflict } from "@/lib/mahjong/db";
import { seatOwnerError } from "@/lib/account/access";
import { mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import { paceClock } from "@/lib/mahjong/pace";
import { decideSwap, pickTiles, settleSwap, swapPrivate, swapPublic, SwapError, takeTile } from "@/lib/mahjong/swap";
import { canDeclareTingNow, eyeDiscardOptions, ownTurnActions } from "@/lib/mahjong/gameLogic";
import type { MahjongGameState } from "@/lib/mahjong/gameState";

type Body = { roomId?: string; playerId?: string; action?: string; tileIds?: number[]; fromSeat?: number; index?: number; again?: unknown };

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
  if (!roomId || !playerId || !["pick", "take", "decide", "timeout"].includes(action ?? "")) {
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
    else if (action === "decide") decideSwap(s, seat, body.again, now);
  } catch (e) {
    if (!(e instanceof SwapError)) throw e;
    error = e.message;
  }
  const changed = settled || (action !== "timeout" && !error);
  if (changed) {
    const sv = await saveGameStateIfUnchanged(roomId, before.stateVersion, s);
    await mjBroadcastBatch(room.code, [
      { event: "mj_swap", payload: swapPublic(s, now) },
      ...[0, 1, 2, 3].map((k) => ({ event: "mj_swap_hand", payload: { ...swapPrivate(s, k), ...(s.swap ? {} : openingOptions(s, k)) } as Record<string, unknown> })),
    ], sv);
  }
  if (error) return Response.json({ error }, { status: 400 });
  return Response.json({ success: true, phase: s.swap?.phase ?? "done" });
}

/** 全部換完：用換完的手牌判定的開局選項（欄位同 mj_draw_tile）。只有莊家（輪到他、已有 17 張）可能有；其他人是空的，第一次摸牌時照常判定 */
function openingOptions(s: MahjongGameState, seat: number) {
  const own = ownTurnActions(s, seat);
  return {
    eyeOptions: eyeDiscardOptions(s, seat).map((t) => t.id),
    eyeWithTing: canDeclareTingNow(s, seat),
    canWin: own.some((a) => a.type === "win"),
    kongOptions: own.filter((a) => a.type === "kong").map((a) => a.tiles!.map((t) => t.id)),
    addKongOptions: own.filter((a) => a.type === "add_kong").map((a) => a.tiles![0].id),
  };
}
