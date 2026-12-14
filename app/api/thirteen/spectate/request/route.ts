// 十三支觀戰：申請看某位玩家那一桌。POST { roomId, targetPlayerId }（同麻將：30 秒沒回應失效、30 秒內不能重複申請）
// 成功只通知被申請者本人（他的座位頻道 th_spectate_request，帶申請者 LINE 名稱、頭像，不帶帳號 id）
import { thirteenSpectate } from "@/lib/spectate/thirteen";

export const POST = thirteenSpectate.request;
