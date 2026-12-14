// 測試用（老柯 2026-12-14）：上線 LINE 登入之前開的大老二房、入座的座位（沒有局數、沒有帳號、只有入座憑證 seatKey）。
// 正式站部署當下可能還有這種房在打，要能照舊規則打完。兩支的參數和回傳同當時的 /api/game/create、/api/game/join，
// 測試把 import 換成這兩支，就是「舊房遇到新版後端」。第一次入座走當時的做法；已經坐著的、坐不進去的都交給現在的路由。
import { createHash, randomUUID } from "node:crypto";
import { POST as join } from "../../app/api/game/join/route";
import { broadcast } from "./stub-broadcast";
import { asUser } from "./stub-auth";

const REAL = process.env.TEST_BIG2_REAL_DB === "1";
const db = async () => (await import("../../lib/supabase-admin")).getSupabaseAdmin();
const hash = (k: string) => createHash("sha256").update(k).digest("hex");

export async function legacyCreate(request: Request): Promise<Response> {
  const { hostId } = await request.json() as { hostId: string };
  for (;;) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const { data, error } = await (await db()).from("big2_rooms").insert({ code, status: "waiting", host_id: hostId, scores: {}, ready_players: [], records_enabled: true }).select("id").single();
    if (error?.code === "23505") continue;
    if (error) throw new Error(error.message);
    return Response.json({ code, roomId: data.id });
  }
}

type Seated = { error: string } | { ok: true; rejoined: boolean; roomId: string; seat: number; player_count?: number };
async function seat(code: string, playerId: string, name: string, keyHash: string): Promise<Seated> {
  if (REAL) {
    const room = await (await db()).from("big2_rooms").select("id").eq("code", code).maybeSingle();
    if (!room.data) return { error: "room_not_found" };
    const r = await (await db()).rpc("big2_lobby_join", { p_room_id: room.data.id, p_player_id: playerId, p_name: name, p_key_hash: keyHash });
    if (r.error) throw new Error(r.error.message);
    return { ...(r.data as object), roomId: room.data.id } as Seated;
  }
  const { big2Rooms } = await import("./stub-records-store");
  const { extra } = await import("./stub-big2-leave-store");
  const { seatKeyHashes } = await import("./stub-big2-start-confirm-store");
  const b = Object.values(big2Rooms).find((x) => x.room.code === code);
  if (!b || b.room.status !== "waiting" || b.players.length >= 4 || extra[b.room.id]?.kicked_ids?.includes(playerId)) return { error: "x" };
  const old = b.players.find((p) => p.player_id === playerId);
  if (old) return { ok: true, rejoined: true, roomId: b.room.id, seat: old.seat };
  const s = [0, 1, 2, 3].find((i) => !b.players.some((p) => p.seat === i))!;
  b.players.push({ player_id: playerId, name, seat: s, hand: [] });
  seatKeyHashes[`${b.room.id}:${playerId}`] = keyHash;
  return { ok: true, rejoined: false, roomId: b.room.id, seat: s, player_count: b.players.length };
}

export async function legacyJoin(request: Request): Promise<Response> {
  const body = await request.json() as { code?: string; playerId?: string; name?: string };
  const seatKey = randomUUID();
  const r = body.code && body.playerId && body.name ? await seat(body.code, body.playerId, body.name, hash(seatKey)) : { error: "bad" };
  if (!("error" in r) && !r.rejoined) {
    await broadcast(body.code!, "player_joined", { playerId: body.playerId, name: body.name, seat: r.seat, playerCount: r.player_count });
    return Response.json({ seat: r.seat, roomId: r.roomId, seatKey });
  }
  // 舊座位重新加入不用登入；陌生人要登入，才看得到「開始了、滿了、被請出」
  return join(new Request(request.url, { method: "POST", headers: "error" in r ? asUser(body) : {}, body: JSON.stringify(body) }));
}
