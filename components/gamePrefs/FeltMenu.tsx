"use client";
// 左上角 ≡ 選單＋設定面板的「外觀」頁換桌布（十三支、撿紅點、大老二共用；麻將的桌布是另一套）。
// 桌布是同一個設定（feltTheme：記在本機 th_felt、掛 <html data-th-felt>），在哪一款換，其他款也跟著換；牌背也跟著換。
// 各款只交：自己的代號（玩法說明開哪一款）、選單位置的 class、預覽的底圖和兩張牌、選單多放的項目
import { useState, type ReactNode } from "react";
import { applyFelt, FELTS, isFelt, loadFelt, type FeltKey } from "@/components/gameTable/feltTheme";
import { CARD_BACK_SRC } from "@/components/gameTable/cardArt";
import GameMenu from "./GameMenu";
import GamePrefsPanel, { type PrefsTab } from "./GamePrefsPanel";

/** 色塊和預覽底色從中心色（feltTheme 的 swatch）漸層到 mid、edge（同 thRoom.css 的 --th-c1～c3，從四神獸圖取的）；
 *  圖用手機版小圖（牌桌上已經載過，不多下載）：table＝十三支牌桌底圖、mat＝出牌階段的桌墊 */
const LOOK: Record<FeltKey, { mid: string; edge: string; table: string; mat: string }> = {
  green: { mid: "#07602F", edge: "#034D26", table: "th-felt-dragon.v2", mat: "th-mat-dragon.v4" },
  wine: { mid: "#800A17", edge: "#640410", table: "th-felt-phoenix.v2", mat: "th-mat-phoenix.v4" },
  gray: { mid: "#39383B", edge: "#2E2E2F", table: "th-felt-tiger.v3", mat: "th-mat-tiger.v4" },
  blue: { mid: "#024260", edge: "#012F4A", table: "th-felt-tortoise.v2", mat: "th-mat-tortoise.v4" },
};

export type FeltMenuItem = { label: string; onClick: () => void; attr?: string };

/** 「外觀」頁（換桌布）：牌桌 ≡ 選單和大廳齒輪（FeltPrefsPanel）開的是同一頁 */
function useLookTab(preview: "table" | "mat", cards: ReactNode): PrefsTab {
  const [felt, setFelt] = useState<FeltKey>(() => (typeof window === "undefined" ? "green" : loadFelt()));
  const pick = (k: string) => { if (isFelt(k)) { setFelt(k); applyFelt(k); } };
  const now = FELTS.find((f) => f.key === felt)!, { mid, edge } = LOOK[felt];
  const img = `url("/tiles/thirteen/${LOOK[felt][preview]}.m.webp")`;
  const look: PrefsTab = {
    id: "look", name: "外觀",
    sections: [{ kind: "swatch", title: "桌布", value: felt, onChange: pick,
      options: FELTS.map((f) => ({ id: f.key, name: f.name, bg: `linear-gradient(145deg, ${f.swatch},${LOOK[f.key].mid},${LOOK[f.key].edge})` })) }],
    preview: (
      <div className="felt" style={{ background: preview === "table"
        ? `${img} center top / cover no-repeat, radial-gradient(ellipse at 50% 46%, ${now.swatch}, ${mid} 60%, ${edge})`
        : `${img} center / cover no-repeat, ${edge}` }}>
        <div className="row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={CARD_BACK_SRC} alt="" width={36} height={50} />
          {cards}
        </div>
      </div>
    ),
    previewCap: now.name,
    onReset: () => pick("green"),
  };
  return look;
}

export default function FeltMenu({ game, className, preview, cards, items, spectate }: {
  game: string; className: string;
  /** 預覽框的底圖 */
  preview: "table" | "mat";
  /** 預覽框裡牌背後面的兩張牌 */
  cards: ReactNode;
  /** 這款自己的選單列（例：「解散房間」） */
  items?: FeltMenuItem[];
  /** 觀戰管理（被觀戰的玩家） */
  spectate?: { count: number; onOpen: () => void };
}) {
  return <GameMenu game={game} className={className} tabs={[useLookTab(preview, cards)]} items={items} spectate={spectate} />;
}

/** 大廳右上齒輪開的設定面板（決策 281）：和牌桌 ≡ →「設定」同一個面板（外觀＋聲音） */
export function FeltPrefsPanel({ game, preview, cards, onClose }: { game: string; preview: "table" | "mat"; cards: ReactNode; onClose: () => void }) {
  return <GamePrefsPanel game={game} open onClose={onClose} tabs={[useLookTab(preview, cards)]} />;
}
