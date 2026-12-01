// 背景音樂測試頁（小測驗收用，不用開局）：直接切換大廳／牌局／最後一局／麻將眼牌／每局結算／總結算，看現在的曲目、增益、D 開始播的次數。
//   /mahjong/preview/bgm　只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import BgmLab from "./BgmLab";

export const metadata: Metadata = { title: "背景音樂測試", robots: { index: false } };
export const dynamic = "force-dynamic"; // 開關在執行時才讀（build 時沒有 THIRTEEN_PREVIEW，不能先算好）

export default function Page() {
  if (!previewAllowed()) notFound();
  return <BgmLab />;
}
