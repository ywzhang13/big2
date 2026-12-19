"use client";
// 大老二左上角的選單（共用 FeltMenu）：預覽用出牌階段的桌墊，可以多放項目（解散房間）、「觀戰管理・n 人」
import Card from "@/components/big2/Card";
import FeltMenu, { FeltPrefsPanel, type FeltMenuItem } from "@/components/gamePrefs/FeltMenu";

const previewCards = () => <><Card card="AH" w={36} /><Card card="2S" w={36} /></>;

export default function Big2FeltMenu({ items, spectate }: { items?: FeltMenuItem[]; spectate?: { count: number; onOpen: () => void } }) {
  return <FeltMenu game="big2" className="b2-gmenu" preview="mat" items={items} spectate={spectate} cards={previewCards()} />;
}

/** 大廳齒輪開的設定（同一個面板，決策 281） */
export function Big2FeltPrefs({ onClose }: { onClose: () => void }) {
  return <FeltPrefsPanel game="big2" preview="mat" cards={previewCards()} onClose={onClose} />;
}
