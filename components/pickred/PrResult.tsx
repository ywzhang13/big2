"use client";
// 撿紅點每局結算、整場結算（老闆決策 21：外觀和麻將、十三支同一套）：外框用三款共用的 GameResultFrame（不改它），
//   左欄大標題、局數底分、有觸發的特殊項目（決策 9）、自己的明細；右欄四家一列：名字＋標記、這局吃到的所有牌（一組一組，有分的在前、
//   沒分的在後，中間一條線隔開）、乘過底分的輸贏和累計。整場結算照十三支：名次、名字、統計、總分。
import type { ReactNode } from "react";
import { type Card, type HandResult, type MatchState, type Seat } from "@/lib/pickred";
import GameResultFrame from "@/components/gameResult/GameResultFrame";
import { cardSrc } from "@/components/thirteen/cardArt";
import type { Card as ThCard } from "@/lib/thirteen";
import { SEAT_NAMES } from "./previewGame";
import { captureGroups } from "./disp";
import type { NextWait } from "./nextWait";

const src = (c: Card) => cardSrc({ ...c, deck: 1 } as ThCard);
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const KIND = { tongsha: "通殺", zero: "拚零分", doubleZero: "雙零分" } as const;

function Groups({ cards }: { cards: readonly Card[] }) {
  const { scored, blank } = captureGroups(cards);
  const grp = (g: Card[]) => (
    <span key={g[0].id} className="pr-res-grp" data-pr-grp={`${g[0].id}-${g[1].id}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {g.map((c) => <img key={c.id} src={src(c)} alt="" draggable={false} />)}
    </span>
  );
  return (
    <div className="pr-res-cards">
      {scored.map(grp)}
      {blank.length > 0 && <span className="pr-res-blank">{blank.map(grp)}</span>}
    </div>
  );
}

export function PrRoundResult({ r, captured, me, handNo, totals, last, onNext, names = SEAT_NAMES, wait, onWatchLeave }: {
  r: HandResult; captured: Card[][]; me: Seat; handNo: number;
  /** 這局記進去之前的累計 */
  totals: number[];
  last: boolean; onNext: () => void;
  /** 四家名字（正式房間用玩家暱稱；不給＝試玩頁的假名字） */
  names?: readonly string[];
  /** 等四家按「下一局」的狀態（正式房間）；不給＝試玩頁、最後一局：沒有小牌子 */
  wait?: NextWait;
  /** 觀戰者（B8，同十三支 ThRoundResult）：沒有「下一局」，主鈕換成「離開觀戰」（外框鈕）；最後一局照舊「看整場結算」（只換自己的畫面） */
  onWatchLeave?: () => void;
}) {
  const winners = new Set<number>();
  const bigs: string[] = [];
  for (const it of r.items) {
    if (it.key === "tongsha" || it.key === "zero") { winners.add(it.seat); bigs.push(KIND[it.key]); }
    else if (it.key === "doubleZero") { it.seats.forEach((s) => winners.add(s)); bigs.push(KIND.doubleZero); }
    else if (it.key === "double130") bigs.push("130 分加倍");
    // 雙紅五只在左欄明細那一行（老闆決策 31），不放標題下的章
  }
  const items = [
    { label: "吃到", value: r.raw[me], format: "plain" as const, unit: " 分" },
    { label: r.kind === "normal" ? (r.doubled ? "結算 ×2" : "結算") : KIND[r.kind], value: r.main[me] },
    ...(r.redFive !== null ? [{ label: "雙紅五", value: r.bonus[me] }] : []),
  ];
  const subs: ReactNode[] = bigs.length ? [<span key="b" className="pr-res-bigs">{bigs.map((b) => <span key={b} className="gr-mark hr">{b}</span>)}</span>] : [];
  return (
    <GameResultFrame
      title="本局結算" attrs={{ "data-pr": "result" }}
      sub={<span>第 {Math.ceil(handNo / 4)} 輪・第 {((handNo - 1) % 4) + 1}／4 局・底分 {r.baseScore}</span>}
      subs={subs}
      items={items} total={{ label: r.baseScore > 1 ? `本局 ×${r.baseScore}` : "本局", value: r.final[me] }}
      rows={[0, 1, 2, 3].map((k) => {
        const s = ((me + k) % 4) as Seat;
        return {
          key: s, me: s === me, name: names[s], delta: r.final[s], sub: <>累計 {signed(totals[s] + r.final[s])}</>, attrs: { "data-pr-res-seat": s },
          marks: <>
            <span className="pr-res-got">吃到 <b>{r.raw[s]}</b></span>
            {r.kind !== "normal" && winners.has(s) && <span className="gr-mark hr">{KIND[r.kind]}</span>}
          </>,
          body: (
            <div className="pr-res-body">
              <Groups cards={captured[s]} />
            </div>
          ),
        };
      })}
      next={wait?.next} ready={wait?.ready}
      primary={onWatchLeave && !last ? { label: "離開觀戰", onClick: onWatchLeave, attrs: { "data-th-watch-leave": "ghost" } }
        : { label: wait?.label ?? (last ? "看整場結算" : "下一局"), disabled: wait?.disabled, onClick: onNext, attrs: { "data-pr-next": "" } }}
    />
  );
}

/** 整場結算。正式房間：totals／settings 來自伺服器（關房紀錄或最後的 state），results 只需要每局的輸贏和特殊項目；
 *  played＝中途解散時實際打完幾局（不給＝照 totalHands） */
export function PrFinalResult({ m, results, me, onLobby, names = SEAT_NAMES, played, lobbyLabel = "回大廳", watching = false }: {
  m: Pick<MatchState, "totals" | "totalHands" | "settings">; results: readonly Pick<HandResult, "final" | "items" | "redFive">[]; me: Seat; onLobby: () => void;
  names?: readonly string[]; played?: number; lobbyLabel?: string;
  /** 觀戰者（B8，同十三支 ThFinalResult）：不標「自己」那一列，主鈕是「離開觀戰」（回撿紅點大廳） */
  watching?: boolean;
}) {
  const rows = ([0, 1, 2, 3] as Seat[]).map((s) => ({
    s, total: m.totals[s],
    win: results.filter((r) => r.final[s] > 0).length,
    ts: results.filter((r) => r.items.some((it) => it.key === "tongsha" && it.seat === s)).length,
    zero: results.filter((r) => r.items.some((it) => (it.key === "zero" && it.seat === s) || (it.key === "doubleZero" && it.seats.includes(s)))).length,
    r5: results.filter((r) => r.redFive === s).length,
  })).sort((a, b) => b.total - a.total || a.s - b.s);
  return (
    <GameResultFrame
      title="總結算" attrs={{ "data-pr": "final" }}
      sub={<span>{played !== undefined && played < m.totalHands ? `${m.totalHands} 局・打了 ${played} 局` : `${m.totalHands} 局`}・底分 {m.settings.baseScore}</span>}
      subs={[<span key="d">130 分加倍 {m.settings.double130 ? "開啟" : "關閉"}</span>]}
      rows={rows.map((f, i) => ({
        key: f.s, me: f.s === me && !watching, name: names[f.s], rank: i, delta: f.total, attrs: { "data-pr-fin-seat": f.s },
        stats: [{ label: "贏", value: f.win }, { label: "通殺", value: f.ts }, { label: "拚零", value: f.zero }, { label: "雙紅五", value: f.r5 }],
      }))}
      primary={watching ? { label: "離開觀戰", onClick: onLobby, attrs: { "data-th-watch-leave": "" } } : { label: lobbyLabel, onClick: onLobby, attrs: { "data-pr-lobby": "" } }}
    />
  );
}
