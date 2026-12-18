"use client";
// 大廳房間列表（決策 266／269／272，小宜〈遊戲大廳設計規格〉v2 橫條）：一間房一條。
// 首頁（不帶 game）有分頁（全部／四款）和「輸入房號」；各款大廳帶 game，標題「開房中」、只列那一款。
// 資料來自 GET /api/lobby/rooms（lobbyRooms.ts fetchLobbyRooms）；每 10 秒問一次，畫面在背景時不問。
import { useEffect, useState } from "react";
import { EyeIcon } from "@/components/ui/MjIcons";
import {
  GAME_NAME, LOBBY_GAMES, canJoin, canWatch, fetchLobbyRooms, joinHref, settingsParts, sortRooms, statusText, watchHref,
  type LobbyGame, type LobbyRoom,
} from "./lobbyRooms";
import "@/components/gameLobby/gameLobby.css"; // 輸入房號小視窗（.gl-dmask／.gl-dlg／.gl-in.code）
import "./roomList.css";

const POLL_MS = 10_000;

/** 每 10 秒問一次列表；畫面切到背景就停，回來馬上問一次。
 *  問失敗（沒登入 401、伺服器 500、斷線）：有上一次的就留著；一次都沒拿到就當沒有房間，不顯示錯誤 */
export function useLobbyRooms(game?: LobbyGame): LobbyRoom[] | null {
  const [rooms, setRooms] = useState<LobbyRoom[] | null>(null);
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      try { const r = await fetchLobbyRooms(game); if (alive) setRooms(r); } catch { if (alive) setRooms((prev) => prev ?? []); }
      if (alive && !document.hidden) timer = setTimeout(tick, POLL_MS);
    };
    const onVis = () => { if (!document.hidden) void tick(); };
    void tick();
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; clearTimeout(timer); document.removeEventListener("visibilitychange", onVis); };
  }, [game]);
  return rooms;
}

/** 一間房一條：左＝遊戲、房號、狀態、設定；中＝四個座位；右＝觀戰、加入 */
export function RoomRow({ r, onGo, onJoin, joinOff = false }: { r: LobbyRoom; onGo: (href: string) => void; onJoin?: (r: LobbyRoom) => void; joinOff?: boolean }) {
  const join = canJoin(r) && !joinOff, watch = canWatch(r), set = settingsParts(r);
  return (
    <article className={`rl-row${canJoin(r) ? " open" : ""}`} data-rl-room={`${r.game}-${r.code}`}>
      <div className="rl-info">
        <div className="rl-id"><span className={`rl-g ${r.game}`}>{GAME_NAME[r.game]}</span><b className="rl-no">{r.code}</b></div>
        <div className="rl-st">{statusText(r)}</div>
        <div className={`rl-set${set.join("").length > 14 ? " long" : ""}`}>{set.map((s) => <span key={s}>{s}</span>)}</div>
      </div>
      <div className="rl-seats">{r.seats.map((s, i) => s
        ? <div key={i} className="rl-seat">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <span className="av">{Array.from(s.name)[0]}{s.avatarUrl && <img src={s.avatarUrl} alt="" />}</span>
            <span className={`nm${Array.from(s.name).length > 6 ? " long" : ""}`}>{s.name}</span>
          </div>
        : <div key={i} className="rl-seat empty">空位</div>)}</div>
      <div className="rl-act">
        <button type="button" className="btn-line rl-btn" disabled={!watch} aria-label={`觀戰 ${r.viewers.n}/${r.viewers.cap}`} data-rl-watch onClick={() => onGo(watchHref(r))}>
          <i><EyeIcon size={17} />{r.viewers.n}/{r.viewers.cap}</i>觀戰
        </button>
        <button type="button" className="btn-gold rl-btn" disabled={!join} data-rl-join onClick={() => (onJoin ? onJoin(r) : onGo(joinHref(r)))}>加入</button>
      </div>
    </article>
  );
}

/** 輸入房號：列表裡有這個房號（或停在某一款的分頁）就進那一款 */
function CodeDialog({ rooms, tab, onClose, onGo }: { rooms: LobbyRoom[]; tab: LobbyGame | "all"; onClose: () => void; onGo: (href: string) => void }) {
  const [code, setCode] = useState(""), [bad, setBad] = useState(false);
  const submit = () => {
    const hit = rooms.filter((r) => r.code === code && (tab === "all" || r.game === tab));
    const game = hit.length === 1 ? hit[0].game : tab !== "all" ? tab : null;
    if (game) onGo(joinHref({ game, code })); else setBad(true);
  };
  return (
    <div className="gl-dmask" onClick={onClose}>
      <form className="gl-dlg rl-dlg" role="dialog" aria-modal="true" aria-labelledby="rl-code-t" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (code.length === 4) submit(); }}>
        <b id="rl-code-t">輸入房號</b>
        <input className={`gl-in code${bad ? " bad" : ""}`} aria-label="房號（4 位數字）" inputMode="numeric" maxLength={4} autoFocus value={code} aria-invalid={bad}
          onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 4)); setBad(false); }} />
        {bad && <p className="rl-bad" role="alert">找不到這個房號</p>}
        <div className="gl-dlg-act">
          <button type="button" className="gl-btn line" onClick={onClose}>取消</button>
          <button type="submit" className="gl-btn" disabled={code.length !== 4}>加入</button>
        </div>
      </form>
    </div>
  );
}

/** 沒給 onGo：整頁換過去 */
const assign = (href: string) => window.location.assign(href);

/** game 有給＝各款大廳（標題「開房中」、沒有分頁）；沒給＝首頁（分頁＋輸入房號）。
 *  onGo：換頁（首頁給 router.push，背景音樂不從頭）；onJoin：各款大廳在同一頁入座（同一頁只改 #room= 不會觸發加入）；
 *  joinOff：入座送出中、帳號暫停時「加入」全部停用 */
export default function RoomList({ game, onGo = assign, onJoin, joinOff }: { game?: LobbyGame; onGo?: (href: string) => void; onJoin?: (r: LobbyRoom) => void; joinOff?: boolean }) {
  const all = useLobbyRooms(game);
  const [tab, setTab] = useState<LobbyGame | "all">("all");
  const [dlg, setDlg] = useState(false);
  const rooms = all ?? [];
  const pick = game ?? tab;
  const show = sortRooms(rooms.filter((r) => pick === "all" || r.game === pick));
  const cnt = (g: LobbyGame | "all") => rooms.filter((r) => g === "all" || r.game === g).length;
  return (
    <section className="rl" aria-label="開房中" data-rl>
      <div className="rl-head">
        {game ? <h2>開房中<i>{show.length}</i></h2> : <>
          <div className="tabs" role="tablist">{(["all", ...LOBBY_GAMES] as const).map((g) => (
            <button key={g} type="button" role="tab" aria-selected={g === tab} className={g === tab ? "on" : ""} onClick={() => setTab(g)} data-rl-tab={g}>
              {g === "all" ? "全部" : GAME_NAME[g]}<i>{cnt(g)}</i>
            </button>))}</div>
          <button type="button" className="btn-line rl-code" onClick={() => setDlg(true)} data-rl-code>輸入房號</button>
        </>}
      </div>
      {all && <div className="rl-list">{show.length ? show.map((r) => <RoomRow key={`${r.game}-${r.code}`} r={r} onGo={onGo} onJoin={onJoin} joinOff={joinOff} />) : <div className="rl-none">目前沒有房間</div>}</div>}
      {dlg && <CodeDialog rooms={rooms} tab={pick} onClose={() => setDlg(false)} onGo={onGo} />}
    </section>
  );
}
