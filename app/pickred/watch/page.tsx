"use client";
// 撿紅點觀戰（阿妍規劃 B7；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉3-2）。
//   ?code= 進來：選玩家、申請 → 那位玩家同意 → 觀戰（被看的那一家坐下方、手牌朝上，其他三家只有牌背；出牌、翻牌即時更新；不能點牌、拖牌）→ 被收回／離開
//   選玩家、申請、等同意、重新整理接回、換人看是共用流程（useSpectateFlow，和十三支同一份）；每局結算、總結算、聊天互動、音樂在下一張（B8）
import { useEffect } from "react";
import { SpxToast } from "@/components/mahjong/spectate/SpectateHost";
import SpectatePicker from "@/components/mahjong/spectate/SpectatePicker";
import { EyeIcon } from "@/components/mahjong/MjIcons";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { RoomGone } from "@/components/RoomClosed";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import { useSpectateFlow } from "@/components/spectate/useSpectateFlow";
import PrWatchDesk from "@/components/pickred/PrWatchDesk";
import { usePickredWatch } from "@/components/pickred/usePickredWatch";
import { stageVars, useStage } from "@/components/pickred/desk";
import "@/components/thirteen/thWatch.css";

export default function PickredWatchPage() {
  const flow = useSpectateFlow({ game: "pickred", resumeKey: "pr_watch_target", lobby: "/pickred" }, usePickredWatch);
  const { target, toast, home, leave, onPick } = flow;
  const { view, closed } = flow.watch;
  const stage = useStage(); // 一個畫面只掛一個（裡面會標瀏海在哪邊），牌桌和「觀戰中」「離開觀戰」共用
  useEffect(() => { applyFelt(loadFelt(), false); }, []);
  const portrait = <PortraitHint label="返回大廳" onClick={home} />;

  if (target) {
    // 整場結束（打完、中途解散）：總結算在 B8，這張先回大廳
    if (closed) return <><RoomGone title={closed.endReason === "dissolved" ? "房間已解散" : "這場已經結束"} backLabel="回撿紅點大廳" onBack={home} attrs={{ "data-pr-lobby": "" }} />{portrait}</>;
    if (!view) return <div className="pr-root pr-watch-loading" data-pr-watch-loading>進入觀戰中…</div>;
    return (
      <>
        <PrWatchDesk view={view} stage={stage} onPick={onPick} />
        {/* 「觀戰中」在選單鈕正下方、「離開觀戰」在右上角：照舞台座標換算（pickred.css .pr-watch-*），放在 .pr-root 外面才不會被按鈕重設蓋掉樣式 */}
        <div className="pr-spx" style={stageVars(stage)}>
          <div className="th-watch-tag pr-watch-tag" data-th-watching={target.seat}><EyeIcon size={16} />觀戰中</div>
          <button type="button" className="th-watch-leave pr-watch-leave" onClick={leave} data-th-watch-leave="">離開觀戰</button>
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
