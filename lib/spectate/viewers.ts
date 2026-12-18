// 玩家讀狀態帶觀戰區（決策 288，老柯 2026-12-18）：已入座的玩家重新整理、或晚於同意才進房，第一次讀狀態就有 viewers，
// 不用等下一次 <遊戲>_spectators 廣播。格式和觀戰查房、廣播同一份（viewersOf：{ n, cap, list:[{ name, avatarUrl }] }，沒有帳號編號）。
// 四款玩家讀狀態路由在「確認是座位本人」之後才呼叫；觀戰查房 room API 對同桌照樣 403 own_table（不放寬）。
import { viewersOf } from "@/lib/lobby/spectateCap";
import { loadRoomSpectate } from "@/lib/spectate/store";

/** 這桌的觀戰區。只是畫面資訊：查失敗記錄、回 undefined（這欄不出現），不擋讀狀態，前端等廣播再補（同 spectatorCounts） */
export async function roomViewers(game: string, roomId: string): Promise<ReturnType<typeof viewersOf> | undefined> {
  try {
    return viewersOf(await loadRoomSpectate(roomId));
  } catch (err) {
    console.error(`[spectate-viewers] ${game} 房 ${roomId} 讀觀戰區失敗：`, err instanceof Error ? err.message : err);
    return undefined;
  }
}
