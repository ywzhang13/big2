import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { broadcast } from "@/lib/broadcast";
import { detectCombo } from "@/lib/big2/combo";
import { beats } from "@/lib/big2/compare";
import type { Card } from "@/lib/big2/constants";
import type { Combo } from "@/lib/big2/combo";
import { finishBig2Match } from "@/lib/big2/finish";
import { big2Final, big2HandResult, type Big2HandResult } from "@/lib/big2/match";
import { seatDenied } from "@/lib/big2/seatAuth";
import { endedResponse } from "@/lib/records/close";
import { big2RoomBaseScore } from "@/lib/big2/scoring";

interface RoomRow {
  id: string;
  code: string;
  status: string;
  current_turn: number;
  last_play: {
    seat: number;
    cards: Card[];
    combo: Combo;
    playerName: string;
  } | null;
  pass_count: number;
  round_starter: number;
  total_hands: number | null; // null＝舊版開的房，沒有局數
  hand_no: number;
  history: Big2HandResult[];
  base_score: number;
}

interface PlayerRow {
  id: string;
  player_id: string;
  name: string;
  seat: number;
  hand: Card[];
  card_count: number;
  is_finished: boolean;
  finish_order: number | null;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { roomId, playerId, cards, seatKey } = body as {
      roomId?: string;
      playerId?: string;
      cards?: string[];
      seatKey?: unknown;
    };

    if (!roomId || !playerId || !cards || !Array.isArray(cards)) {
      return Response.json({ error: "缺少必要欄位" }, { status: 400 });
    }

    if (cards.length === 0) {
      return Response.json({ error: "必須選擇至少一張牌" }, { status: 400 });
    }

    // 座位本人才能出牌（2026-11-27）：先驗再讀牌桌，冒名的人拿不到「沒有這張牌」這種回應來試探別人的手牌
    const denied = await seatDenied(request, roomId, playerId, seatKey, "請重新整理後再出牌");
    if (denied) return (await endedResponse("big2", { roomId })) ?? denied; // 整場打完或已經解散

    const supabase = getSupabaseAdmin();

    // Get room
    const { data: room, error: roomError } = await supabase
      .from("big2_rooms")
      .select("*") // 不列欄位：base_score 還沒加時也能出牌
      .eq("id", roomId)
      .single();

