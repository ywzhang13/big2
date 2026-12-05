"use client";
// 十三支觀戰：理牌中看同意者拖牌（小宜〈觀戰理牌-十三支即時看同意者拖牌〉、阿妍〈十三支觀戰理牌看牌〉⑦-5）。
//   畫面就是玩家的理牌畫面拿掉所有按鈕：三墩＋手牌＋彩金牌，右欄倒數和另外三家（牌背＋名牌＋思考中／✓）；不加任何說明文字。
//   牌的位置照 844×390 基準座標算（小宜圖 5），所有牌放同一層、用 transform 擺：收到新排列時牌從目前位置滑到新位置（180ms），
//   動畫還沒播完又來一筆就從當下位置接著滑；剛進來、重連補到的（snap）直接顯示；系統「減少動態效果」不播（CSS）。
//   被看的玩家送出後（targetHand.arrangement）照最後的三墩擺，留在這個畫面到開牌；加一色多的 3 張留在手牌區，不變暗、不加字（同玩家畫面）
import { useState, type CSSProperties } from "react";
import type { Card, HandRule, Row } from "@/lib/thirteen";
import GamePlate from "../GamePlate";
import { CARD_BACK_SRC, cardSrc, isGold } from "./cardArt";
import { byRank, derive, EMPTY_ROWS, initArrange, ROW_NAME, ROW_SIZE, ROWS, rowLabel, type Rows } from "./arrangeState";
import ThFeltMenu from "./ThFeltMenu";
import { useStageScale } from "./stageScale";
import "./thArrange.css";
import "./thWatch.css";

// ---- 版面（844×390 基準，小宜圖 5） ----
const SLOT_W = 46, SLOT_H = 64, SLOT_GAP = 6, HAND_W = 54, HAND_H = 76;
const ROW_AT: Record<Row, { x: number; y: number }> = { front: { x: 298, y: 8 }, middle: { x: 246, y: 78 }, back: { x: 246, y: 148 } };
const NAME_X = 178, HAND_Y = 234, HAND_CX = 363, HAND_MAX_W = 594; // 手牌：底對齊 y 310、以主欄中線置中；放不下就壓縮露出寬度（同玩家畫面）
const SHOW_MAX = 44;

export interface CardPose { x: number; y: number; row: Row | null }
/** 每張牌的位置（測試也用）：墩裡照 rowDisplayOrder 排（derive），手上照 A…K；rows 裡不是這手牌的 id 一律忽略 */
export function watchLayout(hand: Card[], rows: Rows, rule?: HandRule) {
  const mine = new Set(hand.map((c) => c.id));
  const clean: Rows = { front: [], middle: [], back: [] };
  const seen = new Set<string>();
  for (const r of ROWS) for (const id of rows[r]) if (mine.has(id) && !seen.has(id) && clean[r].length < ROW_SIZE[r]) { clean[r].push(id); seen.add(id); }
  const d = derive({ ...initArrange(hand, rule), rows: clean });
  const pose = new Map<string, CardPose>();
  for (const r of ROWS) d.arrangement[r].forEach((c, i) => pose.set(c.id, { x: ROW_AT[r].x + i * (SLOT_W + SLOT_GAP), y: ROW_AT[r].y, row: r }));
  const left = d.hand.slice().sort(byRank);
  const show = left.length > 1 ? Math.min(SHOW_MAX, (HAND_MAX_W - HAND_W) / (left.length - 1)) : 0;
  const x0 = HAND_CX - (HAND_W + show * Math.max(0, left.length - 1)) / 2;
  left.forEach((c, i) => pose.set(c.id, { x: x0 + i * show, y: HAND_Y, row: null }));
  return { pose, arrangement: d.arrangement, foulMB: d.foulMB, foulFM: d.foulFM, order: [...ROWS.flatMap((r) => d.arrangement[r]), ...left] };
}

export interface ThWatchHandProps {
  /** view.targetHand（理牌中才有） */
  hand: Card[];
  /** 已送出的三墩（有就優先，不再用即時排列） */
  submitted: { front: Card[]; middle: Card[]; back: Card[] } | null;
  /** 即時排列（th_draft）；還沒收到＝全部在手上 */
  rows: Rows | null;
  /** 剛進來、重連補到的排列：直接擺好，不滑 */
  snap: boolean;
  rule?: HandRule;
  lucky: Card | null;
  /** 被看的玩家 */
  target: { seat: number; name: string; score: number; avatarUrl: string | null };
  /** 另外三家，順序：下家、對家、上家 */
  others: { seat: number; name: string; score: number; avatarUrl: string | null; submitted: boolean }[];
  /** 倒數秒數 */
  left: number;
}

const Check = () => (
  <span className="th-wh-ok" role="img" aria-label="已送出">
    <svg viewBox="0 0 14 14" aria-hidden><path d="M2.5 7.4 5.6 10.3 11.5 3.9" fill="none" stroke="#2A1408" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </span>
);

