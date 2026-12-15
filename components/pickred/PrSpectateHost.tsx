"use client";
// 撿紅點：被觀戰的玩家這一側（小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉第 3 節；同十三支：由被看的那位玩家同意）。
// 申請卡、觀戰管理和十三支、麻將共用同一個元件；申請卡沿用十三支的小卡樣式（.th-req），位置在牌桌右上角（pickred.css .pr-req）。
// 卡片放在舞台外面（fixed）才蓋得過聊天室；位置照舞台座標換算，所以外面包一層帶舞台倍率和位置的變數（display: contents）
import { SpectateManage, SpectateRequestCard } from "@/components/mahjong/spectate/SpectateHost";
import type { SpectateManageInfo } from "@/lib/mahjong/spectateClient";
import { stageVars, type PrStage } from "./desk";
import "@/components/thirteen/thWatch.css";

export default function PrSpectateHost({ stage, info, roomId, playerId, onChanged, manage, onCloseManage }: {
  stage: PrStage;
  info: SpectateManageInfo | null;
  roomId: string;
  playerId: string;
  onChanged: () => void;
  /** 觀戰管理開著 */
  manage: boolean;
  onCloseManage: () => void;
}) {
  return (
    <div className="pr-spx" style={stageVars(stage)}>
      <SpectateRequestCard game="pickred" compact="th-req pr-req" info={info} roomId={roomId} playerId={playerId} desk={false} onChanged={onChanged} />
      {manage && <SpectateManage game="pickred" info={info} roomId={roomId} playerId={playerId} onClose={onCloseManage} onChanged={onChanged} />}
    </div>
  );
}
