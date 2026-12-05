// 十三支觀戰畫面：GET ?roomId=…&target=<playerId>[&sync=1]（要被那位玩家同意，每次都重新檢查；收回、房間結束後下一次就拿不到）。
// 內容和不在桌上的人看到的一樣（flow.ts viewFor(s, null)，me 一律 null）：其他三家亮牌前手牌、三墩都沒有，只有「送出了沒」；亮牌後才有四家三墩。
// 另加 targetHand（觀戰理牌看牌，2026-12-06）：理牌中只給同意者自己這局的牌和送出後的三墩，等人、亮牌後 null。
// sync=1（第一次讀、換人看、切回分頁、重連時帶）：理牌中、對方還沒送出，就送 th_draft_sync { handNo }（不含牌）到同意者的座位頻道，
// 請他的手機馬上送一次目前排列（POST /api/thirteen/draft → th_draft 到觀戰頻道）。
// 同一位觀戰者、同一房每秒最多 10 次（同麻將），超過 429 rate_limited。只讀，不推進牌局（推進由玩家的讀取、tick 負責）
import { spectatorChannelName } from "@/lib/mahjong/access";
import { spectatorUser } from "@/lib/mahjong/spectate/server";
import { takeView, viewerCounts } from "@/lib/mahjong/spectate/rules";
import { loadRoomSpectate, nowMs } from "@/lib/mahjong/spectate/store";
import { loadRoom } from "@/lib/thirteen/db";
import { clock, viewFor } from "@/lib/thirteen/flow";
import { fail, goneResponse, json, publicChannel, send } from "@/lib/thirteen/server";
import { startedThirteen, targetHandOf } from "@/lib/thirteen/spectate";

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const roomId = q.get("roomId"), target = q.get("target");
    if (!roomId || !/^[0-9a-f-]{36}$/i.test(roomId) || !target) return fail(400, "bad_request");
    const user = await spectatorUser(request);
    if (user instanceof Response) return user;
    const wait = takeView(roomId, user.id, nowMs());
    if (wait > 0) return fail(429, "rate_limited", undefined, { retryAfterMs: wait });
    const room = await loadRoom(roomId);
    if (!room) return goneResponse(roomId);
    const s = startedThirteen(room);
    if (s instanceof Response) return s;
    const t = s.players.find((p) => p.id === target);
    const rows = await loadRoomSpectate(roomId);
    if (!t || !rows.some((r) => r.spectatorId === user.id && r.targetPlayerId === target && r.status === "approved")) return fail(403, "not_approved");
    if (q.get("sync") === "1" && s.phase === "arranging" && !t.arrangement) {
      await send(room, [{ event: "th_draft_sync", payload: { handNo: s.handNo }, to: { playerId: t.id, userId: t.userId } }]);
    }
    return json({ roomId: room.id, code: room.code, status: room.status, sv: s.stateVersion,
      target: { playerId: t.id, name: t.name, seat: t.seat },
      spectatorCounts: viewerCounts(rows, s.players.map((p) => p.id)),
      channels: { public: publicChannel(room.code), spectator: spectatorChannelName(room.code, room.id, user.id) },
      ...viewFor(s, null, clock.now()), targetHand: targetHandOf(s, t.id) });
  } catch (err) {
    console.error("[th-spectate] view", err instanceof Error ? err.message : err);
    return fail(500, "server_error");
  }
}
