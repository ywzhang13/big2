// 大老二互動道具（6 種）：POST { roomId, playerId?, effect, to: <同桌另一位的 playerId> } → { ok, effect, cooldownMs }。
// 規則、冷卻、錯誤碼同 /api/pickred/effect（lib/social/roomRoutes.ts），見 lib/big2/API.md 第 8 節。送到同桌四人各自的座位頻道（事件 mj_effect）
import { big2SocialTable } from "@/lib/big2/social";
import { effectPost } from "@/lib/social/roomRoutes";

export const POST = effectPost(big2SocialTable);
