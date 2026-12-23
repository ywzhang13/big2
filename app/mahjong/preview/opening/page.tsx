// 麻將開局動畫預覽（決策 334／336）：擲骰 → 抓牌 → 補花 → 理牌 → 換三張。免登入、不接 API、不碰資料庫；假牌局用真的發牌程式產生（./cases.ts）。
// 只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404。
//   /mahjong/preview/opening?seat=0&dealer=0&flowers=many&speed=1
//   seat：我坐哪一家 0～3　dealer：莊家 0～3　flowers：many／few／none　speed：1／0.5／0.25（慢放）　deck：換一副（0、1、2…）
//   dice：none（沒中）／straight（順子）／red（全紅）／triple（豹子）／redtriple（紅豹子）　again=0：電腦莊家換完不再換　rm=1：減少動態（沒有粒子、光芒）
//   fd=1：中央放一張「剛打出的大牌」（量骰型名有沒有蓋到它用）
//   preload=0：不先載聲音和牌面（量首播載入的反證用；預設會先載好才開始播）
//   at=毫秒：停在那個時間點（截圖、逐格看用；從擲骰開始算）
//   fx=art：豹子、紅豹子用素材版（老闆 2026-12-24 的豹頭、爆光、金粉）；不帶＝程式版（原樣）。順子、全紅兩版一樣
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import type { DiceKind } from "@/lib/mahjong/openingTimeline";
import { DICE_VALUES } from "@/components/mahjong/opening/diceScript";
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
  const dice: DiceKind = (["straight", "red", "triple", "redtriple"] as const).find((k) => k === one("dice")) ?? "none";
  const rm = one("rm") === "1";
  const again = one("again") !== "0";
  const fd = one("fd") === "1";
  const preload = one("preload") !== "0";
  const art = one("fx") === "art";
  const base = makeCase(seat, dealer, flowers, deck);
  const dv = DICE_VALUES[dice];
  const c = { ...base, dice: dv, doorSeat: (dealer + ((dv[0] + dv[1] + dv[2] - 1) % 4)) % 4 }; // 骰子照骰規，開門和 dealTiles 同一個算法
  return <OpeningLab key={`${seat}-${dealer}-${flowers}-${deck}-${dice}-${again}-${rm}-${fd}-${preload}-${art}`} c={c} seat={seat} dealer={dealer} flowers={flowers} deck={deck} speed={speed} at={at} dice={dice} rm={rm} again={again} fd={fd} preload={preload} art={art} />;
}
