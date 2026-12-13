"use client";
// 大老二左上角 ≡ 選單：共用 GameMenu＋設定面板，「外觀」頁換桌布。做法同撿紅點 PrFeltMenu（那份固定是 game="pickred"，不能直接用）；
// 桌布和十三支、撿紅點是同一個設定（feltTheme），在哪一款換，其他款也跟著換；牌背也跟著換。
import { useState } from "react";
import GameMenu from "@/components/gamePrefs/GameMenu";
import type { PrefsTab } from "@/components/gamePrefs/GamePrefsPanel";
import { applyFelt, FELTS, isFelt, loadFelt, type FeltKey } from "@/components/thirteen/feltTheme";
import { CARD_BACK_SRC } from "@/components/thirteen/cardArt";
import Card from "@/components/Card";

/** 色塊（中心→邊緣）和預覽框的桌墊：同十三支、撿紅點 */
const LOOK: Record<FeltKey, { sw: string; out: string; mat: string }> = {
  green: { sw: "#3BAD5C,#07602F,#034D26", out: "#034D26", mat: "dragon" }, wine: { sw: "#D5262D,#800A17,#640410", out: "#640410", mat: "phoenix" },
  gray: { sw: "#646464,#39383B,#2E2E2F", out: "#2E2E2F", mat: "tiger" }, blue: { sw: "#1980A0,#024260,#012F4A", out: "#012F4A", mat: "tortoise" },
};

export default function Big2FeltMenu() {
  const [felt, setFelt] = useState<FeltKey>(() => (typeof window === "undefined" ? "green" : loadFelt()));
  const pick = (k: string) => { if (isFelt(k)) { setFelt(k); applyFelt(k); } };
  const look: PrefsTab = {
    id: "look", name: "外觀",
    sections: [{ kind: "swatch", title: "桌布", value: felt, onChange: pick,
      options: FELTS.map((f) => ({ id: f.key, name: f.name, bg: `linear-gradient(145deg, ${LOOK[f.key].sw})` })) }],
    preview: (
      <div className="felt" style={{ background: `url("/tiles/thirteen/th-mat-${LOOK[felt].mat}.v4.m.webp") center / cover no-repeat, ${LOOK[felt].out}` }}>
        <div className="row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={CARD_BACK_SRC} alt="" width={36} height={50} />
          <Card card="AH" w={36} />
          <Card card="2S" w={36} />
        </div>
      </div>
    ),
    previewCap: FELTS.find((f) => f.key === felt)?.name,
    onReset: () => pick("green"),
  };
  return <GameMenu game="big2" className="b2-gmenu" tabs={[look]} />;
}
