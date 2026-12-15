// 撿紅點觀戰者看到的畫面（決策 167；老闆 2026-12-15 定案：即時看同意者的手牌，切到的牌、重洗原因不給）。純函式。
// 從公開資料往上加，不拿玩家的 viewFor 往下刪：漏寫時是少給，不會多給。
//   ・同意的那一位（target）：手牌
//   ・其他三家：只有張數；海底、吃到的牌、分數、選牌選項、結算本來就公開
//   ・不給：整副牌、牌堆內容（只給張數）、切到的牌（就算 target 是莊家）、重洗資格和原因（連 target 回答了沒也不給，避免猜出有資格）
//   ・不給帳號編號、解散投票
// hand 的格式和玩家的 PrView 一樣（me＝target 的座位），前端牌桌可以照用；cutCard 一律 null、redeal 一律 { mine: null, answered: false }
import type { PickredGameState } from "./db";
import { sumPoints } from "./cards";
import type { Seat } from "./score";
import type { PrView } from "./view";

export function spectatorView(s: PickredGameState, target: Seat) {
  const h = s.hand, m = s.match;
  const hand: PrView | null = h && {
    me: target,
    handNo: h.handNo,
    dealer: h.dealer,
    batchId: h.batchId,
    phase: h.phase,
    current: h.phase === "cut" ? h.dealer : h.current,
    turn: h.turn,
    hand: h.hands[target].map((c) => ({ ...c })),
    handCounts: h.hands.map((x) => x.length),
    sea: h.sea.map((c) => ({ ...c })),
    pileCount: h.pile.length,
    captured: h.captured.map((cs) => cs.map((c) => ({ ...c }))),
    scores: h.captured.map(sumPoints),
    pending: h.pending ? { source: h.pending.source, card: { ...h.pending.card }, options: [...h.pending.options] } : null,
    cutCard: null,
    redeal: h.phase === "redeal" ? { mine: null, answered: false } : null,
    result: h.result,
    anomaly: h.phase === "anomaly",
  };
  return {
    settings: s.settings,
    players: s.players.map((p) => ({ seat: p.seat, name: p.name, playerId: p.id, avatarUrl: p.avatarUrl ?? null })),
    match: m ? { handNo: h?.handNo ?? Math.min(m.handNo, m.totalHands), totalHands: m.totalHands, dealer: h?.dealer ?? m.dealer, totals: m.totals, history: m.history, finished: m.finished } : null,
    nextReady: s.nextReady ?? [],
    hand,
  };
}
