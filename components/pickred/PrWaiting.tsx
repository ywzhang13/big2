"use client";
// 撿紅點等人（照十三支 ThWaiting）：共用的等人畫面＋開局確認（四家都同意才發牌；10 秒倒數）。
//   撿紅點沒有 tick：倒數到 0 就重抓 state（伺服器照時間判斷，四家都能按取消）
import { useEffect, useRef, useState } from "react";
import GameToast from "@/components/gameLobby/GameToast";
import { KickNote, WaitingRoom } from "@/components/gameLobby/GameLobby";
import type { KickEvent, KickResult } from "@/components/gameLobby/kick";
import StartConfirm from "@/components/gameLobby/StartConfirm";
import { START_CONFIRM_MS } from "@/lib/lobby/startConfirm";
import { confirmSeats, lastConfirmNote, secondsLeftOf } from "@/components/thirteen/ThWaiting";
import type { ThWaitingView } from "@/components/thirteen/useThirteenRoom";
import type { PrWaitingView } from "./usePickredRoom";

export function prSummary(v: PrWaitingView): string[] {
  return [`${v.settings.rounds} 輪・${v.settings.rounds * 4} 局`, `底分 ${v.settings.baseScore}`, `130 分加倍 ${v.settings.double130 ? "開" : "關"}`];
}

type R = { ok: boolean; message?: string };
export default function PrWaiting({ view, myPlayerId, clockSkew, onStart, onLeave, onAgree, onCancel, onTimeUp, onKick, kickEvent }: {
  view: PrWaitingView; myPlayerId: string; clockSkew: number;
  onStart: () => Promise<R>; onLeave: () => Promise<R>;
  onAgree: (confirmId: string) => Promise<R>; onCancel: (confirmId: string) => Promise<R>;
  onTimeUp: () => void; onKick: (targetPlayerId: string) => Promise<KickResult>; kickEvent: KickEvent | null;
}) {
  const sc = view.startConfirm ?? null;
  const isHost = view.hostId === myPlayerId;
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [errO, setErr] = useState<{ deadline: number | null; msg: string } | null>(null);
  const firedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!sc) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [sc]);
  const secs = sc ? secondsLeftOf(sc.deadline, now, clockSkew) : 0;
  useEffect(() => {
    if (sc && secs === 0 && firedFor.current !== sc.deadline) { firedFor.current = sc.deadline; onTimeUp(); }
  }, [sc, secs, onTimeUp]);
  const deadline = sc?.deadline ?? null;
  const err = errO && errO.deadline === deadline ? errO.msg : null;
  const run = async (fn: () => Promise<R>) => {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) setErr({ deadline, msg: r.message ?? "送出失敗，請再按一次" });
  };
  // 十三支的小工具只看 seats、startConfirm、lastStartConfirm、hostId，兩邊格式一樣
  const tv = view as unknown as ThWaitingView;
  const note = lastConfirmNote(tv, myPlayerId);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <>
      <WaitingRoom game="pickred" className="mjl" code={view.code} inviteUrl={`${origin}/pickred#room=${view.code}`}
        summary={prSummary(view)} isHost={isHost} onStart={onStart} onLeave={onLeave} onKick={isHost && !sc ? onKick : undefined}
        seats={view.seats.map((s) => ({ id: s.playerId, seat: s.seat, name: s.name, avatarUrl: s.avatarUrl ?? null, me: s.playerId === myPlayerId, host: s.playerId === view.hostId }))} />
      {note && <GameToast role="status" data-pr-start-note={view.lastStartConfirm?.reason}>{note}</GameToast>}
      <KickNote ev={kickEvent} />
      {sc && (
        <StartConfirm seats={confirmSeats(tv, myPlayerId)} secondsLeft={secs} totalSeconds={START_CONFIRM_MS / 1000} busy={busy} error={err}
          onAgree={() => void run(() => onAgree(sc.id))} onCancel={() => void run(() => onCancel(sc.id))} />
      )}
    </>
  );
}