    if (roomError || !room) {
      return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "找不到房間" }, { status: 404 }); // 驗完座位後房間剛好解散
    }

    const typedRoom = room as RoomRow;

    if (typedRoom.status !== "playing") {
      return Response.json({ error: "遊戲尚未開始" }, { status: 400 });
    }

    // Get player
    const { data: player, error: playerError } = await supabase
      .from("big2_players")
      .select("id, player_id, name, seat, hand, card_count, is_finished, finish_order")
      .eq("room_id", roomId)
      .eq("player_id", playerId)
      .single();

    if (playerError || !player) {
      return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "找不到玩家" }, { status: 404 }); // 驗完座位後房間剛好解散
    }

    const typedPlayer = player as PlayerRow;

    // Verify it's their turn
    if (typedPlayer.seat !== typedRoom.current_turn) {
      return Response.json({ error: "還沒輪到你" }, { status: 400 });
    }

    if (typedPlayer.is_finished) {
      return Response.json({ error: "你已經出完牌了" }, { status: 400 });
    }

    // Verify all cards are in hand
    const handSet = new Set(typedPlayer.hand);
    for (const card of cards) {
      if (!handSet.has(card)) {
        return Response.json(
          { error: `手牌中沒有 ${card}` },
          { status: 400 }
        );
      }
    }

    // Detect combo
    const combo = detectCombo(cards as Card[]);
    if (!combo) {
      return Response.json({ error: "無效的牌型" }, { status: 400 });
    }

    // Check if first turn of the game (round_starter has 3C, last_play is null, and no passes yet)
    const isFirstTurn =
      typedRoom.last_play === null && typedRoom.pass_count === 0;

    // First turn must include 3C
    // We check if this is the very first play by seeing if there's been any play at all
    // The first play of the entire game requires 3C
    if (isFirstTurn && !cards.includes("3C")) {
      // Check if any player has 3C (meaning it's the start of the game)
      const { data: allPlayers } = await supabase
        .from("big2_players")
        .select("hand, seat")
        .eq("room_id", roomId);

      const starterHas3C = allPlayers?.some(
        (p) =>
          p.seat === typedRoom.current_turn &&
          Array.isArray(p.hand) &&
          p.hand.includes("3C")
      );

      if (starterHas3C) {
        return Response.json(
          { error: "第一手必須出梅花3" },
          { status: 400 }
        );
      }
    }

    // If there's a last play, must beat it
    if (typedRoom.last_play !== null) {
      // 認不出來＝規則改掉之前出的 J-Q-K-A-2（2026-12-13 起不算順子）：照當時存的牌型比，不能變成什麼牌都壓得過
      const lastCombo = detectCombo(typedRoom.last_play.cards as Card[]) ?? typedRoom.last_play.combo;
      if (!beats(lastCombo, combo)) {
        return Response.json(
          { error: "必須出比上家更大的牌" },
          { status: 400 }
        );
      }
    }

    // Remove cards from hand
    const newHand = typedPlayer.hand.filter((c) => !cards.includes(c));
    const newCardCount = newHand.length;
    const isFinished = newCardCount === 0;

    // Determine finish order if player finished
    let finishOrder: number | null = null;
    if (isFinished) {
      // Count how many players have already finished
      const { data: finishedPlayers } = await supabase
        .from("big2_players")
        .select("id")
        .eq("room_id", roomId)
        .eq("is_finished", true);

      finishOrder = (finishedPlayers?.length ?? 0) + 1;
    }

    // Update player in DB
    const playerUpdate: Record<string, unknown> = {
      hand: newHand,
      card_count: newCardCount,
    };
    if (isFinished) {
      playerUpdate.is_finished = true;
      playerUpdate.finish_order = finishOrder;
    }

    await supabase
      .from("big2_players")
      .update(playerUpdate)
      .eq("id", typedPlayer.id);

    // Get all players to determine next turn and game over
    const { data: allPlayers } = await supabase
      .from("big2_players")
      .select("player_id, name, seat, card_count, is_finished, hand")
      .eq("room_id", roomId)
      .order("seat", { ascending: true });

    if (!allPlayers) {
      return Response.json({ error: "查詢玩家失敗" }, { status: 500 });
    }
    if (allPlayers.length === 0) return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "找不到房間" }, { status: 404 }); // 這手還沒存完，房間剛好解散了

    // Update the current player's data in allPlayers for accurate check
    const currentPlayerIdx = allPlayers.findIndex(
      (p) => p.player_id === playerId
    );
    if (currentPlayerIdx >= 0) {
      allPlayers[currentPlayerIdx].card_count = newCardCount;
      allPlayers[currentPlayerIdx].is_finished = isFinished;
    }

    // Game over when FIRST player finishes (Taiwan rules)
    const gameOver = isFinished && finishOrder === 1;

    // Calculate next turn (skip finished players)
    let nextTurn = typedPlayer.seat;
    if (!gameOver) {
      for (let i = 1; i <= 4; i++) {
        const candidateSeat = (typedPlayer.seat + i) % 4;
        const candidate = allPlayers.find((p) => p.seat === candidateSeat);
        if (candidate && !candidate.is_finished) {
          nextTurn = candidateSeat;
          break;
        }
      }
    }

    // Update room state
    const lastPlay = {
      seat: typedPlayer.seat,
      cards: combo.cards,
      combo: {
        type: combo.type,
        rank: combo.rank,
        suit: combo.suit,
        cards: combo.cards,
      },
      playerName: typedPlayer.name,
    };

    const roomUpdate: Record<string, unknown> = {
      current_turn: nextTurn,
      last_play: lastPlay,
      pass_count: 0,
      round_starter: typedPlayer.seat,
    };

    // 有局數的房：這一局的結果和「打完」同一次寫入（總分、總結算、中途解散都從 history 算）
    let history = typedRoom.history;
    if (gameOver) {
      roomUpdate.status = "finished";
      if (typedRoom.total_hands !== null) {
        history = [...history, big2HandResult(typedRoom.hand_no, allPlayers.map((p) => ({ player_id: p.player_id, seat: p.seat, hand: p.player_id === playerId ? newHand : (p.hand as Card[]) })), big2RoomBaseScore(typedRoom))];
        roomUpdate.history = history;
      }
    }
    const matchOver = gameOver && typedRoom.total_hands !== null && typedRoom.hand_no >= typedRoom.total_hands;
    const final = matchOver ? big2Final(allPlayers.map((p) => ({ seat: p.seat, playerName: p.name })), { totalHands: typedRoom.total_hands!, baseScore: big2RoomBaseScore(typedRoom), history }) : undefined;

    // sv＝這次存檔後的 row_version（trigger 每次更新 +1；從同一次寫入讀回來，不另外查，免得拿到別人更新後的號碼）
    const { data: saved, error: saveError } = await supabase.from("big2_rooms").update(roomUpdate).eq("id", roomId).select("row_version").single();
    if (saveError?.code === "PGRST116") return (await endedResponse("big2", { roomId })) ?? Response.json({ error: "找不到房間" }, { status: 404 }); // 同上：一列都沒改到＝房間不在了，這手（這局）不算，不廣播
    const sv = saved?.row_version == null ? undefined : Number(saved.row_version);

    // Find winner name
    let winnerName: string | undefined;
    if (isFinished && finishOrder === 1) {
      winnerName = typedPlayer.name;
    }

    // Broadcast play
    const broadcastPayload: Record<string, unknown> = {
      seat: typedPlayer.seat,
      cards: combo.cards,
      combo: {
        type: combo.type,
        rank: combo.rank,
        suit: combo.suit,
        cards: combo.cards,
      },
      playerName: typedPlayer.name,
      cardCount: newCardCount,
      isFinished,
      finishOrder,
      nextTurn,
      gameOver,
      winner: winnerName,
    };

    await broadcast(typedRoom.code, "play_cards", broadcastPayload, sv);

    // If game over, broadcast each player's remaining hand
    if (gameOver) {
      const hands: Record<string, Card[]> = {};
      for (const p of allPlayers) {
        hands[p.player_id] = p.player_id === playerId ? newHand : (p.hand as Card[]);
      }

      await broadcast(typedRoom.code, "game_over", {
        winner: winnerName ?? typedPlayer.name,
        hands,
        lastPlay: {
          cards: combo.cards,
          comboType: combo.type,
          playerName: typedPlayer.name,
        },
        final, // 整場打完才有：總結算
      }, sv); // 和 play_cards 同一次存檔、同一個 sv
    }

    if (matchOver) await finishBig2Match(roomId); // 寫對局紀錄、關房；失敗的話之後讀狀態會再試

    return Response.json({ success: true, gameOver: gameOver ?? false, final });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
