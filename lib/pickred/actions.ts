// 撿紅點牌局中的四個動作（切牌、重洗確認、出牌、選吃哪張）共用的路由處理：驗座位本人 → 交給規則引擎 → 存檔 → 依收件人廣播 → 開打就扣卡。
// 請求：POST { roomId, playerId, ...引擎的 input }；回應：{ ok: true, sv, view }（view 是這位玩家的畫面，同 state API）。
// 引擎擋下的動作回 409 { error }（錯誤碼見 lib/pickred/API.md 第 4 節），狀態不變、不廣播。
import { getAuthUser } from "@/lib/auth";
import { answerRedeal, choose, cut, play, type ActionResult, type HandState } from "./hand";
import type { Seat } from "./score";
import { fail, json, playerView, retryFinish, saveAndAnnounce, seatOf, withRoom } from "./server";
import { clock } from "./startConfirm";

const ACTIONS: Record<string, (h: HandState, seat: Seat, input: unknown) => ActionResult> = {
  cut: (h, seat, i) => cut(h, seat, i),
  redeal: (h, seat, i) => answerRedeal(h, seat, i),
  play: (h, seat, i) => play(h, seat, i),
  choose: (h, seat, i) => choose(h, seat, i),
};
const BAD_INPUT = new Set(["bad_input"]);

export async function handAction(request: Request, kind: keyof typeof ACTIONS): Promise<Response> {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return fail(400, "bad_request");
  if (!(await getAuthUser(request))) return fail(401, "not_logged_in");
  return withRoom(body.roomId, async (room) => {
    const s = room.game_state;
    if (room.status !== "playing" || !s.hand) return fail(409, "not_playing", "還沒開局");
    const who = await seatOf(request, s, body.playerId);
    if (who instanceof Response) return who;
    if (s.match?.finished) return retryFinish(room); // 整場打完但還沒關房：先收尾（審伯 R1）
    const base = s.stateVersion;
    const r = ACTIONS[kind](s.hand, who.seat, body);
    if (!r.ok) return fail(BAD_INPUT.has(r.error) ? 400 : 409, r.error);
    s.hand = r.state;
    s.lastActionAt = clock.now(); // 有效牌局動作：解散投票判斷卡住從這裡重新起算（lib/pickred/leave.ts）
    const { sv, closed } = await saveAndAnnounce(room, s, base, r.events);
    return json({ ok: true, sv, closed, view: closed ? null : playerView(room, s, who.seat, sv) });
  });
}
