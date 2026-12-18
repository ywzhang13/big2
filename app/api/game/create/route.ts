import { getAuthUser } from "@/lib/auth";
import { BIG2_TOTAL_HANDS_DEFAULT, isBig2TotalHands } from "@/lib/big2/match";
import { notLoggedIn } from "@/lib/big2/seatAuth";
import { suspendedError } from "@/lib/roomCard/guard";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { after } from "next/server";
import { sweepIdleRooms } from "@/lib/records/close";
import { BIG2_BASE_SCORE_DEFAULT, isBig2BaseScore } from "@/lib/big2/scoring";
import { secureRandomInt } from "@/lib/cards/deck";
import { BAD_IS_PUBLIC, markRoomPublic, parseIsPublic } from "@/lib/lobby/routes";

/** PostgREST 找不到欄位（migration 還沒跑）時的錯誤 */
function isMissingColumn(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST204" || error.code === "42703" || /records_enabled/.test(error.message ?? "");
}

/** 底分欄位還沒加（20261213_big2_base_score.sql 還沒跑） */
const isMissingBaseScore = (error: { code?: string; message?: string }) =>
  (error.code === "PGRST204" || error.code === "42703") && /base_score/.test(error.message ?? "");

function generateCode(): string {
  return String(1000 + secureRandomInt(9000));
}

/**
 * 建房，要 LINE 登入（沒登入 401 not_logged_in、被停權 403 suspended）。POST { hostId, totalHands?, baseScore? }：
 * totalHands＝這場共幾局，4／8／16，沒帶＝8，其他值 400 bad_total_hands；房間建好後不能改。
 * baseScore＝底分（剩一張牌扣幾分），1～100 的整數，沒帶＝5；房間建好後不能改。
 * isPublic＝大廳列不列出（true／false，沒帶＝公開；其他值 400 bad_is_public），寫進 big2_rooms.is_public。
 * → { code, roomId }；底分不合規定 400 bad_base_score；資料庫還不能存 5 以外的底分 503 base_score_unavailable（不會默默當成 5）
 */
export async function POST(request: Request) {
  try {
    const user = await getAuthUser(request);
    if (!user) return notLoggedIn();
    const body = await request.json();
    const { hostId } = body as { hostId?: unknown };

    if (typeof hostId !== "string" || !hostId || hostId.length > 64) {
      return Response.json({ error: "缺少 hostId" }, { status: 400 });
    }

    const baseScore = "baseScore" in body ? body.baseScore : BIG2_BASE_SCORE_DEFAULT;
    if (!isBig2BaseScore(baseScore)) {
      return Response.json({ error: "bad_base_score", message: "底分要是 1～100 的整數" }, { status: 400 });
    }

    const totalHands = "totalHands" in body ? body.totalHands : BIG2_TOTAL_HANDS_DEFAULT;
    if (!isBig2TotalHands(totalHands)) {
      return Response.json({ error: "bad_total_hands", message: "局數只能選 4、8、16 局" }, { status: 400 });
    }
    const isPublic = parseIsPublic(body); // 大廳：沒帶＝公開
    if (isPublic === null) return Response.json(BAD_IS_PUBLIC, { status: 400 });
    const suspended = await suspendedError(user.id);
    if (suspended) return suspended;

    const supabase = getSupabaseAdmin();

    // Try up to 10 times to generate a unique code
    let code: string = "";
    let roomId: string = "";

    // 新版建的房才記對局紀錄（records_enabled）；migration 還沒跑、沒有這個欄位時，改用舊寫法建房（不記紀錄）
    let withRecordFlag = true;
    for (let attempt = 0; attempt < 10; attempt++) {
      code = generateCode();

      const { data, error } = await supabase
        .from("big2_rooms")
        .insert({
          code,
          status: "waiting",
          host_id: hostId,
          host_user_id: user.id,
          total_hands: totalHands,
          scores: {},
          ready_players: [],
          ...(withRecordFlag ? { records_enabled: true } : {}),
          // 底分 5 就是欄位的預設值，不寫：欄位還沒加時照常建得了房
          ...(baseScore !== BIG2_BASE_SCORE_DEFAULT ? { base_score: baseScore } : {}),
        })
        .select("id")
        .single();

      if (error && isMissingBaseScore(error)) {
        return Response.json({ error: "base_score_unavailable", message: "現在只能開底分 5 的房間，請稍後再試" }, { status: 503 });
      }
      if (error && withRecordFlag && isMissingColumn(error)) {
        withRecordFlag = false;
        attempt--;
        continue;
      }
      if (error) {
        // Unique constraint violation — retry
        if (error.code === "23505") continue;
        return Response.json({ error: "建立房間失敗" }, { status: 500 });
      }

      roomId = data.id;
      break;
    }

    if (!roomId) {
      return Response.json({ error: "無法產生房間代碼，請重試" }, { status: 500 });
    }

    await markRoomPublic("big2_rooms", roomId, isPublic);

    // 建房時順便清閒置太久的房間（打過牌的先記成中途解散）；回應送出後才跑，不拖慢建房
    after(() => sweepIdleRooms().then(() => undefined));

    return Response.json({ code, roomId });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
