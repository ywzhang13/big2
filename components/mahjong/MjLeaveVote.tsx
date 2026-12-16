"use client";
// 麻將的離開投票視窗：畫面用各款共用的 LeaveVote，這裡只補麻將的計票資料（老闆 2026-11-13：輪到他的牌局動作超過 3 分鐘沒做，就不計票）
//   ・每 5 秒讀一次 GET /api/mahjong/leave-vote（只讀，不算操作）：需要幾人同意、已同意幾人、哪幾位「不計票」
//   ・發起者每 10 秒送一次「重新確認」（計時在 LeaveVote）：等待中有人變成閒置，就重新判斷能不能解散（結果沒變伺服器什麼都不存）
//   ・分頁在背景時兩個都暫停，回到前景立刻補讀一次
// 讀不到時退回「已同意 x / 3」，不影響投票。
import { useEffect, useState } from "react";
import LeaveVote from "@/components/gameLobby/LeaveVote";
import { mjFetch } from "@/lib/account/clientAuth";

interface Status { active: boolean; needed?: number; approvedCount?: number; idleSeats?: { seat: number; name: string; idleSec: number }[]; idleAfterSec?: number }

export default function MjLeaveVote({ roomId, playerId, mySeat, request, onVote }: {
  roomId: string; playerId: string; mySeat: number;
  request: { requesterSeat: number; requesterName: string; approvedCount?: number; deniedCount?: number };
  onVote: (approve: boolean) => Promise<void>;
}) {
  const [st, setSt] = useState<Status | null>(null);
  const tick = request.approvedCount ?? 0; // 有人投票就馬上重讀
  useEffect(() => {
    if (!roomId || !playerId) return;
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const q = `roomId=${encodeURIComponent(roomId)}&playerId=${encodeURIComponent(playerId)}`;
    const pull = async () => {
      try {
        const r = await mjFetch(`/api/mahjong/leave-vote?${q}`);
        if (r.ok && alive) setSt(await r.json());
      } catch { /* 讀不到就維持上一次 */ }
    };
    const stop = () => clearInterval(timer);
    const start = () => { stop(); void pull(); timer = setInterval(pull, 5000); };
    // 背景分頁不輪詢；回到前景馬上補讀一次再繼續
    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { alive = false; stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [roomId, playerId, tick]);

  // 重新確認只送出、不另外讀：下一次固定輪詢就會拿到新狀態（解散的話會收到房間關閉事件）
  const recheck = () => mjFetch("/api/mahjong/leave-vote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roomId, playerId, check: true }) }).catch(() => {});
  const on = st?.active ? st : null;
  return (
    <LeaveVote myId={playerId} mySeat={mySeat} ask="想離開" note="同意的話遊戲會結束回大廳"
      vote={{
        requesterSeat: request.requesterSeat, requesterName: request.requesterName,
        approvedIds: [], deniedIds: [], // 伺服器只給麻將票數、不給誰投了什麼
        needed: on?.needed ?? 3, approvedCount: on?.approvedCount ?? tick, deniedCount: request.deniedCount ?? 0,
        idleSeats: on?.idleSeats ?? [], idleAfterSec: on?.idleAfterSec ?? 180,
      }}
      onVote={async (approve) => { await onVote(approve); return { ok: true }; }} onCheck={recheck} />
  );
}
