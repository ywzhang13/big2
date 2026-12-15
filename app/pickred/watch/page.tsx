"use client";
// 撿紅點觀戰（阿妍規劃 B7、B8；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉3-2）。
//   ?code= 進來：選玩家、申請 → 那位玩家同意 → 觀戰（被看的那一家坐下方、手牌朝上，其他三家只有牌背；出牌、翻牌、結算、聊天互動、音樂音效同玩家；不能點牌、拖牌）→ 被收回／離開
//   選玩家、申請、等同意、重新整理接回、換人看是共用流程（useSpectateFlow，和十三支同一份）；牌桌和結算在 PrWatchRoom
//   從撿紅點大廳加入已經開局的房會轉來這裡（app/pickred/page.tsx）
import { SpxToast } from "@/components/mahjong/spectate/SpectateHost";
import SpectatePicker from "@/components/mahjong/spectate/SpectatePicker";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { useSpectateFlow } from "@/components/spectate/useSpectateFlow";
import PrWatchRoom from "@/components/pickred/PrWatchRoom";
import { usePickredWatch } from "@/components/pickred/usePickredWatch";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { useBgm } from "@/lib/bgm";
import "@/components/thirteen/thWatch.css";

export default function PickredWatchPage() {
  const flow = useSpectateFlow({ game: "pickred", resumeKey: "pr_watch_target", lobby: "/pickred" }, usePickredWatch);
  const { target, account, toast, home, leave, onPick } = flow;
  const { view, closed, sinkRef } = flow.watch;
  useGameAudioSession(!!target);
  // 選玩家、等同意：大廳 A（同十三支觀戰）；進了牌桌交給 PrWatchRoom
  const inTable = !!target && (!!view || !!closed);
  useBgm(inTable ? null : "lobby");
  const portrait = <PortraitHint label="返回大廳" onClick={home} />;

  if (target) {
    if (!view && !closed) return <><div className="pr-root pr-watch-loading" data-pr-watch-loading>進入觀戰中…</div>{portrait}</>;
    return (
      <>
        <PrWatchRoom key={`${target.roomId}|${target.playerId}`} target={target} view={view} closed={closed} sinkRef={sinkRef} account={account ?? ""}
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
