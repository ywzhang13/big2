"use client";
// 觀戰頁的入口（輸入房號、錯誤）、選玩家（申請、等待、同意、拒絕、冷卻）、被收回提示：麻將和十三支共用（2026-12-03 從 app/mahjong/watch/page.tsx 抽出來，畫面不變）。
// 只管畫面；查房、申請、進觀戰由各遊戲的頁面做。文字不同的地方（說明、按鈕、收回提示）由頁面傳進來
import type { ReactNode } from "react";
import { secondsLeft, type SpectateGame, type SpectateLookupError, type SpectateRoom, type SpectateTarget } from "@/lib/mahjong/spectateClient";
import LobbyStage from "@/components/lobby/LobbyStage";
import { SpxAvatar, SpxToast } from "./SpectateHost";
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

/** 卡片上的狀態文字與樣式（規格 5.3、5.4）：冷卻看 cooldownUntil、能不能申請看伺服器的 canRequest */
function statusOf(t: SpectateTarget, skew: number): { text: string; tone: "" | "ok" | "bad" | "muted"; canApply: boolean } {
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

export default function SpectatePicker({ game, code, setCode, room, skew, error, setError, busy, lineIn, desk, lede, hint, watchLabel, onLookup, onLogin, onHome, onBack, onApply, onWatch, toast, prefs, revoked }: {
  game: SpectateGame;
  code: string;
  setCode: (c: string) => void;
  /** null＝還在輸入房號 */
  room: SpectateRoom | null;
  /** 伺服器時間差（倒數用） */
  skew: number;
  error: SpectateLookupError | null;
  setError: (e: SpectateLookupError | null) => void;
  busy: boolean;
  /** LINE 登入（不是遊客） */
  lineIn: boolean;
  desk: boolean;
  /** 入口標題下的說明 */
  lede: string;
  /** 選玩家最下面多一行說明（十三支：看得到什麼） */
  hint?: string;
  /** 已同意那位的按鈕 */
  watchLabel: string;
  onLookup: (code: string) => void | Promise<void>;
  onLogin: () => void;
  /** 返回這款遊戲的大廳 */
  onHome: () => void;
  /** 選玩家 → 回到輸入房號 */
  onBack: () => void;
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
  return (
    // 中式賭坊風格（小宜〈觀戰-麻將換風格與十三支觀戰〉4-1）：那款遊戲的大廳背景＋一塊深木金框面板，位置同建立房間（.gl .gl-st .gl-pn）
    <div className="spx gl gl-st" data-spectate-page>
      <LobbyStage game={game} shade="task" />
      {prefs}
      {!room ? (
        <div className="gl-pn spx-entry" data-spectate-entry>
          <h1>輸入房號觀戰</h1>
          {!err && <p className="lede">{lede}</p>}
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
          {err ? (
            <div className="spx-err" id="spx-err" role="alert" data-spectate-error={error}>
              <div><b>{err.title}</b><p>{err.body(code)}</p></div>
              <button type="button" className="gl-btn line" onClick={errAction}>{err.cta}</button>
            </div>
          ) : <p className="foot">觀戰只能看，不能操作、聊天或發語音</p>}
          <button type="button" className="gl-back" onClick={onHome} data-spectate-exit>返回</button>
        </div>
      ) : (
        <div className="gl-pn spx-list" data-spectate-list>
          <div className="head">
            <h1>選擇想看的玩家</h1>
            <span className="gl-chips"><span>房間 {room.code}</span></span>
            <span className="sp" />
            <button type="button" className="gl-btn line" onClick={onBack}>返回</button>
          </div>
          <div className="spx-cards">
            {room.players.map((t) => {
              const st = statusOf(t, skew);
              return (
                <div key={t.seat} className={`spx-card ${t.status}`} data-spectate-target={t.seat} data-status={t.status}>
                  <SpxAvatar url={t.avatarUrl} name={t.name} large={desk} />
                  <div className="grow">
                    <div className="nm">{t.name}</div>
                    <div className={`st ${st.tone}`}>{st.text}</div>
                  </div>
                  {t.status === "approved" ? (
                    <button type="button" className="gl-btn" onClick={() => onWatch(t.seat)} data-spectate-watch={t.seat}>{watchLabel}</button>
                  ) : (
                    <button type="button" className="gl-btn" disabled={!st.canApply} onClick={() => onApply(t)} data-spectate-apply={t.seat}>申請觀戰</button>
                  )}
                </div>
              );
            })}
          </div>
          {hint && <div className="hint">{hint}</div>}
          <div className="hint">同一位玩家 30 秒內只能申請一次</div>
        </div>
      )}
      {revoked && <div className="spx-revoked-mask" aria-hidden />}
      {revoked && (
        <div className="spx-revoked" role="alertdialog" aria-live="assertive" data-spectate-revoked={revoked.seat}>
          <b>{revoked.name}已收回觀戰同意</b>
          <p>{revoked.note}</p>
          <button type="button" className="spx-btn primary" onClick={revoked.onCta}>{revoked.cta}</button>
        </div>
      )}
      <SpxToast text={toast?.text ?? null} assertive={toast?.assertive} />
    </div>
  );
}
