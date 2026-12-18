"use client";
// 撿紅點大廳（照十三支 ThLobby）：中式賭坊背景 lobby-pickred＋招牌字（LobbyStage）、回到房間／建立房間／加入房間／歷史紀錄／返回首頁。
//   建立：暱稱＋輪數 1～4（每輪 4 局）、底分 1／5／10＋自訂 1～100、130 分加倍（預設關）—— 規格 1、老闆決策 2026-12-08
//   加入：房號 4 碼＋暱稱。被暫停時建立／加入變灰（房卡 v1.2 2-4）
import type { LobbySection } from "@/components/gameLobby/GameLobby";
import GameLobbyHome from "@/components/gameLobby/GameLobbyHome";
import { makeCard } from "@/lib/cards/deck";
import type { MjAuthUser } from "@/hooks/useAuth";
import { cardSrc } from "@/components/gameTable/cardArt";
import { PrFeltPrefs } from "./PrFeltMenu";
import { MAX_BASE_SCORE } from "@/lib/pickred";
import { PICKRED_FREE_PROMO } from "@/lib/roomCard/rules";

export interface PrCreate { rounds: number; baseScore: number; double130: boolean; isPublic?: boolean }
export const PR_SECTIONS: LobbySection[] = [
  { kind: "single", key: "rounds", title: "輪數", cols: 4, options: [1, 2, 3, 4], unit: "輪", value: 1 },
  { kind: "custom", key: "base", title: "底分", cols: 4, options: [1, 5, 10], value: 1, min: 1, max: MAX_BASE_SCORE },
  { kind: "single", key: "d130", title: "130 分加倍", cols: 2, options: [0, 1], value: 0, labels: { 0: "關閉", 1: "開啟" } },
];
/** 開房畫面「建立房間」正上方的「限時免費開房」（老闆決策 71）：只看老柯的 PICKRED_FREE_PROMO，false 就沒有這一行 */
export const promoNotice = (free: boolean) => (free ? <span className="lb-new" data-pr-promo>限時免費開房</span> : undefined);
export const toCreate = (v: Record<string, number>): PrCreate => ({ rounds: v.rounds, baseScore: v.base, double130: v.d130 === 1 });

const BRAND_CARDS = [makeCard("H", 14, 1), makeCard("H", 5, 1), makeCard("D", 5, 1)];
export function PrBrand() {
  return (
    <div className="mjl-brand">
      <span className="tiles">
        {BRAND_CARDS.map((c) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={c.id} src={cardSrc(c)} alt="" draggable={false} style={{ width: "var(--brand-tile-w)", height: "var(--brand-tile-h)", maxWidth: "none", borderRadius: 4 }} />
        ))}
      </span>
      <span className="rule" />
      <span className="txt">
        <h1>撿紅點</h1>
        <p>PICK RED · 4 PLAYERS</p>
      </span>
    </div>
  );
}

/** 右上齒輪：和牌桌 ≡ →「設定」同一個面板（決策 281）；邀請連結的暱稱畫面也用 */
export const prPrefs = (onClose: () => void) => <PrFeltPrefs onClose={onClose} />;

export default function PrLobby({ resume, onCreate, ...rest }: {
  user: MjAuthUser;
  onSignOut: () => void;
  busy: boolean;
  error: string;
  resume: { code: string; status: string } | null;
  nameInit: { name: string; fromLine: boolean };
  onCreate: (c: PrCreate, name: string) => void;
  onJoin: (code: string, name: string) => void;
  onResume: (code: string) => void;
  onHome: () => void;
  onRecords?: () => void;
}) {
  // 三款共用大廳（components/gameLobby/GameLobbyHome.tsx，共用合併 C8）
  return <GameLobbyHome game="pickred" brand={<PrBrand />} rootClass="lb-pr flex-1 bg-[#1b1614]" sections={PR_SECTIONS} notice={promoNotice(PICKRED_FREE_PROMO)} marks={{ resume: true, go: true }}
    resume={resume && { code: resume.code, waiting: resume.status === "waiting" }} onCreate={(v, name, isPublic) => onCreate({ ...toCreate(v), isPublic }, name)} prefs={prPrefs} {...rest} />;
}
