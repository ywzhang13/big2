// 麻將胡牌演出（自摸特效、隕石、大牌、金色自摸／胡浮層）播放中不能跳過，也點不到底下的東西（老闆 2026-12-02「自摸動畫在播放時點一下會跳過，不用跳過」）。
//   做法：演出期間和結束後一小段時間，點擊、Enter、Space 在 window 捕捉階段就吃掉（最早的一站），
//   所以點不掉特效、點不穿金色浮層去按到結算的「總積分榜」分頁或按鈕；聊天的按鈕和面板照常能用。
//   沿用 fix/mj-10px-final-lobby cf65304 的 installFinalTapGuard（那包只管最後一局，這裡每一局、打牌頁和觀戰頁都套用）。
import { isChatUiEvent } from "./winShow";

/** 演出結束後再擋多久：手機連點時，最後一下補發的 click 不會按到剛出來的結算 */
export const WIN_SHOW_TAP_TAIL_MS = 600;
/** 保險：擋點擊最多這麼久（最長的一串：大牌段 3.25 秒＋如來神掌 4.2 秒，約 7.5 秒）；演出狀態萬一沒收乾淨，畫面也不會一直點不動 */
export const WIN_SHOW_TAP_MAX_MS = 15_000;

/** 在 target（window）捕捉階段擋掉點擊和 Enter／Space，聊天的元件除外；回傳拆掉的函式（可重複呼叫） */
export function installWinShowTapGuard(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
  const block = (e: Event) => {
    if (e.type === "keydown" && (e as KeyboardEvent).key !== "Enter" && (e as KeyboardEvent).key !== " ") return;
    if (isChatUiEvent(e)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  };
  const types = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "keydown"] as const;
  for (const t of types) target.addEventListener(t, block, true);
  return () => { for (const t of types) target.removeEventListener(t, block, true); };
}
