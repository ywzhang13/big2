"use client";
// 大老二：LINE 登入（決策 139，同十三支、撿紅點）→ 大廳（Big2Lobby）→ 等人 → 牌桌 → 這局結算。
// 房號放在網址 #room=1234：重新整理、邀請連結、「回到房間」都用同一個房號呼叫 join，伺服器照登入帳號認回原座位，
// 回傳的 playerId 才是這個座位的（換裝置回來不一定等於這台存的 big2_pid），之後每一支都用它（lib/big2/API.md）
import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { hasOldSeat, useGame, type Big2ActResult, type Big2ConfirmInfo } from "@/hooks/useGame";
import { useMjAuth } from "@/hooks/useMjAuth";
import { mjFetch, mjStorage } from "@/lib/mahjong/clientAuth";
import StartConfirm, { secondsLeftOf } from "@/components/gameLobby/StartConfirm";
import { big2ConfirmNote, big2ConfirmSeats } from "@/hooks/big2StartConfirmView";
import { START_CONFIRM_MS } from "@/lib/lobby/startConfirm";
import { big2RoomSafe, useAutoUpdate } from "@/lib/autoUpdate";
import Big2Lobby, { Big2Brand } from "@/components/big2/Big2Lobby";
import Big2Table from "@/components/big2/Big2Table";
import { createBody, createError, joinError, waitingSummary } from "@/components/big2/room";
import Big2Result from "@/components/big2/Big2Result";
import RoomClosed from "@/components/RoomClosed";
import { closedFromResponse, type RoomClosedInfo } from "@/hooks/roomClosed";
import { AuthBar, GuestGate, LoginGate, PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { deckSrcs } from "@/components/thirteen/cardArt";
import { buildDeck } from "@/lib/thirteen";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGamePrefsAccount } from "@/components/gamePrefs/accountBinding";
import { gameVibrate } from "@/components/gamePrefs/vibrate";
import { useBgm } from "@/lib/bgm";
import { InviteNamePrompt, KickedNotice, KickNote, WaitingRoom } from "@/components/gameLobby/GameLobby";
import { initialName, inviteNeedsName, loadGameName, saveGameName } from "@/components/gameLobby/name";
import BlockedDialog from "@/components/roomCard/BlockedDialog";
import { blockedFrom, type Blocked } from "@/components/roomCard/client";
import { refreshMyCards } from "@/components/roomCard/useMyCards";

/** 入座成功（join 的回應）；noLogin＝沒登入回到的舊座位（LINE 登入上線前入座），打完之前不要求登入 */
interface Big2Join { roomId: string; code: string; playerId: string; name: string; noLogin: boolean }

const newPlayerId = () => Math.random().toString(36).slice(2, 10);
function getMyId(): string {
  const store = mjStorage();
  let id = store.getItem("big2_pid");
  if (!id) { id = newPlayerId(); store.setItem("big2_pid", id); }
  return id;
}
const hashRoom = () => /^#room=(\d{4})$/.exec(window.location.hash)?.[1] ?? null;
/** LINE 登入回來房號在 ?room=（loginReturnUrl）：換成 #room= */
function adoptQueryRoom(): void {
  const room = new URLSearchParams(window.location.search).get("room");
  if (room && /^\d{4}$/.test(room)) window.history.replaceState(window.history.state, "", `${window.location.pathname}#room=${room}`);
}
const clearHash = () => window.history.replaceState(null, "", window.location.pathname);
const storedName = () => loadGameName(mjStorage(), { mj: mjStorage(), big2: window.localStorage });

