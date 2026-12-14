"use client";

// 「這場已結束」：房間關閉後（打完、解散、重新整理、用房號加入已刪的房）顯示總輸贏和回大廳。
// 沒有總結算時只顯示標題。
// RoomGone：十三支、大老二、撿紅點沒有分數可列時（一局都沒打完就解散、重新整理時房間已經不在）共用的一頁：一行標題＋回自己的大廳。

import type { RoomClosedInfo } from "@/hooks/roomClosed";

export default function RoomClosed({ info, onGoHome }: { info: RoomClosedInfo; onGoHome: () => void }) {
  const rows = [...info.players].sort((a, b) => b.totalScore - a.totalScore);
  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4"
      style={{ background: "radial-gradient(ellipse at center, #1a3f25 0%, #0f2a1a 60%, #091a10 100%)" }}
    >
      <div
        className="w-full max-w-sm rounded-2xl p-4 flex flex-col gap-3"
        style={{
          background: "linear-gradient(145deg, rgba(42,31,14,.96), rgba(15,14,8,.96))",
          border: "1px solid rgba(201,169,110,.45)",
          boxShadow: "0 8px 32px rgba(0,0,0,.6)",
          maxHeight: "100%",
        }}
      >
        <div className="flex items-center justify-center gap-2">
          <h2 className="text-lg font-bold text-[#f0d68a]">這場已結束</h2>
          {info.endReason === "dissolved" && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white/10 text-white/70">中途解散</span>
          )}
        </div>
        {rows.length > 0 && (
          <div className="flex flex-col gap-1">
            {rows.map((p) => (
              <div key={p.seat} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-white/5">
                <span className="text-sm font-bold text-white/80 truncate">{p.playerName}</span>
                <span
                  className="text-base font-black tabular-nums"
                  style={{ color: p.totalScore > 0 ? "#4ade80" : p.totalScore < 0 ? "#f87171" : "rgba(255,255,255,.5)" }}
                >
                  {p.totalScore > 0 ? "+" : ""}
                  {p.totalScore}
                </span>
              </div>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={onGoHome}
          className="h-11 btn-gold active:scale-95 transition-all"
        >
          回大廳
        </button>
      </div>
    </div>
  );
}

/** attrs：各款自己的測試用標記（按鈕上） */
export function RoomGone({ title, backLabel, onBack, attrs }: { title: string; backLabel: string; onBack: () => void; attrs?: Record<`data-${string}`, string> }) {
  return (
    // fixed：蓋滿整個螢幕，左右瀏海區不露出網頁底色
    <div className="mjl fixed inset-0 flex flex-col bg-[#1b1614] items-center justify-center px-6" data-room-gone>
      <div className="flex flex-col items-center gap-6 w-full max-w-sm">
        <h2 className="text-xl font-bold text-[#f0d68a] font-heading">{title}</h2>
        <button type="button" className="w-full h-12 text-base btn-gold active:scale-95 transition-all" onClick={onBack} {...attrs}>{backLabel}</button>
      </div>
    </div>
  );
}
