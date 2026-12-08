// 撿紅點路由共用（只在伺服器）：房間鎖＋樂觀鎖重試、頻道、廣播、座位檢查、「動作 → 存檔 → 廣播 → 開打就扣卡 → 整場結束就關房」。
// 做法照十三支 lib/thirteen/server.ts（阿妍程式地圖 ⑤）；規則全部在純引擎（hand.ts、match.ts），這裡只管存取和送出。
//   ・伺服器權威：整包狀態只存在 pr_rooms.game_state（只有 service_role 讀得到）；給玩家的資料一律經過 viewFor
//   ・引擎事件 to="all" 送公開頻道 pr-<房號>；to=座位 只送那位玩家的座位頻道（手牌、切到的牌、重洗原因都走這裡）
//   ・沒有計時器、不代打（規格 10.3）：伺服器不會自己推進牌局，只回應玩家的動作
import { createHmac } from "node:crypto";
import { getAuthUser } from "@/lib/auth";
import { withRoomLock } from "@/lib/mahjong/cache";
import { mjBroadcastBatch } from "@/lib/mahjong/broadcast";
import { chargePickredHand } from "@/lib/roomCard/charge";
import { buildPickredRecord, closePickred, findPickredRecord, loadRoom, saveGameStateIfUnchanged, StateConflictError, type PickredGameState, type PrRoom } from "./db";
import type { HandState, PrEvent } from "./hand";
import { recordHand, startHand } from "./match";
import type { Seat } from "./score";
import { viewFor } from "./view";

export const json = (body: unknown, status = 200) => Response.json(body, { status });
export const fail = (status: number, error: string, message?: string, extra: Record<string, unknown> = {}) => json({ error, ...(message ? { message } : {}), ...extra }, status);

/** 公開頻道：房裡每個人都收得到，只放不洩漏牌面的事件 */
export const publicChannel = (code: string) => `pr-${code}`;
/**
 * 座位專屬頻道：用伺服器金鑰算出名稱，綁「這一場」（房間 uuid）和「座位主人帳號」（同十三支）。
 * 手牌、切到的牌、重洗原因只送這裡；同一個帳號重連算出來的還是同一個
 */
export function privateChannel(roomId: string, code: string, playerId: string, userId: string | null): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY 未設定，無法建立座位專屬頻道");
  const h = createHmac("sha256", key).update(`pr-private:${roomId}:${userId ?? ""}:${playerId}`).digest("base64url").slice(0, 32);
  return `pr-${code}-p-${h}`;
}

export type Ev = { event: string; payload: Record<string, unknown>; to?: { playerId: string; userId: string | null } };
export async function send(room: Pick<PrRoom, "id" | "code">, events: Ev[], sv?: number): Promise<void> {
  if (events.length === 0) return;
  try {
    await mjBroadcastBatch(room.code, events.map((e) => ({ event: e.event, payload: e.payload,
      channel: e.to ? privateChannel(room.id, room.code, e.to.playerId, e.to.userId) : publicChannel(room.code) })), sv);
  } catch (err) {
    console.error("[pr-broadcast] 送出失敗（前端保底輪詢會補上）：", err instanceof Error ? err.message : err);
  }
}

/** 引擎事件 → 廣播：pr_<type>；to=座位 的送那個座位的頻道（座位沒人＝不送） */
export function engineEvents(s: PickredGameState, events: PrEvent[]): Ev[] {
  const out: Ev[] = [];
  for (const e of events) {
    const { to, type, ...payload } = e;
    if (to === "all") { out.push({ event: `pr_${type}`, payload }); continue; }
    const p = s.players.find((x) => x.seat === to);
    if (p) out.push({ event: `pr_${type}`, payload, to: { playerId: p.id, userId: p.userId } });
  }
  return out;
}

/** 登入的人是不是這個座位的主人（開局後看牌局狀態的座位）：回座位，或錯誤回應 */
export async function seatOf(request: Request, s: PickredGameState, playerId: unknown): Promise<{ seat: Seat; playerId: string } | Response> {
  const user = await getAuthUser(request);
  if (!user) return fail(401, "not_logged_in");
  const p = typeof playerId === "string" ? s.players.find((x) => x.id === playerId) : undefined;
  if (!p || !p.userId || p.userId !== user.id) return fail(403, "not_your_seat");
  return { seat: p.seat, playerId: p.id };
}

/** 房間已經關掉：有紀錄回 410（附四家總分），沒有回 404 */
export async function goneResponse(roomId: string): Promise<Response> {
  const rec = await findPickredRecord(roomId);
  return rec ? json({ error: "ended", record: rec }, 410) : fail(404, "room_not_found");
}

type LoadedRoom = PrRoom & { game_state: PickredGameState };
/** 在房間鎖裡「讀 → 處理 → 條件寫入」；有人先寫了（StateConflictError）就重讀重做，最多 5 次（同十三支） */
export async function withRoom(roomId: unknown, handler: (room: LoadedRoom) => Promise<Response>): Promise<Response> {
  if (typeof roomId !== "string" || !/^[0-9a-f-]{36}$/i.test(roomId)) return fail(400, "bad_request");
  try {
    return await withRoomLock(roomId, async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const room = await loadRoom(roomId);
        if (!room || !room.game_state) return goneResponse(roomId);
        try {
          return await handler(room as LoadedRoom);
        } catch (err) {
          if (err instanceof StateConflictError) continue;
          throw err;
        }
      }
      return fail(409, "busy", "同時有太多動作，請再試一次");
    });
  } catch (err) {
    return fail(500, "server_error", err instanceof Error ? err.message : "伺服器錯誤");
  }
}