async function call<T>(path: string, body?: Record<string, unknown>): Promise<{ status: number; body: T & { error?: string; message?: string } }> {
  const res = await mjFetch(path, body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export default function Big2Page() {
  return (
    <>
      <Home />
      {/* 牌桌是橫拿的版面（決策 127）：手機直拿時蓋「請把手機轉成橫向」，同撿紅點；底下照常掛著，不斷線 */}
      <PortraitHint label="返回首頁" onClick={() => { window.location.href = "/"; }} />
    </>
  );
}

function Home() {
  const router = useRouter();
  const auth = useMjAuth();
  // 共用設定（左上 ≡ →「設定」）跟著登入的人：LINE 帳號讀寫帳號的、訪客和沒登入用這台；換帳號、登出不殘留（同十三支、麻將）
  useGamePrefsAccount(auth);
  const loggedIn = auth.status === "in" && !!auth.user;
  const [join, setJoin] = useState<Big2Join | null>(null);
  const joinRef = useRef<Big2Join | null>(null); // 網址換房號時比對用（hashchange）
  const [closed, setClosed] = useState<RoomClosedInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [resume, setResume] = useState<{ code: string; waiting: boolean } | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  // 被房主請出房間：回大老二大廳，蓋「你已被請出房間」（按「知道了」才關）
  const [kickedFrom, setKickedFrom] = useState("");
  const inRoom = !!join && (loggedIn || join.noLogin);
  const lineName = auth.user?.displayName ?? null;
  const autoName = useCallback(() => initialName(storedName(), lineName).name || "玩家", [lineName]);
  // 自動換新版（lib/autoUpdate.ts）：沒登入、大廳首頁、這場已結束才算安全；取名、送出中不動；進房間後由 RoomView 判斷（建立、加入的表單由 Big2Lobby 擋）
  useAutoUpdate(inRoom ? null : !busy && !invite);
  // 背景音樂（lib/bgm.ts）：牌桌那層（RoomView）掛著時交給它，登入、大廳、開房、加入播大廳 A
  useBgm(inRoom ? null : "lobby");

  const doJoin = useCallback(async (code: string, name: string, save = false) => {
    setBusy(true); setError("");
    try {
      const post = (playerId: string) => call<{ roomId: string; playerId: string }>("/api/game/join", { code, playerId, name });
      let r = await post(getMyId());
      // 這台存的玩家 id 被別的帳號用掉了（同一台換帳號登入）：換一個再試；之後都用伺服器回的 playerId
      if (r.body.error === "player_taken" || r.body.error === "host_reserved") r = await post(newPlayerId());
      if (r.status === 410) { setInvite(null); setClosed(closedFromResponse(r.body)); return; } // 這場已結束
      if (r.status === 401) { setError(r.body.message ?? "請先用 LINE 登入"); return; } // 房號留在網址上，登入後接著進
      if (r.status !== 200) {
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); }
        else setError(joinError(r.status, r.body));
        if (hashRoom() === code) clearHash();
        return;
      }
      if (save) saveGameName(mjStorage(), name);
      const j: Big2Join = { roomId: r.body.roomId, code, playerId: r.body.playerId, name, noLogin: !loggedIn };
      joinRef.current = j;
      setInvite(null); setResume(null);
      setJoin(j);
      if (hashRoom() !== code) window.location.hash = `room=${code}`;
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }, [loggedIn]);

  async function doCreate(values: Record<string, number>, name: string) {
    setBusy(true); setError("");
    try {
      const r = await call<{ code: string }>("/api/game/create", createBody(getMyId(), values));
      if (r.status !== 200) {
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); } else setError(createError(r.body));
        return;
      }
      await doJoin(r.body.code, name, true); // 開完房還要入座
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }

  // 網址有房號就直接入座（重新整理、邀請連結）；沒有就查有沒有還沒打完的房。
  // 沒登入時只有這台存過舊座位才試：LINE 登入上線前開的房要能打完（不是舊座位伺服器回 401，留在登入畫面）
  const enter = useCallback(() => {
    adoptQueryRoom();
    const code = hashRoom();
    if (!loggedIn) { if (code && hasOldSeat()) void doJoin(code, autoName()); return; }
    if (code) {
      if (inviteNeedsName(storedName())) setInvite(code);
      else void doJoin(code, autoName());
      return;
    }
    call<{ room: { code: string; status: string } | null }>("/api/game/my-room")
      .then((r) => setResume(r.status === 200 && r.body.room ? { code: r.body.room.code, waiting: r.body.room.status === "waiting" || r.body.room.status === "ready_check" } : null))
      .catch(() => {});
  }, [loggedIn, doJoin, autoName]);
  const ready = loggedIn || auth.status === "out";
  useEffect(() => {
    // 登入狀態確定、或離開房間後接著做一次
    if (ready && !join) enter();
  }, [ready, join, enter]);

  const leaveRoom = useCallback(() => {
    joinRef.current = null;
    setInvite(null); setResume(null);
    setJoin(null);
  }, []);
  const backToLobby = useCallback(() => { clearHash(); leaveRoom(); }, [leaveRoom]);
  // 按上一頁、在同一頁貼上別間房的連結（只有 # 後面變）：離開現在的畫面，照新的網址再走一次
  useEffect(() => {
    const onHash = () => {
      if (joinRef.current && hashRoom() === joinRef.current.code) return; // 入座後自己改的網址
      setClosed(null); setError("");
      const had = !!joinRef.current;
      leaveRoom();
      if (!had && ready) enter();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [leaveRoom, enter, ready]);

  const goHome = () => { window.location.href = "/"; };
  const onKicked = useCallback((code: string) => { setKickedFrom(code); backToLobby(); }, [backToLobby]);

  if (closed) return <RoomClosed info={closed} onGoHome={goHome} />;
  // 房間：照房號重新加入時（座位換人、換帳號）key 變了就整個重掛
  if (join && inRoom) {
    return <RoomView key={`${join.roomId}:${join.playerId}`} join={join} onGoHome={goHome} onLeft={backToLobby} onKicked={onKicked} onForbidden={leaveRoom} />;
  }
  if (busy && !join && typeof window !== "undefined" && hashRoom() && !invite) {
    return <div className="mjl flex flex-1 min-h-dvh items-center justify-center bg-[#1b1614] text-[#f0d68a]" data-big2-loading>進入房間中…</div>;
  }
  if (!loggedIn) {
    return (
      <div className="mjl mjl-lobby flex-1 bg-[#1b1614]" data-big2-login>
        {auth.guestMode ? (
          <GuestGate checking={auth.status === "checking"} roomCode={null} onSubmit={auth.signInGuest} onBack={goHome} />
        ) : (
          <LoginGate status={auth.status === "in" ? "checking" : auth.status} roomCode={null} errorText={auth.errorText} handoff={auth.handoff}
            onCancelPairing={auth.cancelPairing} onContinueHere={auth.continueHere} onLogin={() => auth.signIn(null)} onBack={goHome} />
        )}
      </div>
    );
  }
  const blockedDialog = <BlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />;
  // 點邀請連結進來、這台還沒有名字（三款共用的取名畫面）
  if (invite) {
    return <><InviteNamePrompt game="big2" className="mjl" brand={<Big2Brand />} top={<AuthBar user={auth.user!} onSignOut={auth.signOut} />} code={invite}
      initialName={initialName(storedName(), lineName)} busy={busy} error={error} onJoin={(name) => void doJoin(invite, name, true)} onBack={backToLobby} />{blockedDialog}</>;
  }
  return (
    <>
      <Big2Lobby user={auth.user!} onSignOut={auth.signOut} busy={busy} error={error} resume={resume} nameInit={initialName(storedName(), lineName)}
        onCreate={(v, name) => void doCreate(v, name)} onJoin={(code, name) => void doJoin(code, name, true)} onResume={(code) => void doJoin(code, autoName())}
        onHome={goHome} onRecords={() => router.push("/records?game=big2")} />
      {blockedDialog}
      {kickedFrom && <KickedNotice code={kickedFrom} onClose={() => setKickedFrom("")} />}
    </>
  );
}

// ─── Room Component ───
function RoomView({ join, onGoHome, onLeft, onKicked, onForbidden }: {
  join: Big2Join; onGoHome: () => void;
  /** 等人時退出房間成功：清掉網址的 #room=，回大老二大廳（重新整理也不會再進去） */
  onLeft: () => void;
  onKicked: (code: string) => void;
  /** 這個座位已經不是我的：房號留在網址，重新加入一次，由伺服器說原因 */
  onForbidden: () => void;
}) {
  const { code, roomId, name: playerName } = join;
  const { kickEvent, kickPlayer, state, stateLoaded, forbidden, isHost, startGame, confirmReady, cancelReady, refreshState, confirm, dealAndStart, continueGame, playCards, pass, isMyTurn, setRoomId, closed, leaveWaiting } = useGame(code, playerName, join.playerId);
  const [blocked, setBlocked] = useState<Blocked | null>(null);

  // 等人時就在背景先載整副牌面和牌背（同十三支），開局手牌不會空白
  useEffect(() => { warmImages(deckSrcs(buildDeck())); }, []);

  useEffect(() => { setRoomId(roomId); }, [roomId, setRoomId]);

  // Auto-deal when all 4 players are ready is now handled by the backend
  // (the last confirmReady triggers deal automatically)
  const allReady = state.readyCheck && state.readyPlayers.size >= state.players.length && state.players.length === 4;
  useEffect(() => {
    if (allReady && state.status === "waiting") {
      // In API mode, dealAndStart is a no-op - the backend auto-deals
      // Keep this for backward compat in case needed
      const t = setTimeout(() => dealAndStart(), 500);
      return () => clearTimeout(t);
    }
  }, [allReady, state.status, dealAndStart]);

  // Vibrate when it becomes my turn（共用設定的「震動」關掉就不震，見 components/gamePrefs/vibrate.ts）
  const prevIsMyTurn = useRef(false);
  useEffect(() => {
    if (isMyTurn && !prevIsMyTurn.current && state.status === "playing") {
      gameVibrate(200);
    }
    prevIsMyTurn.current = isMyTurn;
  }, [isMyTurn, state.status]);

  // 被房主請出房間（推播 player_left kicked: true，是我）：回大老二大廳
  useEffect(() => { if (kickEvent?.self) onKicked(code); }, [kickEvent, code, onKicked]);

  useEffect(() => { if (forbidden) onForbidden(); }, [forbidden, onForbidden]);

  // 自動換新版（lib/autoUpdate.ts big2RoomSafe）：確定等人（拿到房間資料、沒有開局確認）、這局結束、房間已關才重新整理；出牌中不動
  useAutoUpdate(big2RoomSafe({ nameReady: true, inRoom: stateLoaded && state.players.some((p) => p.id === state.myId), status: state.status,
    confirming: !!confirm.startConfirm, closed: !!closed }));

  // 背景音樂（lib/bgm.ts）：等人、房間已關播大廳 A；出牌中 B；一局打完的結算 D 一次
  useBgm(closed || state.status === "waiting" ? "lobby" : state.status === "finished" ? "end" : "game");

  if (closed) return <RoomClosed info={closed} onGoHome={onGoHome} />;

  // Lobby：三款共用的等人畫面（房號、複製邀請連結、四列座位、開始、退出房間）
  if (state.status === "waiting") {
    const waitNote = big2ConfirmNote(confirm.lastStartConfirm, !!confirm.startConfirm, state.players, state.myId, isHost);
    const inviteUrl = typeof window === "undefined" ? `/big2#room=${code}` : `${window.location.origin}${window.location.pathname}#room=${code}`;
    // 等人時「退出房間」（老闆 2026-10-24）：伺服器真的把你移出房間、空出座位，才回大廳；失敗留在原畫面並提示
    const leave = async (): Promise<{ ok: boolean; message?: string }> => {
      const err = await leaveWaiting();
      if (err) return { ok: false, message: err };
      onLeft();
      return { ok: true };
    };
    // 房裡有人帳號被暫停：蓋「不能開局」寫是誰（同撿紅點）
    const orBlocked = async (act: Promise<Big2ActResult>): Promise<Big2ActResult> => {
      const r = await act;
      const block = r.ok ? null : blockedFrom(r.body, code);
      if (!block) return r;
      setBlocked(block);
      return { ok: true };
    };
    return (
      <>
        <WaitingRoom game="big2" className="mjl" code={code} inviteUrl={inviteUrl} summary={stateLoaded ? waitingSummary(state) : []} isHost={isHost} onStart={() => orBlocked(startGame())} onLeave={leave}
          // 房主踢人：只有房主、等人中、還沒進開局確認（老闆 2026-12-02）
          onKick={isHost && !state.readyCheck && !confirm.startConfirm ? kickPlayer : undefined}
          seats={state.players.map((p) => ({ id: p.id, seat: p.seat, name: p.name, avatarUrl: p.avatarUrl ?? null, me: p.id === state.myId, host: p.id === state.hostId }))} />
        {/* 上一次開局沒開成（誰沒按同意、房主取消…）：畫面上方一條提示（同十三支、麻將） */}
        {waitNote && <div className="stc-note" role="status" data-big2-start-note={confirm.lastStartConfirm?.reason}>{waitNote}</div>}
        <KickNote ev={kickEvent} />
        {/* 開局確認（老闆 2026-11-20）：房主按開始後蓋共用的 StartConfirm（四家小牌子、10 秒倒數、同意／房主取消）；
            四家都同意伺服器就發牌（畫面跟著狀態換成牌桌）；時間到沒到齊就回等人，上面一條提示誰沒按 */}
        <Big2StartConfirm players={state.players} myId={state.myId} readyIds={state.readyPlayers}
          info={confirm} onAgree={() => orBlocked(confirmReady())} onCancel={cancelReady} onTimeUp={refreshState} />
        <BlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />
      </>
    );
  }

  // Game Over
  if (state.status === "finished") {
    // 任何玩家都能按「下一局」（四家同意制，跟麻將一致）
    return <Big2Result state={state} baseScore={state.baseScore} onNext={continueGame} onLobby={onGoHome} />;
  }

  // Playing
  const { handNo, totalHands } = state;
  return <Big2Table state={state} baseScore={state.baseScore} hands={handNo !== null && totalHands !== null ? { handNo, totalHands } : null}
    myName={state.players.find((p) => p.id === state.myId)?.name ?? playerName} onPlay={playCards} onPass={pass} />;
}

// ─── 開局確認（共用 StartConfirm；倒數照伺服器截止時間，到 0 讀一次狀態讓伺服器判斷） ───
function Big2StartConfirm({ players, myId, readyIds, info, onAgree, onCancel, onTimeUp }: {
  players: { id: string; name: string; seat: number }[]; myId: string; readyIds: Set<string>; info: Big2ConfirmInfo;
  onAgree: () => Promise<{ ok: boolean; message?: string }>; onCancel: () => Promise<{ ok: boolean; message?: string }>; onTimeUp: () => void;
}) {
  const sc = info.startConfirm;
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [errO, setErr] = useState<{ deadline: number | null; msg: string } | null>(null);
  const firedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!sc) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [sc]);
  const secs = sc ? secondsLeftOf(sc.deadline, now, info.clockSkew) : 0;
  useEffect(() => {
    if (!sc) return;
    if (secs === 0 && firedFor.current !== sc.deadline) { firedFor.current = sc.deadline; onTimeUp(); }
  }, [sc, secs, onTimeUp]);
  // 到 0 之後伺服器還沒回到等人（時差、網路）：每 2 秒再讀一次
  useEffect(() => {
    if (!sc || secs > 0) return;
    const t = setInterval(onTimeUp, 2000);
    return () => clearInterval(t);
  }, [sc, secs, onTimeUp]);
  const deadline = sc?.deadline ?? null;
  const err = errO && errO.deadline === deadline ? errO.msg : null;
  const run = async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) setErr({ deadline, msg: r.message ?? "送出失敗，請再按一次" });
  };
  // 確認中的勾：伺服器的 readyIds（state 和廣播都會更新 readyPlayers）
  const ready = sc ? new Set([...sc.readyIds, ...readyIds]) : readyIds;
  return (
    <>
      {sc && (
        // 「取消對戰」倒數結束後才出現，四家都有（v3 2026-11-26）
        <StartConfirm seats={big2ConfirmSeats(players, ready, myId)} secondsLeft={secs} totalSeconds={START_CONFIRM_MS / 1000} busy={busy} error={err}
          onAgree={() => void run(onAgree)} onCancel={() => void run(onCancel)} />
      )}
    </>
  );
}
