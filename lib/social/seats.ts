// 大老二、十三支、撿紅點共用：座位專屬頻道怎麼命名、聊天和互動怎麼送到同桌、最後一局關房後的寬限（只在伺服器）。
import { createHmac } from "node:crypto";
import { SPECTATORS, spectatorChannelName } from "@/lib/account/access";
import { mjBroadcastBatch } from "@/lib/realtime/roomBroadcast";
import type { Member } from "@/lib/social/effects/members";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export interface SocialRoom { id: string; code: string; members: Member[] }

/**
 * 座位專屬頻道：用伺服器金鑰算出名稱，綁「這一場」（房間 uuid，房號會被重用、uuid 不會）和「座位主人帳號」。
 * 舊場的人收不到新場的內容；同一個帳號重連算出來的還是同一個。prefix＝這款的頻道開頭（th、pr、big2）
 */
export function seatChannel(prefix: string, roomId: string, code: string, playerId: string, userId: string | null): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY 未設定，無法建立座位專屬頻道");
  const h = createHmac("sha256", key).update(`${prefix}-private:${roomId}:${userId ?? ""}:${playerId}`).digest("base64url").slice(0, 32);
  return `${prefix}-${code}-p-${h}`;
}

/** 聊天、互動廣播：同桌四人各自的座位頻道＋已同意觀戰者各自的觀戰頻道；公開頻道收不到。送失敗只記錄（聊天已存、冷卻已記） */
export async function sendToSeats(prefix: string, room: SocialRoom, event: "mj_chat" | "mj_effect", data: Record<string, unknown>, spectators: string[] = []): Promise<void> {
  try {
    await mjBroadcastBatch(room.code, [
      ...room.members.map((m) => ({ event, payload: { playerId: m.playerId, ...data }, channel: seatChannel(prefix, room.id, room.code, m.playerId, m.userId) })),
      ...spectators.map((u) => ({ event, payload: { playerId: SPECTATORS, ...data }, channel: spectatorChannelName(room.code, room.id, u) })),
    ]);
  } catch (err) {
    console.error(`[${prefix}-social] ${event} 廣播失敗：`, err instanceof Error ? err.message : err);
  }
}

/** 整場打完、房間已關：這場的房號、設定、同桌四人（含帳號，只在伺服器用），從對局紀錄拿；解散或沒有紀錄回 null。name＝錯誤訊息用的中文名 */
export async function findCompletedRoom(game: "big2" | "thirteen" | "pickred", name: string, roomId: string): Promise<{ code: string; settings: Record<string, unknown> | null; members: Member[] } | null> {
  const db = getSupabaseAdmin();
  const { data: m, error } = await db.from("match_records").select("id, room_code, settings")
    .eq("game", game).eq("room_id", roomId).eq("end_reason", "completed").maybeSingle();
  if (error) throw new Error(`讀取${name}紀錄失敗：${error.message}`);
  if (!m) return null;
  const { data: ps, error: e2 } = await db.from("match_record_players").select("seat, player_name, player_id, user_id")
    .eq("match_id", m.id).order("seat", { ascending: true });
  if (e2) throw new Error(`讀取${name}紀錄失敗：${e2.message}`);
  return { code: m.room_code, settings: m.settings as Record<string, unknown> | null,
    members: (ps ?? []).map((p) => ({ playerId: p.player_id, name: p.player_name, seat: p.seat, userId: p.user_id })) };
}

/** 最後一局打完、關房後再開放 3 秒聊天和互動（快播完時按的，扣掉網路延遲還送得到） */
export const LAST_HAND_GRACE_MS = 3000;
export const lastHandOpen = (closedAt: unknown, now: number): boolean => typeof closedAt === "number" && now <= closedAt + LAST_HAND_GRACE_MS;
