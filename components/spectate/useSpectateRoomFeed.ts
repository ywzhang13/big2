"use client";
// 觀戰者的房間畫面（決策 283／286 F2／F3）：四款共用的「什麼時候重查、聽什麼」。
//   ・重查間隔：等人中 5 秒（阿妍探路第三節：等人中的人多，省量）；開打中照舊 2 秒（倒數、同意要快）
//   ・已經有一家同意我（才拿得到觀戰票）而且還在等人：聽這桌公開頻道——<遊戲>_spectators 直接換觀戰區，
//     其他事件（有人入座、離開、開局）馬上重查一次，開局就不用等 5 秒。沒被同意的人拿不到票，只靠重查（「沒同意什麼都看不到」不變）
import { useEffect, useRef } from "react";
import { getRealtimeClient } from "@/lib/realtime/client";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { SpectateGame, SpectateRoom, SpectateViewers } from "@/lib/spectate/client";

/** 公開頻道、廣播事件的前綴（同 app/api/realtime/ticket、lib/spectate/routes 的 prefix） */
const PREFIX: Record<SpectateGame, string> = { mahjong: "mj", thirteen: "th", pickred: "pr", big2: "big2" };

/** 房間畫面多久重查一次 */
export const roomPollMs = (status: SpectateRoom["status"]) => (status === "waiting" ? 5000 : 2000);

/** 廣播帶的觀戰區：格式不對就不用（等下一次重查） */
export function viewersFrom(payload: unknown): SpectateViewers | null {
  const v = (payload as { viewers?: unknown } | null)?.viewers as SpectateViewers | undefined;
  return v && typeof v.n === "number" && typeof v.cap === "number" && Array.isArray(v.list) ? v : null;
}

/** 等人中→開打、我已經被某一家同意：自動進牌桌看那一家（有兩家以上同意看座位小的） */
export function autoWatchSeat(was: SpectateRoom["status"] | undefined, room: SpectateRoom): number | null {
  if (was !== "waiting" || room.status !== "playing") return null;
  return room.players.find((p) => p.status === "approved")?.seat ?? null;
}

/** room＝房間畫面正在顯示的資料（看牌桌時給 null）；onViewers 換觀戰區、onRefetch 重查 */
export function useSpectateRoomFeed(game: SpectateGame, room: SpectateRoom | null, onViewers: (v: SpectateViewers) => void, onRefetch: () => void) {
  const cb = useRef({ onViewers, onRefetch });
  useEffect(() => { cb.current = { onViewers, onRefetch }; });
  const listen = room?.status === "waiting" ? room.players.find((p) => p.status === "approved")?.playerId ?? null : null;
  const roomId = room?.roomId ?? null, code = room?.code ?? null;
  useEffect(() => {
    if (!listen || !roomId || !code) return;
    let alive = true, ch: RealtimeChannel | null = null, t: ReturnType<typeof setTimeout> | null = null;
    const rt = getRealtimeClient();
    const refetch = () => { if (!t) t = setTimeout(() => { t = null; if (alive) cb.current.onRefetch(); }, 150); }; // 連發只重查一次
    const open = () => {
      const c = rt.channel(`${PREFIX[game]}-${code}`);
      c.on("broadcast", { event: "*" }, (msg: { event?: string; payload?: unknown }) => {
        const v = msg.event === `${PREFIX[game]}_spectators` ? viewersFrom(msg.payload) : null;
        if (v) cb.current.onViewers(v); else refetch();
      });
      ch = c;
      c.subscribe();
    };
    const close = () => { const c = ch; ch = null; if (c) rt.removeChannel(c); };
    rt.joinRoom({ game, roomId, as: "spectator", target: listen }, {
      onRevoked: () => { if (alive) { close(); refetch(); } }, // 同意被收回：不再有票，重查拿新狀態
      onResubscribe: () => { if (alive) { close(); open(); } },
    }).then(() => { if (alive) open(); }, () => {}); // 拿不到票：照樣靠重查
    return () => { alive = false; if (t) clearTimeout(t); close(); rt.leaveRoom(); };
  }, [game, roomId, code, listen]);
}
