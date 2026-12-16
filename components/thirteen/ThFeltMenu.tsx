"use client";
// 十三支左上角的選單（共用 FeltMenu）：預覽用牌桌底圖，多觀戰管理、解散房間兩列
import FeltMenu, { type FeltMenuItem } from "@/components/gamePrefs/FeltMenu";
import { cardSrc } from "../gameTable/cardArt";
import { makeCard } from "@/lib/thirteen";
import "./thRoom.css"; // .th-menu 位置（理牌預覽頁沒有載牌桌樣式）

const PREVIEW = [makeCard("S", 14, 1), makeCard("H", 13, 1)];

export default function ThFeltMenu({ spectate, items }: { /** 觀戰管理（被觀戰的玩家） */ spectate?: { count: number; onOpen: () => void }; /** 「解散房間」（觀戰者沒有） */ items?: FeltMenuItem[] }) {
  return (
    <FeltMenu game="thirteen" className="th-menu" preview="table" spectate={spectate} items={items}
      // eslint-disable-next-line @next/next/no-img-element
      cards={PREVIEW.map((c) => <img key={c.id} src={cardSrc(c)} alt="" width={36} height={50} />)} />
  );
}
