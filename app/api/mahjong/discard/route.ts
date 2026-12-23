import { applyZimoFx, prefetchZimoFx } from "@/lib/mahjong/zimoFx/attach";
import {
  loadRoom as loadRoomRaw,
  saveGameStateIfUnchanged as saveGameStateIfUnchangedRaw,
  findSeatByPlayerId,
  retryOnConflict,
} from "@/lib/mahjong/db";
import { seatOwnerError as seatOwnerErrorRaw } from "@/lib/account/access";
import { mjBroadcastBatch as mjBroadcastBatchRaw } from "@/lib/realtime/roomBroadcast";
import { chiForbiddenBy, discardTile, declareEyeAndDiscard, eyeDiscardOptions, forbiddenDiscardMessage, isChiForbidden, isLocked } from "@/lib/mahjong/gameLogic";
import { discardEvents, eyeAutoplay, eyeViewEvents, type MjEvent } from "@/lib/mahjong/events";
import { closeMahjongIfOver as closeMahjongIfOverRaw } from "@/lib/records/close";
import { newPaceBudget, waitPaceOnce as waitPaceOnceRaw, type PaceBudget } from "@/lib/mahjong/pace";
import { MahjongGameState } from "@/lib/mahjong/gameState";
import { timed, withTiming } from "@/lib/mahjong/timing";

// 分段計時（決策 228 K0）：只量時間、寫一行 log，呼叫方式和結果都不變（lib/mahjong/timing.ts）
const loadRoom = timed("load", loadRoomRaw);
const saveGameStateIfUnchanged = timed("save", saveGameStateIfUnchangedRaw);
const seatOwnerError = timed("auth", seatOwnerErrorRaw);
const mjBroadcastBatch = timed("bcast", mjBroadcastBatchRaw);
const closeMahjongIfOver = timed("close", closeMahjongIfOverRaw);
const waitPaceOnce = timed("pace", waitPaceOnceRaw);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }
  const budget = newPaceBudget(); // 這個請求只等一次、最多 4 秒（衝突重試也共用）
  return withTiming("discard", () => retryOnConflict((fresh) => handleDiscard(request, body, fresh, budget)));
}

async function handleDiscard(request: Request, body: unknown, fresh: boolean, budget: PaceBudget): Promise<Response> {
  const { roomId, playerId, tileId, declareTing, declareEye } = body as {
    roomId?: string;
    playerId?: string;
    tileId?: number;
    declareTing?: boolean; // 已拿掉：地聽改成在第一輪宣告眼牌時自動算
    declareEye?: boolean; // 打出這張的同時宣告眼牌（第一輪宣告同時算地聽）
  };

  if (!roomId || !playerId || tileId === undefined) {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }

  // Load room and state
  const room = await loadRoom(roomId, { fresh });
  if (!room || !room.game_state) {
    return Response.json({ error: "找不到遊戲" }, { status: 404 });
  }
  // 自摸特效：先發出查詢，和下面的登入檢查、等特效時間同時進行（不多串一次往返）；進遊戲邏輯前才等結果
  const zimoFxPrefs = prefetchZimoFx(room.game_state);
  // 確認是這個座位的本人（一律要登入）
  const denied = await seatOwnerError(request, room.game_state, playerId);
  if (denied) return denied;

  const state = room.game_state as MahjongGameState;
  // 補花／眼牌摸牌的特效還沒播完：等到伺服器記的時間再處理（重新讀最新狀態）
  if (await waitPaceOnce(state, budget)) return handleDiscard(request, body, true, budget);
  if (state.status !== "playing") {
    return Response.json({ error: "遊戲未在進行中" }, { status: 400 });
  }
  // 美國麻將換三張中（決策 334）：換完才能打牌、摸牌、吃碰槓胡
  if (state.swap) {
    return Response.json({ error: "換牌中，換完才能動作", reason: "swapping" }, { status: 409 });
  }
  // 自摸特效：這次請求就可能胡牌，填上這一刻四家的特效（過期、收回就沒有）
  applyZimoFx(state, await zimoFxPrefs);

  // Verify turn
  const seat = findSeatByPlayerId(state, playerId);
  if (seat === -1) {
    return Response.json({ error: "玩家不在此房間" }, { status: 403 });
  }
  if (state.currentTurn !== seat) {
    return Response.json({ error: "還沒輪到你" }, { status: 400 });
  }
  if (state.pendingAddKong) {
    return Response.json({ error: "等待其他玩家決定是否搶槓" }, { status: 409 });
  }
  if (state.pendingFlowerRob) {
    return Response.json({ error: "等待其他玩家決定是否七搶一" }, { status: 409 });
  }

  // 食替（老闆 2026-10-21）：吃完這輪不能打出和吃的那兩張湊成順子的牌；碰牌限制（老闆 2026-11-18）：碰完這輪不能打碰的那種牌。狀態不變
  const tile = state.players[seat].hand.find((t) => t.id === tileId);
  if (tile && isChiForbidden(state, seat, tile)) {
    const by = chiForbiddenBy(state, seat);
    return Response.json({ error: forbiddenDiscardMessage(by), reason: by === "pong" ? "pong_forbidden" : "chi_forbidden" }, { status: 400 });
  }

  if (declareTing) {
    return Response.json({ error: "地聽不用單獨宣告，請宣告眼牌（第一輪宣告眼牌同時算地聽）" }, { status: 400 });
  }
  if (declareEye && !eyeDiscardOptions(state, seat).some((t) => t.id === tileId)) {
    return Response.json({ error: "現在不能宣告眼牌，或打出這張後沒有聽牌" }, { status: 400 });
  }
  if (isLocked(state, seat) && state.drawnTileId !== undefined && tileId !== state.drawnTileId) {
    return Response.json({ error: "地聽後只能打出摸到的牌" }, { status: 400 });
  }

  // Execute discard（declareEye=true：打出這張的同時宣告眼牌）
  let newState = declareEye ? declareEyeAndDiscard(state, tileId) : discardTile(state, tileId);
  const ting = !!declareEye && !!newState.tingSeats?.includes(seat) && !state.tingSeats?.includes(seat);
  const events: MjEvent[] = [];
  if (declareEye) {
    const tile = newState.lastDiscard!.tile;
    events.push({ event: "mj_eye_declared", payload: { seat, tile, ting } });
    if (ting) events.push({ event: "mj_ting_declared", payload: { seat, tile } });
  }
  const discarded = discardEvents(newState, seat);
  events.push(...discarded);
  // 眼牌的人能胡這張：自動胡
  const auto = eyeAutoplay(newState);
  newState = auto.s;
  events.push(...auto.events, ...eyeViewEvents(newState));

  // Save state
  const sv = await saveGameStateIfUnchanged(roomId, state.stateVersion, newState, auto.finished ? "finished" : undefined);
  await mjBroadcastBatch(room.code, events, sv);
  if (auto.finished) await closeMahjongIfOver(roomId, room.code, newState); // 整場打完：寫紀錄後關房

  const actions = (discarded[0].payload.availableActions ?? []) as { type: string; playerSeat: number }[];
  return Response.json({ success: true, availableActions: actions, ting, eye: !!declareEye });
}
