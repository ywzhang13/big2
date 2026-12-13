// 大老二結算預覽頁：?view=mine|others|none|win|max，假資料、不接 API。和其他預覽頁同一個開關（正式站 404）
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import Big2ResultPreview, { type ResultView } from "@/components/big2/Big2ResultPreview";

export const metadata: Metadata = { title: "大老二結算預覽", robots: { index: false } };

const VIEWS: ResultView[] = ["mine", "others", "none", "win", "max"]; // 預覽元件是 use client，伺服器這邊不能拿它的值，只拿型別

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <Big2ResultPreview initial={VIEWS.find((v) => v === q.view) ?? "mine"} />;
}
