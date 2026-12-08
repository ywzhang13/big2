"use client";
// 遊戲大廳預覽頁本體（只在預覽站）：十三支直接掛真的 ThLobby（遊客帳號，不抓房卡）；麻將、大老二的大廳首頁寫在各自的 page.tsx 裡，
//   這裡照那兩段的結構（根節點 class、LobbyStage、登入列、按鈕區）排一份，按鈕只跳提示
import { useSearchParams } from "next/navigation";
import LobbyStage from "@/components/lobby/LobbyStage";
import ThLobby from "@/components/thirteen/ThLobby";
import { AuthBar, PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import type { MjAuthUser } from "@/hooks/useMjAuth";

const USER: MjAuthUser = { id: "preview-guest", displayName: "預覽玩家", pictureUrl: null, isGuest: true };
const say = (m: string) => () => window.alert(`預覽頁：${m}`);

export default function LobbyLab() {
  const g = useSearchParams().get("game");
  if (g === "thirteen") {
    return <ThLobby user={USER} onSignOut={say("登出")} busy={false} error="" resume={null} nameInit={{ name: "預覽玩家", fromLine: false }}
      onCreate={say("建立房間")} onJoin={say("加入房間")} onResume={say("回到房間")} onHome={say("返回首頁")} onRecords={say("歷史紀錄")} />;
  }
  if (g === "big2") {
    return (
      <div className="mjl mjl-lobby lb-game flex-1" data-big2-lobby="home">
        <LobbyStage game="big2" />
        <h1 className="lb-sr">大老二</h1>
        <div className="mjl-col">
          <div className="mjl-col fade-in">
            <button onClick={say("建立房間")} className="mjl-btn primary">建立房間</button>
            <button onClick={say("加入房間")} className="mjl-btn second">加入房間</button>
            <button onClick={say("返回首頁")} className="mjl-foot">返回首頁</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="mjl mjl-lobby lb-game flex-1 bg-[#0f2a1a]" data-mj-lobby="home">
      <LobbyStage game="mahjong" />
      <PortraitHint label="返回首頁" onClick={say("返回首頁")} />
      <AuthBar user={USER} onSignOut={say("登出")} />
      <div className="mjl-col">
        <div className="mjl-col fade-in">
          <button onClick={say("建立房間")} className="mjl-btn primary">建立房間</button>
          <button onClick={say("加入房間")} className="mjl-btn second">加入房間</button>
          <button onClick={say("歷史紀錄")} className="mjl-btn ghost">歷史紀錄</button>
          <div className="flex gap-3">
            <button onClick={say("排行榜")} className="mjl-btn ghost text-center flex-1">排行榜</button>
          </div>
          <button onClick={say("返回首頁")} className="mjl-foot">返回首頁</button>
        </div>
      </div>
    </div>
  );
}
