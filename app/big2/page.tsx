"use client";
// 大老二：LINE 登入（決策 139，同十三支、撿紅點）→ 大廳（Big2Lobby）→ 等人 → 牌桌 → 每局結算 → 整場總結算；牌桌的選單可以發起解散。
// 房號、入座、回到房間的規則在 components/big2/useBig2Entry.ts
import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useGame, type Big2ActResult, type Big2ConfirmInfo } from "@/hooks/useGame";
import { useMjAuth } from "@/hooks/useAuth";
import StartConfirm, { secondsLeftOf } from "@/components/gameLobby/StartConfirm";
import { big2ConfirmNote, big2ConfirmSeats } from "@/hooks/big2StartConfirmView";
import { START_CONFIRM_MS } from "@/lib/lobby/startConfirm";
import { big2RoomSafe, useAutoUpdate } from "@/lib/autoUpdate";
import Big2Lobby, { Big2Brand, big2Prefs } from "@/components/big2/Big2Lobby";
import Big2Table from "@/components/big2/Big2Table";
import { closedView, isLastHand, waitingSummary } from "@/components/big2/room";
import { useBig2Entry, type Big2Join } from "@/components/big2/useBig2Entry";
import Big2Result from "@/components/big2/Big2Result";
import Big2Ended from "@/components/big2/Big2Ended";
import LeaveVote, { LeaveConfirm } from "@/components/gameLobby/LeaveVote";
import { AuthBar, GuestGate, LoginGate, PortraitHint } from "@/components/gameLobby/MjLobbyAuth";
import { deckSrcs } from "@/components/gameTable/cardArt";
import { buildDeck } from "@/lib/cards/deck";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGamePrefsAccount } from "@/components/gamePrefs/accountBinding";
import { gameVibrate } from "@/components/gamePrefs/vibrate";
import { useBgm } from "@/lib/bgm";
import Big2Social from "@/components/big2/Big2Social";
import Big2SpectateHost from "@/components/big2/Big2SpectateHost";
import { useSpectateManage } from "@/components/spectate/SpectateHost";
import { useBig2Sfx, useBig2TurnRemind } from "@/components/big2/sfx";
import GameToast from "@/components/gameLobby/GameToast";
import { InviteNamePrompt, KickedNotice, KickNote, WaitingRoom } from "@/components/gameLobby/GameLobby";
import EnteringRoom from "@/components/gameLobby/EnteringRoom";
import BlockedDialog from "@/components/roomCard/BlockedDialog";
import { blockedFrom, type Blocked } from "@/components/roomCard/client";
import { ViewersZone, WaitingSpectateCard } from "@/components/spectate/WaitingSpectate";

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
  const entry = useBig2Entry(auth);
  const { join, closed, busy, error, blocked, resume, invite, backToLobby } = entry;
  // 被房主請出房間：回大老二大廳，蓋「你已被請出房間」（按「知道了」才關）
  const [kickedFrom, setKickedFrom] = useState("");
  // 自動換新版（lib/autoUpdate.ts）：沒登入、大廳首頁、這場已結束才算安全；取名、送出中不動；進房間後由 RoomView 判斷（建立、加入的表單由 Big2Lobby 擋）
  useAutoUpdate(join ? null : !busy && !invite);
  // 背景音樂（lib/bgm.ts）：牌桌那層（RoomView）掛著時交給它，登入、大廳、開房、加入播大廳 A；重新整理後的總結算播 D
  useBgm(join ? null : closed?.final ? "end" : "lobby");

  const goHome = () => { window.location.href = "/"; };
  const onKicked = useCallback((code: string) => { setKickedFrom(code); backToLobby(); }, [backToLobby]);

  if (closed) return <Big2Ended closed={closed} rounds={false} mySeat={closed.mySeat} onLobby={backToLobby} onHome={goHome} />;
  // 房間：照房號重新加入時（座位換人、換帳號）key 變了就整個重掛
  if (join) {
    return <RoomView key={`${join.roomId}:${join.playerId}`} join={join} account={loggedIn ? auth.user!.id : ""} guest={!!auth.user?.isGuest} onGoHome={goHome} onLeft={backToLobby} onKicked={onKicked} onForbidden={entry.onForbidden} />;
  }
  if (entry.entering) {
    return <EnteringRoom data-big2-loading="" />;
  }
  if (!loggedIn) {
    return (
      <div className="mjl mjl-lobby flex-1 bg-[#1b1614]" data-big2-login>
        {auth.guestMode ? (
          <GuestGate checking={auth.status === "checking"} roomCode={null} onSubmit={auth.signInGuest} onBack={goHome} />
        ) : (
          // 沒登入回舊座位失敗（房間沒了、座位失效）：原因寫在登入畫面
          <LoginGate status={auth.status === "in" ? "checking" : auth.status === "out" && error ? "error" : auth.status} roomCode={null} errorText={auth.status === "out" && error ? error : auth.errorText} handoff={auth.handoff}
            onCancelPairing={auth.cancelPairing} onContinueHere={auth.continueHere} onLogin={() => auth.signIn(null)} onBack={goHome} />
        )}
      </div>
    );
  }
  const blockedDialog = <BlockedDialog blocked={blocked} onClose={entry.clearBlocked} />;
  // 點邀請連結進來、這台還沒有名字（三款共用的取名畫面）
  if (invite) {
    return <><InviteNamePrompt game="big2" className="mjl" brand={<Big2Brand />} top={<AuthBar user={auth.user!} onSignOut={auth.signOut} prefs={big2Prefs} />} code={invite}
      initialName={entry.nameInit()} busy={busy} error={error} onJoin={(name) => entry.joinRoom(invite, name)} onBack={backToLobby} />{blockedDialog}</>;
  }
  return (
    <>
      <Big2Lobby user={auth.user!} onSignOut={auth.signOut} busy={busy} error={error} resume={resume} nameInit={entry.nameInit()}
        onCreate={entry.createRoom} onJoin={(code, name) => entry.joinRoom(code, name)} onResume={entry.resumeRoom} onBack={backToLobby}
        onHome={goHome} onRecords={() => router.push("/records?game=big2")} />
      {blockedDialog}
      {kickedFrom && <KickedNotice code={kickedFrom} onClose={() => setKickedFrom("")} />}
    </>
  );
}

