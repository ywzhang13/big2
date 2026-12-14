// 大老二「是不是這個座位本人」（老柯 2026-12-14，決策 139）。每個座位只認一種：
//   ・有帳號的座位（LINE 登入後入座）：登入的帳號就是座位主人才算，同撿紅點；入座憑證不看
//   ・沒帳號的舊座位（LINE 登入上線前入座）：照舊認入座憑證 seatKey
// 沒登入 401 not_logged_in；不是本人 403 not_your_seat（路由可以換自己的訊息）。
import { createHash } from "node:crypto";
import { getAuthUser } from "@/lib/auth";
import { loadSeatOwner } from "@/lib/big2/startConfirmStore";

export const hashSeatKey = (k: string) => createHash("sha256").update(k).digest("hex");

export type SeatCheck = "ok" | "not_logged_in" | "not_your_seat";
export async function checkSeat(request: Request, roomId: string, playerId: string, seatKey: unknown): Promise<SeatCheck> {
  const seat = await loadSeatOwner(roomId, playerId);
  if (!seat) return "not_your_seat";
  if (seat.userId) {
    const user = await getAuthUser(request);
    return !user ? "not_logged_in" : user.id === seat.userId ? "ok" : "not_your_seat";
  }
  return typeof seatKey === "string" && !!seatKey && seat.keyHash === hashSeatKey(seatKey) ? "ok" : "not_your_seat";
}

export const notLoggedIn = () => Response.json({ error: "not_logged_in", message: "請先用 LINE 登入" }, { status: 401 });

/** 是本人 → null；不是 → 要回的錯誤 */
export async function seatDenied(request: Request, roomId: string, playerId: string, seatKey: unknown, message = "請重新整理後再操作"): Promise<Response | null> {
  const r = await checkSeat(request, roomId, playerId, seatKey);
  return r === "ok" ? null : r === "not_logged_in" ? notLoggedIn() : Response.json({ error: "not_your_seat", message }, { status: 403 });
}
