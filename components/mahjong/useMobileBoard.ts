"use client";
// 麻將打牌頁、觀戰頁共用：要不要掛手機牌桌、轉向時怎麼接（68018e9 從 app/mahjong/page.tsx 搬出來，行為照舊）
import { useEffect, useState, useSyncExternalStore } from "react";

// 手機橫向（小宜規格）：高度 ≤ 500px 的橫向畫面改用手機版牌桌
const MOBILE_LANDSCAPE_QUERY = "(orientation: landscape) and (max-height: 500px)";
// 手機直拿（一定蓋著「請把手機轉成橫向」：globals.css .mjm-portrait 是直向、寬 ≤ 820、觸控）
const PHONE_PORTRAIT_QUERY = "(orientation: portrait) and (max-width: 500px) and (pointer: coarse)";
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}
export function useMobileLandscape(): boolean {
  return useMedia(MOBILE_LANDSCAPE_QUERY);
}
/** 要不要掛手機牌桌：手機橫拿；或手機橫拿過、現在轉成直拿（只蓋轉向提示，手機牌桌、開局動畫、換牌畫面留著，
 *  轉回橫向直接接續，不整個重建、不清掉選好的牌）。一開始就直拿進來的照舊（電腦牌桌）；電腦、平板不會符合直拿這條 */
function mobileBoardWanted(landscape: boolean, phonePortrait: boolean, seenLandscape: boolean): boolean {
  return landscape || (phonePortrait && seenLandscape);
}
export function useMobileBoard(landscape: boolean): boolean {
  const portrait = useMedia(PHONE_PORTRAIT_QUERY);
  const [seen, setSeen] = useState(landscape);
  if (landscape && !seen) setSeen(true);
  return mobileBoardWanted(landscape, portrait, seen || landscape);
}
/** 剛轉方向的 0.4 秒：<html data-mj-rot>，手牌位置直接跳到新版面，不要從直拿時的位置滑過來（globals.css） */
export function useRotateSnap(phoneLandscape: boolean): void {
  useEffect(() => {
    const h = document.documentElement;
    h.setAttribute("data-mj-rot", "");
    const id = window.setTimeout(() => h.removeAttribute("data-mj-rot"), 400);
    return () => { window.clearTimeout(id); h.removeAttribute("data-mj-rot"); };
  }, [phoneLandscape]);
}
