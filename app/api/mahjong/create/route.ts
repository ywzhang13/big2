import { insertRoom } from "@/lib/mahjong/db";
import { getAuthUser } from "@/lib/auth";
import { notLoggedIn } from "@/lib/account/access";
import { after } from "next/server";
import { sweepIdleRooms } from "@/lib/records/close";
import { suspendedError } from "@/lib/roomCard/guard";
import { secureRandomInt } from "@/lib/cards/deck";
import { BAD_IS_PUBLIC, markRoomPublic, parseIsPublic } from "@/lib/lobby/routes";
import { FROZEN_CREATE_BODY, rulesFrozen, usesNewRules } from "@/lib/mahjong/rulesFreeze";

function generateCode(): string {
  return String(1000 + secureRandomInt(9000));
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { hostId, totalRounds, basePoints, fanPoints } = body as {
      hostId?: string;
      totalRounds?: number;
      basePoints?: number;
      fanPoints?: number;
    };
    // 開房玩法設定（決策 334）：骰規、美國麻將、嚦咕嚦咕，各自只能是 true／false；沒帶就不存（＝骰規關、美國麻將關、嚦咕嚦咕開）
    const ruleFlags: Partial<Record<"diceRule" | "americanMahjong" | "liguLigu", boolean>> = {};
    for (const k of ["diceRule", "americanMahjong", "liguLigu"] as const) {
      const v = (body as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (typeof v !== "boolean") return Response.json({ error: `${k} 只能是 true 或 false` }, { status: 400 });
      ruleFlags[k] = v;
    }

    if (!hostId) {
      return Response.json({ error: "缺少 hostId" }, { status: 400 });
    }
    // 回退用的新玩法凍結開關（lib/mahjong/rulesFreeze.ts）：凍結中不能開新玩法的房
    if (rulesFrozen() && usesNewRules(ruleFlags)) return Response.json(FROZEN_CREATE_BODY, { status: 409 });
    // 大廳：isPublic 沒帶＝公開；遊客房一律私人（下面建好房才判斷）
    const wantPublic = parseIsPublic(body);
    if (wantPublic === null) return Response.json(BAD_IS_PUBLIC, { status: 400 });
    // 麻將一定要登入（LINE 或遊客）才能建房
    const user = await getAuthUser(request);
    if (!user) return notLoggedIn();
    // 房卡：被暫停的人不能開新房（403 suspended）
    const suspended = await suspendedError(user.id);
    if (suspended) return suspended;

    // Validate settings
    const validRounds = [1, 2, 4, 8];
    const rounds = totalRounds && validRounds.includes(totalRounds) ? totalRounds : undefined;
    const base = basePoints && basePoints > 0 ? basePoints : undefined;
    const fan = fanPoints && fanPoints > 0 ? fanPoints : undefined;

    // Build room settings if any were provided。
    // 帶了玩法開關但圈數沒帶／無效：圈數用 1，開關照存（沒有 roomSettings 的房間是不算分的單局，開關會被丟掉；
    // 只存開關不存圈數又會讓牌局圈數變 NaN 打不完）。完全沒帶開關的舊請求不受影響。
    const hasRuleFlags = Object.keys(ruleFlags).length > 0;
    const roomSettings = rounds != null || hasRuleFlags ? {
      totalRounds: rounds ?? 1,
      basePoints: base ?? 10,
      fanPoints: fan ?? 10,
      ...ruleFlags,
    } : undefined;

    let code = "";
    let roomId = "";

    for (let attempt = 0; attempt < 10; attempt++) {
      code = generateCode();

      // Store settings in game_state so they persist；遊客建的房標成遊客房（LINE 玩家不能加入，見 join）
      const lobbyState = { ...(roomSettings ? { roomSettings } : {}), ...(user.isGuest ? { guestRoom: true } : {}) };
      const inserted = await insertRoom({
        code,
        status: "waiting",
        host_id: hostId,
        game_state: Object.keys(lobbyState).length > 0 ? lobbyState : null,
      }).catch(() => null);
      if (inserted === "duplicate") continue;
      if (!inserted) {
        return Response.json({ error: "建立房間失敗" }, { status: 500 });
      }

      roomId = inserted.id;
      break;
    }

    if (!roomId) {
      return Response.json({ error: "無法產生房間代碼，請重試" }, { status: 500 });
    }

    await markRoomPublic("mj_rooms", roomId, wantPublic && !user.isGuest);

    // 建房時順便清閒置太久的房間（打過牌的先記成中途解散）；回應送出後才跑，不拖慢建房
    after(() => sweepIdleRooms().then(() => undefined));

    return Response.json({ code, roomId, roomSettings });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
