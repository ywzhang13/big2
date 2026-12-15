// 十三支房主踢人（老柯 2026-12-02，老闆拍板）：POST { roomId, targetPlayerId }，用登入身分認房主。
//   只能在等人階段、還沒進開局確認時踢；不能踢自己；被踢的帳號記進房間的 kickedUserIds，之後 join 回 403 kicked（開局後可以照常申請觀戰）。
//   成功 200 { ok: true, hostId, playerCount }，廣播 th_player_left { playerId, seat, playerCount, hostId, kicked: true }（被踢的人前端看到自己的 playerId 就回大廳）
//   錯誤：401 not_logged_in、400 bad_request／cannot_kick_self、403 not_host、404 not_in_room／target_not_in_room、409 game_in_progress／start_confirming
// 檢查和寫入都在資料庫函式 th_lobby_kick 的同一個交易裡（鎖住房間那一列），和入座、離開、開局存檔不會交錯。
import { thirteenLobby } from "@/lib/lobby/thirteen";

export const POST = thirteenLobby.kick;
