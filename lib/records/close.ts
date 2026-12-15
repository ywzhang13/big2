// 一場結束（打完、解散、閒置）→ 在同一個資料庫交易裡寫對局紀錄＋刪房（close_room_with_record）。
// 寫紀錄失敗：房間和紀錄都維持原狀、不丟錯誤給呼叫端（遊戲不會卡住），之後建房時的清理會再試一次。
import * as store from "@/lib/records/store";
import { deleteRoomEffects } from "@/lib/mahjong/effects/store";
import { deleteRoomChat, sweepVoices } from "@/lib/mahjong/chat/store";
import { deleteRoomSocial } from "@/lib/social/roomChat";
import { deleteOldSpectate, deleteRoomSpectate } from "@/lib/mahjong/spectate/store";
import type { CloseExpect } from "@/lib/records/store";
import { mjBroadcastBatch } from "@/lib/mahjong/broadcast";
import { broadcast as big2Broadcast } from "@/lib/broadcast";
import type { MahjongGameState } from "@/lib/mahjong/gameState";
import { buildBig2Record, buildMahjongRecord, type Big2PlayerRow, type Big2RoomRow } from "./build";
import { big2FinalOfRecord, isBig2MatchOver } from "../big2/match";
import { IDLE_ACTIVE_MS, IDLE_WAITING_MS, type EndReason, type GameKind, type MatchRecordInput } from "./types";

/** 房間關閉時送給前端的內容（mj_room_closed／room_closed 共用；不含玩家 id） */
function closedPayload(endReason: EndReason, rec: MatchRecordInput | null) {
  return {
    endReason,
    recorded: !!rec,
    players: (rec?.players ?? []).map((p) => ({ seat: p.seat, playerName: p.playerName, totalScore: p.totalScore })),
    ...(rec?.game === "big2" ? { final: big2FinalOfRecord(rec.settings, rec.players) } : {}), // 有局數的大老二房：總結算
  };
}

/** 麻將房關了之後清這房的其他資料（特效冷卻、聊天語音、觀戰）。每一項失敗只記 log，不影響關房 */
async function deleteMahjongRoomData(roomId: string): Promise<void> {
  // 房間關了：刪掉這房的特效冷卻紀錄（失敗只記 log，不影響關房；漏刪的列一天後由 mj_effect_take 清掉）
  try {
    await deleteRoomEffects(roomId);
  } catch (err) {
    console.error(`[mj-effect] 刪除房 ${roomId} 的特效冷卻紀錄失敗：`, err instanceof Error ? err.message : err);
  }
  // 語音檔和聊天冷卻紀錄也刪（失敗只記 log；漏刪的由 sweepVoices 定期清掉）
  try {
    await deleteRoomChat(roomId);
  } catch (err) {
    console.error(`[mj-chat] 刪除房 ${roomId} 的語音失敗：`, err instanceof Error ? err.message : err);
  }
  // 觀戰的申請和同意也刪（房間已經不在，觀戰 API 本來就拿不到資料；這裡只是清列。漏刪的由 mj_spectate_request 清掉一天前的）
  try {
    await deleteRoomSpectate(roomId);
  } catch (err) {
    console.error(`[mj-spectate] 刪除房 ${roomId} 的觀戰資料失敗：`, err instanceof Error ? err.message : err);
  }
  // 順手清別房關閉後留下、超過 7 天的觀戰資料（還在的房間不動）；失敗只記 log
  try {
    await deleteOldSpectate();
  } catch (err) {
    console.error("[mj-spectate] 清除 7 天前的觀戰資料失敗：", err instanceof Error ? err.message : err);
  }
}

/**
 * 寫紀錄（rec 為 null 表示這場不用記）＋刪房，一次完成。
 * 回傳 true＝這次真的關掉了；false＝沒關（房間有新動作、已經被別人關掉、或資料庫錯誤）。
 */
