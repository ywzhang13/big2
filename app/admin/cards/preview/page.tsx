// 房卡後台「收益」頁籤的預覽頁（老闆 2026-12-08）：假資料，不用登入、不連資料庫，給老闆看畫面和自動驗收用。
// 和十三支預覽頁同一個開關：本機開發可開；正式 build 要設 THIRTEEN_PREVIEW=1，沒設就 404（正式站一律 404）。
// 數字由真的 summarize（lib/roomCard/revenue）算，和 API 回傳的格式、期間切法完全一樣；假資料見 ./demoRows。
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import { summarize } from "@/lib/roomCard/revenue";
import { RevenueView } from "@/components/roomCard/RevenueTab";
import { demoRows } from "./demoRows";
import "@/components/mahjong/fxshop/fxshop.css";
import "@/components/roomCard/roomCard.css";

export const metadata: Metadata = { title: "房卡收益預覽", robots: { index: false } };
export const dynamic = "force-dynamic"; // 開關在執行時才讀；「今天」也照當下時間算

/** ?now=2026-12-08T12:00:00+08:00 固定日期（驗收用），沒帶就是現在 */
function pickNow(q?: string): number { const t = q ? Date.parse(q) : NaN; return Number.isFinite(t) ? t : Date.now(); }

export default async function Page({ searchParams }: { searchParams: Promise<{ now?: string }> }) {
  if (!previewAllowed()) notFound();
  const q = await searchParams;
  const now = pickNow(q.now);
  const data = summarize(demoRows(now), now);
  return (
    <main className="fxs" data-admin-page="ok" data-rc-admin="ok" data-rv-preview>
      <div className="fxs-wrap">
        <div className="fxs-top">
          <h1>房卡後台</h1>
          <div className="fxs-tabs" role="tablist">
            <button type="button" role="tab" aria-selected="true" className="on" data-rc-tab="revenue">收益（預覽・假資料）</button>
          </div>
        </div>
        <RevenueView data={data} />
      </div>
    </main>
  );
}
