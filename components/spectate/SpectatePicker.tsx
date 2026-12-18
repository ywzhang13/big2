"use client";
// 觀戰頁的入口（輸入房號、錯誤）、選玩家（申請、等待、同意、拒絕、冷卻）、被收回提示：麻將和十三支共用（2026-12-03 從 app/mahjong/watch/page.tsx 抽出來，畫面不變）。
// 只管畫面；查房、申請、進觀戰由各遊戲的頁面做。文字不同的地方（說明、按鈕、收回提示）由頁面傳進來
// 決策 283 F2／F3：查到房間後不再是「選擇想看的玩家」清單，改成和玩家同一塊的房間畫面（SpectateRoom：座位、設定摘要、觀戰區 n/10）；
//   等人中、開打中都是這個畫面；「離開觀戰」回這款的大廳
import type { ReactNode } from "react";
import { settingsParts, type LobbyRoom } from "@/components/lobby/lobbyRooms";
import SpectateRoomView, { WATCH_CAP } from "./SpectateRoom";
import { secondsLeft, type SpectateGame, type SpectateLookupError, type SpectateRoom, type SpectateTarget } from "@/lib/spectate/client";
import LobbyStage from "@/components/lobby/LobbyStage";
import { SpxToast } from "./SpectateHost";
import "@/components/gameLobby/gameLobby.css";
import "./spectate.css";

const ERRORS: Record<SpectateLookupError, { title: string; body: (code: string) => string; cta: string }> = {
  // 整場打完伺服器會刪房，也是回 404 room_not_found（阿哲 2026-10-30：後端不改，文字一起涵蓋）
  not_found: { title: "房號不存在，或牌局已結束", body: (c) => `找不到房間 ${c}，請確認房號後再試。`, cta: "重新輸入" },
  not_started: { title: "牌局尚未開始", body: () => "房間已建立，開局後才能申請觀戰。", cta: "返回大廳" },
  not_line: { title: "尚未登入 LINE", body: () => "觀戰會顯示你的 LINE 本名與頭像。", cta: "使用 LINE 登入" },
  is_player: { title: "無法觀戰自己的牌桌", body: () => "正在這間房打牌的玩家不能觀戰同桌。", cta: "回到牌桌" },
  ended: { title: "牌局已結束", body: () => "這間房已經結束，無法再申請觀戰。", cta: "返回大廳" },
  network: { title: "無法取得房間資料", body: () => "請檢查網路後再試一次。", cta: "重試" },
};

/** 開打中最下面那格（決策 287）：十三支／撿紅點／大老二「開打中 第 3/8 局」、麻將「開打中 第 2/4 圈 第 3 局」；局數欄位缺就只寫「開打中」 */
export function playingText(room: Pick<SpectateRoom, "round" | "totalRounds" | "roundUnit" | "handInRound">): string {
  const { round, totalRounds: total, roundUnit, handInRound: inRound } = room;
  if (round == null || total == null) return "開打中";
  if (roundUnit === "wind") return `開打中 第 ${round}/${total} 圈${inRound != null ? ` 第 ${inRound} 局` : ""}`;
  return `開打中 第 ${round}/${total} 局`;
}

/** 卡片上的狀態文字與樣式（規格 5.3、5.4）：冷卻看 cooldownUntil、能不能申請看伺服器的 canRequest */
export function statusOf(t: SpectateTarget, skew: number): { text: string; tone: "" | "ok" | "bad" | "muted"; canApply: boolean } {
  // 能不能申請等伺服器說；本機先數完、還沒拿到新資料時停在 1 秒，不寫「0 秒後」
  const cd = Math.max(t.canRequest ? 0 : 1, secondsLeft(t.cooldownUntil, skew));
  const can = t.canRequest && cd === 0;
  switch (t.status) {
    case "pending": {
      const n = secondsLeft(t.expiresAt, skew);
      return n > 0 ? { text: `等待回應・剩 ${n} 秒`, tone: "", canApply: false } : { text: "申請已失效・可以再次申請", tone: "muted", canApply: true };
    }
    case "approved": return { text: "已同意", tone: "ok", canApply: false };
    case "rejected": return can ? { text: "已拒絕・可以再次申請", tone: "bad", canApply: true } : { text: `已拒絕・${cd} 秒後可再申請`, tone: "bad", canApply: false };
    case "revoked": return can ? { text: "已收回", tone: "bad", canApply: true } : { text: `已收回・${cd} 秒後可再申請`, tone: "bad", canApply: false };
    case "expired": return can ? { text: "申請已失效・可以再次申請", tone: "muted", canApply: true } : { text: `冷卻 ${cd} 秒`, tone: "", canApply: false };
    default: return can ? { text: "可申請", tone: "", canApply: true } : { text: `冷卻 ${cd} 秒`, tone: "", canApply: false };
  }
}

