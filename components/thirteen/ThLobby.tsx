"use client";
// 十三支大廳：首頁沿用麻將大廳（.mjl-*，品牌＋回到房間／建立房間／加入房間／返回首頁）；
//   建立房間、加入房間用三款共用的元件（components/gameLobby，小宜〈共用開房流程 v1.1〉2026-11-19）：
//   建立：暱稱＋理牌時間（15～120 秒，每次 15）、局數 8／16／32、底分 30／50／100／200＋自訂 10～100000
//   加入：房號 4 碼＋暱稱
// 房卡第二批（小宜〈房卡 v1.2〉2-4、第 3 節）：被暫停時按鈕上面紅條「帳號已暫停」、建立／加入變灰不能按；「歷史紀錄」進總大廳紀錄的十三支頁籤
import { parseCustom, type LobbySection } from "@/components/gameLobby/GameLobby";
import GameLobbyHome from "@/components/gameLobby/GameLobbyHome";
import { makeCard, type ThirteenMode } from "@/lib/thirteen";
import type { MjAuthUser } from "@/hooks/useAuth";
import { cardSrc } from "../gameTable/cardArt";
import { ThFeltPrefs } from "./ThFeltMenu";
import { ARRANGE_DEFAULT, ARRANGE_MAX, ARRANGE_MIN, ARRANGE_STEP, normalizeArrangeSec } from "./arrangeTime";

export const HAND_OPTIONS = [8, 16, 32]; // 老闆 2026-11-18：開房局數只能選 8／16／32（伺服器其他值回 400）
/** 底分（老闆 2026-11-19）：每局分數＝墩數 × 底分；伺服器乘好再回傳，前端只顯示。預設四顆，更大或其他數字用「自訂」（10～100000 的整數） */
export const BASE_SCORE_OPTIONS = [30, 50, 100, 200];
export const BASE_SCORE_DEFAULT = 100;
export const BASE_SCORE_MIN = 10, BASE_SCORE_MAX = 100000;
/** 自訂底分：只收 10～100000 的整數，其他（空白、小數、超出範圍）回 null＝不能開房 */
export const parseBaseScore = (text: string): number | null => parseCustom(text, BASE_SCORE_MIN, BASE_SCORE_MAX);
/** 開房模式（老闆 2026-12-10 決策 85）：0＝彩金模式（預設）、1＝鬼牌模式；送給伺服器時換成 "lucky"／"ghost"（lib/thirteen/API.md 鬼牌模式一節） */
export const MODE_OPTIONS = [0, 1];
export const modeOf = (v: number): ThirteenMode => (v === 1 ? "ghost" : "lucky");
/** 開房設定卡（共用外框照這個畫；順序照設計稿：理牌時間、局數、底分；模式（2026-12-10）接在最後） */
export const TH_SECTIONS: LobbySection[] = [
  { kind: "stepper", key: "sec", title: "理牌時間", min: ARRANGE_MIN, max: ARRANGE_MAX, step: ARRANGE_STEP, unit: "秒", value: ARRANGE_DEFAULT, normalize: normalizeArrangeSec },
  { kind: "single", key: "hands", title: "局數", cols: 3, options: HAND_OPTIONS, unit: "局", value: 8 },
  { kind: "custom", key: "base", title: "底分", cols: 5, options: BASE_SCORE_OPTIONS, value: BASE_SCORE_DEFAULT, min: BASE_SCORE_MIN, max: BASE_SCORE_MAX },
  { kind: "single", key: "mode", title: "模式", cols: 2, options: MODE_OPTIONS, labels: { 0: "彩金模式", 1: "鬼牌模式" }, value: 0 },
];
const BRAND_CARDS = [makeCard("S", 14, 1), makeCard("H", 13, 1), makeCard("D", 12, 1)];

export function ThBrand() {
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
        <h1>十三支</h1>
        <p>THIRTEEN · 4 PLAYERS</p>
      </span>
    </div>
  );
}

/** 右上齒輪：和牌桌 ≡ →「設定」同一個面板（決策 281）；邀請連結的暱稱畫面也用 */
export const thPrefs = (onClose: () => void) => <ThFeltPrefs onClose={onClose} />;

export default function ThLobby({ resume, onCreate, ...rest }: {
  user: MjAuthUser;
  onSignOut: () => void;
  busy: boolean;
  error: string;
  resume: { code: string; status: string } | null;
  /** 暱稱欄預設值（game_name → LINE 名稱前 8 個字） */
  nameInit: { name: string; fromLine: boolean };
  onCreate: (arrangeSec: number, totalHands: number, baseScore: number, name: string, mode: ThirteenMode, isPublic: boolean) => void;
  onJoin: (code: string, name: string) => void;
  onResume: (code: string) => void;
  onHome: () => void;
  /** 歷史紀錄：頁內換頁（router.push），背景音樂不從頭 */
  onRecords?: () => void;
}) {
  // 三款共用大廳（components/gameLobby/GameLobbyHome.tsx，共用合併 C8）
  return <GameLobbyHome game="thirteen" brand={<ThBrand />} rootClass="lb-th flex-1 bg-[#0f2a1a]" sections={TH_SECTIONS}
    resume={resume && { code: resume.code, waiting: resume.status === "waiting" }} onCreate={(v, name, isPublic) => onCreate(v.sec, v.hands, v.base, name, modeOf(v.mode), isPublic)} prefs={thPrefs} {...rest} />;
}
