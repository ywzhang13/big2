// 遊戲大廳預覽頁（玩法說明入口驗收用，不用登入、不連資料庫）：/mahjong/preview/lobby?game=mahjong｜thirteen｜big2
//   只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import LobbyLab from "./LobbyLab";

export const metadata: Metadata = { title: "遊戲大廳預覽", robots: { index: false } };
export const dynamic = "force-dynamic"; // 開關在執行時才讀（build 時沒有 THIRTEEN_PREVIEW，不能先算好）

export default function Page() {
  if (!previewAllowed()) notFound();
  return <LobbyLab />;
}
