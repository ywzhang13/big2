"use client";
// 開局素材先載（決策 334 收尾）：進麻將大廳、等人畫面（同一頁 app/mahjong/page.tsx）就在背景下載開局要用的音效和豹子類的圖，
// 第一局開局時已經在瀏覽器快取裡，不會因為還在載而漏聲音（openingSfx 請求後 250ms 沒載好就不播）或晚出圖。
//   ・頁面 load 之後才開始、低優先：不擋大廳本身的顯示和操作
//   ・只下載不解碼：音效等牌桌掛上時由 MjOpeningStage 解碼（AudioContext 也是那時才建，大廳不會有自動播放的警告）；圖走 warmImages（同牌面）
//   ・同一頁只載一次（大廳 → 開房 → 等人畫面不會重載）；載不到（404、斷線）就算了，牌局照常，只是那個素材出不來
import { warmImages } from "@/lib/perf/tableFirst";
import { diceArtSrcs } from "./diceScript";
import { openingSfxSrcs } from "./openingSfx";

/** 要先載的檔：開局全部音效＋豹子、全紅豹子的圖（爆光、金粉、金色 ×2） */
export function openingPreloadSrcs(): { sfx: string[]; art: string[] } {
  return { sfx: openingSfxSrcs(), art: [...new Set([...diceArtSrcs("triple"), ...diceArtSrcs("redtriple")])] };
}

let started = false;
/** 背景先載（只會跑一次）。音效用 fetch 把整個檔讀完（進 HTTP 快取，長期快取一年），之後 loadBuffer 的 fetch 直接拿快取 */
export function warmOpeningAssets(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const { sfx, art } = openingPreloadSrcs();
  warmImages(art);
  const go = () => {
    for (const src of sfx) void fetch(src, { priority: "low" }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  };
  if (document.readyState === "complete") setTimeout(go, 0);
  else window.addEventListener("load", go, { once: true });
}
/** 測試用：當作新開的一頁（可以再載一次） */
export function __resetOpeningPreload(): void { started = false; }
