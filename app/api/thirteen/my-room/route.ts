// GET /api/thirteen/my-room：登入的帳號目前坐著的十三支房間（斷線、關掉網頁後重新進站找回房間；比照麻將 /api/mahjong/my-room）。
// 只看登入身分，不收任何參數（查不到別人的房間）。回 { room: { roomId, code, status, seat, playerId } | null }；
// 前端拿房號照常呼叫 join：同一個帳號會認回原座位（rejoined: true）和座位頻道。遊客不提供（每個分頁是不同的人），回 null。
import { thirteenLobby } from "@/lib/lobby/thirteen";

export const GET = thirteenLobby.myRoom;
