// 觀戰：重新整理、重新進頁接回正在看的那一桌（阿妍〈十三支觀戰三個問題〉①-2；B5 抽成共用，每款遊戲用自己的 key）。
//   十三支：最後一局一亮牌伺服器就刪房，用房號查房只會 404；觀戰畫面 API 用 roomId 查得到紀錄（410＋紀錄），所以開始看時把目標存在這個分頁。
//   房號會被別場重用：查得到房間但 roomId 不一樣＝新的一場，存的作廢；查不到房間時只接回最近還在看的（RESUME_MS），太舊的不接，免得拿到很久以前那一場的總結算
import type { SpectateLookupError, SpectateRoom } from "@/lib/mahjong/spectateClient";

/** 正在看哪一桌的哪一位 */
export interface WatchTarget { roomId: string; code: string; playerId: string; seat: number; name: string }
/** 最後一次還在看之後多久內，房間查不到也接回（讀紀錄看總結算） */
export const RESUME_MS = 10 * 60_000;

export type SavedWatch = WatchTarget & { at: number };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function saveWatch(s: Store, key: string, t: WatchTarget, now: number): void {
  try { s.setItem(key, JSON.stringify({ roomId: t.roomId, code: t.code, playerId: t.playerId, seat: t.seat, name: t.name, at: now })); } catch { /* 無痕、滿了：不接回而已 */ }
}
export function clearWatch(s: Store, key: string): void {
  try { s.removeItem(key); } catch { /* 同上 */ }
}
export function loadWatch(s: Store, key: string): SavedWatch | null {
  try {
    const v = JSON.parse(s.getItem(key) ?? "null") as Partial<SavedWatch> | null;
    if (!v || typeof v.roomId !== "string" || typeof v.code !== "string" || typeof v.playerId !== "string" || typeof v.seat !== "number" || typeof v.name !== "string" || typeof v.at !== "number") return null;
    return { roomId: v.roomId, code: v.code, playerId: v.playerId, seat: v.seat, name: v.name, at: v.at };
  } catch { return null; }
}

/** 查房結果出來後：resume＝直接回到那一桌（同意與否由觀戰畫面 API 再檢查）；picker＝照一般流程（drop＝存的作廢） */
export function resumeDecision(saved: SavedWatch | null, code: string, r: { ok: true; data: SpectateRoom } | { ok: false; error: SpectateLookupError }, now: number):
  { kind: "resume"; target: WatchTarget } | { kind: "picker"; drop: boolean } {
  if (!saved || saved.code !== code) return { kind: "picker", drop: false };
  const target: WatchTarget = { roomId: saved.roomId, code: saved.code, playerId: saved.playerId, seat: saved.seat, name: saved.name };
  if (r.ok) return r.data.roomId === saved.roomId ? { kind: "resume", target } : { kind: "picker", drop: true }; // 房號被別場重用
  if (r.error === "network") return { kind: "picker", drop: false };
  // 房間不在了（最後一局亮牌就刪房）：最近還在看才接回，讀紀錄
  return (r.error === "not_found" || r.error === "ended") && now - saved.at < RESUME_MS ? { kind: "resume", target } : { kind: "picker", drop: true };
}
