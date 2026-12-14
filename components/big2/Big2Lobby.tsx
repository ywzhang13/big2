"use client";
// 大老二大廳（照十三支 ThLobby、撿紅點 PrLobby；決策 135、139）：回到房間／建立房間／加入房間／歷史紀錄／返回首頁，右上角共用帳號列。
//   建立：暱稱＋局數 4／8／16、底分 1／5／10＋自訂（components/big2/room.ts）。加入：房號 4 碼＋暱稱。被暫停時建立／加入變灰
import { useState } from "react";
import LobbyStage from "@/components/lobby/LobbyStage";
import { CreateRoomShell, JoinByCode } from "@/components/gameLobby/GameLobby";
import type { MjAuthUser } from "@/hooks/useMjAuth";
import { AuthBar } from "@/components/mahjong/MjLobbyAuth";
import { useMyCards } from "@/components/roomCard/useMyCards";
import { useAutoUpdate } from "@/lib/autoUpdate";
import { big2CardSrc } from "./layout";
import { BIG2_SECTIONS } from "./room";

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

export default function Big2Lobby({ user, onSignOut, busy, error, resume, nameInit, onCreate, onJoin, onResume, onBack, onHome, onRecords }: {
  user: MjAuthUser;
  onSignOut: () => void;
  busy: boolean;
  error: string;
  /** 進行中的房；waiting＝還在等開局 */
  resume: { code: string; waiting: boolean } | null;
  nameInit: { name: string; fromLine: boolean };
  onCreate: (values: Record<string, number>, name: string) => void;
  onJoin: (code: string, name: string) => void;
  onResume: (code: string) => void;
  /** 從建立、加入退回首頁：送出中的開房、加入不算了 */
  onBack: () => void;
  onHome: () => void;
  onRecords: () => void;
}) {
  const [screen, setScreen] = useState<"home" | "create" | "join">("home");
  useAutoUpdate(screen === "home" ? null : false); // 表單填到一半不能自動重新整理（lib/autoUpdate.ts）
  const top = <AuthBar user={user} onSignOut={onSignOut} />;
  const sus = !!useMyCards(user)?.suspended;
  const back = () => { setScreen("home"); onBack(); };
  if (screen === "create") {
    return <CreateRoomShell game="big2" className="mjl" attrs={{ "data-big2-lobby": "create" }} brand={<Big2Brand />} top={top} sections={BIG2_SECTIONS} initialName={nameInit} busy={busy} error={error}
      onCreate={onCreate} onBack={back} />;
  }
  if (screen === "join") {
    return <JoinByCode game="big2" className="mjl" brand={<Big2Brand />} top={top} initialName={nameInit} busy={busy} error={error} onJoin={onJoin} onBack={back} />;
  }
  return (
    <div className="mjl mjl-lobby lb-game flex-1" data-big2-lobby="home">
      <LobbyStage game="big2" />
      {top}
      <Big2Brand />
      <div className="mjl-col">
        <div className="mjl-col fade-in">
          {resume && (
            <button onClick={() => onResume(resume.code)} disabled={busy} className="mjl-btn resume" data-big2-resume>
              {resume.waiting ? "你在房間等開局，" : "你有一局還沒打完，"}
              <b>回到房間 {resume.code}</b>
            </button>
          )}
          {sus && <div className="rc-ban" role="status" data-rc-suspended-ban>帳號已暫停</div>}
          <button onClick={() => setScreen("create")} disabled={sus} className={`mjl-btn primary${sus ? " rc-lock" : ""}`}>建立房間</button>
          <button onClick={() => setScreen("join")} disabled={sus} className={`mjl-btn second${sus ? " rc-lock" : ""}`}>加入房間</button>
          <a href="/records?game=big2" className="mjl-btn ghost text-center" data-big2-records
            onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); onRecords(); } }}>歷史紀錄</a>
          <button onClick={onHome} className="mjl-foot" data-big2-home>返回首頁</button>
        </div>
        {error && <p className="text-red-400 text-sm text-center fade-in">{error}</p>}
      </div>
    </div>
  );
}
