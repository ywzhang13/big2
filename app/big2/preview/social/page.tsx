// 大老二聊天、互動特效、音效預覽頁（決策 167）：假資料、不接 API，其他三家由電腦出牌。
// 和其他預覽頁同一個開關：本機開發可開；正式 build 要設 THIRTEEN_PREVIEW=1，沒設就 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import Big2SocialPreview from "@/components/big2/Big2SocialPreview";

export const metadata: Metadata = { title: "大老二聊天特效音效預覽", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <Big2SocialPreview auto={q.still === undefined} />;
}
