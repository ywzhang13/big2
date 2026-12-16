import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { broadcast } from "@/lib/broadcast";
import { finishBig2Match } from "@/lib/big2/finish";
import { big2Totals, isBig2MatchOver } from "@/lib/big2/match";
import { roomHistory } from "@/lib/big2/roomStore";
import { seatDenied } from "@/lib/big2/seatAuth";
import { updateRoomIf } from "@/lib/big2/startConfirmStore";
import { big2RoomBaseScore, big2RoundScores } from "@/lib/big2/scoring";
import { dealAndStart } from "@/lib/big2/deal-and-start";
import { endedResponse } from "@/lib/records/close";
import type { Card } from "@/lib/big2/constants";

const MAX_ATTEMPTS = 8;

/**
 * 繼續下一局 — 四家同意制（與麻將 next-game 相同邏輯）。
 *
 * 流程：
 *   1. 任一玩家呼叫此端點時，把 playerId 加到 ready_players
 *   2. 廣播 `next_game_ready` 讓其他玩家看到進度
 *   3. 只有當四人都同意時，才結算上局分數並發新牌
 *
 * 有局數的房：發牌成功後每人扣 1 張房卡；最後一局打完不能再開，回 410 附總結算（整場已結束）。
 *
 * 原本僅限房主一鍵繼續；改為四家同意以避免有人還在看結算時被拉進下一局。
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { roomId, playerId, seatKey } = body as {
      roomId?: string;
      playerId?: string;
      seatKey?: unknown;
    };

    if (!roomId || !playerId) {
      return Response.json({ error: "缺少必要欄位" }, { status: 400 });
    }

    // 座位本人才能按繼續（2026-11-27，同出牌、過）：原本只填別人的玩家 id 就能替他按，湊滿四家就開下一局
    const denied = await seatDenied(request, roomId, playerId, seatKey);
    if (denied) return (await endedResponse("big2", { roomId })) ?? denied; // 整場打完、房間已經關了

    const supabase = getSupabaseAdmin();

    // 寫入和發牌都只在房間還是讀到的版本時才做，被別人搶先就重讀再來：同時按不會漏記誰的同意，也只會發一次牌、加一次分
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const { data: room, error: roomError } = await supabase
        .from("big2_rooms")
        .select("*") // 不列欄位：base_score 還沒加時也讀得到房間（big2RoomBaseScore 當成 5）
        .eq("id", roomId)
        .single();

      if (roomError || !room) {
        return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "找不到房間" }, { status: 404 }); // 驗完座位後房間剛好解散
      }
      if (room.status === "playing" && attempt > 0) {
        return Response.json({ success: true, ready: 4, total: 4, started: true }); // 同時按的另一個請求先開局了
      }
      if (room.status !== "finished") {
        return Response.json({ error: "遊戲尚未結束" }, { status: 400 });
      }
      if (isBig2MatchOver(room)) { // 打完了但還沒關房：再試一次收尾
        await finishBig2Match(roomId);
        return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "match_over", message: "這場已經打完了" }, { status: 409 });
      }
      const rowVersion = Number(room.row_version);

      // 房裡四家（順便確認呼叫的人在裡面）
      const { data: players, error: playersError } = await supabase
        .from("big2_players")
        .select("player_id, seat, hand")
        .eq("room_id", roomId);
      if (playersError || !players) {
        return Response.json({ error: "查詢玩家失敗" }, { status: 500 });
      }
      if (!players.some((p) => p.player_id === playerId)) {
        return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "玩家不在此房間" }, { status: 403 }); // 驗完座位後房間剛好解散
      }

      const readyList: string[] = Array.isArray(room.ready_players)
        ? (room.ready_players as string[])
        : [];
      const agreed = readyList.includes(playerId);
      if (!agreed) readyList.push(playerId);

      if (readyList.length < 4) {
        // Still waiting — persist and broadcast progress（已經按過的不用再寫）
        if (!agreed) {
          if ((await updateRoomIf(roomId, rowVersion, ["finished"], { ready_players: readyList })) === null) continue;
          await broadcast(room.code, "next_game_ready", { readyIds: readyList });
        }
        return Response.json({ success: true, ready: readyList.length, total: 4 });
      }

      // All 4 ready — compute round scores and deal new hand
      if (players.length !== 4) {
        return Response.json({ error: "查詢玩家失敗" }, { status: 500 });
      }
      const scores: Record<string, number> = { ...(room.scores as Record<string, number> | null) };
      if (room.total_hands != null) { // 有局數的房：每局結果打完時已經記下，總分從那裡加總
        const totals = big2Totals(roomHistory(room));
        for (const p of players) scores[p.player_id] = totals[p.seat];
      } else {
        const roundScores = big2RoundScores(
          players.map((p) => ({ player_id: p.player_id, hand: p.hand as Card[] })),
          big2RoomBaseScore(room)
        );
        for (const p of players) {
          scores[p.player_id] = (scores[p.player_id] ?? 0) + (roundScores[p.player_id] ?? 0);
        }
      }

      // 下一場從 finished 開局，綁定算分時讀到的版本：版本變了（別人先發了牌）就不發，重讀
      if (await dealAndStart(roomId, room.code, scores, ["finished"], rowVersion)) {
        return Response.json({ success: true, ready: 4, total: 4, started: true });
      }
    }

    return Response.json({ error: "busy", message: "同時有太多動作，請再試一次" }, { status: 409 });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
