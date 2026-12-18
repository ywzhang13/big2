"use client";
// 撿紅點左上角的選單（共用 FeltMenu）：預覽用出牌階段的桌墊（老闆決策 14），可以多放項目（解散房間）、「觀戰管理・n 人」
import FeltMenu, { FeltPrefsPanel, type FeltMenuItem } from "@/components/gamePrefs/FeltMenu";
import { cardSrc } from "@/components/gameTable/cardArt";
import { makeCard } from "@/lib/cards/deck";

const PREVIEW = [makeCard("H", 14, 1), makeCard("D", 9, 1)];

const previewCards = () => PREVIEW.map((c) => <img key={c.id} src={cardSrc(c)} alt="" width={36} height={50} />); // eslint-disable-line @next/next/no-img-element

export default function PrFeltMenu({ items, spectate }: { items?: FeltMenuItem[]; spectate?: { count: number; onOpen: () => void } }) {
  return (
    <FeltMenu game="pickred" className="pr-gmenu" preview="mat" items={items} spectate={spectate}
      cards={previewCards()} />
  );
}

/** 大廳齒輪開的設定（同一個面板，決策 281） */
export function PrFeltPrefs({ onClose }: { onClose: () => void }) {
  return <FeltPrefsPanel game="pickred" preview="mat" cards={previewCards()} onClose={onClose} />;
}
