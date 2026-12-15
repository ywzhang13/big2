// 撿紅點的開局確認：流程用三款共用的 lib/lobby/confirmFlow.ts（共用合併 C3），規則見 lib/lobby/startConfirm.ts
//（房主按開始、10 秒倒數、四家都同意才開局；倒數完還沒到齊就繼續等，任何一家可以取消對戰；座位變了就作廢）。
// 廣播：pr_start_confirm（發起）、pr_start_ready（有人同意）、pr_start_cancelled（取消、座位變了、有人被暫停）、pr_match_start＋pr_hand_start（開局）。
// 這裡只留撿紅點自己的開局：四家都同意 → 排座位、建整場（首局莊家隨機）、洗好第一局的牌等莊家切。
// **這時還不扣房卡**：要等切牌、重洗確認都過、正式開打（引擎 start 事件，lib/pickred/server.ts saveAndAnnounce）才扣。
import { confirmFlow } from "@/lib/lobby/confirmFlow";
import { loadPlayers, saveGameStateIfUnchanged, type PickredGameState, type PrPlayer, type PrRoom } from "./db";
import { createMatch, startHand } from "./match";
import type { Seat } from "./score";
import { handStartEvent, json, send } from "./server";

export { confirmView } from "@/lib/lobby/confirmFlow";

type Room = PrRoom & { game_state: PickredGameState };
/** 伺服器時間（測試可以換掉） */
export const clock = { now: () => Date.now() };

export const { settleStartConfirm, beginConfirm, agree, cancelByPlayer } = confirmFlow<PickredGameState, Room, PrPlayer>({
  prefix: "pr",
  now: () => clock.now(),
  loadPlayers,
  saveWaiting: (roomId, base, s) => saveGameStateIfUnchanged(roomId, base, s, "waiting"),
  send,
  start: async (room, s, seats, pics, { base, now }) => {
    s.players = seats.map((p, i) => ({ id: p.player_id, name: p.name, seat: p.seat as Seat, userId: p.user_id, avatarUrl: pics[i] ?? null }));
    s.startedAt = new Date(now).toISOString();
    s.lastActionAt = now; // 開場：莊家從這時起輪到切牌（解散投票判斷卡住用）
    s.match = createMatch(s.settings);
    s.hand = startHand(s.match);
    s.nextReady = [];
    const sv = await saveGameStateIfUnchanged(room.id, base, s, "playing");
    await send(room, [
      { event: "pr_match_start", payload: { players: s.players.map((p) => ({ seat: p.seat, name: p.name, playerId: p.id })), totalHands: s.match.totalHands, firstDealer: s.match.firstDealer } },
      handStartEvent(s.hand),
    ], sv);
    return json({ ok: true, started: true, handNo: s.hand.handNo, dealer: s.hand.dealer, sv });
  },
});
