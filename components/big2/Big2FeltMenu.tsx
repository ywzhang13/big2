"use client";
// 大老二左上角的選單（共用 FeltMenu）：預覽用出牌階段的桌墊，可以多放項目（解散房間）、「觀戰管理・n 人」
import Card from "@/components/big2/Card";
import FeltMenu, { type FeltMenuItem } from "@/components/gamePrefs/FeltMenu";

export default function Big2FeltMenu({ items, spectate }: { items?: FeltMenuItem[]; spectate?: { count: number; onOpen: () => void } }) {
  return <FeltMenu game="big2" className="b2-gmenu" preview="mat" items={items} spectate={spectate} cards={<><Card card="AH" w={36} /><Card card="2S" w={36} /></>} />;
}
