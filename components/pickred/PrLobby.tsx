"use client";
// 撿紅點大廳（照十三支 ThLobby）：中式賭坊背景 lobby-pickred＋招牌字（LobbyStage）、回到房間／建立房間／加入房間／歷史紀錄／返回首頁。
//   建立：暱稱＋輪數 1～4（每輪 4 局）、底分 1／5／10＋自訂 1～100、130 分加倍（預設關）—— 規格 1、老闆決策 2026-12-08
//   加入：房號 4 碼＋暱稱。被暫停時建立／加入變灰（房卡 v1.2 2-4）
import { useState } from "react";
import LobbyStage from "@/components/lobby/LobbyStage";
import { CreateRoomShell, JoinByCode, type LobbySection } from "@/components/gameLobby/GameLobby";
import { makeCard } from "@/lib/thirteen";
import type { MjAuthUser } from "@/hooks/useMjAuth";
import { AuthBar } from "@/components/mahjong/MjLobbyAuth";
import { useMyCards } from "@/components/roomCard/useMyCards";
import { cardSrc } from "@/components/thirteen/cardArt";
import { MAX_BASE_SCORE } from "@/lib/pickred";
import { useAutoUpdate } from "@/lib/autoUpdate";
import { PICKRED_FREE_PROMO } from "@/lib/roomCard/rules";

export interface PrCreate { rounds: number; baseScore: number; double130: boolean }
export const PR_SECTIONS: LobbySection[] = [
  { kind: "single", key: "rounds", title: "輪數", cols: 4, options: [1, 2, 3, 4], unit: "輪", value: 1 },
  { kind: "custom", key: "base", title: "底分", cols: 4, options: [1, 5, 10], value: 1, min: 1, max: MAX_BASE_SCORE },
  { kind: "single", key: "d130", title: "130 分加倍", cols: 2, options: [0, 1], value: 0, labels: { 0: "關閉", 1: "開啟" } },
];
/** 開房畫面「建立房間」正上方的「限時免費開房」（老闆決策 71）：只看老柯的 PICKRED_FREE_PROMO，false 就沒有這一行 */
export const promoNotice = (free: boolean) => (free ? <span className="lb-new" data-pr-promo>限時免費開房</span> : undefined);
export const toCreate = (v: Record<string, number>): PrCreate => ({ rounds: v.rounds, baseScore: v.base, double130: v.d130 === 1 });

const BRAND_CARDS = [makeCard("H", 14, 1), makeCard("H", 5, 1), makeCard("D", 5, 1)];
export function PrBrand() {
  return (
    <div className="mjl-brand">
      <span className="tiles">
        {BRAND_CARDS.map((c) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={c.id} src={cardSrc(c)} alt="" draggable={false} style={{ width: "var(--brand-tile-w)", height: "var(--brand-tile-h)", maxWidth: "none", borderRadius: 4 }} />
        ))}
      </span>
      <span className="rule" />
      <span className="txt">
        <h1>撿紅點</h1>
        <p>PICK RED · 4 PLAYERS</p>
      </span>
    </div>
  );
}

export default function PrLobby({ user, onSignOut, busy, error, resume, nameInit, onCreate, onJoin, onResume, onHome, onRecords }: {
  user: MjAuthUser;
  onSignOut: () => void;
  busy: boolean;
  error: string;
  resume: { code: string; status: string } | null;
  nameInit: { name: string; fromLine: boolean };
  onCreate: (c: PrCreate, name: string) => void;
  onJoin: (code: string, name: string) => void;
  onResume: (code: string) => void;
  onHome: () => void;
  onRecords?: () => void;
}) {
  const [screen, setScreen] = useState<"home" | "create" | "join">("home");
  useAutoUpdate(screen === "home" ? null : false);
  const top = <AuthBar user={user} onSignOut={onSignOut} />;
  const sus = !!useMyCards(user)?.suspended;
  if (screen === "create") {
    return <CreateRoomShell game="pickred" className="mjl" attrs={{ "data-pr-lobby": "create" }} brand={<PrBrand />} top={top} sections={PR_SECTIONS} initialName={nameInit} busy={busy} error={error} notice={promoNotice(PICKRED_FREE_PROMO)}
      onCreate={(v, name) => onCreate(toCreate(v), name)} onBack={() => setScreen("home")} />;
  }
  if (screen === "join") {
    return <JoinByCode game="pickred" className="mjl" brand={<PrBrand />} top={top} initialName={nameInit} busy={busy} error={error} onJoin={onJoin} onBack={() => setScreen("home")} />;
  }
  return (
    <div className="mjl mjl-lobby lb-game lb-pr flex-1 bg-[#1b1614]" data-pr-lobby="home">
      <LobbyStage game="pickred" />
      {top}
      <PrBrand />
      <div className="mjl-col">
        <div className="mjl-col fade-in">
          {resume && (
            <button onClick={() => onResume(resume.code)} disabled={busy} className="mjl-btn resume" data-pr-resume>
              {resume.status === "waiting" ? "你在房間等開局，" : "你有一局還沒打完，"}
              <b>回到房間 {resume.code}</b>
            </button>
          )}
          {sus && <div className="rc-ban" role="status" data-rc-suspended-ban>帳號已暫停</div>}
          <button onClick={() => setScreen("create")} disabled={sus} className={`mjl-btn primary${sus ? " rc-lock" : ""}`} data-pr-go="create">建立房間</button>
          <button onClick={() => setScreen("join")} disabled={sus} className={`mjl-btn second${sus ? " rc-lock" : ""}`} data-pr-go="join">加入房間</button>
          <a href="/records?game=pickred" className="mjl-btn ghost text-center" data-pr-records
            onClick={(e) => { if (onRecords && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onRecords(); } }}>歷史紀錄</a>
          <button onClick={onHome} className="mjl-foot">返回首頁</button>
        </div>
        {error && <p className="text-red-400 text-sm text-center fade-in">{error}</p>}
      </div>
    </div>
  );
}
