import { broadcast } from "@/lib/broadcast";
import { deal } from "./deck";
import { chargeBig2Hand } from "@/lib/roomCard/charge";
import { dealRoomIf, loadRoomForDeal, loadSeatedPlayers } from "@/lib/big2/dealStore";

/**
 * Deal cards to all players, find who has 3C, update DB, and broadcast game_start.
 * Used by both /api/game/ready (when all ready) and /api/game/continue.
 * 回傳 true＝開局了；false＝發牌途中房間被動過（例如有人在等人階段退出），沒有開局、也沒有廣播（呼叫端回 409）。
 * 寫入時用「讀座位之前的 row_version」和狀態做條件（審伯 2026-10-24；2026-12-13 起手牌也在同一個交易，同時送出兩次只發一副牌）：
 * 讀完座位後有人退出（退出會改房間、row_version +1），就不會用舊的 4 人名單開局。
 * statuses：允許從哪些狀態開局（第一場是 waiting／ready_check；/api/game/continue 的下一場是 finished）。
 * 有局數的房（total_hands）發牌成功後每人扣 1 張房卡；沒發成的不扣，同一局重送也只扣一次（lib/roomCard/charge.ts）。
 * expectedRowVersion：開局確認用，只有房間版本還是這個值才開（lib/big2/startConfirm.ts）。
 */
export async function dealAndStart(
  roomId: string,
  roomCode: string,
  existingScores?: Record<string, number>,
  statuses: string[] = ["waiting", "ready_check"],
  expectedRowVersion?: number
): Promise<boolean> {
  // 先記下房間版本，再讀座位
  const before = await loadRoomForDeal(roomId);
  if (!before || !statuses.includes(before.status)) return false;
  // 開局確認（審伯 R2）：只能用「四家都同意的那次寫入」之後的版本開局；中間有人取消、重新開始、退出，版本就變了，不開
  if (expectedRowVersion !== undefined && before.row_version !== expectedRowVersion) return false;

  // Get players ordered by seat
  const players = await loadSeatedPlayers(roomId);
  if (players.length !== 4) return false; // 讀完版本之後剛好有人離開：不開局（呼叫端回 409，不是伺服器錯誤）

  // Deal cards
  const hands = deal();

  // Find who has 3C
  let starterSeat = 0;
  for (let i = 0; i < 4; i++) {
    if (hands[i].includes("3C")) {
      starterSeat = i;
      break;
    }
  }

  // 四家手牌和房間狀態一次寫完；版本或狀態變了就整個不寫
  const sv = await dealRoomIf(roomId, before.row_version, statuses, Object.fromEntries(players.map((p) => [p.player_id, hands[p.seat]])), starterSeat, existingScores);
  if (sv === null) return false; // 別的請求先發了牌，或中間有人退出：不開局、不廣播，手牌沒動

  const handNo = before.total_hands === null ? null : before.hand_no + 1; // 發牌綁定 before 的版本，所以一定是下一局

  // Public broadcast: player info without hands
  const publicPlayers = players.map((p) => ({
    id: p.player_id,
    name: p.name,
    seat: p.seat,
    cardCount: 13,
  }));

  // sv（廣播改寫第 2 批卡 K2）：這次存檔後的 row_version
  await broadcast(roomCode, "game_start", {
    currentTurn: starterSeat,
    roundStarter: starterSeat,
    players: publicPlayers,
    ...(handNo !== null ? { handNo, totalHands: before.total_hands } : {}),
    ...(existingScores !== undefined ? { scores: existingScores } : {}),
  }, sv);

  // 手牌不廣播（2026-11-27）：big2-<房號> 是公開頻道，知道房號的人都收得到。
  // 前端收到 game_start 後自己讀 /api/game/state，帶入座憑證才拿得到「自己」的手牌
  if (handNo !== null) await chargeBig2Hand(roomId, roomCode, handNo, players.map((p) => p.user_id));
  return true;
}