// ─── Room Component ───
function RoomView({ join, account, guest, onGoHome, onLeft, onKicked, onForbidden }: {
  join: Big2Join;
  /** 登入帳號 id（沒登入回舊座位＝""）、是不是訪客：聊天和互動用 */
  account: string; guest: boolean;
  onGoHome: () => void;
  /** 等人時退出房間成功、每局結算按「回大廳」：清掉網址的 #room=，回大老二大廳（重新整理也不會再進去）。沒打完的房大廳有「回到房間」 */
  onLeft: () => void;
  onKicked: (code: string) => void;
  /** 這個座位已經不是我的：房號留在網址，重新加入一次（useBig2Entry） */
  onForbidden: () => void;
}) {
  const { code, roomId, name: playerName } = join;
  const { kickEvent, kickPlayer, state, stateLoaded, seatChannel, spectateTick, spectatorCounts, spectatorViewers, forbidden, isHost, startGame, confirmReady, cancelReady, refreshState, confirm, dealAndStart, continueGame, playCards, pass, isMyTurn, setRoomId, closed, leaveWaiting, leaveVote, requestLeave, voteLeave, loadFinal } = useGame(code, playerName, join.playerId);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [finalSeen, setFinalSeen] = useState(false); // 最後一局按過「看整場結算」
  const [askLeave, setAskLeave] = useState(false);
  const [leaveMsg, setLeaveMsg] = useState("");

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

  // 牌桌音效、太久沒出牌的提醒（決策 167）：掛在這裡，從牌桌換到每局結算也接得起來
  useBig2Sfx(stateLoaded ? state : null);
  useBig2TurnRemind(isMyTurn && state.status === "playing" && state.myHand.length > 0);
  // 第一次看到關房的本機時間：最後一局聊天寬限 3 秒從這裡算（同撿紅點）
  const [closedSeen, setClosedSeen] = useState<number | null>(null);
  useEffect(() => {
    if (!closed) return;
    const t = setTimeout(() => setClosedSeen((at) => at ?? Date.now()));
    return () => clearTimeout(t);
  }, [closed]);

  // 被房主請出房間（推播 player_left kicked: true，是我）：回大老二大廳
  useEffect(() => { if (kickEvent?.self) onKicked(code); }, [kickEvent, code, onKicked]);

  useEffect(() => { if (forbidden) onForbidden(); }, [forbidden, onForbidden]);

  const { handNo, totalHands } = state;
  const rounds = totalHands !== null; // 舊房（登入上線前開的）沒有局數、總結算、解散
  const last = isLastHand(state);
  const closing = closed ? closedView({ status: state.status, stateLoaded, handNo, totalHands, seen: finalSeen, endReason: closed.endReason }) : null;
  const ended = closing === "ended";
  // 整場打完了，但漏了最後一手（斷線）：等 3 秒還沒到就直接看總結算（同撿紅點）
  useEffect(() => {
    if (closing !== "catching-up") return;
    const t = setTimeout(() => setFinalSeen(true), 3000);
    return () => clearTimeout(t);
  }, [closing]);

  // 自動換新版（lib/autoUpdate.ts big2RoomSafe）：確定等人（拿到房間資料、沒有開局確認）、這局結束、房間已關才重新整理；出牌中不動。
  // 最後一局的結算還在看時也不動：房間已經關了，重新整理會跳過它直接到總結算
  useAutoUpdate(big2RoomSafe({ nameReady: true, inRoom: stateLoaded && state.players.some((p) => p.id === state.myId), status: last && !ended ? "playing" : state.status,
    confirming: !!confirm.startConfirm, closed: ended }));

  // 背景音樂（lib/bgm.ts，同撿紅點、十三支）：等人播大廳 A；牌局和每局結算 B，最後一局 C，整場結束（含解散）D 一次。舊房照舊：每局結算 D、房間已關 A
  useBgm(ended ? (rounds ? "end" : "lobby") : state.status === "waiting" ? "lobby" : !rounds && state.status === "finished" ? "end" : last ? "final" : "game");

  // 觀戰（決策 167，同十三支、撿紅點）：開局後被申請的人收到申請卡；選單「觀戰管理・n 人」可以收回；名牌旁的眼睛＝被幾人觀戰。
  // 舊座位（沒有座位頻道、沒有帳號）不能被觀戰（lib/spectate/big2.ts）
  const spectateActive = !!seatChannel && !!account && (state.status === "playing" || state.status === "finished") && !closed;
  const spx = useSpectateManage(roomId, state.myId, spectateTick, spectateActive, "big2");
  const [showSpectate, setShowSpectate] = useState(false);
  // 自己的人數用觀戰清單（剛同意、剛收回馬上變），別人的用讀狀態／人數廣播
  const viewers = spx.info ? { ...spectatorCounts, [state.myId]: spx.info.approved.length } : spectatorCounts;

  if (ended) return <Big2Ended closed={closed!} rounds={rounds} mySeat={stateLoaded ? state.mySeat : join.seat} onLobby={onLeft} onHome={onGoHome} />;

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
          seats={state.players.map((p) => ({ id: p.id, seat: p.seat, name: p.name, avatarUrl: p.avatarUrl ?? null, me: p.id === state.myId, host: p.id === state.hostId }))}
          watch={<ViewersZone viewers={spectatorViewers} />} />
        {/* 等人中也收觀戰申請（決策 287 F4）：同牌桌，要有座位頻道、LINE 登入；開打後換回牌桌上的小卡 */}
        {!!seatChannel && !!account && <WaitingSpectateCard game="big2" roomId={roomId} playerId={state.myId} tick={spectateTick} />}
        {/* 上一次開局沒開成（誰沒按同意、房主取消…）：畫面上方一條提示（同十三支、麻將） */}
        {waitNote && <GameToast role="status" data-big2-start-note={confirm.lastStartConfirm?.reason}>{waitNote}</GameToast>}
        <KickNote ev={kickEvent} />
        {/* 開局確認（老闆 2026-11-20）：房主按開始後蓋共用的 StartConfirm（四家小牌子、10 秒倒數、同意／房主取消）；
            四家都同意伺服器就發牌（畫面跟著狀態換成牌桌）；時間到沒到齊就回等人，上面一條提示誰沒按 */}
        <Big2StartConfirm players={state.players} myId={state.myId} readyIds={state.readyPlayers}
          info={confirm} onAgree={() => orBlocked(confirmReady())} onCancel={cancelReady} onTimeUp={refreshState} />
        <BlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />
      </>
    );
  }

  if (askLeave && leaveVote) setAskLeave(false); // 別人先發起了：直接換成投票視窗
  const seeFinal = async () => {
    if (!(await loadFinal())) return "讀取失敗，請再按一次";
    setFinalSeen(true);
    return null;
  };
  const askDissolve = async () => {
    setAskLeave(false); setLeaveMsg("");
    const r = await requestLeave();
    if (!r.ok) setLeaveMsg(r.message ?? "現在不能解散");
  };
  return (
    <>
      {state.status === "finished" ? (
        // 任何玩家都能按「下一局」（四家同意制，跟麻將一致）；最後一局換成「看整場結算」。
        // 回大廳＝大老二大廳，座位還在、按「回到房間」就回來；舊房沒有綁帳號、大廳找不回來，照舊回首頁
        <Big2Result state={state} baseScore={state.baseScore} handNo={handNo} last={last} onNext={last ? seeFinal : continueGame} onLobby={rounds ? onLeft : onGoHome} />
      ) : (
        <Big2Table state={state} baseScore={state.baseScore} hands={handNo !== null && totalHands !== null ? { handNo, totalHands } : null}
          menuItems={rounds && !closed ? [{ label: "解散房間", onClick: () => setAskLeave(true), attr: "leave" }] : undefined}
          spectate={spectateActive ? { count: spx.info?.approved.length ?? 0, onOpen: () => setShowSpectate(true) } : undefined} viewers={viewers}
          myName={state.players.find((p) => p.id === state.myId)?.name ?? playerName} onPlay={playCards} onPass={pass} />
      )}
      {/* 聊天、互動（決策 167）：舊座位沒有座位頻道，不顯示。掛在舞台外面，換到每局結算時不重掛，正在播的特效照常播完 */}
      {seatChannel && account && (
        <Big2Social phase={state.status === "finished" ? "result" : "table"} join={{ roomId, code, playerId: state.myId, seat: state.mySeat, channel: seatChannel }} account={account} guest={guest}
          players={state.players} hand={handNo ?? 0} last={!!closed} closedAt={closedSeen} />
      )}
      {spectateActive && (
        <Big2SpectateHost info={spx.info} roomId={roomId} playerId={state.myId} card={state.status === "playing" ? "table" : last ? null : "result"} onChanged={() => void spx.reload()} manage={showSpectate} onCloseManage={() => setShowSpectate(false)} />
      )}
      {/* 解散房間（決策 136，同撿紅點）：投票中不管在牌桌還是每局結算都蓋在上面 */}
      {leaveMsg && <GameToast tone="error" role="alert" onClick={() => setLeaveMsg("")}>{leaveMsg}</GameToast>}
      {askLeave && !closed && <LeaveConfirm onCancel={() => setAskLeave(false)} onConfirm={() => void askDissolve()} />}
      {leaveVote && !closed && <LeaveVote key={leaveVote.requesterSeat} vote={leaveVote} myId={state.myId} mySeat={state.mySeat} onVote={(approve) => voteLeave({ approve })} onCheck={() => voteLeave({ check: true })} />}
    </>
  );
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
