"use client";
// 撿紅點（總大廳第四張卡進來）：登入 → 大廳（開房／輸入房號）→ 等人（滿 4 人房主開局、四家確認）→ 洗牌 → 切牌 → 發牌 → 出牌
//   → 本局結算（四家都按下一局）→ …… → 整場結算 → 回撿紅點大廳
// 房號放在網址 #room=1234：重新整理、斷線回來都用同一個房號再呼叫 join，伺服器認回原座位（API.md 13.2）
// 登入沿用麻將（LINE／測試用遊客）；資料同步見 components/pickred/usePickredRoom.ts，牌桌見 PrRoom.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { preload } from "react-dom";
import { useMjAuth } from "@/hooks/useMjAuth";
import { bindPrefsAccount } from "@/lib/mahjong/prefs";
import { mjStorage } from "@/lib/mahjong/clientAuth";
import { AuthBar, GuestGate, LoginGate, PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { InviteNamePrompt, KickedNotice } from "@/components/gameLobby/GameLobby";
import { initialName, inviteNeedsName, loadGameName, saveGameName } from "@/components/gameLobby/name";
import BlockedDialog from "@/components/roomCard/BlockedDialog";
import { blockedFrom, type Blocked } from "@/components/roomCard/client";
import { refreshMyCards } from "@/components/roomCard/useMyCards";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { useBgm } from "@/lib/bgm";
import { LOBBY_BG, TITLE } from "@/components/lobby/lobbyArt";
import PrLobby, { PrBrand, type PrCreate } from "@/components/pickred/PrLobby";
import PrWaiting from "@/components/pickred/PrWaiting";
import PrRoom from "@/components/pickred/PrRoom";
import { prApi, usePickredRoom, type PrBatch, type PrJoin } from "@/components/pickred/usePickredRoom";

function playerId(): string {
  const store = mjStorage();
  let id = store.getItem("pr_pid");
  if (!id) { id = Math.random().toString(36).slice(2, 10); store.setItem("pr_pid", id); }
  return id;
}
const hashRoom = () => /(?:^|[#&])room=(\d{4})/.exec(window.location.hash)?.[1] ?? null;
function adoptQueryRoom(): void {
  const room = new URLSearchParams(window.location.search).get("room");
  if (room && /^\d{4}$/.test(room)) window.history.replaceState(window.history.state, "", `${window.location.pathname}#room=${room}`);
}
/** 這個分頁上次入座的房間（重新整理直接用房間 id 讀 state：最後一局關房後也讀得到 410 紀錄） */
const LAST_KEY = "pr_last_join";
function loadLastJoin(code: string): PrJoin | null {
  try { const j = JSON.parse(sessionStorage.getItem(LAST_KEY) ?? "null") as PrJoin | null; return j && j.code === code ? j : null; } catch { return null; }
}
const saveLastJoin = (j: PrJoin) => { try { sessionStorage.setItem(LAST_KEY, JSON.stringify(j)); } catch { /* 存不了就算了 */ } };
const clearLastJoin = () => { try { sessionStorage.removeItem(LAST_KEY); } catch { /* 同上 */ } };
const storedName = () => loadGameName(mjStorage(), { mj: mjStorage(), big2: window.localStorage });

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
  const [join, setJoin] = useState<PrJoin | null>(null);
  useGameAudioSession(!!join);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const blockedDialog = <BlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />;
  const [resume, setResume] = useState<{ code: string; status: string } | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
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
  const lineName = auth.user?.displayName ?? null;
  const autoName = useCallback(() => initialName(storedName(), lineName).name || "玩家", [lineName]);
  const fast = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("fast") === "1"; // 自動測試用：動畫 4 倍速

  const doJoin = useCallback(async (code: string, name: string, save = false) => {
    setBusy(true); setError("");
    try {
      const r = await prApi<{ roomId: string; seat: number; playerId: string; channel: string }>("/api/pickred/join",
        { method: "POST", body: JSON.stringify({ code, playerId: playerId(), name }) });
      if (r.status !== 200) {
        // 已經開局、自己不在這桌：改去申請觀戰（同十三支）；觀戰只限 LINE 帳號。頁內換頁，背景音樂不從頭
        if (r.body.error === "started") {
          if (hashRoom() === code) history.replaceState(null, "", window.location.pathname);
          if (prefsGuest) setError("需要 LINE 登入才能觀戰");
          else router.push(`/pickred/watch?code=${code}`);
          return;
        }
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); }
        else setError(r.body.error === "full" ? "這房已經坐滿了"
          : r.body.message ?? (r.status === 404 ? "找不到這個房號" : "加入失敗"));
        if (hashRoom() === code) history.replaceState(null, "", window.location.pathname);
        return;
      }
      const j: PrJoin = { roomId: r.body.roomId, code, playerId: r.body.playerId, seat: r.body.seat, channel: r.body.channel };
      if (save) saveGameName(mjStorage(), name);
      setInvite(null);
      saveLastJoin(j);
      setJoin(j);
      if (hashRoom() !== code) window.location.hash = `room=${code}`;
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }, [prefsGuest, router]);

  async function doCreate(c: PrCreate, name: string) {
    setBusy(true); setError("");
    try {
      const r = await prApi<{ roomId: string; code: string }>("/api/pickred/create", { method: "POST", body: JSON.stringify({ hostId: playerId(), ...c }) });
      if (r.status !== 200) {
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); } else setError(r.body.message ?? "開房失敗");
        return;
      }
      await doJoin(r.body.code, name, true);
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }

  // 登入好：網址有房號就直接入座（重新整理、邀請連結）；沒有就查有沒有還沒打完的房
  useEffect(() => {
    if (!loggedIn || join) return;
    adoptQueryRoom();
    const code = hashRoom();
    const saved = code ? loadLastJoin(code) : null;
    if (saved) { setJoin(saved); return; }
    if (code) {
      if (inviteNeedsName(storedName())) setInvite(code);
      else void doJoin(code, autoName());
      return;
    }
    prApi<{ room: { code: string; status: string } | null }>("/api/pickred/my-room")
      .then((r) => setResume(r.status === 200 && r.body.room ? { code: r.body.room.code, status: r.body.room.status } : null))
      .catch(() => {});
  }, [loggedIn, join, doJoin, autoName]);

  // 已經不在這間房（403）：清掉存的入座，照網址房號重新 join
  const { forbidden } = room;
  useEffect(() => {
    if (!forbidden) return;
    clearLastJoin();
    setJoin(null);
  }, [forbidden]);

  const goHome = () => router.push("/");
  const backToLobby = () => {
    history.replaceState(null, "", window.location.pathname);
    clearLastJoin();
    setInvite(null);
    setJoin(null);
    setResume(null);
  };
  const [kickedFrom, setKickedFrom] = useState("");
  const kickedSelf = room.kickEvent?.self ? room.kickEvent : null;
  const joinCode = join?.code ?? "";
  useEffect(() => {
    if (!kickedSelf || !joinCode) return;
    setKickedFrom(joinCode);
    backToLobby();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只看這一次被踢
  }, [kickedSelf]);
  const kickedDialog = kickedFrom ? <KickedNotice code={kickedFrom} onClose={() => setKickedFrom("")} /> : null;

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
    return <><InviteNamePrompt game="pickred" className="mjl" brand={<PrBrand />} top={<AuthBar user={auth.user!} onSignOut={auth.signOut} />} code={invite}
      initialName={initialName(storedName(), lineName)} busy={busy} error={error} onJoin={(name) => void doJoin(invite, name, true)} onBack={backToLobby} />{blockedDialog}</>;
  }
  if (!join || !view) {
    if (join || (busy && hashRoom())) return <div className="mjl flex flex-1 min-h-dvh items-center justify-center bg-[#1b1614] text-[#f0d68a]" data-pr-loading>進入房間中…</div>;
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
    onAgree={agree} onCancel={room.cancelStart} onTimeUp={() => room.refetch()} onKick={room.kickPlayer} kickEvent={room.kickEvent} />{blockedDialog}</>;
}
