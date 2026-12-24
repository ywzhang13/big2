import { applyZimoFx, prefetchZimoFx } from "@/lib/mahjong/zimoFx/attach";
import {
  loadRoom,
  saveGameStateIfUnchanged,
  toPublicGameState,
  retryOnConflict,
} from "@/lib/mahjong/db";
import { seatOwnerError } from "@/lib/account/access";
import { mjBroadcast, mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import { applySettlement, flowerRobEvents, gameOverEvent } from "@/lib/mahjong/events";
import { startNextGame, isAllRoundsComplete, eyeDiscardOptions, canDeclareTingNow } from "@/lib/mahjong/gameLogic";
import { MahjongGameState } from "@/lib/mahjong/gameState";
import { closeMahjongIfOver } from "@/lib/records/close";
import { applyPace, paceClock } from "@/lib/mahjong/pace";
import { beginSwap, swapPublic, swapWillRun } from "@/lib/mahjong/swap";
import { clientCanSwap, OUTDATED_BODY } from "@/lib/mahjong/clientCaps";
import { FROZEN_ROOM_BODY, frozenRoom } from "@/lib/mahjong/rulesFreeze";
import { openingDealOf, openingPaceMs } from "@/lib/mahjong/opening";
import { chargeMahjongHand } from "@/lib/roomCard/charge";
import { mahjongChargeHand } from "@/lib/roomCard/rules";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }
  return retryOnConflict((fresh) => handleNextGame(request, body, fresh));
}

async function handleNextGame(request: Request, body: unknown, fresh: boolean): Promise<Response> {
  const { roomId, playerId } = body as {
    roomId?: string;
    playerId?: string;
  };

  if (!roomId || !playerId) {
    return Response.json({ error: "缺少必要欄位" }, { status: 400 });
  }

  // Load room
  const room = await loadRoom(roomId, { fresh });
  if (!room) {
    return Response.json({ error: "找不到房間" }, { status: 404 });
  }
  // 自摸特效：換局重查（這週到期、被收回的，新的一局就不帶）；先發出查詢，和下面的登入檢查同時進行
  const zimoFxPrefs = prefetchZimoFx(room.game_state);
  // 確認是這個座位的本人（一律要登入）
  const denied = await seatOwnerError(request, room.game_state, playerId);
  if (denied) return denied;

  const state = room.game_state as MahjongGameState;
  if (state.status !== "finished") {
    return Response.json({ error: "目前的局還沒結束" }, { status: 400 });
  }

  if (!state.roomSettings || !state.roundInfo) {
    return Response.json({ error: "此房間沒有設定圈數" }, { status: 400 });
  }

  if (isAllRoundsComplete(state)) {
    return Response.json({ error: "所有圈數已結束" }, { status: 400 });
  }
  applyZimoFx(state, await zimoFxPrefs);

  // Verify player is in the room
  const player = state.players.find((p) => p.id === playerId);
  if (!player) {
    return Response.json({ error: "玩家不在此房間" }, { status: 403 });
  }
  // 新玩法凍結中（回退用，lib/mahjong/rulesFreeze.ts）：這一局打完就停，不開下一局（凍結前已按的同意也不會湊齊）
  if (frozenRoom(state)) return Response.json(FROZEN_ROOM_BODY, { status: 409 });
  // 美國麻將：下一局也會換牌，看不懂換牌的舊前端不能按同意（lib/mahjong/clientCaps.ts）
  if (swapWillRun(state) && !clientCanSwap(request)) return Response.json(OUTDATED_BODY, { status: 409 });

  // Single-phase: each player clicks 同意 once. When all 4 have clicked,
  // next game starts immediately.
  const ready = new Set(state.nextGameReady ?? []);
  ready.add(playerId);
  const readyList = Array.from(ready);

  if (readyList.length < 4) {
    const partialState: MahjongGameState = {
      ...state,
      nextGameReady: readyList,
    };
    const partialSv = await saveGameStateIfUnchanged(roomId, state.stateVersion, partialState);
    await mjBroadcast(room.code, "mj_next_game_ready", {
      readyIds: readyList,
    }, partialSv);
    return Response.json({ success: true, ready: readyList.length, total: 4 });
  }

  // All 4 ready — start next game immediately
  const clearedState: MahjongGameState = {
    ...state,
    nextGameReady: [],
  };
  const newState = startNextGame(clearedState);
  const cardHand = mahjongChargeHand(newState); // 房卡：連莊是 null（不扣）；要在 applySettlement 之前算

  // Save full state to DB
  // 開局補花就八仙過海：這局直接結束（先照常送開局事件，最後送 mj_game_over）
  const endedAtDeal = newState.status === "finished";
  if (endedAtDeal) applySettlement(newState);
  applyPace(newState, openingPaceMs(newState)); // 開局動畫（擲骰、抓牌、補花、理牌；決策 334）播完，莊家才能打第一張
  beginSwap(newState, newState.paceUntil ?? paceClock.now()); // 美國麻將（決策 334）：開局動畫播完開始換三張；沒開、開局花胡都不換
  const sv = await saveGameStateIfUnchanged(roomId, state.stateVersion, newState, endedAtDeal ? "finished" : "playing");
  await chargeMahjongHand(roomId, room.code, newState, cardHand); // 房卡：存檔成功才扣（同一把重送只扣一次）

  // Broadcast public game start
  const publicState = toPublicGameState(newState);
  await mjBroadcast(room.code, "mj_game_start", {
    currentTurn: publicState.currentTurn,
    dealerSeat: publicState.dealerSeat,
    prevalentWind: publicState.prevalentWind,
    wallCount: publicState.wallCount,
    players: publicState.players,
    roundInfo: newState.roundInfo,
    playerScores: newState.playerScores,
    dice: newState.dice,
    doorSeat: newState.doorSeat,
    // 開局動畫（決策 334）：伺服器等到 paceUntil 才讓莊家打（美國麻將＝這時開始換牌）；前端用 paceUntil − serverNow 校正動畫長度
    paceUntil: newState.paceUntil ?? null,
    serverNow: paceClock.now(),
  }, sv);

  // Send each player their hand privately
  for (const p of newState.players) {
    await mjBroadcast(room.code, "mj_deal_hand", {
      playerId: p.id,
      hand: p.hand.filter((t) => t.suit !== "f"),
      flowers: p.flowers,
      // 開局莊家打第一張時可以宣告眼牌（同時算地聽）：能宣告的出牌選項（其他人是空陣列）
      // 換三張中先不給眼牌選項（換完才判定，下一張卡）
      eyeOptions: newState.swap ? [] : eyeDiscardOptions(newState, p.seat).map((t) => t.id),
      eyeWithTing: newState.swap ? false : canDeclareTingNow(newState, p.seat),
      // 開局動畫（決策 334）：只有本人那一份原始發牌（抓牌順序含花、每一輪補花）；格式見 lib/mahjong/gameState.ts DealRecord
      deal: openingDealOf(newState, p.seat),
    }, sv);
  }

  // 開局就八仙過海 → 結束；開局就 7＋1 張花 → 等有 7 張的人決定要不要七搶一
  await mjBroadcastBatch(room.code, endedAtDeal ? [gameOverEvent(newState)]
    : [...flowerRobEvents(newState), ...(newState.swap ? [{ event: "mj_swap", payload: swapPublic(newState, paceClock.now()) }] : [])], sv); // 美國麻將：換牌開始（公開進度，沒有牌面）
  if (endedAtDeal) await closeMahjongIfOver(roomId, room.code, newState); // 最後一局開局就八仙：整場打完

  return Response.json({ success: true, ready: 4, total: 4, started: true });
}
