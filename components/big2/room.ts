// 大老二建房的底分（決策 126）和一局的結算。純函式，畫面和測試共用。
import type { LobbySection } from "@/components/gameLobby/GameLobby";
import type { GameState } from "@/lib/gameState";
import { BIG2_BASE_SCORE_DEFAULT, BIG2_BASE_SCORE_MAX, BIG2_BASE_SCORE_MIN, calculateScore } from "@/lib/scoring";

/** 標題第二行是小字說明（樣式在 big2.css 的 data-big2-lobby="create"） */
export const BIG2_SECTIONS: LobbySection[] = [
  { kind: "custom", key: "base", title: "底分\n剩一張牌扣幾分", cols: 4, options: [1, 5, 10], value: BIG2_BASE_SCORE_DEFAULT, min: BIG2_BASE_SCORE_MIN, max: BIG2_BASE_SCORE_MAX },
];
/** POST /api/game/create 的內容：底分要送數字 */
export const createBody = (hostId: string, values: Record<string, number>) => ({ hostId, baseScore: values.base });
/** 建房失敗：有中文說明就顯示（底分不合規定、底分暫時不能選…），沒有才用舊的 error */
export const createError = (data: { message?: string; error?: string }) => data.message || data.error || "建立房間失敗";

/** 這一局四家的分數：輸家照剩牌和底分扣，贏家拿三家扣分的總和；score＝加上之前的累計 */
export function roundResults(s: Pick<GameState, "players" | "finishedHands" | "scores">, baseScore: number) {
  const hands = s.finishedHands ?? {};
  const lost = s.players.map((p) => calculateScore(hands[p.id] ?? [], baseScore));
  const total = lost.reduce((a, b) => a + b, 0);
  return s.players.map((p, i) => {
    const roundScore = p.finishOrder === 1 ? Math.abs(total) : lost[i];
    return { seat: p.seat, name: p.name, hand: hands[p.id] ?? [], finishOrder: p.finishOrder ?? null, roundScore, score: (s.scores[p.id] || 0) + roundScore };
  });
}
