"use client";
// 麻將觀戰：房間關掉後只用整場紀錄畫的總積分榜（阿妍〈麻將觀戰補強規劃〉M3）。
// 紀錄只有名字、總分（和 handStats），沒有牌，所以沒有「最後一局」分頁；按鈕只有「離開觀戰」。
// 名次、胡／放槍／自摸的畫法照 MjResultMobile 的總積分榜（胡＝扣掉自摸），外框用共用的 GameResultFrame。
import type { MatchRecordSummary } from "@/lib/records/types";
import GameResultFrame, { type GrRow } from "@/components/gameResult/GameResultFrame";

/** 總積分榜要用的那部分紀錄（410 回應的 record） */
export type MjWatchRecord = Pick<MatchRecordSummary, "players" | "handStats">;

export default function MjWatchFinal({ record, onLeave }: { record: MjWatchRecord; onLeave: () => void }) {
  const hs = record.handStats;
  const ranking = [...record.players].sort((a, b) => b.totalScore - a.totalScore);
  const rows: GrRow[] = ranking.map((p, i) => ({
    key: p.seat, rank: i, name: p.playerName, delta: p.totalScore,
    stats: hs ? [
      { label: "胡", value: Math.max(0, (hs.wins[p.seat] ?? 0) - (hs.selfDraws[p.seat] ?? 0)), attrs: { "data-hand-stat": p.seat } },
      { label: "放槍", value: hs.dealIns[p.seat] ?? 0 },
      { label: "自摸", value: hs.selfDraws[p.seat] ?? 0 },
    ] : undefined,
    attrs: { "data-mj-result-seat": p.seat },
  }));
  return (
    <GameResultFrame title="總積分榜" rows={rows}
      primary={{ label: "離開觀戰", onClick: onLeave, attrs: { "data-mj-result-leave": "" } }} attrs={{ "data-mj-result": "final", "data-mj-watch-final": "" }} />
  );
}
