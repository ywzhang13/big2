"use client";
// 大老二的聊天與互動（小宜〈大老二聊天互動特效音效規格〉2026-12-15，決策 167）：整套用三款共用的 ThSocial，這裡只交牌桌上的位置。
//   聊天鈕在「出牌」正上方（Big2Table 的 fabAnchor）、聊天室開在它上面、蓋右家那一欄；左、右、自己的泡泡同十三支，對家改放牌背右邊；
//   選單左右家同十三支，對家固定開在中央出牌區右邊；三家的選單都不低過手牌。每局結算照共用位置（右下角）
import { useMemo } from "react";
import { preloadFxGently } from "@/lib/social/fx";
import { rectOf } from "@/lib/social/anchors";
import type { MenuPlacement, SocialMenuPlace } from "@/lib/social/fx/place";
import ThSocial, { LAST_CHAT_GRACE_MS, menuPlacement, tableStack, type SocialTableLayout } from "@/components/gameTable/ThSocial";
import type { ThJoin } from "@/components/thirteen/useThirteenRoom";
import { whenScreenImagesLoaded } from "@/lib/perf/tableFirst";
import { STAGE_W } from "../gameTable/layout";

const GAP = 7;
/** 對家選單左緣（舞台基準 x）：中央五張牌右緣 506 ＋ 8 */
const MENU_T_LEFT = 514;
const plate = (key: string) => rectOf(`[data-fx-seat="${key}"]`);

const tableLayout: SocialTableLayout = {
  dock: (btn, width) => ({ left: btn.right - width, top: 6, bottom: btn.top - 8 }),
  stack: (key) => {
    const p = plate(key);
    if (!p) return null;
    if (key !== "t") return tableStack(key, p, window.innerWidth, window.innerHeight);
    return { pos: { left: (rectOf('[data-b2-count="t"]') ?? p).right + GAP, top: p.top }, dir: "down", align: "start" }; // 對家左邊是選單和局數，放張數右邊（沒有牌就貼名牌）
  },
  stackCeil: (key) => {
    const above = key === "l" ? plate("t") : key === "r" ? rectOf(".b2-chip") : key === "b" ? plate("l") : null;
    return above && above.bottom + 4;
  },
  stackFloor: (key) => {
    const r = key === "t" ? plate("r") : null;
    return r && r.top - 6;
  },
};

const placementOf = (key: string): MenuPlacement => (key === "t" ? { side: "right", align: "top" } : menuPlacement(key));

/** 選單上下緣留在「對家名牌下面～手牌上面」（對家自己的只管下緣），放不下時以不蓋手牌為準；箭頭照樣指著名牌 */
export function fitMenu(key: string, at: SocialMenuPlace, h: number, m: { topPlateBottom: number; handTop: number; stageLeft: number; scale: number }): SocialMenuPlace {
  const lo = key === "t" ? at.top : Math.max(at.top, m.topPlateBottom + 4);
  const top = Math.max(4, Math.min(lo, m.handTop - 4 - h));
  return { ...at, left: key === "t" ? m.stageLeft + MENU_T_LEFT * m.scale : at.left, top, arrow: Math.max(12, Math.min(at.top + at.arrow - top, h - 12)) };
}
const adjustMenu = (key: string, at: SocialMenuPlace, h: number): SocialMenuPlace => {
  const t = plate("t"), hand = rectOf(".b2-hc"), stage = rectOf(".b2-stage");
  return t && hand && stage ? fitMenu(key, at, h, { topPlateBottom: t.bottom, handTop: hand.top, stageLeft: stage.left, scale: (stage.right - stage.left) / STAGE_W }) : at;
};

/** 丟道具素材：進房時先載的牌面（app/big2/page.tsx）載完再載，最多等 2.5 秒，同撿紅點 */
const preloadToss = () => preloadFxGently(whenScreenImagesLoaded(2500));
const historyUrlOf = (id: string) => `/api/game/chat/history?roomId=${encodeURIComponent(id)}`;

export default function Big2Social({ phase, join, account, guest, players, hand, last = false, closedAt = null, watching = false }: {
  phase: "table" | "result";
  /** channel＝自己的座位頻道（通行票 topics[1]） */
  join: ThJoin;
  account: string;
  guest: boolean;
  players: { id: string; name: string; seat: number; avatarUrl?: string | null }[];
  hand: number;
  /** 整場打完、房間已經關了（還在看最後一局的結算） */
  last?: boolean;
  /** 第一次看到關房的本機時間：之後 3 秒內還能送 */
  closedAt?: number | null;
  /** 觀戰者（B11，同撿紅點 PrWatchRoom）：只看不送、名牌點不出選單；join.channel＝自己的觀戰頻道。
   *  開始觀戰前的聊天紀錄：伺服器還沒開放觀戰者讀（回 403）就當沒有紀錄，照樣列即時收到的 */
  watching?: boolean;
}) {
  const four = useMemo(() => players.map((p) => ({ ...p, submitted: true })), [players]);
  return (
    <ThSocial phase={phase} join={join} account={account} guest={guest} watching={watching} historyEmptyOn403={watching} players={four} hand={hand} revealed last={last} sendUntil={closedAt === null ? null : closedAt + LAST_CHAT_GRACE_MS}
      chatUrl="/api/game/chat" effectUrl="/api/game/effect" historyUrlOf={historyUrlOf} preloadFx={preloadToss} tableLayout={tableLayout} placementOf={placementOf} adjustMenu={adjustMenu} />
  );
}
