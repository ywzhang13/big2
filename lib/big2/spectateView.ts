// 大老二觀戰者看到的牌局（決策 167，阿妍規劃 B3；老柯 2026-12-15）。只在伺服器、全部檢查通過後才呼叫（lib/spectate/routes.ts）。
// 老闆定案（同撿紅點）：觀戰者即時看「同意他的那位玩家」的手牌；同一人可以看同一桌兩家以上（每家各自同意）。
// 從公開資料往上加，不拿玩家畫面（/api/game/state）往下刪：
//   ・公開：牌桌（輪到誰、上一手、過了幾次、分數、局數、底分、誰按了下一局）、四家名字／座位／張數／打完沒
//   ・加上：被看那一位的手牌
//   ・這局有贏家（結算中）才加四家剩牌，判斷和 /api/game/state 一樣（finishedHandsOf）
//   ・不給：其他三家的牌、帳號、入座憑證、解散投票、開局確認、整副牌
import type { Card } from "@/lib/big2/constants";
import { big2RoomBaseScore } from "@/lib/big2/scoring";

export interface Big2SeatRow { player_id: string; name: string; seat: number; card_count: number; is_finished: boolean; finish_order: number | null; hand: unknown; user_id?: string | null; avatar_url?: string | null }
export interface Big2RoomRow { status: string; current_turn: number | null; last_play: unknown; pass_count: number | null; round_starter: number | null; scores: unknown;
  total_hands?: number | null; hand_no?: number | null; ready_players?: unknown; base_score?: number | null }

/**
 * 四家剩牌：房間是 finished、而且「同一次讀到的座位」裡有人打完（贏家記號）才給。讀狀態 /api/game/state 和觀戰畫面共用這一支。
 * 正在發下一局時房間還寫著 finished、手牌已經是新的，這時贏家記號已經清掉 → 不給
 */
export function finishedHandsOf(status: string, rows: Big2SeatRow[]): Record<string, Card[]> | undefined {
  return status === "finished" && rows.some((p) => p.is_finished) ? Object.fromEntries(rows.map((p) => [p.player_id, [...(p.hand as Card[])]])) : undefined;
}

/** 觀戰畫面；rows＝和 room 一起讀的四個座位（先讀房間、再讀座位，同讀狀態），target＝被看的那位 playerId（已確認同意過） */
export function big2SpectatorView(room: Big2RoomRow, rows: Big2SeatRow[], target: string) {
  const finishedHands = finishedHandsOf(room.status, rows);
  const t = rows.find((p) => p.player_id === target)!;
  // 出牌中：被看那位現在的手牌。局間：只有這局有贏家時給他的剩牌（發下一局途中拿到的新手牌一張都不給）
  const targetHand: Card[] = room.status === "playing" ? [...(t.hand as Card[])] : (finishedHands?.[target] ?? []);
  return {
    currentTurn: room.current_turn, lastPlay: room.last_play, passCount: room.pass_count, roundStarter: room.round_starter, scores: room.scores,
    baseScore: big2RoomBaseScore(room), totalHands: room.total_hands ?? null, handNo: room.total_hands == null ? null : Number(room.hand_no),
    readyPlayers: room.ready_players ?? [],
    players: rows.map((p) => ({ id: p.player_id, name: p.name, avatarUrl: p.avatar_url ?? null, seat: p.seat, cardCount: p.card_count, isFinished: p.is_finished, finishOrder: p.finish_order })),
    targetHand,
    finishedHands,
  };
}
