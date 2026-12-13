"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { saveSeatKey, useGame, type Big2ConfirmInfo } from "@/hooks/useGame";
import StartConfirm, { secondsLeftOf } from "@/components/gameLobby/StartConfirm";
import { big2ConfirmNote, big2ConfirmSeats } from "@/hooks/big2StartConfirmView";
import { START_CONFIRM_MS } from "@/lib/lobby/startConfirm";
import { big2RoomSafe, useAutoUpdate } from "@/lib/autoUpdate";
import Big2Table from "@/components/big2/Big2Table";
import { BIG2_SECTIONS, createBody, createError, roundResults } from "@/components/big2/room";
import GameOver from "@/components/GameOver";
import RoomClosed from "@/components/RoomClosed";
import { closedFromResponse } from "@/hooks/roomClosed";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { deckSrcs } from "@/components/thirteen/cardArt";
import { buildDeck } from "@/lib/thirteen";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGamePrefsAccount, useSessionAuth } from "@/components/gamePrefs/accountBinding";
import { gameVibrate } from "@/components/gamePrefs/vibrate";
import { useBgm } from "@/lib/bgm";
import LobbyStage from "@/components/lobby/LobbyStage";
import { CreateRoomShell, InviteNamePrompt, JoinByCode, KickedNotice, KickNote, WaitingRoom } from "@/components/gameLobby/GameLobby";

// 建立、加入、取名、等人：2026-12-02 換成三款共用的元件（components/gameLobby，小宜〈賭坊風格四畫面〉第 10 節第 5 點，老闆「都換」）。
// 開房設定只有底分（決策 126，components/big2/room.ts）；存名字（big2_name）跟原本一樣

/** 品牌區：招牌上已經寫了「大老二」，畫面上不顯示，只留給讀屏軟體 */
const Big2Brand = () => <h1>大老二</h1>;

