"use client";
// 大老二：被觀戰的玩家這一側（小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉第 2-1 節；同十三支、撿紅點：由被看的那位玩家同意）。
// 申請卡、觀戰管理和十三支、撿紅點共用同一個元件；申請卡沿用十三支的小卡樣式（.th-req），牌桌時在桌布正中上方（big2.css .b2-req），
// 每局結算時在左欄最上面（同十三支 .th-req.is-result；小宜〈結算觀戰申請卡-增量規格-2026-12-15〉第 3 節）。
// 牌桌和結算互換時同一張卡只換 class、不重裝：倒數照伺服器時間接著跑，剛按過的不會再跳出來
// 卡片放在牌桌 .b2-root 外面（fixed）才蓋得過聊天室；位置照舞台座標換算，所以外面包一層帶舞台倍率和位置的變數（display: contents）
import type { CSSProperties } from "react";
import { SpectateManage, SpectateRequestCard } from "@/components/mahjong/spectate/SpectateHost";
import type { SpectateManageInfo } from "@/lib/mahjong/spectateClient";
import { useStageOnly } from "./useFitStage";
import "@/components/thirteen/thWatch.css";

export default function Big2SpectateHost({ info, roomId, playerId, card, onChanged, manage, onCloseManage }: {
  info: SpectateManageInfo | null;
  roomId: string;
  playerId: string;
  /** 申請卡在哪：牌桌、每局結算；null＝不顯示（最後一局的結算：房間馬上關） */
  card: "table" | "result" | null;
  onChanged: () => void;
  /** 觀戰管理開著 */
  manage: boolean;
  onCloseManage: () => void;
}) {
  const { s, x, y } = useStageOnly(); // 瀏海標記由牌桌／每局結算負責
  return (
    <div className="b2-spx" style={{ "--b2-x": `${x}px`, "--b2-y": `${y}px`, "--b2-s": s } as CSSProperties}>
      {card && <SpectateRequestCard game="big2" compact={card === "result" ? "th-req is-result b2-req-res" : "th-req b2-req"} info={info} roomId={roomId} playerId={playerId} desk={false} onChanged={onChanged} />}
      {manage && <SpectateManage game="big2" info={info} roomId={roomId} playerId={playerId} onClose={onCloseManage} onChanged={onChanged} />}
    </div>
  );
}
