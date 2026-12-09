"use client";
// 撿紅點解散投票視窗（API.md 13.1；外觀照麻將的投票視窗）：全部照 state 的 leaveVote 畫，重新整理回來一樣。
//   ・別人發起：同意／不同意（投過的顯示「已同意」「已不同意」，可以改票：伺服器每人只留最後一票）
//   ・自己發起：等其他人；每 10 秒送一次「重新確認」（有人卡住超過 3 分鐘就不計他的票，伺服器重新判斷）
//   ・卡住的人列在下面「輪到他超過 3 分鐘未動作，不計票」
import { useEffect, useRef, useState } from "react";
import type { PrLeaveVote as Vote } from "./usePickredRoom";

/** 發起者重新確認的間隔 */
const CHECK_MS = 10000;

export default function PrLeaveVote({ vote, myId, mySeat, onVote, onCheck }: {
  vote: Vote; myId: string; mySeat: number;
  onVote: (approve: boolean) => Promise<{ ok: boolean; message?: string }>;
  onCheck: () => Promise<unknown>;
}) {
  const mine = vote.requesterSeat === mySeat;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // 呼叫端每次重畫都會給新的 onCheck（5 秒輪詢、動畫都會重畫）：放進 ref，計時器只跟著「是不是我發起的」建一次，不會被一直延後（審伯 R2）
  const checkRef = useRef(onCheck);
  useEffect(() => { checkRef.current = onCheck; }, [onCheck]);
  useEffect(() => {
    if (!mine) return;
    const t = setInterval(() => { if (!document.hidden) void checkRef.current(); }, CHECK_MS);
    return () => clearInterval(t);
  }, [mine]);
  const voted = vote.approvedIds.includes(myId) ? "yes" : vote.deniedIds.includes(myId) ? "no" : null;
  const mins = Math.round((vote.idleAfterSec ?? 180) / 60);
  const cast = async (approve: boolean) => {
    if (busy) return;
    setBusy(true); setErr("");
    const r = await onVote(approve);
    setBusy(false);
    if (!r.ok) setErr(r.message ?? "送出失敗，請再按一次");
  };
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[80] px-4" data-pr-leave={mine ? "wait" : "vote"}>
      <div className="bg-[#1a1408] border border-[#C9A96E]/30 rounded-2xl p-5 max-w-sm w-full shadow-2xl text-center">
        <h3 className="text-[#f0d68a] font-bold text-lg mb-2">{mine ? "等待其他玩家同意…" : `${vote.requesterName} 想解散房間`}</h3>
        {!mine && <p className="text-white/60 text-sm mb-1">同意的話這場結束，已打完的局會留紀錄</p>}
        <p className="text-white/40 text-xs mb-1" data-pr-leave-count>已同意：{vote.approvedCount} / {vote.needed}</p>
        {vote.idleSeats.length > 0 && (
          <ul className="mt-1 mb-2 space-y-1" aria-label="不計票的玩家">
            {vote.idleSeats.map((p) => (
              <li key={p.seat} data-pr-leave-idle={p.seat} className="inline-flex items-center gap-1.5 mx-1 px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[11px] text-white/55">
                <span className="text-white/75 max-w-[7em] truncate">{p.name}</span>
                <span>輪到他超過 {mins} 分鐘未動作，不計票</span>
              </li>
            ))}
          </ul>
        )}
        {mine && vote.deniedCount > 0 && <p className="text-red-400 text-sm">已有玩家不同意</p>}
        {!mine && (
          <div className="flex gap-3 mt-3">
            <button disabled={busy} onClick={() => void cast(false)} data-pr-vote="no"
              className={`flex-1 py-3 rounded-xl font-bold ${voted === "no" ? "bg-white/25 text-white" : "bg-white/10 text-white/70"}`}>{voted === "no" ? "已不同意" : "不同意"}</button>
            <button disabled={busy} onClick={() => void cast(true)} data-pr-vote="yes"
              className={`flex-1 py-3 rounded-xl font-bold ${voted === "yes" ? "bg-[#8a7346] text-[#0f2a1a]" : "bg-[#C9A96E] text-[#0f2a1a]"}`}>{voted === "yes" ? "已同意" : "同意"}</button>
          </div>
        )}
        {err && <p className="text-red-400 text-sm mt-2" role="alert">{err}</p>}
      </div>
    </div>
  );
}
