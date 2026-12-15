// 撿紅點開始：POST { roomId, playerId }（房主本人）→ 發起開局確認（流程同十三支：倒數 10 秒、四家都同意才開局；見 lib/pickred/startConfirm.ts）。
//   錯誤：403 not_your_seat／not_host／player_suspended、400 started／not_full
import { pickredLobby } from "@/lib/lobby/pickred";

export const POST = pickredLobby.start;
