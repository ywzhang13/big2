"use client";
// 撿紅點左上角 ≡ 選單：三款共用的 GameMenu＋設定面板，「外觀」頁換桌布（老闆決策 14：十三支出牌階段的四種桌墊都用）。
// 桌布和十三支是同一個設定（feltTheme：記在本機 th_felt、掛 <html data-th-felt>），在哪一款換，另一款也跟著換；牌背也跟著換神獸牌背。
// 十三支的 ThFeltMenu 固定是 game="thirteen"（玩法說明會開十三支的），所以這裡另外組一份，共用元件都不改。
import { useState } from "react";
import GameMenu from "@/components/gamePrefs/GameMenu";
import type { PrefsTab } from "@/components/gamePrefs/GamePrefsPanel";
import { applyFelt, FELTS, loadFelt, type FeltKey } from "@/components/thirteen/feltTheme";
import { CARD_BACK_SRC, cardSrc } from "@/components/thirteen/cardArt";
import { makeCard } from "@/lib/thirteen";

/** 色塊：和十三支 ThFeltMenu 同一組中心色→邊緣色 */
const FELT_SW: Record<FeltKey, [string, string, string]> = {
  green: ["#3BAD5C", "#07602F", "#034D26"], wine: ["#D5262D", "#800A17", "#640410"],
  gray: ["#646464", "#39383B", "#2E2E2F"], blue: ["#1980A0", "#024260", "#012F4A"],
};
/** 預覽框用出牌階段那張桌墊（牌桌上已經載過的 .m 小圖） */
const MAT_IMG: Record<FeltKey, string> = {
  green: "/tiles/thirteen/th-mat-dragon.v4.m.webp", wine: "/tiles/thirteen/th-mat-phoenix.v4.m.webp",
  gray: "/tiles/thirteen/th-mat-tiger.v4.m.webp", blue: "/tiles/thirteen/th-mat-tortoise.v4.m.webp",
};
const PREVIEW = [makeCard("H", 14, 1), makeCard("D", 9, 1)];

export default function PrFeltMenu({ items }: { items?: { label: string; onClick: () => void; attr?: string }[] }) {
  const [felt, setFelt] = useState<FeltKey>(() => (typeof window === "undefined" ? "green" : loadFelt()));
  const pick = (k: string) => { const f = k as FeltKey; setFelt(f); applyFelt(f); };
  const look: PrefsTab = {
    id: "look", name: "外觀",
    sections: [{ kind: "swatch", title: "桌布", value: felt, onChange: pick,
      options: FELTS.map((f) => ({ id: f.key, name: f.name, bg: `linear-gradient(145deg, ${FELT_SW[f.key].join(",")})` })) }],
    preview: (
      <div className="felt" style={{ background: `url("${MAT_IMG[felt]}") center / cover no-repeat, ${FELT_SW[felt][2]}` }}>
        <div className="row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={CARD_BACK_SRC} alt="" width={36} height={50} />
          {PREVIEW.map((c) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={c.id} src={cardSrc(c)} alt="" width={36} height={50} />
          ))}
        </div>
      </div>
    ),
    previewCap: FELTS.find((f) => f.key === felt)?.name,
    onReset: () => pick("green"),
  };
  return <GameMenu game="pickred" className="pr-gmenu" tabs={[look]} items={items} />;
}