/** 開一局（洗好牌等莊家切）時的公開事件：第幾局、誰當莊、這次的發牌批次 */
export const handStartEvent = (h: HandState): Ev => ({ event: "pr_hand_start", payload: { handNo: h.handNo, dealer: h.dealer, batchId: h.batchId } });

/**
 * 存檔並廣播一個動作的結果：
 *   ・這局剛結算 → 記進整場（recordHand），等四家按下一局
 *   ・引擎有 start 事件（正式開打）→ 存檔成功後扣房卡（每人 1 張；重洗沿用同一個局號，重送也只扣一次）
 *   ・整場打完 → 寫紀錄、關房（審伯 R1）：
 *     關房丟錯 → 回 closed=false（狀態已存成「整場打完」），下一個合法請求（state、任何牌局動作、下一局）走 retryFinish 重試收尾；
 *     版本變了（changed）→ 丟 StateConflictError，withRoom 重讀後走 retryFinish（回 410 ended 附紀錄），不宣告關房成功
 * 回傳存好的版本號；真的關好了 closed=true
 */
export async function saveAndAnnounce(room: LoadedRoom, s: PickredGameState, baseVersion: number, events: PrEvent[], extra: Ev[] = []): Promise<{ sv: number; closed: boolean }> {
  if (s.hand?.phase === "settled" && s.match && s.match.handNo === s.hand.handNo) {
    s.match = recordHand(s.match, s.hand);
    s.nextReady = [];
  }
  if (s.hand?.phase === "anomaly") console.error(`[pickred] 房 ${room.code}（${room.id}）第 ${s.hand.handNo} 局異常：${s.hand.anomaly}`);
  const sv = await saveGameStateIfUnchanged(room.id, baseVersion, s, "playing");
  await send(room, [...engineEvents(s, events), ...extra], sv);
  if (s.hand && events.some((e) => e.type === "start")) await chargePickredHand(room.id, room.code, s.hand.handNo, s.players.map((p) => p.userId));
  if (s.match?.finished) {
    let r: string;
    try {
      r = await finishMatch(room, s, sv, "completed");
    } catch (err) {
      console.error(`[pickred] 房 ${room.code}（${room.id}）整場結束但關房失敗，等下一個請求重試：`, err instanceof Error ? err.message : err);
      return { sv, closed: false };
    }
    // 存檔後版本又被改了：重讀（withRoom 重跑時看到整場已結束，會走 retryFinish 收尾，不會重做這個動作）
    if (r === "changed") throw new StateConflictError();
    return { sv, closed: true };
  }
  return { sv, closed: false };
}

/**
 * 整場已經打完、房還沒關（上次關房丟錯、版本變了、或回應前中斷）：在房間鎖裡重試收尾。
 * 關好 → 410 ended（附紀錄，跟房間已關一樣）；版本又變了 → 丟 StateConflictError 讓 withRoom 重讀再來。不扣卡、不重寫分數（紀錄有唯一鍵）
 */
export async function retryFinish(room: LoadedRoom): Promise<Response> {
  const r = await finishMatch(room, room.game_state, room.game_state.stateVersion, "completed");
  if (r === "changed") throw new StateConflictError();
  return goneResponse(room.id);
}

/** 四家都按下一局：開下一局（洗牌、等莊家切） */
export function startNextHand(s: PickredGameState): Ev[] {
  s.hand = startHand(s.match!);
  s.nextReady = [];
  return [handStartEvent(s.hand)];
}

/** 寫紀錄＋關房（整場打完；解散在第二段 B）；成功就廣播房間關了和四家總分 */
export async function finishMatch(room: Pick<PrRoom, "id" | "code">, s: PickredGameState, sv: number, endReason: "completed" | "dissolved"): Promise<string> {
  const rec = buildPickredRecord(room.code, s, endReason);
  const r = await closePickred(room.id, rec, sv);
  if (r === "closed") {
    await send(room, [{ event: "pr_room_closed", payload: { endReason, recorded: !!rec,
      players: (rec?.players ?? []).map((p) => ({ seat: p.seat, playerName: p.player_name, totalScore: p.total_score })) } }]);
  }
  return r;
}

/** 玩家畫面（開局後）：房間資訊＋整場＋這一局的 viewFor（只有自己的手牌；切到的牌只有莊家） */
export function playerView(room: Pick<PrRoom, "code" | "status">, s: PickredGameState, seat: Seat, sv: number) {
  const m = s.match;
  return {
    status: room.status, code: room.code, sv, settings: s.settings, me: seat,
    players: s.players.map((p) => ({ seat: p.seat, name: p.name, playerId: p.id, avatarUrl: p.avatarUrl ?? null })),
    match: m ? { handNo: s.hand?.handNo ?? Math.min(m.handNo, m.totalHands), totalHands: m.totalHands, dealer: s.hand?.dealer ?? m.dealer, totals: m.totals, history: m.history, finished: m.finished } : null,
    nextReady: s.nextReady ?? [],
    hand: s.hand ? viewFor(s.hand, seat) : null,
  };
}

/** 等人階段最後一個人離開、房間已由 pr_lobby_leave 刪掉之後：通知（一局都沒打，沒有紀錄）。聊天在第二段 B 接上後，這裡要一起清 */
export const emptyLobbyClosed = (room: Pick<PrRoom, "id" | "code">) =>
  send(room, [{ event: "pr_room_closed", payload: { endReason: "dissolved", recorded: false, players: [] } }]);
