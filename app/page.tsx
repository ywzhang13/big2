"use client";

import WuxiaHome from "@/components/lobby/WuxiaHome";
import { useAutoUpdate } from "@/lib/autoUpdate";
import { useBgm } from "@/lib/bgm";

// 首頁＝娛樂城大廳。2026-12-01 起改成中式賭坊（老闆拍板：山巔牌局背景、品牌字寫在天空、老闆的書法字圖；小宜〈賭坊大廳v2／v3〉），
// 畫面在 components/lobby/WuxiaHome.tsx。舊的綠金首頁 home-games.css、globals.css 的 .home-* 已在 2026-12-16 刪除；public/home/ 四張圖也在同日刪除（長期快取資料夾清單拿掉 home）
export default function Lobby() {
  useAutoUpdate(true); // 自動換新版（lib/autoUpdate.ts）：總大廳隨時都是安全時機
  useBgm("lobby"); // 背景音樂 A（lib/bgm.ts）：點一下畫面才開始；點入口卡進三款大廳時 A 接著播、不從頭
  return <WuxiaHome />;
}
