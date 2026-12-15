// 十三支開始：POST { roomId, playerId }（房主本人）。2026-11-20 起（老闆定案）不再直接發牌，而是「發起開局確認」：
//   房主自己算同意，倒數 10 秒；另外三家要按 /api/thirteen/start-confirm 同意，四家都同意才發牌開局（開局後才扣房卡）。
//   倒數到了還有人沒按 → 不開局、回到等人，房主要再按一次開始（重新倒數 10 秒）。已經有一個還在倒數的確認就回那一個，不重新計時。
//   成功 → { ok, confirm: { startedBy, readyIds, seatIds, deadline, serverNow } }
//   錯誤照舊：不是本人 403 not_your_seat、不是房主 403 not_host、已開打 400 started、不滿 4 人 400 not_full、
//   有人被暫停 403 player_suspended（發起時擋一次；四家都同意、真的發牌前會再擋一次）、暫停開新局 503 paused
import { thirteenLobby } from "@/lib/lobby/thirteen";

export const POST = thirteenLobby.start;
