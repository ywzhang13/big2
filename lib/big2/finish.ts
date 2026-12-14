// 大老二整場打完：寫對局紀錄、關房（老柯 2026-12-14）。最後一局出完牌時呼叫；那次沒關成（資料庫錯誤、同時有別的寫入），
// 之後讀狀態、按下一局都會再試。紀錄以房間 id 為唯一鍵，重試不會重複。
import { isBig2MatchOver } from "@/lib/big2/match";
import { loadRoomPlayers, loadRoomState } from "@/lib/big2/roomStore";
import { closeBig2Room } from "@/lib/records/close";

export async function finishBig2Match(roomId: string): Promise<void> {
  const room = await loadRoomState(roomId);
  if (!room || !isBig2MatchOver(room)) return;
  const players = await loadRoomPlayers(roomId);
  if (players?.length === 4) await closeBig2Room(room, players, "completed", { rowVersion: Number(room.row_version) }, Date.now());
}
