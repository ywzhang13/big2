// 十三支的開局確認（老柯 2026-11-20；共用合併 C3 起流程用三款共用的 lib/lobby/confirmFlow.ts，規則見 lib/lobby/startConfirm.ts。
// 2026-11-26 v3：倒數中不能取消；倒數完還沒到齊就繼續等，四家任一人可以取消對戰）。
// 廣播：th_start_confirm（發起）、th_start_ready（有人同意）、th_start_cancelled（倒數後有人取消對戰、座位變了、有人被暫停）；開局照舊 th_hand_start。
// 這裡只留十三支自己的開局：四家都同意 → 排座位、發牌、開始理牌倒數；**開局存檔成功後就扣房卡**（saveAndAnnounce 裡面）。
import { confirmFlow } from "@/lib/lobby/confirmFlow";
import { loadPlayers, saveGameStateIfUnchanged, type ThirteenGameState, type ThPlayer, type ThRoom } from "./db";
import { clock, seatPlayers, startHand, touch } from "./flow";
import { json, saveAndAnnounce, send } from "./server";

export { confirmView, type CancelReason } from "@/lib/lobby/confirmFlow";

type Room = ThRoom & { game_state: ThirteenGameState };

export const { settleStartConfirm, beginConfirm, agree, cancelByPlayer } = confirmFlow<ThirteenGameState, Room, ThPlayer>({
  prefix: "th",
  now: () => clock.now(),
  loadPlayers,
  saveWaiting: (roomId, base, s) => saveGameStateIfUnchanged(roomId, base, s, "waiting"),
  send,
  start: async (room, s, seats, pics, { base, now, startedBy }) => {
    seatPlayers(s, seats, pics); // 大頭照開局時查一次，查不到是 null、不擋開局
    startHand(s, now);
    touch(s, startedBy, now); // 開局＝房主的牌局動作；其他人從開局時間起算
    const sv = await saveAndAnnounce(room, s, base, { autoSeats: [], revealed: false, nextStarted: true }, [], "playing"); // 扣卡在這裡面（存檔成功之後）
    return json({ ok: true, started: true, handNo: s.handNo, arrangeDeadline: s.arrangeDeadline, sv });
  },
});
