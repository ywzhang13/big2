// 撿紅點：依身分產生給某一位玩家的畫面資料（重連、輪詢、state API 都用這支）。純函式。
//
// 防外洩原則（規格 3.2、10.2、11）：
//   - 公共牌堆的牌面一張都不給，只給張數。
//   - 切到的牌只給莊家，翻開之前別人拿不到（翻開之後它已經在莊家的得分區，本來就公開）。
//   - 手牌只給本人，別人只看到張數。
//   - 重洗資格和原因只給本人；別人只知道「有人在決定要不要重洗」。

import type { Card } from "./cards";
import type { HandState, Pending, Phase } from "./hand";
import type { RedealReason } from "./redeal";
import { sumPoints } from "./cards";
import type { HandResult, Seat } from "./score";

export interface PrView {
  me: Seat;
  handNo: number;
  dealer: Seat;
  batchId: number;
  phase: Phase;
  current: Seat;             // 輪到誰（cut 階段是莊家要切；redeal 階段沒有意義）
  turn: number;              // 已完成回合數 0～24
  hand: Card[];              // 我的手牌
  handCounts: number[];      // 四家手牌張數
  sea: Card[];               // 海底明牌
  pileCount: number;         // 公共牌堆剩幾張
  captured: Card[][];        // 四家吃到的牌
  scores: number[];          // 四家目前吃到的分數（中央看板）
  pending: Pending | null;   // choose 階段：等 current 選要吃哪一張（牌和選項都是公開的）
  cutCard: Card | null;      // 只有莊家、而且還沒翻開時才有
  redeal: { mine: RedealReason[] | null; answered: boolean } | null; // redeal 階段才有；mine＝我的重洗原因（沒資格是 null）
  result: HandResult | null;
  anomaly: boolean;
}

export function viewFor(s: HandState, me: Seat): PrView {
  const isDealer = me === s.dealer;
  return {
    me,
    handNo: s.handNo,
    dealer: s.dealer,
    batchId: s.batchId,
    phase: s.phase,
    current: s.phase === "cut" ? s.dealer : s.current,
    turn: s.turn,
    hand: s.hands[me].map((c) => ({ ...c })),
    handCounts: s.hands.map((h) => h.length),
    sea: s.sea.map((c) => ({ ...c })),
    pileCount: s.pile.length,
    captured: s.captured.map((cs) => cs.map((c) => ({ ...c }))),
    scores: s.captured.map(sumPoints),
    pending: s.pending ? { source: s.pending.source, card: { ...s.pending.card }, options: [...s.pending.options] } : null,
    cutCard: isDealer && s.cutCard && !s.cutRevealed && s.phase !== "cut" ? { ...s.cutCard } : null,
    redeal: s.phase === "redeal" && s.redeal
      ? { mine: s.redeal.eligible[me] ? [...s.redeal.eligible[me]!] : null, answered: s.redeal.continued.includes(me) }
      : null,
    result: s.result,
    anomaly: s.phase === "anomaly",
  };
}
