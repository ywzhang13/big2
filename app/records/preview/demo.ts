// 歷史紀錄預覽頁的假資料：分頁、頁籤、場數、總輸贏的算法照 GET /api/records（app/api/records/route.ts）。
import type { HistoryItem, HistoryPage, RecordGame } from "@/components/roomCard/client";

const NAMES = ["老闆", "小美", "阿明", "金牌小華大哥哥"];
/** 四家分數（第一個是自己），加起來是 0 */
const SCORES = [[385, -120, -45, -220], [-60, 240, -135, -45], [0, 95, -95, 0], [1250, -400, -350, -500], [-215, -30, 310, -65]];
const GAMES: HistoryItem["game"][] = ["big2", "big2", "thirteen", "big2", "pickred", "big2", "mahjong", "big2"];
const START = Date.parse("2026-12-14T21:40:00+08:00");

export const DEMO: HistoryItem[] = Array.from({ length: 44 }, (_, i) => {
  const game = GAMES[i % GAMES.length], mj = game === "mahjong", total = mj ? null : [4, 8, 16][i % 3], dissolved = !mj && i % 5 === 1;
  const scores = SCORES[i % SCORES.length];
  return {
    id: `demo-${i}`, game, roomCode: String(1234 + i * 137), endedAt: new Date(START - i * 97 * 60_000).toISOString(), endReason: dissolved ? "dissolved" : "completed",
    totalRounds: mj ? 1 : null, totalHands: total, handsPlayed: mj ? 6 : dissolved ? 3 : total, myScore: scores[0],
    players: NAMES.map((playerName, seat) => ({ seat, playerName, totalScore: scores[seat], isMe: seat === 0 })),
  };
});

/** 游標＝上一頁最後一筆的 id */
export function demoPage(all: HistoryItem[], game: RecordGame, cursor: string | null, limit = 20): HistoryPage {
  const of = (g: RecordGame) => (g === "all" ? all : all.filter((r) => r.game === g));
  const mine = of(game), from = cursor ? mine.findIndex((r) => r.id === cursor) + 1 : 0, items = mine.slice(from, from + limit);
  return {
    items, nextCursor: from + limit < mine.length ? items[items.length - 1].id : null,
    counts: { all: all.length, mahjong: of("mahjong").length, thirteen: of("thirteen").length, pickred: of("pickred").length, big2: of("big2").length },
    summary: { matches: mine.length, totalScore: game === "all" ? null : mine.reduce((t, r) => t + r.myScore, 0) },
  };
}
