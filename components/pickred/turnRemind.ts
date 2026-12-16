"use client";
// 撿紅點輪到自己出牌太久的提醒（老闆 2026-12-11 決策 115）：照麻將「太久沒出牌」——
//   計時共用麻將的 createTurnReminder（lib/gameTable/tableSound.ts：輪到自己 REMIND_MS 6 秒沒出就響，之後每 6 秒，最多 REMIND_MAX 3 次；出牌、輪到別人就停掉歸零）、
//   聲音共用麻將的 turn-remind.mp3（走撿紅點的 thAudio＝共用設定「互動音效」的音量和靜音）、
//   自己的手牌同步輕抖（lib/gameTable/remindShake.ts 同一招；系統設定「減少動態效果」不抖，見 pickred.css）、
//   手機短震 200ms 跟著共用設定的「震動」開關（同十三支理牌提醒、麻將輪到自己）。麻將本身的行為和秒數都不動
import { useEffect, useState } from "react";
import { createTurnReminder } from "@/lib/gameTable/tableSound";
import { shakeHandForRemind } from "@/lib/gameTable/remindShake";
import { gameVibrate } from "@/components/gamePrefs/vibrate";
import { play } from "./sfx";

/** 輪到自己可以出牌的那幾張手牌（PrTable 加的屬性）；抖的時候加這個 class（只抖裡面的圖，牌本身的位置是 transform） */
export const MY_TURN_ATTR = "data-pr-myturn", SHAKE_CLASS = "pr-remind-shake";
export const REMIND_VIBRATE_MS = 200;

export function prRemind(): void {
  shakeHandForRemind(`[${MY_TURN_ATTR}]`, SHAKE_CLASS);
  play("remind", 1);
  gameVibrate(REMIND_VIBRATE_MS);
}

/** on＝輪到自己、手牌可以出（disp.handTap）；卸載就停 */
export function usePrTurnRemind(on: boolean): void {
  const [reminder] = useState(() => createTurnReminder(prRemind));
  useEffect(() => { reminder.set(on); }, [on, reminder]);
  useEffect(() => () => reminder.set(false), [reminder]);
}
