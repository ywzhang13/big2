"use client";
// 只在預覽站：網址 ?btny=58／62／66 換三款遊戲大廳按鈕區的垂直位置（給老闆比較，2026-12-01）。
// 正式站 NEXT_PUBLIC_MJ_PREVIEW 不是 "1"，這段在 build 時就是空的，按鈕區固定 62%（lobby.css）
import { useEffect } from "react";

export default function LobbyPreviewTweak() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_MJ_PREVIEW !== "1") return;
    const v = Number(new URLSearchParams(window.location.search).get("btny"));
    if (!Number.isFinite(v) || v < 40 || v > 80) return;
    const root = document.documentElement;
    root.style.setProperty("--lb-btny-pv", String(v));
    return () => { root.style.removeProperty("--lb-btny-pv"); };
  }, []);
  return null;
}
