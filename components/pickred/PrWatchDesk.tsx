"use client";
// 撿紅點觀戰者的牌桌（阿妍規劃 B7）：和玩家同一張 PrTable，照觀戰畫面 API 的 view 畫（dispFromView，human＝false：不能點、不能拖、沒有可吃的金框）。
//   被看的那一家坐下方、手牌朝上；其他三家只有牌背和張數（伺服器本來就只給張數）。沒有切牌、重洗等操作層。
//   每次拿到新的 view 就換畫面；同一張牌換位置（被看那家出牌到海底）照 PrTable 的 FLIP 補動畫，新出現的牌直接出現。
//   點別家名牌＝換人看（onPick；要那家也同意，由 useSpectateFlow 檢查）
import { useEffect, useState } from "react";
import PrTable, { EASE_OUT, type Motion } from "./PrTable";
import { dispFromView, emptyDisp, type Disp } from "./disp";
import type { Seat } from "@/lib/pickred";
import { preloadFaces, stageStyle, type PrStage } from "./desk";
import type { PrWatchView } from "./usePickredWatch";
import "./pickred.css";

const STILL: Motion = { dur: 0, ease: EASE_OUT };
const noop = () => {};

/** 只有玩家才有的提示不顯示；觀戰者看得到的狀態提示照玩家畫面的句子 */
function noteOf(v: PrWatchView): string | null {
  const ph = v.hand?.phase;
  if (ph === "cut") return "莊家切牌中";
  if (ph === "redeal") return "等待玩家操作";
  if (ph === "anomaly") return "這局異常，不結算";
  return null;
}

export default function PrWatchDesk({ view, stage, onPick }: { view: PrWatchView; stage: PrStage; onPick?: (seat: number) => void }) {
  const seat = view.target.seat as Seat;
  const [frame, setFrame] = useState<{ view: PrWatchView | null; disp: Disp; motion: Motion }>(() => ({ view: null, disp: emptyDisp(seat, view.hand?.dealer ?? 0), motion: STILL }));
  if (frame.view !== view) {
    const h = view.hand, prev = frame.disp.me === seat ? frame.disp : null;
    setFrame({ view, disp: h ? dispFromView(h, prev, false) : emptyDisp(seat, view.match?.dealer ?? 0), motion: prev && frame.view ? { dur: 320, ease: EASE_OUT } : STILL });
  }
  useEffect(() => { void preloadFaces(); }, []);

  const names = [0, 1, 2, 3].map((s) => view.players.find((p) => p.seat === s)?.name ?? "");
  const avatars = [0, 1, 2, 3].map((s) => view.players.find((p) => p.seat === s)?.avatarUrl ?? null);
  const viewers = [0, 1, 2, 3].map((s) => { const id = view.players.find((p) => p.seat === s)?.playerId; return id ? view.spectatorCounts[id] ?? 0 : 0; });
  const handNo = view.hand?.handNo ?? view.match?.handNo ?? 1;
  const info = `第 ${Math.ceil(handNo / 4)} 輪・第 ${((handNo - 1) % 4) + 1}／4 局　底分 ${view.settings.baseScore}`;
  return (
    <div className="pr-root" data-pr-phase={view.hand?.phase} data-pr-viewer={seat} data-pr-sv={view.sv} data-pr-watch>
      <div className="pr-stage is-land" style={stageStyle(stage)}>
        <PrTable disp={frame.disp} orient={stage.orient} motion={frame.motion} totals={view.match?.totals ?? [0, 0, 0, 0]} info={info} note={noteOf(view)} pops={{}} tongsha={null} pileFx={null}
          names={names} avatars={avatars} viewers={viewers} onPick={onPick} onHand={noop} onSea={noop} onDrop={noop} />
      </div>
    </div>
  );
}
