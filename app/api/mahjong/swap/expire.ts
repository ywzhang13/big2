// 換牌的存檔後廣播＋讀狀態時結算過期（老柯 2026-12-24，正式站 1403 房的追蹤）。
// 過期原本只在換牌請求（含前端倒數到 0 送的 timeout）進來時結算；四家畫面都沒送就會停在原地。
// 現在本人讀狀態、觀戰者讀狀態時也會結算：用的是同一個 settleSwap、同一份廣播，結果和有人送 timeout 完全一樣。
// 同一個期限只會處理一次：存檔是樂觀鎖（stateVersion），兩個請求同時結算時後到的寫不進去，改讀別人寫好的版本。
import { loadRoom, saveGameStateIfUnchanged, StateConflictError } from "@/lib/mahjong/db";
import { mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import { paceClock } from "@/lib/mahjong/pace";
import { settleSwap, swapPrivate, swapPublic } from "@/lib/mahjong/swap";
import { canDeclareTingNow, eyeDiscardOptions, ownTurnActions } from "@/lib/mahjong/gameLogic";
import type { MahjongGameState } from "@/lib/mahjong/gameState";

/** 換牌狀態存檔後的廣播：公開 mj_swap＋四家各自的 mj_swap_hand（換完那一次另外帶開局選項） */
export async function broadcastSwap(code: string, s: MahjongGameState, now: number, sv: number): Promise<void> {
  await mjBroadcastBatch(code, [
    { event: "mj_swap", payload: swapPublic(s, now) },
    ...[0, 1, 2, 3].map((k) => ({ event: "mj_swap_hand", payload: { ...swapPrivate(s, k), ...(s.swap ? {} : openingOptions(s, k)) } as Record<string, unknown> })),
  ], sv);
}

/** 讀狀態用：換牌某一步已經過期就照規則結算、存檔、廣播，回傳結算後的狀態；沒過期（或沒在換牌）原樣回傳，不寫任何東西。
 *  別人先寫了（衝突）：不重試，改回傳資料庫裡最新的那一份 */
export async function settleSwapOnRead(roomId: string, code: string, state: MahjongGameState): Promise<MahjongGameState> {
  const now = paceClock.now();
  if (!state.swap || now < state.swap.deadline) return state;
  const s = structuredClone(state);
  settleSwap(s, now);
  try {
    const sv = await saveGameStateIfUnchanged(roomId, state.stateVersion, s);
    await broadcastSwap(code, s, now, sv);
    return s;
  } catch (err) {
    if (!(err instanceof StateConflictError)) throw err;
    const fresh = await loadRoom(roomId, { fresh: true });
    return (fresh?.game_state as MahjongGameState | undefined) ?? state;
  }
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
