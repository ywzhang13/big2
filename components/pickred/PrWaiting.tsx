"use client";
// 撿紅點等人：用共用的等人開局頁（components/gameLobby/GameWaiting，十三支也用；四家都同意才發牌；10 秒倒數）。
//   撿紅點自己的：設定摘要（prSummary）；沒有 tick，倒數到 0 就重抓 state（伺服器照時間判斷，四家都能按取消）
import type { ReactNode } from "react";
import GameWaiting from "@/components/gameLobby/GameWaiting";
import type { KickEvent, KickResult } from "@/components/gameLobby/kick";
import type { PrWaitingView } from "./usePickredRoom";

export function prSummary(v: PrWaitingView): string[] {
  return [`${v.settings.rounds} 輪・${v.settings.rounds * 4} 局`, `底分 ${v.settings.baseScore}`, `130 分加倍 ${v.settings.double130 ? "開" : "關"}`];
}

type R = { ok: boolean; message?: string };
export default function PrWaiting({ view, myPlayerId, clockSkew, onStart, onLeave, onAgree, onCancel, onTimeUp, onKick, kickEvent, watch }: {
  view: PrWaitingView; myPlayerId: string; clockSkew: number;
  onStart: () => Promise<R>; onLeave: () => Promise<R>;
  onAgree: (confirmId: string) => Promise<R>; onCancel: (confirmId: string) => Promise<R>;
  onTimeUp: () => void; onKick: (targetPlayerId: string) => Promise<KickResult>; kickEvent: KickEvent | null;
  /** 觀戰區（決策 287 F4） */
  watch?: ReactNode;
}) {
  return (
    <GameWaiting game="pickred" view={view} summary={prSummary(view)} noteAttr="data-pr-start-note" myPlayerId={myPlayerId} clockSkew={clockSkew}
      onStart={onStart} onLeave={onLeave} onAgree={onAgree} onCancel={onCancel} onTimeUp={onTimeUp} onKick={onKick} kickEvent={kickEvent} watch={watch} />
  );
}
