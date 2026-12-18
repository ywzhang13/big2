import { type NextRequest } from "next/server";
import { finishBig2Match } from "@/lib/big2/finish";
import { leaveVoteView } from "@/lib/big2/leave";
import { big2Final, isBig2MatchOver } from "@/lib/big2/match";
import { loadRoomPlayers, loadRoomState, roomHistory } from "@/lib/big2/roomStore";
import { checkSeat, seatDenied } from "@/lib/big2/seatAuth";
import { endedResponse } from "@/lib/records/close";
import { confirmView, settleBig2Confirm } from "@/lib/big2/startConfirm";
import { finishedHandsOf } from "@/lib/big2/spectateView";
import { spectatorCounts } from "@/lib/spectate/big2";
import { roomViewers } from "@/lib/spectate/viewers";
import { big2RoomBaseScore } from "@/lib/big2/scoring";
import type { Card } from "@/lib/big2/constants";

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const roomId = searchParams.get("roomId");
    const playerId = searchParams.get("playerId");

    if (!roomId || !playerId) {
      return Response.json({ error: "缺少必要欄位" }, { status: 400 });
    }

    // 開局確認中：時間到、或座位變了就先作廢（回到等人），再讀狀態（保底輪詢、前端倒數到 0 時讀一次都會觸發）
    if ((await loadRoomState(roomId))?.status === "ready_check") await settleBig2Confirm(roomId);

    // Get room
    const room = await loadRoomState(roomId);

    if (!room) {
      const ended = await endedResponse("big2", { roomId });
      if (ended) return ended;
      return Response.json({ error: "找不到房間" }, { status: 404 });
    }

    // Get all players
    const allPlayers = await loadRoomPlayers(roomId);

    if (!allPlayers) {
      return Response.json({ error: "查詢玩家失敗" }, { status: 500 });
    }

    // Find requesting player
    const me = allPlayers.find((p) => p.player_id === playerId);
    if (!me) {
      return Response.json({ error: "你不在這個房間" }, { status: 403 });
    }

    // 有帳號的座位：只有座位主人登入才讀得到（沒登入 401、不是本人 403，同撿紅點）
    if (me.user_id) {
      const denied = await seatDenied(request, roomId, playerId, undefined);
      if (denied) return denied;
    }
    // 整場打完但還沒關房：再試一次收尾，關好了回 410 附總結算；還是關不掉就照常回狀態（final 一樣看得到）
    const over = isBig2MatchOver(room);
    if (over) {
      await finishBig2Match(roomId);
      const ended = await endedResponse("big2", { roomId });
      if (ended) return ended;
    }

    // 沒帳號的舊座位，手牌只給座位本人（2026-11-27）：要帶入座憑證（header x-big2-seat-key，不放網址、不進請求紀錄）。
    // 玩家 id 會在 game_start 公開，只靠 id 就能讀別人的手牌；憑證不對照樣回牌桌狀態，只是 myHand 是空的
    const seatOk = !!me.user_id || (await checkSeat(request, roomId, playerId, request.headers.get("x-big2-seat-key"))) === "ok";

    // Build response: only include the requesting player's hand
    const players = allPlayers.map((p) => ({
      id: p.player_id,
      name: p.name,
      avatarUrl: p.avatar_url ?? null, // LINE 大頭照（入座時的）；沒有＝null
      seat: p.seat,
      cardCount: p.card_count,
      isFinished: p.is_finished,
      finishOrder: p.finish_order,
    }));

    // 這局結束：回四家剩牌（同 game_over 廣播的 hands），重新整理後結算畫面還看得到。
    // 一定要有贏家記號：正在發下一局時房間還是 finished，但手牌已經是新的，不能回（lib/big2/dealStore.ts loadSeatedPlayers）
    const finishedHands = finishedHandsOf(room.status, allPlayers); // 和觀戰畫面同一支（lib/big2/spectateView.ts）

    return Response.json({
      roomId: room.id,
      roomCode: room.code,
      sv: room.row_version == null ? undefined : Number(room.row_version), // 房間版本（和出牌、過、開局、結束事件的 sv 比新舊；廣播改寫第 2 批卡 K2）
      status: room.status,
      hostId: room.host_id,
      currentTurn: room.current_turn,
      lastPlay: room.last_play,
      passCount: room.pass_count,
      roundStarter: room.round_starter,
      scores: room.scores,
      baseScore: big2RoomBaseScore(room), // 底分（剩一張牌扣幾分），每個階段都有，整場不變
      totalHands: room.total_hands ?? null, // 這場共幾局；null＝舊版開的房，沒有局數
      handNo: room.total_hands == null ? null : Number(room.hand_no), // 目前第幾局（還沒開局＝0）
      readyPlayers: room.ready_players,
      startConfirm: room.status === "ready_check" ? confirmView(room.start_confirm, Date.now()) : null, // 開局確認：誰已同意、截止時間
      lastStartConfirm: room.status === "waiting" ? (room.last_start_confirm ?? null) : null,         // 上一次為什麼沒開成、誰沒按
      players,
      spectatorCounts: room.status === "playing" || room.status === "finished" ? await spectatorCounts(roomId, allPlayers.map((p) => p.player_id)) : undefined, // 每位玩家被幾人觀戰（名牌眼睛；開局後才有）
      viewers: seatOk ? await roomViewers("big2", roomId) : undefined, // 觀戰區（決策 288，每個階段都有；格式同觀戰查房）。沒帳號又沒帶入座憑證的不給（觀戰者名字、頭像只給座位本人）
      myHand: seatOk ? (me.hand as Card[]) : [],
      mySeat: me.seat,
      finishedHands, // 只有這局結束時才有
      leaveVote: leaveVoteView(room, allPlayers), // 進行中的解散投票（格式同撿紅點），沒有＝null
      final: over ? big2Final(allPlayers.map((p) => ({ seat: p.seat, playerName: p.name })), { totalHands: room.total_hands, baseScore: big2RoomBaseScore(room), history: roomHistory(room) }) : undefined, // 整場打完才有
    });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
