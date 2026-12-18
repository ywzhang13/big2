"use client";
// 撿紅點（總大廳第四張卡進來）：登入 → 大廳（開房／輸入房號）→ 等人（滿 4 人房主開局、四家確認）→ 洗牌 → 切牌 → 發牌 → 出牌
//   → 本局結算（四家都按下一局）→ …… → 整場結算 → 回撿紅點大廳
// 房號放在網址 #room=1234：重新整理、斷線回來都用同一個房號再呼叫 join，伺服器認回原座位（API.md 13.2）
// 登入沿用麻將（LINE／測試用遊客）；資料同步見 components/pickred/usePickredRoom.ts，牌桌見 PrRoom.tsx
import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { preload } from "react-dom";
import { useMjAuth } from "@/hooks/useAuth";
import { bindPrefsAccount } from "@/lib/account/prefs";
import { AuthBar, GuestGate, LoginGate, PortraitHint } from "@/components/gameLobby/MjLobbyAuth";
import { InviteNamePrompt } from "@/components/gameLobby/GameLobby";
import EnteringRoom from "@/components/gameLobby/EnteringRoom";
import { initialName } from "@/components/gameLobby/name";
import { hashRoom, storedName, useRoomEntry, useRoomEntryEffects, type EntryJoin, type RoomEntryConfig } from "@/components/gameLobby/useRoomEntry";
import { blockedFrom } from "@/components/roomCard/client";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { useBgm } from "@/lib/bgm";
import { LOBBY_BG, TITLE } from "@/components/lobby/lobbyArt";
import PrLobby, { PrBrand, prPrefs } from "@/components/pickred/PrLobby";
import PrWaiting from "@/components/pickred/PrWaiting";
import PrRoom from "@/components/pickred/PrRoom";
import { prApi, usePickredRoom, type PrBatch } from "@/components/pickred/usePickredRoom";
import { ViewersZone, WaitingSpectateCard } from "@/components/spectate/WaitingSpectate";

/** 這個分頁上次入座的房間（重新整理直接用房間 id 讀 state：最後一局關房後也讀得到 410 紀錄） */
const LAST_KEY = "pr_last_join";
/** 進房流程（components/gameLobby/useRoomEntry.tsx）的撿紅點設定 */
const PR_ENTRY: RoomEntryConfig = {
  game: "pickred",
  api: prApi,
  pidKey: "pr_pid",
  lastJoin: {
    load(code) {
      try { const j = JSON.parse(sessionStorage.getItem(LAST_KEY) ?? "null") as EntryJoin | null; return j && j.code === code ? j : null; } catch { return null; }
    },
    save(j) { try { sessionStorage.setItem(LAST_KEY, JSON.stringify(j)); } catch { /* 存不了就算了 */ } },
    clear() { try { sessionStorage.removeItem(LAST_KEY); } catch { /* 同上 */ } },
  },
  joinError: (e) => e === "full" ? "這房已經坐滿了" : undefined,
};

export default function PickredPage() {
  const router = useRouter();
  preload(LOBBY_BG.pickred.src, { as: "image", fetchPriority: "high" });
  preload(TITLE.pickred.ink, { as: "image", fetchPriority: "high" });
  return (
    <>
      <PickredScreens />
      <PortraitHint label="返回首頁" onClick={() => router.push("/")} />
    </>
  );
}

