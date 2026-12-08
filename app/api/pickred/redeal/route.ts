// 撿紅點 redeal：POST { roomId, playerId, ... }（座位本人）。規則和回應見 lib/pickred/actions.ts、lib/pickred/API.md。
import { handAction } from "@/lib/pickred/actions";

export const POST = (request: Request) => handAction(request, "redeal");
