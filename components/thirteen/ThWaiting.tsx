"use client";
// 十三支等人：用三款共用的等人畫面（components/gameLobby，小宜〈共用開房流程 v1.1〉§7）
//   房號＋複製邀請連結、設定摘要（局數、理牌秒數、底分）、四列座位（大頭照、自己金色、「房主」）、房主滿 4 人開始、退出房間
// 開局確認（老闆 2026-11-20；老柯〈十三支開局確認 API〉）：房主按開始後蓋一層共用的 StartConfirm（四家小牌子、10 秒倒數、同意／取消），
//   四家都同意伺服器就發牌（畫面跟著狀態換成理牌）；時間到有人沒按就回等人，上面一條提示「○○ 沒按同意」，房主的開始鈕照常可以再按。
//   全部照 GET state 的 startConfirm、lastStartConfirm 畫（廣播只當「該重抓了」），重新整理也一樣
import { useEffect, useRef, useState } from "react";
import GameToast from "@/components/gameLobby/GameToast";
import { KickNote, WaitingRoom } from "@/components/gameLobby/GameLobby";
import type { KickEvent, KickResult } from "@/components/gameLobby/kick";
import StartConfirm, { secondsLeftOf, type StartConfirmSeat } from "@/components/gameLobby/StartConfirm";
import { startConfirmNote, startConfirmSeats, type ConfirmPlayer } from "@/components/gameLobby/startConfirmView";
import { START_CONFIRM_MS } from "@/lib/lobby/startConfirm";
import { holdRevealEarly } from "./ThRevealFx";
import type { ThWaitingView } from "./useThirteenRoom";

/** 房間模式的名稱（和大廳開房選項 ThLobby TH_SECTIONS「模式」的 labels 一樣，tests/_thirteen-room-ui.ts 核對） */
export const MODE_LABEL: Record<number, string> = { 0: "彩金模式", 1: "鬼牌模式" };
/** 設定摘要：舊房（伺服器補 baseScore 1）不顯示底分；最後是房間模式（決策 115，文字同大廳開房選項；沒帶 mode 的舊房＝彩金模式） */
export function waitingSummary(view: ThWaitingView): string[] {
  return [`${view.settings.totalHands}局`, `理牌 ${view.settings.arrangeSec} 秒`, ...(view.baseScore !== undefined && view.baseScore > 1 ? [`底分 ${view.baseScore}`] : []),
    MODE_LABEL[view.mode === "ghost" ? 1 : 0]];
}

/** 開局確認的四家小牌子、上一次沒開成的提示：四款共用（components/gameLobby/startConfirmView.ts），這裡把十三支的等人資料（撿紅點也用）換成共用的參數 */
const confirmPlayers = (view: ThWaitingView): ConfirmPlayer[] => view.seats.map((s) => ({ id: s.playerId, name: s.name, seat: s.seat }));
export const confirmSeats = (view: ThWaitingView, myPlayerId: string): StartConfirmSeat[] => startConfirmSeats(confirmPlayers(view), view.startConfirm?.readyIds ?? [], myPlayerId);
export const lastConfirmNote = (view: ThWaitingView, myPlayerId: string): string | null =>
  startConfirmNote(view.lastStartConfirm, !!view.startConfirm, confirmPlayers(view), myPlayerId, view.hostId === myPlayerId);
/** 剩幾秒：和 StartConfirm 同一份 */
export { secondsLeftOf };

const NOOP = async () => ({ ok: true });
export default function ThWaiting({ view, myPlayerId, clockSkew = 0, onStart, onLeave, onAgree = NOOP, onCancel = NOOP, onTimeUp, onKick, kickEvent = null }: {
  view: ThWaitingView;
  myPlayerId: string;
  /** 伺服器時間 − 本機時間（毫秒） */
  clockSkew?: number;
  onStart: () => Promise<{ ok: boolean; message?: string }>;
  onLeave: () => Promise<{ ok: boolean; message?: string }>;
  /** 同意、取消都帶這一輪的確認編號（startConfirm.id） */
  onAgree?: (confirmId: string) => Promise<{ ok: boolean; message?: string }>;
  onCancel?: (confirmId: string) => Promise<{ ok: boolean; message?: string }>;
  /** 倒數到 0：請伺服器判斷（POST tick），回到等人或開局都照伺服器 */
  onTimeUp?: () => void;
  /** 房主踢人（帶對方的玩家 id）；只有房主、還沒進開局確認時才給畫面 */
  onKick?: (targetPlayerId: string) => Promise<KickResult>;
  /** 有人被房主請出房間的推播（別人被踢：上方提示） */
  kickEvent?: KickEvent | null;
}) {
  const sc = view.startConfirm ?? null;
  const isHost = view.hostId === myPlayerId;
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [errO, setErr] = useState<{ deadline: number | null; msg: string } | null>(null); // 錯誤記著是哪一次確認的：換一次確認就不再顯示
  const firedFor = useRef<number | null>(null); // 同一個截止時間只叫一次 tick
  useEffect(() => holdRevealEarly(), []); // 等人時先抓亮牌音效、牌型配音、彈孔圖（阿妍〈預先載入素材〉卡 C）；離房就停（審伯 R1）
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
  const run = async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) setErr({ deadline, msg: r.message ?? "送出失敗，請再按一次" });
  };
  const note = lastConfirmNote(view, myPlayerId);
  return (
    <>
      <WaitingRoom game="thirteen" className="mjl" code={view.code} inviteUrl={typeof window === "undefined" ? `/thirteen#room=${view.code}` : `${window.location.origin}/thirteen#room=${view.code}`}
        summary={waitingSummary(view)} isHost={isHost} onStart={onStart} onLeave={onLeave}
        onKick={isHost && !sc ? onKick : undefined}
        seats={view.seats.map((s) => ({ id: s.playerId, seat: s.seat, name: s.name, avatarUrl: s.avatarUrl ?? null, me: s.playerId === myPlayerId, host: s.playerId === view.hostId }))} />
      {note && <GameToast role="status" data-th-start-note={view.lastStartConfirm?.reason}>{note}</GameToast>}
      <KickNote ev={kickEvent} />
      {sc && (
        <StartConfirm seats={confirmSeats(view, myPlayerId)} secondsLeft={secs} totalSeconds={START_CONFIRM_MS / 1000} busy={busy} error={err}
          onAgree={() => void run(() => onAgree(sc.id))} onCancel={() => void run(() => onCancel(sc.id))} />
      )}
    </>
  );
}
