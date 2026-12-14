// 大老二文字聊天：POST { roomId, playerId?, text } 或 { roomId, phrase } → { ok, message }。規則、錯誤碼同 /api/pickred/chat（lib/social/roomRoutes.ts），
// 見 lib/big2/API.md 第 8 節。送到同桌四人各自的座位頻道（事件 mj_chat），公開頻道收不到
import { big2SocialTable } from "@/lib/big2/social";
import { chatPost } from "@/lib/social/roomRoutes";

export const POST = chatPost(big2SocialTable);
