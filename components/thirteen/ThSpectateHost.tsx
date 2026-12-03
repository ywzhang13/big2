"use client";
// 十三支：被觀戰的玩家這一側（小宜〈觀戰-麻將換風格與十三支觀戰〉6-6；老闆 2026-12-03：由被看的那位玩家同意，不是房主）。
// 申請卡、觀戰管理和麻將共用同一個元件；這裡只決定十三支三個階段的位置（thWatch.css）：
//   table（送出後、亮牌）右上角一列；arrange（理牌）右下「送出」和聊天鈕中間；result（本局結算）左上
import { SpectateManage, SpectateRequestCard } from "@/components/mahjong/spectate/SpectateHost";
import type { SpectateManageInfo } from "@/lib/mahjong/spectateClient";
import type { ThSocialPhase } from "./ThSocial";
import "./thWatch.css";

export default function ThSpectateHost({ phase, info, roomId, playerId, onChanged, manage, onCloseManage }: {
  phase: ThSocialPhase;
  info: SpectateManageInfo | null;
  roomId: string;
  playerId: string;
  onChanged: () => void;
  /** 觀戰管理開著 */
  manage: boolean;
  onCloseManage: () => void;
}) {
  return (
    <>
      <SpectateRequestCard game="thirteen" compact={`th-req is-${phase}`} info={info} roomId={roomId} playerId={playerId} desk={false} onChanged={onChanged} />
      {manage && <SpectateManage game="thirteen" what="這一桌" info={info} roomId={roomId} playerId={playerId} onClose={onCloseManage} onChanged={onChanged} />}
    </>
  );
}