async function closeAtomically(game: GameKind, roomId: string, rec: MatchRecordInput | null, expect: CloseExpect): Promise<boolean> {
  try {
    const result = await store.closeRoom(game, roomId, rec, expect);
    if (result !== "closed") console.info(`[records] ${game} 房 ${roomId} 沒有關閉：${result}`);
    if (result === "closed" && game === "mahjong") {
      await deleteMahjongRoomData(roomId);
    }
    return result === "closed";
  } catch (err) {
    console.error(`[records] 關閉 ${game} 房 ${roomId} 失敗，房間和紀錄都沒變：`, err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * 麻將：結束這場（打完或解散）。一局都沒打完、或是上線前就開局的房間 → 不記，直接刪。
 * expect 預設用牌局狀態的版本號：剛存檔完的版本；如果之後又有人動過這間房，就不關。
 * 關房成功後廣播 mj_room_closed（最終結算畫面照常顯示，前端可以提示「這場已結束」）。
 */
export async function closeMahjongRoom(
  roomId: string,
  roomCode: string,
  s: MahjongGameState,
  endReason: EndReason,
  expect: CloseExpect = { stateVersion: s.stateVersion }
): Promise<boolean> {
  const rec = buildMahjongRecord(roomId, roomCode, s, endReason);
  const closed = await closeAtomically("mahjong", roomId, rec, expect);
  if (closed) {
    try {
      await mjBroadcastBatch(roomCode, [{ event: "mj_room_closed", payload: closedPayload(endReason, rec) }]);
    } catch {
      // 廣播失敗不影響：房間已關，重新整理會拿到「這場已結束」
    }
  }
  return closed;
}

/** 麻將等人階段最後一個人離開：房間已經由 mj_lobby_remove 在同一個交易刪掉（一局都沒打，不寫紀錄），這裡只清其他資料、通知前端 */
export async function mahjongLobbyEmptied(roomId: string, roomCode: string): Promise<void> {
  await deleteMahjongRoomData(roomId);
  await mjBroadcastBatch(roomCode, [{ event: "mj_room_closed", payload: closedPayload("dissolved", null) }]);
}

/**
 * 大老二房關了之後清聊天紀錄和冷卻、觀戰申請和同意；失敗只記 log，不影響關房。
 * keepEffects：整場剛打完、還在最後一局寬限內 → 特效冷卻和觀戰列先留著（寬限內的聊天、互動還要送給已同意的觀戰者，同撿紅點、十三支），
 * 留下的觀戰列超過 7 天後由之後任何一次關房的 deleteOldSpectate 清掉；解散、閒置清除、最後一人離開全部馬上刪
 */
export async function clearBig2Social(roomId: string, keepEffects = false): Promise<void> {
  try {
    await deleteRoomSocial("big2", roomId, keepEffects);
  } catch (err) {
    console.error(`[big2-chat] 刪除房 ${roomId} 的聊天失敗：`, err instanceof Error ? err.message : err);
  }
  for (const [what, fn] of [...(keepEffects ? [] : [["觀戰", deleteRoomSpectate] as const]), ["舊觀戰", deleteOldSpectate] as const]) {
    try { await fn(roomId); } catch (err) { console.error(`[big2-spectate] 房 ${roomId} 刪除${what}資料失敗：`, err instanceof Error ? err.message : err); }
  }
}

/** 麻將：這局結算後如果整場打完了，就記成 completed 並關房 */
export async function closeMahjongIfOver(roomId: string, roomCode: string, s: MahjongGameState): Promise<void> {
  if (s.status === "finished" && s.gameOver) {
    await closeMahjongRoom(roomId, roomCode, s, "completed");
  }
}

/**
 * 大老二：結束這場（整場打完：lib/big2/finish.ts；閒置清除：下面的 sweepIdleRooms）。expect 用選中時的 row_version。
 * closedAt 有給＝整場剛打完，記進紀錄 settings.closedAt，最後一局的聊天、互動寬限從這裡算（同撿紅點 finishMatch）
 */
export async function closeBig2Room(
  room: Big2RoomRow,
  players: Big2PlayerRow[],
  endReason: EndReason,
  expect: CloseExpect,
  closedAt?: number
): Promise<boolean> {
  const rec = buildBig2Record(room, players, endReason);
  if (rec && closedAt !== undefined) rec.settings = { ...rec.settings, closedAt };
  const closed = await closeAtomically("big2", room.id, rec, expect);
  if (closed) {
    await clearBig2Social(room.id, !!rec && closedAt !== undefined);
    try {
      await big2Broadcast(room.code, "room_closed", closedPayload(endReason, rec));
    } catch {
      // 同上
    }
  }
  return closed;
}

/**
 * 關掉一間從資料庫選出來的麻將房（閒置清理、上線時關舊房共用）：
 * 整場已打完（之前關房失敗）記 completed，其餘打過至少一局的記 dissolved，一局都沒打完的直接刪。
 * 刪除當下再確認 row_version 和選中時一樣（中間有人動過就不刪也不記）。
 */
export async function closeMahjongRow(r: {
  id: string;
  code: string;
  row_version: number;
  game_state: MahjongGameState | null;
}): Promise<boolean> {
  const s = r.game_state;
  const expect = { rowVersion: r.row_version };
  const reason: EndReason = s?.status === "finished" && s.gameOver ? "completed" : "dissolved";
  return s?.players
    ? closeMahjongRoom(r.id, r.code, s, reason, expect)
    : closeAtomically("mahjong", r.id, null, expect); // 還在大廳、沒有牌局
}

/**
 * 建房時順便清：等待中閒置超過 2 小時、進行中閒置超過 12 小時的房間。
 * 打過至少一局的先記成 dissolved 再刪；一局都沒打完的直接刪。
 * 刪除當下會再確認 row_version 和選中時一樣（中間有人動過就不刪也不記）。每次最多處理 limit 間。
 */
export async function sweepIdleRooms(nowMs = Date.now(), limit = 10): Promise<{ mahjong: number; big2: number }> {
  const waitingBefore = new Date(nowMs - IDLE_WAITING_MS).toISOString();
  const activeBefore = new Date(nowMs - IDLE_ACTIVE_MS).toISOString();
  const done = { mahjong: 0, big2: 0 };
  try {
    for (const r of await store.listIdleMahjongRooms(waitingBefore, activeBefore, limit)) {
      if (await closeMahjongRow(r)) done.mahjong++;
    }
  } catch (err) {
    console.error("[records] 清理麻將閒置房失敗：", err instanceof Error ? err.message : err);
  }
  try {
    for (const { room, players } of await store.listIdleBig2Rooms(waitingBefore, activeBefore, limit)) {
      if (await closeBig2Room(room, players, isBig2MatchOver(room) ? "completed" : "dissolved", { rowVersion: room.row_version })) done.big2++;
    }
  } catch (err) {
    console.error("[records] 清理大老二閒置房失敗：", err instanceof Error ? err.message : err);
  }
  // 順便清語音檔：房間已經不在（關房時漏刪）的整包刪、房間還在的刪超過 24 小時的
  try {
    await sweepVoices(nowMs);
  } catch (err) {
    console.error("[mj-chat] 清理語音檔失敗：", err instanceof Error ? err.message : err);
  }
  return done;
}

/** 房間已刪除時（重新整理、晚到的請求）：查這場的紀錄，給前端顯示「這場已結束」 */
export async function endedResponse(
  game: GameKind,
  by: { roomId: string } | { code: string }
): Promise<Response | null> {
  try {
    const record =
      "roomId" in by
        ? await store.findRecordByRoomId(game, by.roomId)
        : await store.findRecentRecordByCode(game, by.code, new Date(Date.now() - IDLE_ACTIVE_MS).toISOString());
    if (!record) return null;
    return Response.json({ error: "這場已結束", ended: true, record }, { status: 410 });
  } catch {
    return null; // 查不到紀錄就照原本的 404
  }
}
