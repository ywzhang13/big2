// 十三支即時排列（觀戰理牌看牌，2026-12-06 老闆定案）：POST { roomId, playerId, handNo, rows: { front, middle, back } }（各是牌 id 陣列，可以還沒排滿）。
// 同意者的手機排列一變就送（玩家端：有人在看才送、300ms 合併）。伺服器只檢查、轉送，不存檔、不推進牌局：
//   要登入、本人座位、理牌中、這一局、還沒送出；牌都是自己這局的、不重複、頭 ≤3／中 ≤5／尾 ≤5；內容 ≤2KB；每位每秒 5 次。
//   任一項不過回 4xx，而且不送任何廣播。通過就送 th_draft 給「已同意看這位玩家」的觀戰者各自的觀戰頻道，回 { sent: 人數 }
import { loadRoom } from "@/lib/thirteen/db";
import { clock } from "@/lib/thirteen/flow";
import { fail, goneResponse, json, seatOwnerError, sendDraft } from "@/lib/thirteen/server";
import { approvedSpectatorsOf, takeDraft, validDraft } from "@/lib/thirteen/spectate";

const MAX_BYTES = 2048;

export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BYTES) return fail(413, "too_large");
    let body: { roomId?: unknown; playerId?: unknown; handNo?: unknown; rows?: unknown } | null = null;
    try { body = JSON.parse(raw); } catch { /* 下面回 400 */ }
    if (!body || typeof body.roomId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.roomId)) return fail(400, "bad_request");
    const room = await loadRoom(body.roomId);
    if (!room) return goneResponse(body.roomId);
    const s = room.game_state;
    if (!s || s.players?.length !== 4) return fail(409, "not_arranging");
    const e = await seatOwnerError(request, s, body.playerId);
    if (e) return e;
    const playerId = body.playerId as string;
    const now = clock.now();
    const wait = takeDraft(room.id, playerId, now);
    if (wait > 0) return fail(429, "rate_limited", undefined, { retryAfterMs: wait });
    const p = s.players.find((x) => x.id === playerId)!;
    if (s.phase !== "arranging") return fail(409, "not_arranging");
    if (body.handNo !== s.handNo) return fail(409, "stale_hand");
    if (p.arrangement) return fail(409, "already_submitted");
    const v = validDraft(p.hand, body.rows);
    if (!v.ok) return fail(400, v.error);
    const spectators = await approvedSpectatorsOf(room.id, playerId);
    await sendDraft(room, spectators, { playerId, handNo: s.handNo, at: now, rows: v.rows });
    return json({ sent: spectators.length });
  } catch (err) {
    console.error("[th-draft]", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
