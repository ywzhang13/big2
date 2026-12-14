import type { Card } from "./constants";
import type { Combo } from "./combo";

export interface Player {
  id: string;
  name: string;
  seat: number;
  cardCount: number;
  isFinished: boolean;
  finishOrder?: number;
  avatarUrl?: string | null; // LINE 大頭照；沒有＝null
  hand?: Card[];
}

export interface GameState {
  roomCode: string;
  status: "waiting" | "playing" | "finished";
  players: Player[];
  myId: string;
  mySeat: number;
  myHand: Card[];
  currentTurn: number;
  lastPlay: { seat: number; cards: Card[]; combo: Combo; playerName: string } | null;
  passCount: number;
  roundStarter: number;
  winner?: string;
  finishedHands?: Record<string, Card[]>;
  winnerLastPlay?: { cards: Card[]; comboType: string; playerName: string };
  scores: Record<string, number>; // playerId -> cumulative score
  roundScores?: Record<string, number>; // this round's scores
  hostId: string; // first player to join — only they can start/continue
  readyCheck: boolean;
  readyPlayers: Set<string>;
}
