// 撿紅點等人階段離開房間：POST { roomId }，用登入身分認座位（比照麻將 /api/mahjong/leave）。
//   成功 200 { ok: true, hostId, closed }；不在這間房（或房間已關）404 not_in_room；已開局 409 game_in_progress（開局後走解散投票）
//   ・房主離開：房主交給最早入座、還在房裡的人（房主座位 id 和帳號一起換，之後只有他能開局）
//   ・最後一個人離開：關房（一局都沒打，不寫紀錄）；撿紅點第一版沒有觀戰，聊天在第二段 B 接上
// 刪座位、交接房主、作廢開局確認、版本 +1、空房刪除都在資料庫函式 pr_lobby_leave 的同一個交易裡（鎖住房間那一列），
// 和入座、開局存檔、閒置清除不會交錯（審伯 2026-11-18 必修 1、3）。
import { pickredLobby } from "@/lib/lobby/pickred";

export const POST = pickredLobby.leave;
