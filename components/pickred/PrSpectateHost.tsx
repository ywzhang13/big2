"use client";
// 撿紅點：被觀戰的玩家這一側（小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉第 3 節；同十三支：由被看的那位玩家同意）。
// 申請卡、觀戰管理和十三支、麻將共用同一個元件；申請卡沿用十三支的小卡樣式（.th-req），牌桌時在右上角（pickred.css .pr-req），
// 每局結算時在左欄最上面（同十三支 .th-req.is-result，不蓋自己的分數；小宜〈結算觀戰申請卡-增量規格-2026-12-15〉4-1）。
// 牌桌和結算互換時同一張卡只換 class、不重裝：倒數照伺服器時間接著跑，剛按過的不會再跳出來
// 卡片放在舞台外面（fixed）才蓋得過聊天室；位置照舞台座標換算，所以外面包一層帶舞台倍率和位置的變數（display: contents）
import { SpectateManage, SpectateRequestCard } from "@/components/mahjong/spectate/SpectateHost";
import type { SpectateManageInfo } from "@/lib/mahjong/spectateClient";
import { stageVars, type PrStage } from "./desk";
import "@/components/thirteen/thWatch.css";

export default function PrSpectateHost({ stage, card, info, roomId, playerId, onChanged, manage, onCloseManage }: {
  stage: PrStage;
  /** 申請卡在哪：牌桌、每局結算；null＝不顯示（最後一局的結算：房間馬上關） */
  card: "table" | "result" | null;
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
      {card && <SpectateRequestCard game="pickred" compact={card === "result" ? "th-req is-result pr-req-res" : "th-req pr-req"} info={info} roomId={roomId} playerId={playerId} desk={false} onChanged={onChanged} />}
      {manage && <SpectateManage game="pickred" info={info} roomId={roomId} playerId={playerId} onClose={onCloseManage} onChanged={onChanged} />}
    </div>
  );
}
