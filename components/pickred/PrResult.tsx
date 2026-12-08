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

export function PrRoundResult({ r, captured, me, dealer, handNo, totals, last, zoom, onNext }: {
  r: HandResult; captured: Card[][]; me: Seat; dealer: Seat; handNo: number;
  /** 這局記進去之前的累計 */
  totals: number[];
  last: boolean; zoom: number; onNext: () => void;
}) {
  const winners = new Set<number>();
  const bigs: string[] = [];
  for (const it of r.items) {
    if (it.key === "tongsha" || it.key === "zero") { winners.add(it.seat); bigs.push(KIND[it.key]); }
    else if (it.key === "doubleZero") { it.seats.forEach((s) => winners.add(s)); bigs.push(KIND.doubleZero); }
    else if (it.key === "double130") bigs.push("130 分加倍");
    else bigs.push("雙紅五");
  }
  const items = [
    { label: "吃到", value: r.raw[me], format: "plain" as const, unit: " 分" },
    { label: r.kind === "normal" ? (r.doubled ? "結算 ×2" : "結算") : KIND[r.kind], value: r.main[me] },
    ...(r.redFive !== null ? [{ label: "雙紅五", value: r.bonus[me] }] : []),
  ];
  const subs: ReactNode[] = bigs.length ? [<span key="b" className="pr-res-bigs">{bigs.map((b) => <span key={b} className="gr-mark hr">{b}</span>)}</span>] : [];
  return (
    <GameResultFrame
      title="本局結算" scaleVar={String(zoom)} attrs={{ "data-pr": "result" }}
      sub={<span>第 {Math.ceil(handNo / 4)} 輪・第 {((handNo - 1) % 4) + 1}／4 局・底分 {r.baseScore}</span>}
      subs={subs}
      items={items} total={{ label: r.baseScore > 1 ? `本局 ×${r.baseScore}` : "本局", value: r.final[me] }}
      rows={[0, 1, 2, 3].map((k) => {
        const s = ((me + k) % 4) as Seat;
        return {
          key: s, me: s === me, name: SEAT_NAMES[s], delta: r.final[s], sub: <>累計 {signed(totals[s] + r.final[s])}</>, attrs: { "data-pr-res-seat": s },
          marks: <>
            {s === dealer && <span className="gr-mark dl">莊</span>}
            {r.kind !== "normal" && winners.has(s) && <span className="gr-mark hr">{KIND[r.kind]}</span>}
          </>,
          body: (
            <div className="pr-res-body">
              <div className="pr-res-meta">
                <span>吃到 <b>{r.raw[s]}</b></span>
                {r.doubled && <span className="gr-mark hu">×2</span>}
                {r.redFive !== null && <span className="gr-mark shot">雙紅五 {signed(r.bonus[s])}</span>}
              </div>
              <Groups cards={captured[s]} />
            </div>
          ),
        };
      })}
      primary={{ label: last ? "看整場結算" : "下一局", onClick: onNext, attrs: { "data-pr-next": "" } }}
    />
  );
}

export function PrFinalResult({ m, results, me, zoom, onLobby }: { m: MatchState; results: HandResult[]; me: Seat; zoom: number; onLobby: () => void }) {
  const rows = ([0, 1, 2, 3] as Seat[]).map((s) => ({
    s, total: m.totals[s],
    win: results.filter((r) => r.final[s] > 0).length,
    ts: results.filter((r) => r.items.some((it) => it.key === "tongsha" && it.seat === s)).length,
    zero: results.filter((r) => r.items.some((it) => (it.key === "zero" && it.seat === s) || (it.key === "doubleZero" && it.seats.includes(s)))).length,
    r5: results.filter((r) => r.redFive === s).length,
  })).sort((a, b) => b.total - a.total || a.s - b.s);
  return (
    <GameResultFrame
      title="總結算" scaleVar={String(zoom)} attrs={{ "data-pr": "final" }}
      sub={<span>{m.totalHands} 局・底分 {m.settings.baseScore}</span>}
      subs={[<span key="d">130 分加倍 {m.settings.double130 ? "開啟" : "關閉"}</span>]}
      rows={rows.map((f, i) => ({
        key: f.s, me: f.s === me, name: SEAT_NAMES[f.s], rank: i, delta: f.total, attrs: { "data-pr-fin-seat": f.s },
        stats: [{ label: "贏", value: f.win }, { label: "通殺", value: f.ts }, { label: "拚零", value: f.zero }, { label: "雙紅五", value: f.r5 }],
      }))}
      primary={{ label: "回大廳", onClick: onLobby, attrs: { "data-pr-lobby": "" } }}
    />
  );
}
