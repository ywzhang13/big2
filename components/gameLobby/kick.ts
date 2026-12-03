// 房主踢人（老闆 2026-12-02；後端老柯〈房主踢人-API說明-給老馬〉）：三款共用的錯誤對照和推播判斷。
//   API：大老二 POST /api/game/kick、麻將 /api/mahjong/kick、十三支 /api/thirteen/kick；推播沿用各款的「有人離開」，多帶 kicked: true

/** 踢人的結果：ok＝對方已經不在房裡（含「對方剛好自己走了」）；不 ok 帶要顯示的一句話 */
export type KickResult = { ok: boolean; message?: string };

/** 回應 → 結果。伺服器大多帶中文 message，直接顯示；沒帶的照老柯文件的建議文字 */
export function kickOutcome(status: number, body: { error?: string; message?: string } | null): KickResult {
  if (status === 200) return { ok: true };
  const e = body?.error;
  if (e === "target_not_in_room") return { ok: true }; // 對方已經離開或剛被踢：不用提示，重抓狀態就好
  if (body?.message) return { ok: false, message: body.message };
  if (e === "not_host") return { ok: false, message: "只有房主可以請人離開" };
  if (e === "start_confirming") return { ok: false, message: "開局確認中，不能請人離開" };
  if (e === "game_in_progress") return { ok: false, message: "已經開局，不能請人離開" };
  if (e === "not_your_seat") return { ok: false, message: "請重新整理後再操作" };
  if (status === 400) return { ok: false, message: "操作失敗，請重新整理" };
  return { ok: false, message: "操作失敗，請再試一次" };
}

/** 回應文字 → JSON（不是 JSON 就 null） */
export function parseBody(text: string): { error?: string; message?: string } | null {
  try { return JSON.parse(text) as { error?: string; message?: string }; } catch { return null; }
}

/** 收到「有人離開」推播：是不是被房主踢的、是不是我。name 要在處理事件前從自己的座位清單取（payload 只有 id） */
export type KickEvent = { seq: number; self: boolean; name: string };
export function kickEventOf(payload: unknown, myId: string, nameOf: (playerId: string) => string | undefined, seq: number): KickEvent | null {
  const p = payload as { playerId?: unknown; kicked?: unknown } | null;
  if (!p || p.kicked !== true || typeof p.playerId !== "string") return null;
  return { seq, self: p.playerId === myId, name: nameOf(p.playerId) ?? "有一位玩家" };
}
