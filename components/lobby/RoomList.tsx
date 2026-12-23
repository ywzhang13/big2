"use client";
// 大廳房間列表（決策 266／269／272，小宜〈遊戲大廳設計規格〉v2 橫條）：一間房一條。
// 首頁（不帶 game）有分頁（全部／四款）和「輸入房號」（有沒打完的牌局＝「回到房間 房號」）；各款大廳帶 game，標題「開房中」、只列那一款。
// 資料來自 GET /api/lobby/rooms（lobbyRooms.ts fetchLobbyRooms）；每 10 秒問一次，畫面在背景時不問。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EyeIcon } from "@/components/ui/MjIcons";
import { ROOM_CODE_RE, mjFetch } from "@/lib/account/clientAuth";
import {
  GAME_NAME, LOBBY_GAMES, canJoin, canWatch, fetchLobbyRooms, joinHref, ruleParts, settingsParts, sortRooms, statusText, watchHref,
  type LobbyGame, type LobbyRoom,
} from "./lobbyRooms";
import "@/components/gameLobby/gameLobby.css"; // 輸入房號小視窗（.gl-dmask／.gl-dlg／.gl-in.code）
import "./roomList.css";

const POLL_MS = 10_000;

/** 每 10 秒問一次列表；畫面切到背景就停，回來馬上問一次。
 *  問失敗（沒登入 401、伺服器 500、斷線）：有上一次的就留著；一次都沒拿到就當沒有房間，不顯示錯誤。
 *  on＝false：不問（首頁自己問，列表用首頁給的） */
export function useLobbyRooms(game?: LobbyGame, on = true): LobbyRoom[] | null {
  const [rooms, setRooms] = useState<LobbyRoom[] | null>(null);
  useEffect(() => {
    if (!on) return;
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
  }, [game, on]);
  return rooms;
}

/** 一間房一條：左＝遊戲、房號、狀態、設定；中＝四個座位；右＝觀戰、加入 */
export function RoomRow({ r, onGo, onJoin, joinOff = false }: { r: LobbyRoom; onGo: (href: string) => void; onJoin?: (r: LobbyRoom) => void; joinOff?: boolean }) {
  const join = canJoin(r) && !joinOff, watch = canWatch(r), set = settingsParts(r, false), rules = ruleParts(r);
  return (
    <article className={`rl-row${canJoin(r) ? " open" : ""}`} data-rl-room={`${r.game}-${r.code}`}>
      <div className="rl-info">
        <div className="rl-id"><span className={`rl-g ${r.game}`}>{GAME_NAME[r.game]}</span><b className="rl-no">{r.code}</b>
          {rules.length > 0 && <span className="rl-rule" data-rl-rule>{rules.map((s) => <span key={s}>{s}</span>)}</span>}</div>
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

/** 首頁：我還坐著、沒打完的房（GET /api/<款>/my-room，大老二是 /api/game）；遊客、沒登入、問失敗都當沒有。
 *  好幾款都有時帶回「最近一局」：my-room 沒有時間欄位，開打中的優先（等人中的房比較可能是早先開了沒打），再照四款順序 */
const MY_ROOM_API: Record<LobbyGame, string> = { mahjong: "mahjong", thirteen: "thirteen", big2: "game", pickred: "pickred" };
function useMyRoom(on: boolean): { game: LobbyGame; code: string } | null {
  const [mine, setMine] = useState<{ game: LobbyGame; code: string } | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    void Promise.all(LOBBY_GAMES.map((game) => mjFetch(`/api/${MY_ROOM_API[game]}/my-room`)
      .then(async (res) => (res.ok ? ((await res.json()) as { room?: { code?: unknown; status?: unknown } | null }).room : null))
      .then((room) => (room && typeof room.code === "string" && ROOM_CODE_RE.test(room.code) ? { game, code: room.code, waiting: room.status === "waiting" } : null))
      .catch(() => null)))
      .then((all) => {
        const has = all.filter((x): x is { game: LobbyGame; code: string; waiting: boolean } => !!x);
        const pick = has.find((x) => !x.waiting) ?? has[0];
        if (alive) setMine(pick ? { game: pick.game, code: pick.code } : null);
      });
    return () => { alive = false; };
  }, [on]);
  return mine;
}

/** 輸入房號：列表裡有這個房號（或停在某一款的分頁）就進那一款 */
function CodeDialog({ rooms, tab, onClose, onGo }: { rooms: LobbyRoom[]; tab: LobbyGame | "all"; onClose: () => void; onGo: (href: string) => void }) {
  const [code, setCode] = useState(""), [bad, setBad] = useState(false);
  const submit = () => {
    const hit = rooms.filter((r) => r.code === code && (tab === "all" || r.game === tab));
    const game = hit.length === 1 ? hit[0].game : tab !== "all" ? tab : null;
    if (game) onGo(joinHref({ game, code })); else setBad(true);
  };
  return createPortal(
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
    </div>,
    document.body, // 列表面板有 backdrop-filter，fixed 的遮罩放在裡面會被框在面板內（沒有房間時面板只剩底下一條）
  );
}

