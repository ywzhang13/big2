// 觀戰上限（K5，老柯 2026-12-18，決策 266／278）：每桌最多 10 位「不同的」已同意觀戰者，四款一起。
// 人數算法和 mj_spectate_respond_capped（20261218_lobby_k1.sql）一樣：這桌 status=approved 的不同 spectator_id；
// 同一人被兩家同意只算 1 位，已經在看這桌的人申請別家不受上限擋。pending、rejected、revoked 都不算。
// 同意時由資料庫函式鎖桌再數（不會超過）；申請時這裡先擋一次（409 spectate_full），省得被申請的人按了同意才知道滿了。
import type { SpectateRow } from "@/lib/spectate/rules";

export const SPECTATE_CAP = 10;

/** 這桌已同意的不同觀戰者人數 */
export function viewerTotal(rows: SpectateRow[]): number {
  return new Set(rows.filter((r) => r.status === "approved").map((r) => r.spectatorId)).size;
}

/** 觀戰區（B2，決策 283）：{ n, cap, list }，list＝這桌已同意的不同觀戰者，每人一格（先被同意的在前），只有名字和頭像、不放帳號編號。
 *  n 和 viewerTotal 同一個算法（＝list.length），和 K5 上限、K1 資料庫函式算的人數對得上 */
export function viewersOf(rows: SpectateRow[]): { n: number; cap: number; list: { name: string; avatarUrl: string | null }[] } {
  const seen = new Set<string>();
  const list: { name: string; avatarUrl: string | null }[] = [];
  for (const r of [...rows].filter((x) => x.status === "approved").sort((a, b) => a.requestedAt - b.requestedAt)) {
    if (seen.has(r.spectatorId)) continue;
    seen.add(r.spectatorId);
    list.push({ name: r.name, avatarUrl: r.avatarUrl ?? null });
  }
  return { n: list.length, cap: SPECTATE_CAP, list };
}

/** 申請時：這桌已滿，而且這個人還沒在看這桌 */
export function spectateFull(rows: SpectateRow[], spectatorId: string): boolean {
  if (rows.some((r) => r.status === "approved" && r.spectatorId === spectatorId)) return false;
  return viewerTotal(rows) >= SPECTATE_CAP;
}

export type RespondResult = "ok" | "gone" | "full";
/** 解讀 mj_spectate_respond_capped 的回傳：{"ok":true}／{"ok":false,"reason":"full"|"gone"}；看不懂的一律當 gone（不當成功） */
export function toRespondResult(data: unknown): RespondResult {
  const d = data as { ok?: unknown; reason?: unknown } | null;
  if (d?.ok === true) return "ok";
  return d?.reason === "full" ? "full" : "gone";
}
