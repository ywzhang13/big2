"use client";
// 大老二大廳（照十三支 ThLobby、撿紅點 PrLobby；決策 135、139）：回到房間／建立房間／加入房間／歷史紀錄／返回首頁，右上角共用帳號列。
//   建立：暱稱＋局數 4／8／16、底分 1／5／10＋自訂（components/big2/room.ts）。加入：房號 4 碼＋暱稱。被暫停時建立／加入變灰
import GameLobbyHome from "@/components/gameLobby/GameLobbyHome";
import type { MjAuthUser } from "@/hooks/useAuth";
import { big2CardSrc } from "../gameTable/layout";
import { BIG2_SECTIONS } from "./room";
import { Big2FeltPrefs } from "./Big2FeltMenu";

export function Big2Brand() {
  return (
    <div className="mjl-brand">
      <span className="tiles">
        {["2S", "AH", "KD"].map((c) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={c} src={big2CardSrc(c)} alt="" draggable={false} style={{ width: "var(--brand-tile-w)", height: "var(--brand-tile-h)", maxWidth: "none", borderRadius: 4 }} />
        ))}
      </span>
      <span className="rule" />
      <span className="txt">
        <h1>大老二</h1>
        <p>BIG TWO · 4 PLAYERS</p>
      </span>
    </div>
  );
}

/** 右上齒輪：和牌桌 ≡ →「設定」同一個面板（決策 281）；邀請連結的暱稱畫面也用 */
export const big2Prefs = (onClose: () => void) => <Big2FeltPrefs onClose={onClose} />;

export default function Big2Lobby(props: {
  user: MjAuthUser;
  onSignOut: () => void;
  busy: boolean;
  error: string;
  /** 進行中的房；waiting＝還在等開局 */
  resume: { code: string; waiting: boolean } | null;
  nameInit: { name: string; fromLine: boolean };
  onCreate: (values: Record<string, number>, name: string, isPublic: boolean) => void;
  onJoin: (code: string, name: string) => void;
  onResume: (code: string) => void;
  /** 從建立、加入退回首頁：送出中的開房、加入不算了 */
  onBack: () => void;
  onHome: () => void;
  onRecords: () => void;
}) {
  // 三款共用大廳（components/gameLobby/GameLobbyHome.tsx，共用合併 C8）
  return <GameLobbyHome game="big2" brand={<Big2Brand />} rootClass="flex-1" sections={BIG2_SECTIONS} marks={{ resume: true, home: true }} prefs={big2Prefs} {...props} />;
}
