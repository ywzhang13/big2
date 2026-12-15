// 大老二觀戰試玩頁（阿妍規劃 B11）：四家電腦打一整場（4 局），看觀戰者的畫面（點別家名牌換人看）。不開房、不接 API、不碰資料庫。
//   /big2/preview/watch　?from=4 從第 4 局開始（快點看到總結算）、?fast=1 4 倍速（自動測試用）
//   只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import Big2WatchDemo from "@/components/big2/Big2WatchDemo";

export const metadata: Metadata = { title: "大老二觀戰試玩", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : (q[k] as string | undefined));
  const from = Math.max(1, Math.min(4, Number(one("from")) || 1));
  return <Big2WatchDemo fast={one("fast") === "1"} from={from} />;
}
