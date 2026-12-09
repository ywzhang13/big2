"use client";
// 麻將手機橫拿：在 <html> 標動態島在哪一邊（data-mj-notch），沒有動態島那一側的安全區收到 10px（app/globals.css html[data-mj-notch]，老闆 2026-11-29 右側填滿）。
//   打牌頁（app/mahjong/page.tsx）和觀戰頁（app/mahjong/watch/page.tsx）共用（老闆 2026-12-09：觀戰沒有套到右側填滿）。
//   轉向時馬上換邊，離開手機版就拿掉
import { useEffect } from "react";
import { currentAngle, notchSideOf } from "@/lib/mahjong/notchSide";

type Listen = { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
type Win = Listen & { screen?: { orientation?: Listen & { angle?: number } }; orientation?: unknown };

/** 標一次並掛上轉向監聽；回傳拆掉監聽、拿掉標記的函式（測試直接帶假的 window／<html>） */
export function attachNotchSide(win: Win, root: { dataset: DOMStringMap }): () => void {
  const apply = () => {
    const side = notchSideOf(currentAngle(win));
    if (side) root.dataset.mjNotch = side;
    else delete root.dataset.mjNotch;
  };
  apply();
  const so = win.screen?.orientation;
  so?.addEventListener?.("change", apply);
  win.addEventListener?.("orientationchange", apply);
  win.addEventListener?.("resize", apply);
  return () => {
    so?.removeEventListener?.("change", apply);
    win.removeEventListener?.("orientationchange", apply);
    win.removeEventListener?.("resize", apply);
    delete root.dataset.mjNotch;
  };
}

/** active＝現在是手機版橫拿 */
export function useNotchSide(active: boolean): void {
  useEffect(() => (active ? attachNotchSide(window, document.documentElement) : undefined), [active]);
}
