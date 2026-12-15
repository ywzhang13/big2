// 撿紅點開局確認：取消對戰。POST { roomId, playerId, confirmId }（座位本人）→ { ok, cancelled }；回到等人，不開局、不扣房卡。
import { pickredLobby } from "@/lib/lobby/pickred";

export const POST = pickredLobby.startCancel;
