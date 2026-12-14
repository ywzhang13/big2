"use client";
// 大老二房間關了之後的畫面：有總結算就給總結算（Big2Result.tsx 的 Big2FinalResult）；
//   一局都沒打完就解散：沒有總結算，和撿紅點同一個「房間已解散」畫面；登入上線前開的舊房照舊顯示「這場已結束」（RoomClosed）
import RoomClosed from "@/components/RoomClosed";
import { Big2FinalResult } from "./Big2Result";
import type { Big2Closed } from "./room";

export default function Big2Ended({ closed, rounds, mySeat, onLobby, onHome }: {
  closed: Big2Closed;
  /** 有局數的房；false＝舊房，或重新整理後只剩舊紀錄 */
  rounds: boolean;
  mySeat: number;
  /** 回大老二大廳 */
  onLobby: () => void;
  onHome: () => void;
}) {
  if (closed.final) return <Big2FinalResult final={closed.final} mySeat={mySeat} onLobby={onLobby} />;
  if (!rounds) return <RoomClosed info={closed} onGoHome={onHome} />;
  const dissolved = closed.endReason === "dissolved";
  return (
    // fixed：蓋滿整個螢幕，左右瀏海區不露出網頁底色
    <div className="mjl fixed inset-0 flex flex-col bg-[#1b1614] items-center justify-center px-6" data-big2-closed={closed.endReason ?? ""}>
      <div className="flex flex-col items-center gap-6 w-full max-w-sm">
        <h2 className="text-xl font-bold text-[#f0d68a] font-heading">{dissolved ? "房間已解散" : "房間已經關閉"}</h2>
        {dissolved && <p className="text-white/60 text-sm">一局都還沒打完，不留紀錄</p>}
        <button type="button" className="mjl-btn primary w-full" data-big2-back-lobby onClick={onLobby}>回大老二大廳</button>
      </div>
    </div>
  );
}
