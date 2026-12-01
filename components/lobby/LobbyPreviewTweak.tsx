"use client";
// 只在預覽站：網址參數換垂直位置給老闆比較（2026-12-01）
//   ?btny=58／62／66：三款遊戲大廳的按鈕區；?homey=38／42／46：娛樂城大廳的標題＋三張卡
// 正式站 NEXT_PUBLIC_MJ_PREVIEW 不是 "1"，這段在 build 時就是空的，固定用 lobby.css 的預設（按鈕 62%、首頁 46%）
import { useEffect } from "react";

export default function LobbyPreviewTweak() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_MJ_PREVIEW !== "1") return;
    const q = new URLSearchParams(window.location.search);
    const root = document.documentElement;
    const set: string[] = [];
    for (const [key, prop] of [["btny", "--lb-btny-pv"], ["homey", "--lb-homey-pv"]] as const) {
      const v = Number(q.get(key));
      if (!q.has(key) || !Number.isFinite(v) || v < 20 || v > 80) continue;
      root.style.setProperty(prop, String(v));
      set.push(prop);
    }
    return () => { set.forEach((p) => root.style.removeProperty(p)); };
  }, []);
  return null;
}
