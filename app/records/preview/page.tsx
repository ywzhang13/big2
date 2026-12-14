// 歷史紀錄預覽頁（決策 144）：?game=big2（不給就是大老二）、?empty=1 沒有紀錄。假資料，不用登入、不接 API。
// 和其他預覽頁同一個開關：本機開發可開；正式 build 要設 THIRTEEN_PREVIEW=1，沒設就 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import type { RecordGame } from "@/components/roomCard/client";
import RecordsPreview from "./RecordsPreview";

export const metadata: Metadata = { title: "歷史紀錄預覽", robots: { index: false } };

const GAMES: RecordGame[] = ["all", "mahjong", "thirteen", "pickred", "big2"];

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <RecordsPreview initialTab={GAMES.find((g) => g === q.game) ?? "big2"} empty={q.empty === "1"} />;
}
