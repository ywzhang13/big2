// 麻將開局動畫預覽（決策 334／336）：抓牌 → 補花 → 理牌。免登入、不接 API、不碰資料庫；假牌局用真的發牌程式產生（./cases.ts）。
// 只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404。
//   /mahjong/preview/opening?seat=0&dealer=0&flowers=many&speed=1
//   seat：我坐哪一家 0～3　dealer：莊家 0～3　flowers：many／few／none　speed：1／0.5／0.25（慢放）　deck：換一副（0、1、2…）
//   at=毫秒：停在那個時間點（截圖、逐格看用）
// 擲骰、換三張等小宜 v2 定案再接（時間表 lib/mahjong/openingTimeline.ts 已留 startMs 和 end 之後的接點）
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import { makeCase, type FlowerMode } from "./cases";
import OpeningLab from "./OpeningLab";

export const metadata: Metadata = { title: "麻將開局動畫預覽", robots: { index: false } };

const seatOf = (v: string | undefined) => Math.min(3, Math.max(0, Number(v ?? 0) || 0));

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : (q[k] as string | undefined));
  const seat = seatOf(one("seat"));
  const dealer = seatOf(one("dealer"));
  const flowers: FlowerMode = one("flowers") === "few" ? "few" : one("flowers") === "none" ? "none" : "many";
  const deck = Math.min(50, Math.max(0, Number(one("deck") ?? 0) || 0));
  const speed = [1, 0.5, 0.25].includes(Number(one("speed"))) ? Number(one("speed")) : 1;
  const atRaw = one("at");
  const at = atRaw != null && Number.isFinite(Number(atRaw)) ? Math.max(0, Number(atRaw)) : null;
  const c = makeCase(seat, dealer, flowers, deck);
  return <OpeningLab key={`${seat}-${dealer}-${flowers}-${deck}`} c={c} seat={seat} dealer={dealer} flowers={flowers} deck={deck} speed={speed} at={at} />;
}
