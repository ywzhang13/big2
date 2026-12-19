"use client";
// 撿紅點、十三支、大老二大廳共用（共用合併 C8）：中式賭坊背景（LobbyStage）＋招牌字＋右上角帳號列，
//   建立、加入用共用的 CreateRoomShell、JoinByCode。
//   大廳列表（決策 266／269／274）＋v4 版面（決策 281／285，小宜〈遊戲大廳 v4〉第 15、19 節）：左欄拿掉，玩法說明、歷史紀錄、加入、建立、回到房間
//   併進列表上方那一條（LobbyBar.tsx）；返回首頁在左上角（v5，決策 306）；被暫停時紅條「帳號已暫停」取代加入、建立（房卡 v1.2 2-4）；開房、加入的錯誤用 GameToast 放畫面上方。
// 各款不同的地方用參數：標題牌（brand）、開房選項（sections）、開房畫面上方提示（撿紅點限時免費）、底色、data 標記
import { useEffect, useRef, useState, type ReactNode } from "react";
import LobbyStage from "@/components/lobby/LobbyStage";
import RoomList from "@/components/lobby/RoomList";
import { LobbyBarActions, LobbyBarHome, lobbyV4Vars } from "@/components/lobby/LobbyBar";
import GameToast from "@/components/gameLobby/GameToast";
import { useNotchSide } from "@/components/gameTable/useNotchSide";
import { CreateRoomShell, JoinByCode, type LobbySection } from "@/components/gameLobby/GameLobby";
import type { MjAuthUser } from "@/hooks/useAuth";
import { AuthBar } from "@/components/gameLobby/MjLobbyAuth";
import { useMyCards } from "@/components/roomCard/useMyCards";
import { useAutoUpdate } from "@/lib/autoUpdate";

export type LobbyHomeGame = "pickred" | "thirteen" | "big2";
/** data 標記的字首（data-pr-lobby、data-th-records、data-big2-resume…） */
const MARK: Record<LobbyHomeGame, string> = { pickred: "pr", thirteen: "th", big2: "big2" };

export default function GameLobbyHome({ game, brand, rootClass, sections, notice, marks = {}, user, onSignOut, busy, error, resume, nameInit, onCreate, onJoin, onResume, onBack, onHome, onRecords, prefs }: {
  game: LobbyHomeGame;
  /** 標題牌（三張牌＋遊戲名） */
  brand: ReactNode;
  /** 首頁外框在 mjl mjl-lobby lb-game 之後接的 class（各款底色） */
  rootClass: string;
  sections: LobbySection[];
  /** 開房畫面「建立房間」正上方的提示（撿紅點限時免費開房） */
  notice?: ReactNode;
  /** 各款原本就有的額外標記：回到房間鈕、建立／加入鈕、返回首頁鈕 */
  marks?: { resume?: boolean; go?: boolean; home?: boolean };
  user: MjAuthUser;
  onSignOut: () => void;
  busy: boolean;
  error: string;
  /** 進行中的房；waiting＝還在等開局 */
  resume: { code: string; waiting: boolean } | null;
  /** 暱稱欄預設值（game_name → LINE 名稱前 8 個字） */
  nameInit: { name: string; fromLine: boolean };
  onCreate: (values: Record<string, number>, name: string, isPublic: boolean) => void;
  onJoin: (code: string, name: string) => void;
  onResume: (code: string) => void;
  /** 從建立、加入退回首頁時另外要做的（大老二：送出中的開房、加入不算了） */
  onBack?: () => void;
  onHome: () => void;
  /** 歷史紀錄：頁內換頁（router.push），背景音樂不從頭；沒給就照舊整頁換 */
  onRecords?: () => void;
  /** 右上齒輪開的設定面板（決策 281，見 AuthBar） */
  prefs?: (onClose: () => void) => ReactNode;
}) {
  const [screen, setScreen] = useState<"home" | "create" | "join">("home");
  // 自動換新版（lib/autoUpdate.ts，審伯 R1）：建立、加入房間的表單開著時不能重新整理（會清掉填到一半的暱稱、房號、開房設定）
  useAutoUpdate(screen === "home" ? null : false);
  // 手機橫拿：大廳首頁內容只躲有瀏海那一側，另一側最多 10px（同首頁大廳）
  useNotchSide(screen === "home");
  const top = <AuthBar user={user} onSignOut={onSignOut} prefs={prefs} />;
  const sus = !!useMyCards(user)?.suspended;
  const m = MARK[game];
  const back = () => { setScreen("home"); onBack?.(); };
  // 列表「加入」只送一次（審伯 R1）：按下就鎖，入座結束（busy 由 true 變回 false）才解開；送出中、帳號暫停時列表的加入都停用
  const joinLock = useRef(false);
  useEffect(() => { if (!busy) joinLock.current = false; }, [busy]);
  const listJoin = (code: string) => {
    if (joinLock.current || busy || sus) return;
    if (!nameInit.name) { setScreen("join"); return; }
    joinLock.current = true;
    onJoin(code, nameInit.name);
  };
  if (screen === "create") {
    return <CreateRoomShell game={game} className="mjl" attrs={{ [`data-${m}-lobby`]: "create" }} brand={brand} top={top} sections={sections} initialName={nameInit} busy={busy} error={error} notice={notice}
      onCreate={onCreate} onBack={back} />;
  }
  if (screen === "join") {
    return <JoinByCode game={game} className="mjl" brand={brand} top={top} initialName={nameInit} busy={busy} error={error} onJoin={onJoin} onBack={back} />;
  }
  return (
    // 背景、招牌在 lobby.css 的 .lb-game；列表面板（上方那一條含按鈕）的版面在 components/lobby/roomList.css 的 .lgr.v4／.lh.lg
    <div className={`mjl mjl-lobby lb-game lgr v4 ${rootClass}`} style={lobbyV4Vars(game)} {...{ [`data-${m}-lobby`]: "home" }}>
      <LobbyStage game={game} />
      <LobbyBarHome onHome={onHome} attrs={marks.home ? { [`data-${m}-home`]: true } : undefined} />
      {top}
      {brand}
      <div className="lh lg">
        {/* 加入：照「加入房間」一樣用暱稱入座；還沒有暱稱（沒存過、也沒有 LINE 名稱）就開「加入房間」畫面填 */}
        <RoomList game={game} joinOff={busy || sus} onJoin={(r) => listJoin(r.code)}
          tail={<LobbyBarActions rules={game} suspended={sus} onCreate={() => setScreen("create")} onJoin={() => setScreen("join")}
            goAttrs={marks.go ? (k) => ({ [`data-${m}-go`]: k }) : undefined}
            records={{ href: `/records?game=${game}`, attrs: { [`data-${m}-records`]: true }, onClick: (e) => { if (onRecords && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onRecords(); } } }}
            resume={resume && { code: resume.code, disabled: busy, onClick: () => onResume(resume.code), attrs: marks.resume ? { [`data-${m}-resume`]: true } : undefined }} />} />
      </div>
      {error && <GameToast tone="error" role="alert">{error}</GameToast>}
    </div>
  );
}
