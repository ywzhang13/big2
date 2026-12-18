"use client";
// 觀戰者的房間畫面（決策 281／283 F1；小宜〈遊戲大廳 v4〉第 16 節、15／16 號圖）：和玩家看同一個等人面板（WaitingRoom 的 .gl wait 排法），差三處：
//   左欄沒有複製連結、多一條觀戰區（WatchZone）、「退出房間」換成「離開觀戰」；座位右邊是「申請觀戰／進入觀戰」，狀態寫在名字下面；
//   最下面那一格等人中寫「等待玩家 n/4」「等待房主開始」，開打中寫進度（呼叫端給，例「開打中 第 3/8 局」）。
// 只管畫面；申請、進觀戰、離開由各款接線（F2～F4）。狀態文字沿用「選擇想看的玩家」的 statusOf（spectateStatus 算出來的四種狀態）
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LobbyGame } from "@/components/gameLobby/GameLobby";
import LobbyStage from "@/components/lobby/LobbyStage";
import { useTick } from "./SpectateHost";
import { statusOf } from "./SpectatePicker";
import type { SpectateTarget } from "@/lib/spectate/client";
import "@/components/gameLobby/gameLobby.css";
import "./spectateRoom.css";

export type Watcher = { id: string; name: string; avatarUrl?: string | null };
export const WATCH_CAP = 10;

/** 頭像：照片蓋在名字第一個字上，載不到就藏起來（同座位） */
function Av({ name, url }: { name: string; url?: string | null }) {
  return (
    <span className="av" aria-hidden>{Array.from(name)[0] ?? ""}{url && (
      // eslint-disable-next-line @next/next/no-img-element -- LINE 頭像是外部網址
      <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} />
    )}</span>
  );
}

