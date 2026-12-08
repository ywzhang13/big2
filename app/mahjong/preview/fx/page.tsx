// 互動特效測試頁（老闆 2026-12-07：愛心、砸錢、丟雞蛋換新素材，先做在預覽站看效果）：不用開房、不接 API、不碰資料庫。
//   /mahjong/preview/fx?fx=egg&view=victim&ui=0　fx（love／cash／egg／slipper／punch）、view（sender 發送者／bystander 旁觀／victim 被丟的人）一打開就播；
//   victim 可加 from（1 右家／2 對家（預設）／3 左家）換丟的人；ui=0 收起按鈕（截圖用）
//   飛拖鞋被丟的人可加 stick=a（黏 0.3 秒、滑得快，預設）／b（黏 0.8 秒、滑得慢）比較黏住的速度（老闆 2026-12-08）
//   只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import FxLab, { type LabView, type Thrower } from "./FxLab";
import type { FxKind, SlipperStickVariant } from "@/lib/mahjong/fx/engine";

export const metadata: Metadata = { title: "互動特效測試", robots: { index: false } };

const KINDS: FxKind[] = ["love", "cash", "egg", "slipper", "punch"];
const VIEWS: LabView[] = ["sender", "bystander", "victim"];
const THROWERS: Thrower[] = [1, 2, 3];
const STICKS: SlipperStickVariant[] = ["a", "b"]; // FxLab 是 use client，伺服器這邊不能拿它的值，只拿型別

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams; // 先讀查詢參數，這頁才會每次請求才算
  if (!previewAllowed()) notFound();
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : (q[k] as string | undefined));
  const fx = KINDS.find((k) => k === one("fx")) ?? null;
  const view = VIEWS.find((v) => v === one("view")) ?? "bystander";
  const from = THROWERS.find((f) => String(f) === one("from")) ?? 2;
  const stick = STICKS.find((v) => v === one("stick")) ?? "a";
  return <FxLab initial={{ fx, view, from, stick, ui: one("ui") !== "0" }} />;
}