/** 設定摘要：查房的 settings 和大廳列表同一個格式，字也用列表的（settingsParts）；開打中查房沒給就不放 */
export function roomSummary(game: SpectateGame, settings: SpectateRoom["settings"]): string[] {
  return settings ? settingsParts({ game, settings } as unknown as LobbyRoom) : [];
}

export default function SpectatePicker({ game, code, setCode, room, skew, error, setError, busy, lineIn, lede, watchLabel, onLookup, onLogin, onHome, onApply, onWatch, toast, prefs, revoked }: {
  game: SpectateGame;
  code: string;
  setCode: (c: string) => void;
  /** null＝還在輸入房號；有資料＝房間畫面 */
  room: SpectateRoom | null;
  /** 伺服器時間差（倒數用） */
  skew: number;
  error: SpectateLookupError | null;
  setError: (e: SpectateLookupError | null) => void;
  busy: boolean;
  /** LINE 登入（不是遊客） */
  lineIn: boolean;
  /** 入口標題下的說明 */
  lede: string;
  /** 已同意那位的按鈕 */
  watchLabel: string;
  onLookup: (code: string) => void | Promise<void>;
  onLogin: () => void;
  /** 返回這款遊戲的大廳（入口的「返回」、房間畫面的「離開觀戰」） */
  onHome: () => void;
  onApply: (t: SpectateTarget) => void;
  onWatch: (seat: number) => void;
  toast: { text: string; assertive?: boolean } | null;
  /** 這款遊戲的設定面板（麻將 MjPrefsPanel） */
  prefs?: ReactNode;
  revoked: { seat: number; name: string; note: string; cta: string; onCta: () => void } | null;
}) {
  const err = error ? ERRORS[error] : null;
  const errAction = () => {
    if (error === "not_line") return onLogin();
    if (error === "not_found") { setError(null); return; }
    if (error === "network") return void onLookup(code);
    onHome();
  };
  const overlays = (
    <>
      {revoked && <div className="spx-revoked-mask" aria-hidden />}
      {revoked && (
        <div className="spx-revoked" role="alertdialog" aria-live="assertive" data-spectate-revoked={revoked.seat}>
          <b>{revoked.name}已收回觀戰同意</b>
          <p>{revoked.note}</p>
          <button type="button" className="spx-btn primary" onClick={revoked.onCta}>{revoked.cta}</button>
        </div>
      )}
      <SpxToast text={toast?.text ?? null} assertive={toast?.assertive} />
    </>
  );
  if (room) {
    const v = room.viewers ?? { n: 0, cap: WATCH_CAP, list: [] };
    return (
      <div className="spx" data-spectate-page data-spectate-list data-spectate-status={room.status ?? "playing"}>
        <SpectateRoomView game={game} code={room.code} summary={roomSummary(game, room.settings)} players={room.players} hostId={room.players.find((p) => p.seat === room.hostSeat)?.playerId ?? ""}
          playing={room.status === "waiting" ? null : playingText(room)} skew={skew} cap={v.cap}
          watchers={v.list.map((w, i) => ({ id: String(i), name: w.name, avatarUrl: w.avatarUrl }))}
          full={v.n >= v.cap && !room.players.some((p) => p.status === "approved")}
          watchLabel={watchLabel} onApply={onApply} onWatch={onWatch} onLeave={onHome} />
        {prefs}
        {overlays}
      </div>
    );
  }
  return (
    // 中式賭坊風格（小宜〈觀戰-麻將換風格與十三支觀戰〉4-1）：那款遊戲的大廳背景＋一塊深木金框面板，位置同建立房間（.gl .gl-st .gl-pn）
    <div className="spx gl gl-st" data-spectate-page>
      <LobbyStage game={game} shade="task" />
      {prefs}
      <div className="gl-pn spx-entry" data-spectate-entry>
        <h1>輸入房號觀戰</h1>
        {!err && lede && <p className="lede">{lede}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!lineIn) { setError("not_line"); return; }
            if (code.length === 4) void onLookup(code);
          }}
        >
          <div className="row">
            <input id="spx-code" className="gl-in code" aria-label="房號" placeholder="房號" inputMode="numeric" maxLength={4} autoComplete="off" value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))} aria-invalid={!!err} aria-describedby={err ? "spx-err" : undefined} />
            <button type="submit" className="gl-btn" disabled={code.length !== 4 || busy} data-spectate-lookup>查看可觀戰玩家</button>
          </div>
        </form>
        {err && (
          <div className="spx-err" id="spx-err" role="alert" data-spectate-error={error}>
            <div><b>{err.title}</b><p>{err.body(code)}</p></div>
            <button type="button" className="gl-btn line" onClick={errAction}>{err.cta}</button>
          </div>
        )}
        <button type="button" className="gl-back" onClick={onHome} data-spectate-exit>返回</button>
      </div>
      {overlays}
    </div>
  );
}