/** 觀戰區那一條：眼睛＋n/10＋頭像疊一排，點了開名單（10 格，沒人寫「空位」）。名單掛到 body：面板有模糊效果，放在裡面會被框住 */
export function WatchZone({ watchers, cap = WATCH_CAP }: { watchers: Watcher[]; cap?: number }) {
  const [open, setOpen] = useState(false);
  const n = Math.min(watchers.length, cap);
  return (
    <>
      <button type="button" className="gl-watch" data-gl-watch={n} aria-haspopup="dialog" aria-label={`觀戰區 ${n}/${cap}，看名單`} onClick={() => setOpen(true)}>
        <span className="n"><Eye />{n}/{cap}</span>
        <span className="avs">{watchers.slice(0, cap).map((w) => <Av key={w.id} name={w.name} url={w.avatarUrl} />)}</span>
      </button>
      {open && typeof document !== "undefined" && createPortal(<WatchList watchers={watchers.slice(0, cap)} cap={cap} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function WatchList({ watchers, cap, onClose }: { watchers: Watcher[]; cap: number; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const closeFn = useRef(onClose);
  useEffect(() => { closeFn.current = onClose; });
  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") closeFn.current(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  return (
    <div className="gl-dmask" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="gl-dlg gl-wdlg" role="dialog" aria-modal="true" aria-labelledby="gl-wdlg-t" data-gl-wlist>
        <b id="gl-wdlg-t"><Eye />觀戰區 {watchers.length}/{cap}</b>
        <div className="gl-wlist">
          {Array.from({ length: cap }, (_, i) => {
            const w = watchers[i];
            return w
              ? <div key={w.id} className="w" data-gl-watcher><Av name={w.name} url={w.avatarUrl} /><span className="nm">{w.name}</span></div>
              : <div key={`e${i}`} className="w empty" data-gl-watcher-empty>空位</div>;
          })}
        </div>
        <div className="gl-dlg-act one">
          <button ref={closeRef} type="button" className="gl-btn line" onClick={onClose}>關閉</button>
        </div>
      </div>
    </div>
  );
}

const Eye = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
  </svg>
);

/** 名字下面那行：還沒申請（可申請）不寫；其他照 statusOf 的字和顏色 */
export function seatStatus(t: SpectateTarget, skew: number): { text: string; tone: "" | "approved" | "rejected" | "muted"; canApply: boolean } {
  const s = statusOf(t, skew);
  const tone = s.tone === "ok" ? "approved" : s.tone === "bad" ? "rejected" : s.tone;
  return { text: t.status === "available" && s.canApply ? "" : s.text, tone, canApply: s.canApply };
}

export default function SpectateRoom({ game, code, summary, players, hostId, playing, skew = 0, watchers, cap = WATCH_CAP, full = false, watchLabel = "進入觀戰", onApply, onWatch, onLeave }: {
  game: LobbyGame;
  code: string;
  /** 設定摘要（同 WaitingRoom） */
  summary: string[];
  /** 座位上的玩家和我對他的申請狀態（spectateStatus 算的） */
  players: SpectateTarget[];
  hostId: string;
  /** 開打中：最下面那一格寫的字（例「開打中 第 3/8 局」）；等人中給 null（已同意那家的「進入觀戰」先灰著，開局後才有牌桌可看，F2 會自動進） */
  playing: string | null;
  /** 伺服器時間差（倒數用） */
  skew?: number;
  /** 進到這個房間畫面的觀戰者（含自己） */
  watchers: Watcher[];
  cap?: number;
  /** 觀戰區已滿、我又還沒被任何一家同意（K5）：能申請的座位改寫「觀戰已滿」、申請鈕變灰（等待回應中的照舊倒數） */
  full?: boolean;
  /** 已同意那位的按鈕（麻將「觀看視角」） */
  watchLabel?: string;
  onApply: (t: SpectateTarget) => void;
  onWatch: (seat: number) => void;
  onLeave: () => void;
}) {
  // 有倒數（等待回應、冷卻）才每秒重畫
  useTick(players.some((p) => p.status !== "approved" && (p.expiresAt != null || p.cooldownUntil != null || !p.canRequest)));
  const n = players.length;
  return (
    <div className="gl wait gl-st gl-spx" data-gl="wait" data-gl-spectate>
      <LobbyStage game={game} shade="task" />
      <div className="gl-pn" data-gl-pn>
        <div className="gl-col a">
          <div className="gl-code">
            <small>房號</small>
            <b data-gl-room>{code}</b>
          </div>
          {summary.length > 0 && <div className="gl-chips">{summary.map((s) => <span key={s}>{s}</span>)}</div>}
          <WatchZone watchers={watchers} cap={cap} />
          <div className="gl-leave">
            <button type="button" className="gl-btn line quiet" data-gl-leave onClick={onLeave}>離開觀戰</button>
          </div>
        </div>
        <i className="gl-vr" aria-hidden />
        <div className="gl-col b">
          <div className="gl-seats">{[0, 1, 2, 3].map((i) => {
            const p = players.find((s) => s.seat === i);
            if (!p) return <div key={i} className="gl-seat empty" data-gl-seat="" />;
            const st = full && p.status !== "approved" && p.status !== "pending" ? { text: "觀戰已滿", tone: "muted" as const, canApply: false } : seatStatus(p, skew);
            return (
              <div key={i} className="gl-seat" data-gl-seat={p.seat} data-spectate-target={p.seat} data-status={p.status}>
                <Av name={p.name} url={p.avatarUrl} />
                <span className="who">
                  <span className="nm">{p.name}</span>
                  {st.text && <span className={`st ${st.tone}`} data-gl-st>{st.text}</span>}
                </span>
                {p.playerId === hostId && <span className="gl-tag host">房主</span>}
                {p.status === "approved"
                  ? <button type="button" className="gl-ask go" disabled={!playing} onClick={() => onWatch(p.seat)} data-spectate-watch={p.seat}>{watchLabel}</button>
                  : <button type="button" className="gl-ask" disabled={!st.canApply} onClick={() => onApply(p)} data-spectate-apply={p.seat}>申請觀戰</button>}
              </div>
            );
          })}</div>
          <div className="gl-act">
            <div className={`gl-btn mute${playing ? " live" : ""}`} data-gl-status>{playing ?? (n < 4 ? `等待玩家 ${n}/4` : "等待房主開始")}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
