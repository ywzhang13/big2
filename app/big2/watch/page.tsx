"use client";
// 大老二觀戰（阿妍規劃 B10；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉2-2）。
//   ?code= 進來：選玩家、申請 → 那位玩家同意 → 觀戰（被看的那一家坐下方、手牌朝上，其他三家只有牌背和張數；出牌、Pass 即時更新；沒有出牌、Pass 鈕，手牌不能點）→ 被收回／離開
//   選玩家、申請、等同意、重新整理接回、換人看是共用流程（useSpectateFlow，和十三支、撿紅點同一份）；每局結算、總結算、聊天互動、音樂在下一張（B11）
import { useEffect, type CSSProperties } from "react";
import { SpxToast } from "@/components/mahjong/spectate/SpectateHost";
import SpectatePicker from "@/components/mahjong/spectate/SpectatePicker";
import { EyeIcon } from "@/components/mahjong/MjIcons";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { RoomGone } from "@/components/RoomClosed";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import { useSpectateFlow } from "@/components/spectate/useSpectateFlow";
import Big2Table from "@/components/big2/Big2Table";
import { useBig2Watch, watchTableState } from "@/components/big2/useBig2Watch";
import { useStageOnly } from "@/components/big2/useFitStage";
import "@/components/thirteen/thWatch.css";

const noPlay = () => ({ success: false });
const noop = () => {};

export default function Big2WatchPage() {
  const flow = useSpectateFlow({ game: "big2", resumeKey: "b2_watch_target", lobby: "/big2" }, useBig2Watch);
  const { target, toast, home, leave, onPick } = flow;
  const { view, closed } = flow.watch;
  const stage = useStageOnly(); // 瀏海標記由牌桌負責；「觀戰中」「離開觀戰」跟著舞台定位
  useEffect(() => { applyFelt(loadFelt(), false); }, []);
  const portrait = <PortraitHint label="返回大廳" onClick={home} />;

  if (target) {
    // 整場結束（打完、中途解散）：總結算在 B11，這張先回大廳
    if (closed) return <><RoomGone title={closed.endReason === "dissolved" ? "房間已解散" : "這場已經結束"} backLabel="回大老二大廳" onBack={home} attrs={{ "data-big2-back-lobby": "" }} />{portrait}</>;
    if (!view) return <><div className="b2-root b2-watch-loading" data-b2-watch-loading>進入觀戰中…</div>{portrait}</>;
    const watched = view.players.find((p) => p.id === view.target.playerId);
    return (
      <>
        <Big2Table key={`${target.roomId}|${target.playerId}`} state={watchTableState(view)} baseScore={view.baseScore}
          hands={view.handNo !== null && view.totalHands !== null ? { handNo: view.handNo, totalHands: view.totalHands } : null}
          viewers={view.spectatorCounts} watch={{ onPick }} myName={watched?.name ?? view.target.name} onPlay={noPlay} onPass={noop} />
        {/* 放在 .b2-root 外面（fixed，照舞台座標換算，big2.css .b2-watch-*）：舞台有 transform，小螢幕時字和按鈕不能跟著縮 */}
        <div className="b2-spx" data-b2-watch={view.target.seat} data-b2-sv={view.sv} style={{ "--b2-x": `${stage.x}px`, "--b2-y": `${stage.y}px`, "--b2-s": stage.s, "--b2-el": `${stage.fill.el}px`, "--b2-er": `${stage.fill.er}px` } as CSSProperties}>
          <div className="th-watch-tag b2-watch-tag" data-th-watching={target.seat}><EyeIcon size={16} />觀戰中</div>
          <button type="button" className="th-watch-leave b2-watch-leave" onClick={leave} data-th-watch-leave="">離開觀戰</button>
        </div>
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
