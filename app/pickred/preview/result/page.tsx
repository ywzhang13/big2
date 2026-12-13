// 撿紅點本局結算預覽頁：?view=mine|others|none|many|last，假資料、不接 API。和試玩頁同一個開關（正式站 404）
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import PrResultPreview, { type PrResultView } from "@/components/pickred/PrResultPreview";

export const metadata: Metadata = { title: "撿紅點結算預覽", robots: { index: false } };

const VIEWS: PrResultView[] = ["mine", "others", "none", "many", "last"]; // 預覽元件是 use client，伺服器這邊不能拿它的值，只拿型別

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <PrResultPreview initial={VIEWS.find((v) => v === q.view) ?? "mine"} />;
}
