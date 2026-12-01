"use client";

import WuxiaHome from "@/components/lobby/WuxiaHome";
import { useAutoUpdate } from "@/lib/autoUpdate";

// 首頁＝娛樂城大廳。2026-12-01 起改成中式賭坊（老闆拍板：山巔牌局背景、品牌字寫在天空、老闆的書法字圖；小宜〈賭坊大廳v2／v3〉），
// 畫面在 components/lobby/WuxiaHome.tsx。舊的綠金首頁（public/home/、home-games.css、globals.css 的 .home-*）先留著，確定後再退休
export default function Lobby() {
  useAutoUpdate(true); // 自動換新版（lib/autoUpdate.ts）：總大廳隨時都是安全時機
  return <WuxiaHome />;
}
