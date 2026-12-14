// 測試用：lib/auth.ts 的記憶體版本。Authorization: Bearer <token>，token 對到 tokens 裡的使用者。
// 不專門測登入的流程測試用 asSeat()：token「as:<玩家id>」＝以那個座位本人登入（帳號 id 為「u:<玩家id>」，
// 對應 stub-db 的 opts.autoBind 幫座位綁的帳號）。
// asUser()：同樣的用法，但帳號 id 是真的 uuid（資料庫欄位、房卡帳要 uuid；大老二的測試用），uidOf(玩家id) 算得出是哪個帳號。
import { createHash } from "node:crypto";
import type { AuthUser } from "../../lib/auth";
export const tokens: Record<string, AuthUser> = {};
export async function getAuthUser(request: Request): Promise<AuthUser | null> {
  const m = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const token = m[1].trim();
  if (token.startsWith("as:")) return { id: `u:${token.slice(3)}`, displayName: null, pictureUrl: null, isGuest: false };
  if (token.startsWith("uid:")) return { id: uidOf(decodeURIComponent(token.slice(4))), displayName: null, pictureUrl: null, isGuest: false };
  return tokens[token] ?? null;
}
export const uidOf = (pid: string) => createHash("md5").update(pid).digest("hex").replace(/^(.{8})(.{3}).(.{3}).(.{3})(.{12}).*$/, "$1-$2a-4$3-8$4-$5");
/** 以 playerId（建房是 hostId）那個人登入的 headers，帳號 id＝uidOf(玩家 id) */
export function asUser(x: string | object): Record<string, string> {
  const pid = typeof x === "string" ? x : (x as { playerId?: string; hostId?: string }).playerId ?? (x as { hostId?: string }).hostId;
  return pid ? { authorization: `Bearer uid:${encodeURIComponent(pid)}` } : {};
}
/** 以 body.playerId 那個座位本人登入的 headers */
export function asSeat(body: object): Record<string, string> {
  const pid = (body as { playerId?: string }).playerId;
  return pid ? { authorization: `Bearer as:${pid}` } : {};
}
/** lib/auth.ts getPictureUrls 的記憶體版：tokens 裡同一個帳號的 pictureUrl（遊客、沒有的回 null） */
export async function getPictureUrls(userIds: (string | null | undefined)[]): Promise<(string | null)[]> {
  return userIds.map((id) => Object.values(tokens).find((u) => u.id === id && !u.isGuest)?.pictureUrl ?? null);
}
