"use client";
// 大老二觀戰（阿妍規劃 B10、B11；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉2-2）。
//   ?code= 進來：選玩家、申請 → 那位玩家同意 → 觀戰（被看的那一家坐下方、手牌朝上，其他三家只有牌背和張數；出牌、Pass、結算、聊天互動、音樂音效同玩家；沒有出牌、Pass 鈕，手牌不能點）→ 被收回／離開
//   選玩家、申請、等同意、重新整理接回、換人看是共用流程（useSpectateFlow，和十三支、撿紅點同一份）；牌桌和結算在 Big2WatchRoom
//   從大老二大廳加入已經開局的房會轉來這裡（components/big2/useBig2Entry.ts）
import { SpxToast } from "@/components/mahjong/spectate/SpectateHost";
import SpectatePicker from "@/components/mahjong/spectate/SpectatePicker";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { useSpectateFlow } from "@/components/spectate/useSpectateFlow";
import Big2WatchRoom from "@/components/big2/Big2WatchRoom";
import { useBig2Watch } from "@/components/big2/useBig2Watch";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { useBgm } from "@/lib/bgm";
import "@/components/thirteen/thWatch.css";

export default function Big2WatchPage() {
  const flow = useSpectateFlow({ game: "big2", resumeKey: "b2_watch_target", lobby: "/big2" }, useBig2Watch);
  const { target, account, toast, home, leave, onPick } = flow;
  const { view, closed, over } = flow.watch;
  useGameAudioSession(!!target);
  // 選玩家、等同意：大廳 A（同撿紅點、十三支觀戰）；進了牌桌交給 Big2WatchRoom
  const inTable = !!target && (!!view || !!closed);
  useBgm(inTable ? null : "lobby");
  const portrait = <PortraitHint label="返回大廳" onClick={home} />;

  if (target) {
    if (!view && !closed) return <><div className="b2-root b2-watch-loading" data-b2-watch-loading>進入觀戰中…</div>{portrait}</>;
    return (
      <>
        <Big2WatchRoom key={`${target.roomId}|${target.playerId}`} target={target} view={view} closed={closed} over={over} account={account ?? ""}
          onLeave={leave} onLobby={home} onPick={onPick} />
        <div className="th-watch-toast"><SpxToast text={toast?.text ?? null} /></div>
        {portrait}
      </>
    );
  }

  return (
    <>
      <SpectatePicker {...flow.pickerProps} lede="" watchLabel="進入觀戰" />
      {portrait}
    </>
  );
}