function PickredScreens() {
  const router = useRouter();
  const auth = useMjAuth();
  const entry = useRoomEntry(PR_ENTRY, auth);
  const { join, busy, error, resume, invite, setBlocked, blockedDialog, kickedDialog, lineName, autoName, doJoin, doCreate, backToLobby } = entry;
  useGameAudioSession(!!join);
  const sinkRef = useRef<((b: PrBatch) => void) | null>(null);
  const onBatch = useCallback((b: PrBatch) => sinkRef.current?.(b), []);
  const room = usePickredRoom(join, onBatch);
  // 背景音樂（lib/bgm.ts，老闆決策 77）：牌桌那層（PrRoom）掛著時交給它，其他畫面（登入、大廳、開房、等人）播大廳 A；從總大廳點進來 A 接著播
  const inTable = auth.status === "in" && !!auth.user && !!join && ((!!room.view && room.view.status !== "waiting") || !!room.closed);
  useBgm(inTable ? null : "lobby");
  const loggedIn = auth.status === "in" && !!auth.user;
  const prefsUserId = auth.status === "in" ? auth.user?.id ?? null : null;
  const prefsGuest = !!auth.user?.isGuest;
  useEffect(() => {
    if (auth.status === "checking") return;
    bindPrefsAccount(prefsUserId ? { id: prefsUserId, isGuest: prefsGuest } : null);
  }, [auth.status, prefsUserId, prefsGuest]);
  const fast = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("fast") === "1"; // 自動測試用：動畫 4 倍速

  // 進房：登入好照網址房號入座、已經不在這間房（403）、被房主請出
  useRoomEntryEffects(entry, room);

  const goHome = () => router.push("/");

  if (!loggedIn) {
    return (
      <div className="mjl mjl-lobby flex-1 bg-[#1b1614]">
        {auth.guestMode ? (
          <GuestGate checking={auth.status === "checking"} roomCode={null} onSubmit={auth.signInGuest} onBack={goHome} />
        ) : (
          <LoginGate status={auth.status === "in" ? "checking" : auth.status} roomCode={null} errorText={auth.errorText} handoff={auth.handoff}
            onCancelPairing={auth.cancelPairing} onContinueHere={auth.continueHere} onLogin={() => auth.signIn(null)} onBack={goHome} />
        )}
      </div>
    );
  }

  const view = room.view;
  // 開局後（或已經關房）：牌桌。關房但這個分頁從沒拿到牌局畫面的（例如重新整理時已經結束），PrRoom 直接給結算或「房間已關閉」
  if (join && ((view && view.status !== "waiting") || room.closed)) {
    return <PrRoom key={join.roomId} join={join} room={room} sinkRef={sinkRef} account={auth.user!.id} guest={!!auth.user!.isGuest} fast={fast} onLobby={backToLobby} />;
  }
  if (!join && invite) {
    return <><InviteNamePrompt game="pickred" className="mjl" brand={<PrBrand />} top={<AuthBar user={auth.user!} onSignOut={auth.signOut} prefs={prPrefs} />} code={invite}
      initialName={initialName(storedName(), lineName)} busy={busy} error={error} onJoin={(name) => void doJoin(invite, name, true)} onBack={backToLobby} />{blockedDialog}</>;
  }
  if (!join || !view) {
    if (join || (busy && hashRoom())) return <EnteringRoom data-pr-loading="" />;
    return <><PrLobby user={auth.user!} onSignOut={auth.signOut} busy={busy} error={error} resume={resume} nameInit={initialName(storedName(), lineName)}
      onCreate={(c, name) => void doCreate(c, name)} onJoin={(code, name) => void doJoin(code, name, true)} onResume={(code) => void doJoin(code, autoName())} onHome={goHome}
      onRecords={() => router.push("/records?game=pickred")} />{blockedDialog}{kickedDialog}</>;
  }
  if (view.status !== "waiting") return null; // 上面已經接走開局後的畫面（這行只是讓型別收窄）
  // 等人
  const start = async () => {
    const r = await room.start();
    const block = r.ok ? null : blockedFrom((r as { body?: unknown }).body, join.code);
    if (block) { setBlocked(block); return { ok: true }; }
    return r;
  };
  const agree = async (confirmId: string) => {
    const r = await room.confirmStart(confirmId);
    const block = r.ok ? null : blockedFrom((r as { body?: unknown }).body, join.code);
    if (block) { setBlocked(block); return { ok: true }; }
    return r;
  };
  const leaveRoom = async () => {
    const r = await room.leave();
    if (r.ok) backToLobby();
    return r;
  };
  return <><PrWaiting view={view} myPlayerId={join.playerId} clockSkew={room.clockSkew} onStart={start} onLeave={leaveRoom}
    onAgree={agree} onCancel={room.cancelStart} onTimeUp={() => room.refetch()} onKick={room.kickPlayer} kickEvent={room.kickEvent}
    watch={<ViewersZone viewers={room.spectatorViewers} />} />{blockedDialog}
    {/* 等人中也收觀戰申請（決策 287 F4）；開打後換回牌桌上的小卡 */}
    <WaitingSpectateCard game="pickred" roomId={join.roomId} playerId={join.playerId} tick={room.spectateTick} /></>;
}