export default function ThWatchHand({ hand, submitted, rows, snap, rule, lucky, target, others, left }: ThWatchHandProps) {
  useStageScale();
  const lr = lucky?.rank ?? null;
  const shown: Rows = submitted ? { front: submitted.front.map((c) => c.id), middle: submitted.middle.map((c) => c.id), back: submitted.back.map((c) => c.id) } : rows ?? EMPTY_ROWS;
  const { pose, arrangement, foulMB, foulFM, order } = watchLayout(hand, shown, rule);
  const foul = new Set<Row>([...(foulMB ? (["middle", "back"] as Row[]) : []), ...(foulFM ? (["front", "middle"] as Row[]) : [])]);
  // 上一次的位置：排列換了才更新（render 中依前一次結果推導，React 允許的寫法）；n 用來輪流換飛行動畫的 class，連續移動也會重播
  const key = `${hand.map((c) => c.id).join(",")}|${ROWS.map((r) => shown[r].join(",")).join("|")}`;
  const [mem, setMem] = useState(() => ({ key, last: pose, before: pose, n: 0 }));
  if (mem.key !== key) setMem({ key, last: pose, before: mem.last, n: mem.n + 1 });
  const movedIds = hand.filter((c) => { const a = mem.before.get(c.id), b = pose.get(c.id); return !a || !b || a.x !== b.x || a.y !== b.y; }).map((c) => c.id);
  return (
    <div className={`th-arr th-wh${snap ? " is-snap" : ""}`} data-th-watch-hand="">
      <ThFeltMenu />
      <div className="th-arr-stage">
        <div className="th-wh-in">
          {lucky && (
            <div className="th-arr-lucky" data-th-lucky={lucky.id}>
              <b>彩金</b>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cardSrc(lucky, lr)} alt="彩金牌" draggable={false} />
            </div>
          )}
          {ROWS.map((r) => {
            const label = rowLabel(r, arrangement[r], rule);
            return (
              <div key={r}>
                <div className="th-row-name th-wh-name" style={{ left: NAME_X, top: ROW_AT[r].y }}>
                  <span className="th-pill">{ROW_NAME[r]}</span>
                  {label && <span className={`th-type${foul.has(r) ? " is-foul" : ""}`}>{label}</span>}
                </div>
                <div className={`th-wh-slots${foul.has(r) ? " is-foul" : ""}`} data-th-wh-row={r}
                  style={{ left: ROW_AT[r].x, top: ROW_AT[r].y, width: ROW_SIZE[r] * SLOT_W + (ROW_SIZE[r] - 1) * SLOT_GAP }}>
                  {Array.from({ length: ROW_SIZE[r] }, (_, i) => <div key={i} className="th-slot" />)}
                </div>
              </div>
            );
          })}
          {/* 所有牌在同一層、固定順序（key＝牌 id）：位置只改 transform，CSS transition 負責滑過去 */}
          {hand.slice().sort(byRank).map((c) => {
            const p = pose.get(c.id)!;
            const sx = p.row ? SLOT_W / HAND_W : 1, sy = p.row ? SLOT_H / HAND_H : 1;
            const idx = order.findIndex((x) => x.id === c.id);
            const m = movedIds.indexOf(c.id);
            const fly = m >= 0 && !snap ? ` is-fly-${mem.n % 2}` : "";
            return (
              <div key={c.id} className={`th-card th-wh-card${p.row ? " in-row" : ""}${isGold(c, lr) ? " is-gold" : ""}${fly}`} data-th-wh-card={c.id} data-th-wh-at={p.row ?? "hand"}
                style={{ transform: `translate(${p.x}px, ${p.y}px) scale(${sx}, ${sy})`, zIndex: 3 + idx, "--d": `${Math.min(120, 15 * Math.max(0, m))}ms` } as CSSProperties}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cardSrc(c, lr)} alt="" draggable={false} />
              </div>
            );
          })}
          <GamePlate inFlow seat="l" name={target.name} score={target.score} avatarUrl={target.avatarUrl} thinking={!submitted} plateId={target.seat} className="th-wh-me" />
          {submitted && <span className="th-wh-me-ok"><Check /></span>}
          <div className="th-wh-side">
            <div className={`th-timer${left <= 10 ? " is-low" : ""}`}><b>{left}</b></div>
            {others.map((o) => (
              <div key={o.seat} className="th-wh-other" data-th-wh-other={o.seat}>
                <span className="th-wh-backs">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {[0, 1, 2].map((i) => <img key={i} src={CARD_BACK_SRC} alt="" draggable={false} />)}
                  {o.submitted && <Check />}
                </span>
                <GamePlate inFlow seat="t" name={o.name} score={o.score} avatarUrl={o.avatarUrl} thinking={!o.submitted} plateId={o.seat} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
