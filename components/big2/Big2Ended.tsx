"use client";
// 大老二房間關了之後的畫面：有總結算就給總結算（Big2Result.tsx 的 Big2FinalResult）；
//   登入上線前開的舊房有分數就顯示「這場已結束」（RoomClosed）；都沒有（一局都沒打完就解散）＝各款共用的「房間已解散」（RoomGone）
import RoomClosed, { RoomGone } from "@/components/RoomClosed";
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
  if (!rounds && closed.players.length > 0) return <RoomClosed info={closed} onGoHome={onHome} />;
  return <RoomGone title={closed.endReason === "dissolved" ? "房間已解散" : "房間已經關閉"} backLabel="回大老二大廳" onBack={onLobby} attrs={{ "data-big2-back-lobby": "" }} />;
}
