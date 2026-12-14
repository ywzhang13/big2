// 大老二整場流程預覽頁（決策 135、136、142）：?view=create|wait|table|menu|rules|ask|vote|mine|result|last|final|dissolved|empty，假資料、不接 API。
// 和其他預覽頁同一個開關：本機開發可開；正式 build 要設 THIRTEEN_PREVIEW=1，沒設就 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import Big2FlowPreview, { type FlowView } from "@/components/big2/Big2FlowPreview";

export const metadata: Metadata = { title: "大老二整場流程預覽", robots: { index: false } };

const VIEWS: FlowView[] = ["create", "wait", "table", "menu", "rules", "ask", "vote", "mine", "result", "last", "final", "dissolved", "empty"]; // 預覽元件是 use client，伺服器這邊不能拿它的值，只拿型別

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <Big2FlowPreview initial={VIEWS.find((v) => v === q.view) ?? "create"} />;
}
