"use client";
// 大老二牌桌音效和「太久沒出牌」提醒（小宜〈大老二聊天互動特效音效規格〉第 7 節，決策 167）。
//   播放走 components/gameTable/thAudio.ts，音量、靜音跟著共用設定「互動音效」；音檔全部沿用十三支、撿紅點、麻將現有的，沒有新檔。
//   從牌局狀態的前後差別決定播什麼（soundCues，純函式）：推播、輪詢補抓都走同一條，同一手不會響兩次。結算不播
import { useEffect, useRef, useState } from "react";
import type { GameState } from "@/lib/big2/gameState";
import { createTurnReminder } from "@/lib/gameTable/tableSound";
import { shakeHandForRemind } from "@/lib/gameTable/remindShake";
import { gameVibrate } from "@/components/gamePrefs/vibrate";
import { loadBuffer, playBuffer } from "@/components/gameTable/thAudio";

export const SFX = {
  deal: "/tiles/pickred/sfx/pr-sfx-deal-a.v1.mp3",
  play: "/tiles/thirteen/sfx/th-sfx-play-a.v1.mp3",
  pass: "/tiles/pickred/sfx/pr-sfx-collect-a.v1.mp3",
  one: "/tiles/thirteen/sfx/th-sfx-ihrthud-b.v1.mp3", // 有人剩一張的「咚」
  win: "/tiles/pickred/sfx/pr-sfx-tongsha-c-reveal.v1.mp3",
  remind: "/mahjong-fx/s/turn-remind.mp3",
} as const;
export type SfxName = keyof typeof SFX;
/** at＝幾毫秒後播；vol＝這個聲音自己的音量（再乘共用設定） */
export interface Cue { s: SfxName; at: number; vol: number }

export const dealCues = (): Cue[] => Array.from({ length: 6 }, (_, i) => ({ s: "deal", at: i * 80, vol: 0.4 }));
export const playCue = (mine: boolean): Cue => ({ s: "play", at: 0, vol: mine ? 1 : 0.7 });
export const passCue = (mine: boolean): Cue => ({ s: "pass", at: 0, vol: mine ? 0.5 : 0.35 });
export const oneCue = (mine: boolean): Cue => ({ s: "one", at: 150, vol: mine ? 0.8 : 0.6 });
export const winCue = (): Cue => ({ s: "win", at: 0, vol: 0.8 });

export type SoundState = Pick<GameState, "status" | "players" | "myId" | "mySeat" | "myHand" | "currentTurn" | "lastPlay" | "finishedHands">;
const playKey = (p: SoundState["lastPlay"]) => (p ? `${p.seat}|${p.cards.join()}` : "");
const cardsLeft = (s: SoundState) => s.players.reduce((n, p) => n + p.cardCount, 0);

export function soundCues(prev: SoundState, next: SoundState): Cue[] {
  if (next.status === "finished") {
    if (prev.status !== "playing") return []; // 這一局早就打完了
    const won = next.finishedHands?.[next.myId]?.length === 0 || next.players.some((p) => p.id === next.myId && p.isFinished);
    return [won ? winCue() : playCue(false)]; // 自己贏只播號角，別家贏只有最後一手的出牌聲
  }
  if (next.status !== "playing") return [];
  // 發牌：這一局的手牌出現（送出被退回、把牌放回手上不算）
  if (next.myHand.length === 13 && (prev.status !== "playing" || prev.myHand.length === 0)) return dealCues();
  if (prev.status !== "playing" || cardsLeft(next) > cardsLeft(prev)) return []; // 剛換到新的一局，牌還沒拿到
  const low = next.players.find((p) => p.cardCount === 1 && (prev.players.find((o) => o.id === p.id)?.cardCount ?? 0) > 1);
  const thud = low ? [oneCue(low.id === next.myId)] : [];
  if (next.lastPlay && playKey(next.lastPlay) !== playKey(prev.lastPlay)) return [playCue(next.lastPlay.seat === next.mySeat), ...thud];
  if (next.currentTurn !== prev.currentTurn) return [passCue(prev.currentTurn === next.mySeat), ...thud]; // 沒有新的牌、換人了＝上一家 Pass
  return thud;
}

declare global { interface Window { __b2SfxLog?: { s: string; vol: number; t: number; r: string }[] } }
/** 播一個聲音（靜音時 thAudio 直接不播）。驗收腳本會先放 window.__b2SfxLog，這裡記下結果 */
function play(s: SfxName, vol: number): void {
  const t = performance.now(), log = window.__b2SfxLog;
  void playBuffer(SFX[s], { volume: vol }).then((r) => { log?.push({ s, vol, t, r }); });
}
export function playCues(list: readonly Cue[]): void {
  for (const c of list) { if (c.at > 0) setTimeout(() => play(c.s, c.vol), c.at); else play(c.s, c.vol); }
}

/** 進房就先載好音檔（約 70 KB）；state＝null 表示還沒拿到過牌局，第一次拿到的（重新整理回來）不補播 */
export function useBig2Sfx(state: SoundState | null): void {
  useEffect(() => { for (const src of Object.values(SFX)) void loadBuffer(src); }, []);
  const prev = useRef<SoundState | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = state;
    if (p && state && p !== state) playCues(soundCues(p, state));
  }, [state]);
}

/** 輪到自己 6 秒沒出：滴滴、手牌輕抖（減少動態效果時不抖）、震 200ms；每 6 秒一次、最多 3 次（同撿紅點 turnRemind.ts） */
export function big2Remind(): void {
  shakeHandForRemind(".b2-hc .b2-card", "b2-remind-shake");
  play("remind", 1);
  gameVibrate(200);
}
export function useBig2TurnRemind(on: boolean): void {
  const [reminder] = useState(() => createTurnReminder(big2Remind));
  useEffect(() => { reminder.set(on); }, [on, reminder]);
  useEffect(() => () => reminder.set(false), [reminder]);
}