/** 列表從沒有房間變成有房間後這段時間內，列表上的按鈕不收點擊（小宜規格第 13 節：手指正要按下去時剛好冒出第一間，會按到別人房間的「加入」）。
 *  各款大廳（v4 第 15-5 節）：面板以畫面 62% 為中心，房間數一變上方那一條會上下移動，所以「房間數有變動」後整個面板（含上方那一條）都不收點擊 */
export const ROOMS_APPEAR_COOL_MS = 500;

/** 沒給 onGo：整頁換過去 */
const assign = (href: string) => window.location.assign(href);

/** game 有給＝各款大廳（標題「開房中」、沒有分頁）；沒給＝首頁（分頁＋輸入房號）。
 *  onGo：換頁（首頁給 router.push，背景音樂不從頭）；onJoin：各款大廳在同一頁入座（同一頁只改 #room= 不會觸發加入）；
 *  joinOff：入座送出中、帳號暫停時「加入」全部停用；
 *  lead／tail：各款大廳標題列「開房中 N」左邊（返回首頁）、右邊（歷史紀錄……建立房間，見 LobbyBar.tsx），給了標題列就是 .rl-bar */
export default function RoomList({ game, rooms: given, onGo = assign, onJoin, joinOff, lead, tail }: {
  game?: LobbyGame;
  /** 首頁自己問列表（要用房間數決定版面）時傳進來；沒給就自己問 */
  rooms?: LobbyRoom[] | null;
  onGo?: (href: string) => void; onJoin?: (r: LobbyRoom) => void; joinOff?: boolean;
  lead?: ReactNode; tail?: ReactNode;
}) {
  const own = useLobbyRooms(game, given === undefined);
  const all = given === undefined ? own : given;
  const [tab, setTab] = useState<LobbyGame | "all">("all");
  const [dlg, setDlg] = useState(false);
  const mine = useMyRoom(!game); // 首頁：有沒打完的牌局，「輸入房號」本身換成「回到房間 房號」（決策 295）
  const rooms = all ?? [];
  const pick = game ?? tab;
  const show = sortRooms(rooms.filter((r) => pick === "all" || r.game === pick));
  const cnt = (g: LobbyGame | "all") => rooms.filter((r) => g === "all" || r.game === g).length;
  // 首頁：沒有房間 → 有房間；各款大廳：房間數有變動。記下時間，之後 0.5 秒內按鈕都不算（畫面一更新就記，比使用者下一次點擊早）
  const n = show.length, prevN = useRef(0), coolUntil = useRef(0);
  useLayoutEffect(() => { if (game ? n !== prevN.current : n > 0 && prevN.current === 0) coolUntil.current = performance.now() + ROOMS_APPEAR_COOL_MS; prevN.current = n; }, [n, game]);
  const cool = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { if (performance.now() >= coolUntil.current) f(...a); };
  const go = cool(onGo), join = onJoin && cool(onJoin);
  const bar = !!game && (lead !== undefined || tail !== undefined);
  return (
    // 各款大廳：上方那一條的按鈕也一起擋（連結要 preventDefault 才不會換頁）
    <section className="rl" aria-label="開房中" data-rl onClickCapture={bar ? (e) => { if (performance.now() < coolUntil.current) { e.preventDefault(); e.stopPropagation(); } } : undefined}>
      <div className={`rl-head${bar ? " rl-bar" : ""}`}>
        {game ? <>{lead}<h2>開房中<i>{n}</i></h2>{bar && <span className="sp" />}{tail}</> : <>
          <div className="tabs" role="tablist">{(["all", ...LOBBY_GAMES] as const).map((g) => (
            <button key={g} type="button" role="tab" aria-selected={g === tab} className={g === tab ? "on" : ""} onClick={() => setTab(g)} data-rl-tab={g}>
              {g === "all" ? "全部" : GAME_NAME[g]}<i>{cnt(g)}</i>
            </button>))}</div>
          {mine
            ? <button type="button" className="btn-gold rl-code rl-resume" onClick={() => onGo(joinHref(mine))} data-rl-resume={`${mine.game}-${mine.code}`}>回到房間 <b>{mine.code}</b></button>
            : <button type="button" className="btn-line rl-code" onClick={() => setDlg(true)} data-rl-code>輸入房號</button>}
        </>}
      </div>
      {all && <div className="rl-list">{show.length ? show.map((r) => <RoomRow key={`${r.game}-${r.code}`} r={r} onGo={go} onJoin={join} joinOff={joinOff} />) : <div className="rl-none">目前沒有房間</div>}</div>}
      {dlg && <CodeDialog rooms={rooms} tab={pick} onClose={() => setDlg(false)} onGo={onGo} />}
    </section>
  );
}
