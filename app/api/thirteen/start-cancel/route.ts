// 十三支開局確認：取消對戰（v3b 2026-11-27：倒數中也能取消）。POST { roomId, playerId, confirmId }（座位本人）→ { ok, cancelled }；回到等人狀態，不發牌、不扣房卡。
//   不在這次確認的座位 403 not_in_confirm；confirmId 對不上＝舊一輪 409 stale_confirm
import { thirteenLobby } from "@/lib/lobby/thirteen";

export const POST = thirteenLobby.startCancel;
