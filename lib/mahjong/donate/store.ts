// 斗內（自摸次數）的資料庫存取（只在伺服器用 service role）。
// 測試時整個檔案會被換成 tests/support/stub-donate-store.ts（照樣跑真的 SQL 函式）。
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/** 記下一局的自摸者（同一局重複呼叫不會多記），回傳新記了幾筆 */
export async function recordZimo(roomId: string, handNo: number, userIds: string[]): Promise<number> {
  const { data, error } = await getSupabaseAdmin().rpc("mj_zimo_record", { p_room_id: roomId, p_hand_no: handNo, p_user_ids: userIds });
  if (error) throw new Error(`記錄自摸失敗：${error.message}`);
  return Number(data) || 0;
}

/** 一把的結果：胡牌的座位（-1＝流局）、放槍的座位（自摸、流局 null） */
export interface HandResult { winnerSeat: number; fromSeat: number | null; selfDraw: boolean }
/** 記下一把的胡牌者和放槍者（同一把重複呼叫不會多記） */
export async function recordHandResults(roomId: string, handNo: number, rows: HandResult[]): Promise<void> {
  const { error } = await getSupabaseAdmin().from("mj_hand_results").upsert(
    rows.map((r) => ({ room_id: roomId, hand_no: handNo, winner_seat: r.winnerSeat, from_seat: r.fromSeat, self_draw: r.selfDraw })),
    { onConflict: "room_id,hand_no,winner_seat", ignoreDuplicates: true });
  if (error) throw new Error(`記錄胡牌／放槍失敗：${error.message}`);
}
