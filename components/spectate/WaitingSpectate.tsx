"use client";
// 玩家的等人畫面也有觀戰區、也收得到觀戰申請（決策 287 F4；小宜〈遊戲大廳 v4〉16-2 玩家左欄「房號、複製邀請連結、設定摘要、觀戰區、退出房間」）。
//   ViewersZone：和觀戰者畫面同一條 WatchZone，資料是各款房間 hook 的讀狀態 viewers（決策 288，第一次／重連／回前景）＋ <遊戲>_spectators 廣播
//   WaitingSpectateCard：等人中的「有人申請觀戰」小卡（同牌桌上麻將那張 SpectateRequestCard）；只在等人畫面掛上，開打後換回牌桌上原本的小卡
import { useEffect, useState } from "react";
import { isDesk } from "@/lib/social/anchors";
import type { SpectateGame, SpectateViewers } from "@/lib/spectate/client";
import { SpectateRequestCard, useSpectateManage } from "./SpectateHost";
import { WATCH_CAP, WatchZone } from "./SpectateRoom";

/** 等人畫面左欄的觀戰區。viewers 從讀狀態（決策 288）或 <遊戲>_spectators 廣播來；
 *  還沒拿到（null）＝還不知道幾個人：同一格位置先寫「–/10」、不能點，不當成 0 人（審伯 F4 R1） */
export function ViewersZone({ viewers }: { viewers: SpectateViewers | null | undefined }) {
  if (!viewers) return (
    <button type="button" className="gl-watch" data-gl-watch="" aria-busy="true" aria-label="觀戰區讀取中" disabled>
      <span className="n"><Eye />–/{WATCH_CAP}</span><span className="avs" />
    </button>
  );
  return <WatchZone watchers={viewers.list.map((w, i) => ({ id: String(i), name: w.name, avatarUrl: w.avatarUrl }))} cap={viewers.cap} />;
}

/** 同 SpectateRoom 的眼睛（那邊沒匯出） */
const Eye = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
  </svg>
);

/** 等人中的觀戰申請小卡：tick＝各款房間 hook 的 spectateTick（收到申請、同意、收回就 +1，清單照這個重抓） */
export function WaitingSpectateCard({ game, roomId, playerId, tick }: { game: SpectateGame; roomId: string; playerId: string; tick: number | undefined }) {
  const m = useSpectateManage(roomId, playerId, tick, !!roomId && !!playerId, game);
  const [desk, setDesk] = useState(false);
  useEffect(() => {
    const f = () => setDesk(isDesk(window.innerWidth, window.innerHeight));
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return <SpectateRequestCard game={game} info={m.info} roomId={roomId} playerId={playerId} desk={desk} onChanged={m.reload} />;
}
