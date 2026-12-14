// 十三支觀戰：用房號查房，列出四位玩家和「我」對每位的申請狀態。GET ?code=1234（同麻將 /api/mahjong/spectate/room）
// 只有 LINE 登入（非遊客）、而且不在這桌的人能用；先驗身分才看房號。回應不含任何帳號 id
import { thirteenSpectate } from "@/lib/spectate/thirteen";

export const GET = thirteenSpectate.room;