// Read room code from URL hash: #room=XXXX
function getRoomFromHash(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  const match = hash.match(/^#room=(\d{4})$/);
  return match ? match[1] : null;
}

function getMyId(): string {
  if (typeof window === "undefined") return "";
  let id = localStorage.getItem("big2_pid");
  if (!id) {
    id = Math.random().toString(36).slice(2, 10);
    localStorage.setItem("big2_pid", id);
  }
  return id;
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
  // 共用設定（左上 ≡ →「設定」）跟著登入的人：LINE 帳號讀寫帳號的、訪客和沒登入用這台；換帳號、登出不殘留（同十三支、麻將）。
  // 只讀登入狀態，大老二沒有登入入口
  useGamePrefsAccount(useSessionAuth());
  const [screen, setScreen] = useState<"home" | "create" | "join" | "room">("home");
  const [roomCode, setRoomCode] = useState("");
  const [name, setName] = useState("");
  const [nameReady, setNameReady] = useState(false);
  const [error, setError] = useState("");
  const [createdRoomId, setCreatedRoomId] = useState("");
  // 被房主請出房間：回大老二大廳，蓋「你已被請出房間」（按「知道了」才關）
  const [kickedFrom, setKickedFrom] = useState("");
  // 自動換新版（lib/autoUpdate.ts）：大廳首頁才算安全；建立、加入的表單填到一半不動；進房間後由 RoomView 判斷
  useAutoUpdate(screen === "room" ? null : screen === "home");

  // Check hash on load
  useEffect(() => {
    const code = getRoomFromHash();
    if (code) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 進頁時讀網址 #room= 只做一次，原本就這樣，不改時序
      setRoomCode(code);
      setScreen("room");
    }
    const stored = localStorage.getItem("big2_name");
    if (stored) {
      setName(stored);
      setNameReady(true);
    }

    const onHash = () => {
      const c = getRoomFromHash();
      if (c) { setRoomCode(c); setScreen("room"); }
      else { setScreen("home"); setRoomCode(""); }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const [busy, setBusy] = useState(false);
  async function handleCreate(values: Record<string, number>, nm: string) {
    if (busy) return;
    setName(nm); setError(""); setBusy(true);
    localStorage.setItem("big2_name", nm);
    setNameReady(true);
    try {
      const res = await fetch("/api/game/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createBody(getMyId(), values)),
      });
      const data = await res.json();
      if (!res.ok) { setError(createError(data)); return; }
      // Host also joins as a player（第一次入座的回應帶入座憑證 seatKey：存起來，開局、取消要用）
      const jr = await fetch("/api/game/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: data.code, playerId: getMyId(), name: nm }),
      });
      saveSeatKey(await jr.json().catch(() => null));
      setRoomCode(data.code);
      setCreatedRoomId(data.roomId);
      setScreen("room");
      window.location.hash = `room=${data.code}`;
    } catch {
      setError("網路錯誤，請重試");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(joinCode: string, nm: string) {
    if (busy) return;
    setName(nm); setError(""); setBusy(true);
    localStorage.setItem("big2_name", nm);
    setNameReady(true);
    try {
      const res = await fetch("/api/game/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: joinCode, playerId: getMyId(), name: nm }),
      });
      const data = await res.json();
      saveSeatKey(data); // 第一次入座才有 seatKey
      // 410＝這場已結束：照樣進房間畫面，由房間顯示總結算
      if (!res.ok && res.status !== 410) { setError(data.message || data.error || "加入房間失敗"); return; }
      setRoomCode(joinCode);
      setCreatedRoomId(data.roomId ?? "");
      setScreen("room");
      window.location.hash = `room=${joinCode}`;
    } catch {
      setError("網路錯誤，請重試");
    } finally {
      setBusy(false);
    }
  }

  // 開局後才用房號／連結進來、但不在這桌（陌生人、已退出的人）：回大老二大廳並顯示提示。
  // 用 useCallback 固定住，RoomView 的自動加入才不會每次重繪都重送
  const onJoinBlocked = useCallback((msg: string) => {
    setCreatedRoomId("");
    setError(msg);
    window.location.hash = "";
  }, []);

  function goHome() {
    window.location.href = "/";
  }

  function backToLobby() {
    window.location.href = "/";
  }

  // 背景音樂（lib/bgm.ts）：牌桌那層（RoomView）掛著時交給它，大廳、開房、加入播大廳 A
  useBgm(screen === "room" ? null : "lobby");

  // ─── Home：中式賭坊大廳（2026-12-01，components/lobby；按鈕文字和功能跟原本一樣） ───
  if (screen === "home") {
    return (
      <div className="mjl mjl-lobby lb-game flex-1" data-big2-lobby="home">
        <LobbyStage game="big2" />
        <h1 className="lb-sr">大老二</h1>
        <div className="mjl-col">
          <div className="mjl-col fade-in">
            <button onClick={() => { setScreen("create"); setError(""); }} className="mjl-btn primary">建立房間</button>
            <button onClick={() => { setScreen("join"); setError(""); }} className="mjl-btn second">加入房間</button>
            {/* 回到總大廳（跟十三支大廳一樣放在最下面） */}
            <button onClick={goHome} className="mjl-foot" data-big2-home>返回首頁</button>
          </div>
          {error && <p className="text-red-400 text-sm text-center fade-in">{error}</p>}
        </div>
        {kickedFrom && <KickedNotice code={kickedFrom} onClose={() => setKickedFrom("")} />}
      </div>
    );
  }

  // ─── Create / Join screens：三款共用的元件（背景、招牌同大老二大廳） ───
  if (screen !== "room") {
    const back = () => { setScreen("home"); setError(""); };
    return screen === "create"
      ? <CreateRoomShell game="big2" brand={<Big2Brand />} sections={BIG2_SECTIONS} initialName={{ name, fromLine: false }} busy={busy} error={error}
          attrs={{ "data-big2-lobby": "create" }} onCreate={(v, nm) => void handleCreate(v, nm)} onBack={back} />
      : <JoinByCode game="big2" brand={<Big2Brand />} initialName={{ name, fromLine: false }} busy={busy} error={error}
          onJoin={(code, nm) => void handleJoin(code, nm)} onBack={back} />;
  }

  // ─── Room ───
  return <RoomView code={roomCode} playerName={name} nameReady={nameReady} initialRoomId={createdRoomId}
    onSetName={(n) => { setName(n); setNameReady(true); localStorage.setItem("big2_name", n); }}
    onGoHome={goHome}
    // 等人時退出房間成功：清掉網址的 #room=、忘記剛建的房，回大老二大廳（重新整理也不會再進去）
    onLeft={() => { setCreatedRoomId(""); window.location.hash = ""; }}
    // 被房主請出房間：同上回大廳，再蓋提示
    onKicked={(c) => { setKickedFrom(c); setCreatedRoomId(""); window.location.hash = ""; }}
    onJoinBlocked={onJoinBlocked} />;
}

// ─── Room Component ───
function RoomView({ code, playerName, nameReady, initialRoomId, onSetName, onGoHome, onLeft, onKicked, onJoinBlocked }: {
  code: string; playerName: string; nameReady: boolean; initialRoomId: string;
  onSetName: (n: string) => void; onGoHome: () => void; onLeft: () => void; onKicked: (code: string) => void; onJoinBlocked: (message: string) => void;
}) {
  const { kickEvent, kickPlayer, state, stateLoaded, isHost, startGame, confirmReady, cancelReady, refreshState, confirm, hasSeatKey, dealAndStart, continueGame, playCards, pass, isMyTurn, setRoomId, closed, markClosed, leaveWaiting } = useGame(
    code, nameReady ? playerName : ""
  );


  // 等人時就在背景先載整副牌面和牌背（同十三支），開局手牌不會空白
  useEffect(() => { warmImages(deckSrcs(buildDeck())); }, []);

  // Pass roomId from create/join to the hook
  useEffect(() => {
    if (initialRoomId) {
      setRoomId(initialRoomId);
    }
  }, [initialRoomId, setRoomId]);

  // When joining via hash link (no initialRoomId), call join API
  useEffect(() => {
    if (nameReady && playerName && code && !initialRoomId) {
      const pid = getMyId();
      fetch("/api/game/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, playerId: pid, name: playerName }),
      })
        .then(async (res) => {
          const data = await res.json();
          saveSeatKey(data); // 用連結第一次入座也有 seatKey（回來的人不會再給，留著原本的）
          if (res.status === 410) markClosed(closedFromResponse(data));
          else if (res.status === 409 && data.error === "game_in_progress") onJoinBlocked(data.message || "房間已開始遊戲，無法加入");
          else if (res.status === 403 && data.error === "kicked") onJoinBlocked(data.message || "你已被房主請出這間房，不能再加入");
          else if (data.roomId) setRoomId(data.roomId);
        })
        .catch((err) => console.error("[big2] auto-join failed:", err));
    }
  }, [nameReady, playerName, code, initialRoomId, setRoomId, markClosed, onJoinBlocked]);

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

  // 自動換新版（lib/autoUpdate.ts big2RoomSafe）：確定等人（拿到房間資料、沒有開局確認）、這局結束、房間已關才重新整理；取名中、出牌中不動
  useAutoUpdate(big2RoomSafe({ nameReady, inRoom: stateLoaded && state.players.some((p) => p.id === state.myId), status: state.status,
    confirming: !!confirm.startConfirm, closed: !!closed }));

  // 背景音樂（lib/bgm.ts）：等人、取名、房間已關播大廳 A；出牌中 B；一局打完的結算 D 一次。
  // 大老二沒有「總局數」（每局打完四家同意就開下一局），所以沒有最後一局 C
  useBgm(closed || !nameReady || state.status === "waiting" ? "lobby" : state.status === "finished" ? "end" : "game");

  if (closed) return <RoomClosed info={closed} onGoHome={onGoHome} />;

  // Name input：點邀請連結進來、還沒有名字（三款共用的取名畫面）
  if (!nameReady) {
    return <InviteNamePrompt game="big2" brand={<Big2Brand />} code={code} initialName={{ name: playerName, fromLine: false }} busy={false} error="" onJoin={(n) => onSetName(n)} />;
  }

  // Lobby：三款共用的等人畫面（房號、複製邀請連結、四列座位、開始、退出房間）
  if (state.status === "waiting") {
    const isFull = state.players.length >= 4;
    const isInRoom = state.players.some((p) => p.id === state.myId);
    const roomFull = isFull && !isInRoom;
    const waitNote = big2ConfirmNote(confirm.lastStartConfirm, !!confirm.startConfirm, state.players, state.myId, isHost);
    const inviteUrl = typeof window === "undefined" ? `/big2#room=${code}` : `${window.location.origin}${window.location.pathname}#room=${code}`;
    // 等人時「退出房間」（老闆 2026-10-24）：伺服器真的把你移出房間、空出座位，才回大廳；失敗留在原畫面並提示。
    // 房間已滿、自己不在裡面：只有「返回」，直接回大廳
    const leave = async (): Promise<{ ok: boolean; message?: string }> => {
      if (roomFull) { onLeft(); return { ok: true }; }
      const err = await leaveWaiting();
      if (err) return { ok: false, message: err };
      onLeft();
      return { ok: true };
    };
    return (
      <>
        <WaitingRoom game="big2" code={code} inviteUrl={inviteUrl} summary={stateLoaded ? [`底分 ${state.baseScore}`] : []} isHost={isHost} full={roomFull} onStart={startGame} onLeave={leave}
          // 房主踢人：只有房主、等人中、還沒進開局確認（老闆 2026-12-02）
          onKick={isHost && !state.readyCheck && !confirm.startConfirm ? kickPlayer : undefined}
          seats={state.players.map((p) => ({ id: p.id, seat: p.seat, name: p.name, avatarUrl: null, me: p.id === state.myId, host: p.id === state.hostId }))} />
        {/* 上一次開局沒開成（誰沒按同意、房主取消…）：畫面上方一條提示（同十三支、麻將） */}
        {waitNote && <div className="stc-note" role="status" data-big2-start-note={confirm.lastStartConfirm?.reason}>{waitNote}</div>}
        <KickNote ev={kickEvent} />
        {/* 開局確認（老闆 2026-11-20）：房主按開始後蓋共用的 StartConfirm（四家小牌子、10 秒倒數、同意／房主取消）；
            四家都同意伺服器就發牌（畫面跟著狀態換成牌桌）；時間到沒到齊就回等人，上面一條提示誰沒按 */}
        <Big2StartConfirm players={state.players} myId={state.myId} canCancel={hasSeatKey} readyIds={state.readyPlayers}
          info={confirm} onAgree={confirmReady} onCancel={cancelReady} onTimeUp={refreshState} />
      </>
    );
  }

  // Game Over
  if (state.status === "finished") {
    return (
      <GameOver
        results={roundResults(state, state.baseScore)}
        baseScore={state.baseScore}
        winnerLastPlay={state.winnerLastPlay}
        onGoHome={onGoHome}
        // 任何玩家都能按「同意下一局」（改為四家同意制，跟麻將一致）
        onPlayAgain={continueGame}
        myId={state.myId}
        readyIds={state.readyPlayers}
        totalPlayers={state.players.length}
      />
    );
  }

  // Playing
  return <Big2Table state={state} baseScore={state.baseScore} myName={playerName} onPlay={playCards} onPass={pass} />;
}

// ─── 開局確認（共用 StartConfirm；倒數照伺服器截止時間，到 0 讀一次狀態讓伺服器判斷） ───
function Big2StartConfirm({ players, myId, canCancel, readyIds, info, onAgree, onCancel, onTimeUp }: {
  /** canCancel：這個分頁有入座憑證（seatKey）才有「取消」 */
  players: { id: string; name: string; seat: number }[]; myId: string; canCancel: boolean; readyIds: Set<string>; info: Big2ConfirmInfo;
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
        // 「取消對戰」倒數結束後才出現，四家都有，但要拿得到自己的入座憑證（localStorage，重新整理也在；v3 2026-11-26）
        <StartConfirm seats={big2ConfirmSeats(players, ready, myId)} secondsLeft={secs} totalSeconds={START_CONFIRM_MS / 1000} canCancel={canCancel} busy={busy} error={err}
          onAgree={() => void run(onAgree)} onCancel={() => void run(onCancel)} />
      )}
    </>
  );
}
