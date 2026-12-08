// 撿紅點單機試玩頁（老闆 2026-12-08）：不用開房、不接 API、不碰資料庫，從洗牌打到整場結算。
//   /pickred/preview?view=dealer|other|hot　dealer＝我是莊家、other＝我不是莊家（預設）、hot＝一支手機輪流操作四家
//   ?fast=1 動畫 4 倍速、?auto=1 自己也交給電腦（兩個都是自動測試用）
//   只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import PrPlay, { type ViewMode } from "@/components/pickred/PrPlay";

export const metadata: Metadata = { title: "撿紅點試玩", robots: { index: false } };

const MODES: ViewMode[] = ["dealer", "other", "hot"]; // PrPlay 是 use client，伺服器這邊不能拿它的值，只拿型別

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : (q[k] as string | undefined));
  const mode = MODES.find((m) => m === one("view")) ?? "other";
  return <PrPlay initial={{ mode, fast: one("fast") === "1", auto: one("auto") === "1" }} />;
}
