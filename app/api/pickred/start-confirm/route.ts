// 撿紅點開局確認：同意。POST { roomId, playerId, confirmId }（座位本人）。四家都同意 → 開場、洗好第一局的牌等莊家切 { ok, started: true, handNo, dealer }。
// 這時還不扣房卡：切牌、重洗確認都過、正式開打才扣（見 lib/pickred/server.ts saveAndAnnounce）。錯誤碼同十三支（409 no_confirm／stale_confirm／seats_changed、403 player_suspended）
import { pickredLobby } from "@/lib/lobby/pickred";

export const POST = pickredLobby.startConfirm;
