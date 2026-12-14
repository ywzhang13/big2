"use client";
// 解散房間的確認框和投票視窗（各款共用；從撿紅點抽出來，外觀和行為不變）。只負責畫，投票資料和送出由遊戲傳進來；麻將叫「離開」，文字由它自己帶。
// 放在牌桌舞台（.pr-root 這類會重設按鈕樣式、等比縮放的容器）外面：兩個都是 fixed 蓋滿整個畫面。
// 投票視窗全部照伺服器的投票資料畫，重新整理回來一樣：
//   ・別人發起：同意／不同意（投過的顯示「已同意」「已不同意」，可以改票：伺服器每人只留最後一票）
//   ・自己發起：等其他人；每 10 秒送一次「重新確認」（有人卡住超過 3 分鐘就不計他的票，伺服器重新判斷）
//   ・卡住的人列在下面「輪到他超過 3 分鐘未動作，不計票」
import { useEffect, useRef, useState } from "react";

/** 伺服器給的投票狀態 */
export interface LeaveVoteState {
  requesterSeat: number; requesterName: string; approvedIds: string[]; deniedIds: string[];
  needed: number; approvedCount: number; deniedCount: number;
  /** 輪到他卻太久沒動作、不計票的人；idleAfterSec＝多久算太久 */
  idleSeats: { seat: number; name: string }[]; idleAfterSec: number;
}

/** 發起者重新確認的間隔 */
const CHECK_MS = 10000;

/** 「解散房間？」確認框 */
export function LeaveConfirm({ title = "解散房間？", note = "其他玩家都同意才會解散；已打完的局會留紀錄", go = "發起解散", onCancel, onConfirm }: {
  title?: string; note?: string; go?: string; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[80] px-4" data-lv="ask">
      <div className="bg-[#1a1408] border border-[#C9A96E]/30 rounded-2xl p-5 max-w-sm w-full shadow-2xl">
        <h3 className="text-[#f0d68a] font-bold text-lg text-center mb-2">{title}</h3>
        <p className="text-white/60 text-sm text-center mb-4">{note}</p>
        <div className="flex gap-3">
          <button onClick={onCancel} className="flex-1 py-[11px] btn-line">取消</button>
          <button onClick={onConfirm} data-lv-go className="flex-1 px-px py-3 btn-gold">{go}</button>
        </div>
      </div>
    </div>
  );
}

export default function LeaveVote({ vote, myId, mySeat, ask = "想解散房間", note = "同意的話這場結束，已打完的局會留紀錄", idleLead = "輪到他", onVote, onCheck, onClose }: {
  vote: LeaveVoteState; myId: string; mySeat: number;
  /** 別人發起時的標題（接在名字後面）和說明 */
  ask?: string; note?: string;
  /** 不計票那一行的開頭；沒有輪流的遊戲（十三支）給空字串 */
  idleLead?: string;
  onVote: (approve: boolean) => Promise<{ ok: boolean; message?: string }>;
  onCheck: () => Promise<unknown>;
  /** 發起人可以先收起等待視窗（有倒數的遊戲）；不給＝沒有「關閉」 */
  onClose?: () => void;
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
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[80] px-4" data-lv={mine ? "wait" : "vote"}>
      <div className="bg-[#1a1408] border border-[#C9A96E]/30 rounded-2xl p-5 max-w-sm w-full shadow-2xl text-center">
        <h3 className="text-[#f0d68a] font-bold text-lg mb-2">{mine ? "等待其他玩家同意…" : `${vote.requesterName} ${ask}`}</h3>
        {!mine && <p className="text-white/60 text-sm mb-1">{note}</p>}
        <p className="text-white/40 text-xs mb-1" data-lv-count>已同意：{vote.approvedCount} / {vote.needed}</p>
        {vote.idleSeats.length > 0 && (
          <ul className="mt-1 mb-2 space-y-1" aria-label="不計票的玩家">
            {vote.idleSeats.map((p) => (
              <li key={p.seat} data-lv-idle={p.seat} className="inline-flex items-center gap-1.5 mx-1 px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[11px] text-white/55">
                <span className="text-white/75 max-w-[7em] truncate">{p.name}</span>
                <span>{idleLead}超過 {mins} 分鐘未動作，不計票</span>
              </li>
            ))}
          </ul>
        )}
        {mine && vote.deniedCount > 0 && <p className="text-red-400 text-sm">已有玩家不同意</p>}
        {!mine && (
          <div className="flex gap-3 mt-3">
            <button disabled={busy} onClick={() => void cast(false)} data-lv-vote="no"
              className={`flex-1 ${voted === "no" ? "px-px py-3 rounded-xl font-bold bg-white/25 text-white" : "py-[11px] btn-line"}`}>{voted === "no" ? "已不同意" : "不同意"}</button>
            <button disabled={busy} onClick={() => void cast(true)} data-lv-vote="yes"
              className={`flex-1 px-px py-3 ${voted === "yes" ? "rounded-xl font-bold bg-[#8a7346] text-(--gold-ink)" : "btn-gold"}`}>{voted === "yes" ? "已同意" : "同意"}</button>
          </div>
        )}
        {mine && onClose && <button onClick={onClose} data-lv-close className="w-full mt-3 py-[11px] btn-line">關閉</button>}
        {err && <p className="text-red-400 text-sm mt-2" role="alert">{err}</p>}
      </div>
    </div>
  );
}
