// 撿紅點下一局：POST { roomId, playerId }（座位本人），這局結算後才能按。四家都按了才開下一局（洗牌、等新莊家切牌）；不託管、不會自動開。
//   回 { ok, started: boolean, nextReady, sv }。409 not_settled（這局還沒結算）
import { getAuthUser } from "@/lib/auth";
import { saveGameStateIfUnchanged } from "@/lib/pickred/db";
import { fail, json, retryFinish, seatOf, send, startNextHand, withRoom } from "@/lib/pickred/server";
import { clock } from "@/lib/pickred/startConfirm";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { roomId?: unknown; playerId?: unknown } | null;
  if (!(await getAuthUser(request))) return fail(401, "not_logged_in");
  return withRoom(body?.roomId, async (room) => {
    const s = room.game_state;
    if (room.status !== "playing" || !s.hand || !s.match) return fail(409, "not_playing", "還沒開局");
    const who = await seatOf(request, s, body?.playerId);
    if (who instanceof Response) return who;
    if (s.match.finished) return retryFinish(room); // 整場打完但還沒關房：先收尾（審伯 R1）
    if (s.hand.phase !== "settled") return fail(409, "not_settled", "這局還沒結算");
    const ready = s.nextReady ?? [];
    if (ready.includes(who.playerId)) return json({ ok: true, started: false, nextReady: ready, sv: s.stateVersion });
    const base = s.stateVersion;
    s.nextReady = [...ready, who.playerId];
    s.lastActionAt = clock.now(); // 按下一局是牌局動作（重複按的上面就回了，不會延長計時）
    const all = s.players.every((p) => s.nextReady!.includes(p.id));
    const events = all ? startNextHand(s) : [{ event: "pr_next_ready", payload: { readyIds: s.nextReady } }];
    const sv = await saveGameStateIfUnchanged(room.id, base, s, "playing");
    await send(room, events, sv);
    return json({ ok: true, started: all, nextReady: s.nextReady, sv });
  });
}
