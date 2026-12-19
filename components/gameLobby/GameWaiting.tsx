"use client";
// 撿紅點、十三支共用的等人開局頁（原本 ThWaiting、PrWaiting 各寫一份，撿紅點照抄十三支）：
//   共用的等人畫面（房號、邀請連結、設定摘要、四列座位、房主開始／踢人、退出）＋開局確認（四家小牌子、10 秒倒數、同意／取消）
//   ＋上一次沒開成的提示、有人被請出房間的提示。全部照 GET state 的 startConfirm、lastStartConfirm 畫，重新整理也一樣
// 各款不同的地方由呼叫端給：設定摘要（summary）、倒數到 0 要做什麼（onTimeUp：十三支請伺服器推進，撿紅點只重抓狀態）、
//   提示上的測試標記名稱（noteAttr）；十三支等人時先載亮牌素材留在 ThWaiting
import { useEffect, useRef, useState, type ReactNode } from "react";
import GameToast from "./GameToast";
import { KickNote, WaitingRoom } from "./GameLobby";
import type { KickEvent, KickResult } from "./kick";
import StartConfirm, { secondsLeftOf } from "./StartConfirm";
import { startConfirmNote, startConfirmSeats, type ConfirmPlayer, type LastStartConfirmLike } from "./startConfirmView";
import { START_CONFIRM_MS } from "@/lib/lobby/startConfirm";

type R = { ok: boolean; message?: string };
/** 兩款伺服器回的等人資料共同的部分（十三支 ThWaitingView、撿紅點 PrWaitingView） */
export interface WaitingStartView {
  code: string;
  hostId: string;
  seats: { seat: number; name: string; playerId: string; avatarUrl?: string | null }[];
  startConfirm?: { id: string; readyIds: string[]; deadline: number } | null;
  lastStartConfirm?: LastStartConfirmLike | null;
}

const NOOP = async (): Promise<R> => ({ ok: true });
export default function GameWaiting({ game, view, summary, noteAttr, myPlayerId, clockSkew = 0, onStart, onLeave, onAgree = NOOP, onCancel = NOOP, onTimeUp, onKick, kickEvent = null, watch }: {
  game: "thirteen" | "pickred";
  view: WaitingStartView;
  /** 設定摘要（各款自己排） */
  summary: string[];
  /** 上一次沒開成的提示上掛的標記（值是 lastStartConfirm.reason） */
  noteAttr: "data-th-start-note" | "data-pr-start-note";
  myPlayerId: string;
  /** 伺服器時間 − 本機時間（毫秒） */
  clockSkew?: number;
  onStart: () => Promise<R>;
  onLeave: () => Promise<R>;
  /** 同意、取消都帶這一輪的確認編號（startConfirm.id） */
  onAgree?: (confirmId: string) => Promise<R>;
  onCancel?: (confirmId: string) => Promise<R>;
  /** 倒數到 0（同一個截止時間只叫一次） */
  onTimeUp?: () => void;
  /** 房主踢人（帶對方的玩家 id）；只有房主、還沒進開局確認時才給畫面 */
  onKick?: (targetPlayerId: string) => Promise<KickResult>;
  /** 有人被房主請出房間的推播（別人被踢：上方提示） */
  kickEvent?: KickEvent | null;
  /** 觀戰區（決策 287 F4），原樣交給 WaitingRoom */
  watch?: ReactNode;
}) {
  const sc = view.startConfirm ?? null;
  const isHost = view.hostId === myPlayerId;
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [errO, setErr] = useState<{ deadline: number | null; msg: string } | null>(null); // 錯誤記著是哪一次確認的：換一次確認就不再顯示
  const firedFor = useRef<number | null>(null); // 同一個截止時間只叫一次
  useEffect(() => {
    if (!sc) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [sc]);
  const secs = sc ? secondsLeftOf(sc.deadline, now, clockSkew) : 0;
  useEffect(() => {
    if (sc && secs === 0 && firedFor.current !== sc.deadline) { firedFor.current = sc.deadline; onTimeUp?.(); }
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
  const players: ConfirmPlayer[] = view.seats.map((s) => ({ id: s.playerId, name: s.name, seat: s.seat }));
  const note = startConfirmNote(view.lastStartConfirm, !!sc, players, myPlayerId, isHost);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <>
      <WaitingRoom game={game} className="mjl" code={view.code} inviteUrl={`${origin}/${game}#room=${view.code}`}
        summary={summary} isHost={isHost} onStart={onStart} onLeave={onLeave} watch={watch}
        onKick={isHost && !sc ? onKick : undefined}
        seats={view.seats.map((s) => ({ id: s.playerId, seat: s.seat, name: s.name, avatarUrl: s.avatarUrl ?? null, me: s.playerId === myPlayerId, host: s.playerId === view.hostId }))} />
      {note && <GameToast role="status" {...{ [noteAttr]: view.lastStartConfirm?.reason }}>{note}</GameToast>}
      <KickNote ev={kickEvent} />
      {sc && (
        <StartConfirm seats={startConfirmSeats(players, sc.readyIds, myPlayerId)} secondsLeft={secs} totalSeconds={START_CONFIRM_MS / 1000} busy={busy} error={err}
          onAgree={() => void run(() => onAgree(sc.id))} onCancel={() => void run(() => onCancel(sc.id))} />
      )}
    </>
  );
}
