"use client";
// 十三支中途解散（決策 157、158）：選單「解散房間」→ 確認 → 四家投票，確認框和投票視窗用各款共用的 LeaveVote。
// 票數、不計票的人照伺服器狀態的 leaveRequest（重新整理、換到下一局、亮牌都一樣）；解散成立＝房間關閉，頁面照原本的關房畫面走。
// 和大老二、撿紅點不同：十三支理牌有倒數，視窗不能一直擋著 → 投完票、或發起人按「關閉」就收起來繼續玩；
//   要看票數、改票，再按一次選單的「解散房間」
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import GameToast from "@/components/gameLobby/GameToast";
import LeaveVote, { LeaveConfirm } from "@/components/gameLobby/LeaveVote";
import type { LeaveReply, ThGameView } from "./useThirteenRoom";

/** 沒做牌局動作多久不計票（秒）：lib/thirteen/flow.ts IDLE_VOTE_MS，狀態 API 沒有帶（測試核對兩邊一樣） */
export const IDLE_AFTER_SEC = 180;

export interface ThLeaveApi {
  requestLeave: () => Promise<LeaveReply>;
  voteLeave: (approve: boolean) => Promise<LeaveReply>;
  refetch: () => void;
}

/** view：牌局進行中的畫面，其他時候 null。回傳選單那一列，和要放在牌桌旁邊的視窗、短提示 */
export function useThLeave(view: ThGameView | null, myId: string, api: ThLeaveApi): { menuItems: { label: string; onClick: () => void; attr: string }[]; node: ReactNode } {
  const req = view?.leaveRequest ?? null, who = req?.requesterId ?? null;
  const [prevWho, setPrevWho] = useState<string | null>(null);
  /** 從選單按開：還沒有投票＝確認框，已經在投＝再叫出投票視窗 */
  const [opened, setOpened] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  // 投票開始、取消：視窗狀態重來（已經同意過的人重新整理，不用再跳一次）。還在打牌、投票卻不見了＝有人不同意（成立的話房間會關掉，不會走到這裡）
  if (who !== prevWho) {
    setPrevWho(who); setOpened(false); setHidden(who !== myId && !!req?.approvedBy.includes(myId));
    setToast(prevWho && !who && view ? { text: "有玩家不同意，繼續打牌" } : null);
  }
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const menuItems = useMemo(() => [{ label: "解散房間", onClick: () => setOpened(true), attr: "leave" }], []);
  const collapse = () => { setOpened(false); setHidden(true); };
  const ask = async () => {
    setOpened(false); setToast(null);
    const r = await api.requestLeave();
    if (!r.ok) setToast({ text: r.message ?? "現在不能解散", error: true });
  };
  const nameOf = (seat: number) => view?.players.find((p) => p.seat === seat)?.name ?? "";
  const by = view?.players.find((p) => p.id === who);
  const mySeat = view?.players.find((p) => p.id === myId)?.seat ?? -1;
  const node = view && (
    <Fragment key="th-leave">{/* 固定 key：理牌、牌桌、亮牌換畫面時視窗不重裝 */}
      {toast && <GameToast tone={toast.error ? "error" : "info"} role={toast.error ? "alert" : "status"} onClick={() => setToast(null)} data-th-leave-toast="">{toast.text}</GameToast>}
      {!req && opened && <LeaveConfirm onCancel={() => setOpened(false)} onConfirm={() => void ask()} />}
      {req && by && (opened || !hidden) && (
        <LeaveVote key={req.requesterId} myId={myId} mySeat={mySeat} idleLead=""
          vote={{
            requesterSeat: by.seat, requesterName: by.name, approvedIds: req.approvedBy, deniedIds: [], // 有效的不同意會直接取消投票
            needed: req.needed, approvedCount: req.approvedCount, deniedCount: 0,
            idleSeats: req.idleSeats.map((seat) => ({ seat, name: nameOf(seat) })), idleAfterSec: IDLE_AFTER_SEC,
          }}
          onVote={async (approve) => { const r = await api.voteLeave(approve); if (r.ok) collapse(); return r; }}
          onCheck={async () => api.refetch()} onClose={collapse} />
      )}
    </Fragment>
  );
  return { menuItems, node };
}
