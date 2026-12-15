// 十三支入座：POST { code, playerId, name } → { roomId, seat, playerId, channel }。要登入。
// 同一個帳號已經坐在這房 → 認回原座位（斷線重連）；回傳的 channel 是這個座位專屬的頻道（手牌只送這裡）
// 名字：去掉前後空白後 1～8 個字（表情符號算 1 個字，lib/thirteen/playerName.ts），不合法回 400 bad_name。
// 還在等人時重新加入、名字換了：座位表的名字換成新的，並發 th_player_joined（renamed: true）讓同桌重抓；開打後重新加入名字不變
// 入座的檢查和寫入都在資料庫函式 th_lobby_join 的同一個交易裡（鎖住房間那一列）：和離開、開局存檔、空房關閉、閒置清除不會交錯；
// 入座會把牌局版本 +1、更新房間的最後活動時間（舊的閒置清除快照因此失效，審伯 2026-11-18 必修 2）
import { thirteenLobby } from "@/lib/lobby/thirteen";

export const POST = thirteenLobby.join;
