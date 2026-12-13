"use client";
// 十三支左上角的選單（共用 FeltMenu）：預覽用牌桌底圖，多一列觀戰管理
import FeltMenu from "@/components/gamePrefs/FeltMenu";
import { cardSrc } from "./cardArt";
import { makeCard } from "@/lib/thirteen";
import "./thRoom.css"; // .th-menu 位置（理牌預覽頁沒有載牌桌樣式）

const PREVIEW = [makeCard("S", 14, 1), makeCard("H", 13, 1)];

export default function ThFeltMenu({ spectate }: { /** 觀戰管理（被觀戰的玩家） */ spectate?: { count: number; onOpen: () => void } }) {
  return (
    <FeltMenu game="thirteen" className="th-menu" preview="table" spectate={spectate}
      // eslint-disable-next-line @next/next/no-img-element
      cards={PREVIEW.map((c) => <img key={c.id} src={cardSrc(c)} alt="" width={36} height={50} />)} />
  );
}
