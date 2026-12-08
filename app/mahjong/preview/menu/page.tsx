// 麻將牌桌左上 ☰ 選單預覽頁（玩法說明驗收用，不用開房）：掛和牌桌同一個 MjTableMenu（手機、桌機各一個）。
//   /mahjong/preview/menu　只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import MenuLab from "./MenuLab";

export const metadata: Metadata = { title: "麻將選單預覽", robots: { index: false } };
export const dynamic = "force-dynamic"; // 開關在執行時才讀（build 時沒有 THIRTEEN_PREVIEW，不能先算好）

export default function Page() {
  if (!previewAllowed()) notFound();
  return <MenuLab />;
}
