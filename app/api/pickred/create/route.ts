// 撿紅點開房：POST { hostId, rounds: 1～4, baseScore: 1～100 的整數, double130?: boolean（沒帶＝關，老闆決策 10）, isPublic?: boolean（大廳，沒帶＝公開） } → { roomId, code }。
// 要登入；被暫停的人不能開房（403 suspended）。開完房主再呼叫 join 入座。設定存在 pr_rooms.game_state.settings，整場不變。
// 開房時順便清閒置太久的撿紅點房（同十三支：回應送出後才跑，不拖慢開房；規則見 lib/pickred/server.ts sweepIdlePickredRooms，老闆決策 24）
import { randomInt } from "node:crypto";
import { after } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { insertRoom } from "@/lib/pickred/db";
import { validateSettings } from "@/lib/pickred/match";
import { fail, json, sweepIdlePickredRooms } from "@/lib/pickred/server";
import { suspendedError } from "@/lib/roomCard/guard";
import { BAD_IS_PUBLIC, markRoomPublic, parseIsPublic } from "@/lib/lobby/routes";

const MESSAGES: Record<string, string> = {
  bad_rounds: "輪數只能選 1～4 輪", bad_base_score: "底分要是 1～100 的整數", bad_double130: "130 分加倍只能開或關", bad_input: "設定格式不對",
};

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  const body = await request.json().catch(() => null) as { hostId?: unknown } | null;
  const hostId = body?.hostId;
  if (typeof hostId !== "string" || !hostId || hostId.length > 64) return fail(400, "bad_request");
  const v = validateSettings(body);
  if (!v.ok) return fail(400, v.error, MESSAGES[v.error]);
  const isPublic = parseIsPublic(body); // 大廳：沒帶＝公開
  if (isPublic === null) return fail(400, BAD_IS_PUBLIC.error, BAD_IS_PUBLIC.message);
  try {
    const suspended = await suspendedError(user.id);
    if (suspended) return suspended;
    for (let i = 0; i < 10; i++) {
      const code = String(randomInt(0, 10000)).padStart(4, "0");
      const r = await insertRoom({ code, host_id: hostId, host_user_id: user.id, settings: v.settings });
      if (r !== "duplicate") {
        await markRoomPublic("pr_rooms", r.id, isPublic);
        after(() => sweepIdlePickredRooms().then(() => undefined));
        return json({ roomId: r.id, code, settings: v.settings });
      }
    }
    return fail(503, "no_code", "房號用完了，請再試一次");
  } catch (err) {
    return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
  }
}
