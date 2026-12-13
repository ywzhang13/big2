// 大老二牌桌預覽頁：?view=mine|wait|free|one|few（輪到自己且三家 13 張、等別人、自由出牌、剩 1 張、右、對、左三家剩 8／1／3 張），假資料、不接 API。
// 和其他預覽頁同一個開關：本機開發可開；正式 build 要設 THIRTEEN_PREVIEW=1，沒設就 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import Big2TablePreview, { type PreviewView } from "@/components/big2/Big2TablePreview";

export const metadata: Metadata = { title: "大老二牌桌預覽", robots: { index: false } };

const VIEWS: PreviewView[] = ["mine", "wait", "free", "one", "few"]; // 預覽元件是 use client，伺服器這邊不能拿它的值，只拿型別

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <Big2TablePreview initial={VIEWS.find((v) => v === q.view) ?? "mine"} />;
}
