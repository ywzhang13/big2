// 這一批視窗的預覽頁（決策 161）：沒帶 ?view= 是連結清單；?view=prefs｜account｜blocked｜mjask｜mjvote｜thmenu｜thvote｜mjfx｜thfx｜thfinal｜thwatch。假資料、不接 API。
// 和其他預覽頁同一個開關：本機開發可開；正式 build 要設 THIRTEEN_PREVIEW=1，沒設就 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "../gate";
import WindowsLab from "./WindowsLab";

export const metadata: Metadata = { title: "視窗預覽", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  return <WindowsLab view={typeof q.view === "string" ? q.view : ""} />;
}
