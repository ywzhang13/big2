"use client";
// 大老二怎麼進房、離房（app/big2/page.tsx 用；畫面不在這裡）。
// 房號放在網址 #room=1234：重新整理、邀請連結、「回到房間」都用同一個房號呼叫 join，伺服器照登入帳號認回原座位，
// 回傳的 playerId 才是這個座位的（換裝置回來不一定等於這台存的 big2_pid），之後每一支都用它（lib/big2/API.md）。
// 兩條規則（審伯 2026-12-14 必修）：
//   ・一次只有最新的動作算數：換房號、返回大廳、換帳號、再按一次，之前送出的 join／create 不管成功失敗、多晚回來都不能動畫面和網址（runRef）
//   ・座位讀不到（403）只自動重新加入一次；再 403 就停在大廳寫明原因，等使用者自己按（retriedRef）
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { hasOldSeat } from "@/hooks/useGame";
import type { MjAuthUser } from "@/hooks/useAuth";
import { mjFetch, mjStorage } from "@/lib/account/clientAuth";
import { initialName, inviteNeedsName, loadGameName, saveGameName } from "@/components/gameLobby/name";
import { blockedFrom, type Blocked } from "@/components/roomCard/client";
import { refreshMyCards } from "@/components/roomCard/useMyCards";
import { big2ClosedOfResponse, createBody, createError, joinError, type Big2Closed } from "./room";

/** 入座成功（join 的回應） */
export interface Big2Join { roomId: string; code: string; seat: number; playerId: string; name: string }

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

/** 最後一次入座的房號和座位：整場打完後重新整理，總結算才知道哪一列是自己 */
const LAST_SEAT = "big2_last_seat";
function lastSeatOf(code: string): number {
  const [c, seat] = (mjStorage().getItem(LAST_SEAT) ?? "").split(":");
  return c === code ? Number(seat) : -1;
}

async function call<T>(path: string, body?: Record<string, unknown>): Promise<{ status: number; body: T & { error?: string; message?: string } }> {
  const res = await mjFetch(path, body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export function useBig2Entry(auth: { status: string; user: MjAuthUser | null }) {
  const router = useRouter();
  const userId = auth.status === "in" ? auth.user?.id ?? null : null;
  const guest = !!auth.user?.isGuest;
  const ready = !!userId || auth.status === "out"; // 登入狀態確定了
  const [join, setJoin] = useState<Big2Join | null>(null);
  const joinRef = useRef<Big2Join | null>(null);
  const [closed, setClosed] = useState<(Big2Closed & { mySeat: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [resume, setResume] = useState<{ code: string; waiting: boolean } | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const runRef = useRef(0);
  const pendingRef = useRef<Promise<void> | null>(null); // 還沒回來的 join／create
  const resumeRunRef = useRef(0);
  const retriedRef = useRef<string | null>(null);
  const lineName = auth.user?.displayName ?? null;
  const autoName = useCallback(() => initialName(storedName(), lineName).name || "玩家", [lineName]);

  /** 開始一個新動作：之前的全部作廢。job 每次 await 回來都要先看 stale() */
  const start = useCallback((job: (stale: () => boolean) => Promise<void>) => {
    const run = ++runRef.current;
    const stale = () => run !== runRef.current;
    setBusy(true); setError("");
    const p = job(stale).catch(() => { if (!stale()) setError("網路不穩，請再試一次"); }).finally(() => {
      if (pendingRef.current === p) pendingRef.current = null;
      if (!stale()) setBusy(false);
    });
    pendingRef.current = p;
  }, []);

  const joinJob = useCallback(async (stale: () => boolean, code: string, name: string, save: boolean) => {
    const post = (playerId: string) => call<{ roomId: string; seat: number; playerId: string }>("/api/game/join", { code, playerId, name });
    let r = await post(getMyId());
    if (stale()) return;
    // 這台存的玩家 id 被別的帳號用掉了（同一台換帳號登入）：換一個再試；之後都用伺服器回的 playerId
    if (r.body.error === "player_taken" || r.body.error === "host_reserved") { r = await post(newPlayerId()); if (stale()) return; }
    if (r.status === 410) { setInvite(null); setClosed({ ...big2ClosedOfResponse(r.body), mySeat: lastSeatOf(code) }); return; } // 這場已結束
    if (r.status === 401) { if (userId) setError(r.body.message ?? "請先用 LINE 登入"); return; } // 房號留在網址上，登入後接著進
    // 已經開局、自己不在這桌：改去申請觀戰（B11，同撿紅點、十三支）；觀戰只限 LINE 帳號。頁內換頁，背景音樂不從頭
    if (r.body.error === "game_in_progress") {
      if (hashRoom() === code) clearHash();
      if (guest) setError("需要 LINE 登入才能觀戰");
      else router.push(`/big2/watch?code=${code}`);
      return;
    }
    if (r.status !== 200) {
      const block = blockedFrom(r.body);
      if (block) { setBlocked(block); refreshMyCards(); }
      else setError(joinError(r.status, r.body));
      if (hashRoom() === code) clearHash();
      return;
    }
    if (save) saveGameName(mjStorage(), name);
    mjStorage().setItem(LAST_SEAT, `${code}:${r.body.seat}`);
    const j: Big2Join = { roomId: r.body.roomId, code, seat: r.body.seat, playerId: r.body.playerId, name };
    joinRef.current = j;
    setInvite(null); setResume(null);
    setJoin(j);
    if (hashRoom() !== code) window.location.hash = `room=${code}`;
  }, [userId, guest, router]);
  const autoJoin = useCallback((code: string) => start((stale) => joinJob(stale, code, autoName(), false)), [start, joinJob, autoName]);

  // 網址有房號就直接入座（重新整理、邀請連結）；沒有就查有沒有還沒打完的房。
  // 沒登入時只有這台存過舊座位才試：LINE 登入上線前開的房要能打完（不是舊座位伺服器回 401，留在登入畫面）
  const enter = useCallback(() => {
    const run = ++resumeRunRef.current;
    adoptQueryRoom();
    const code = hashRoom();
    if (!userId) { if (code && hasOldSeat()) autoJoin(code); return; }
    if (code) {
      if (inviteNeedsName(storedName())) setInvite(code);
      else autoJoin(code);
      return;
    }
    // 剛取消的入座可能已經在伺服器坐下了：等它回來再查，大廳才會有「回到房間」
    void (pendingRef.current ?? Promise.resolve()).then(() => call<{ room: { code: string; status: string } | null }>("/api/game/my-room")).then((r) => {
      if (run !== resumeRunRef.current) return;
      setResume(r.status === 200 && r.body.room ? { code: r.body.room.code, waiting: r.body.room.status === "waiting" || r.body.room.status === "ready_check" } : null);
    }).catch(() => {});
  }, [userId, autoJoin]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 登入狀態確定、或離開房間後，照網址接著做一次
    if (ready && !join) enter();
  }, [ready, join, enter]);

  /** 丟掉現在的房間和所有還沒回來的請求 */
  const drop = useCallback(() => {
    runRef.current++; resumeRunRef.current++;
    joinRef.current = null;
    setBusy(false); setInvite(null); setResume(null); setJoin(null);
  }, []);
  // 換帳號、登出、離開頁面：上一個人的房間和請求都不算
  useEffect(() => drop, [userId, drop]);

  /** 離開現在的畫面，照網址再走一次 */
  const restart = useCallback(() => {
    const had = !!joinRef.current;
    drop();
    if (!had && ready) enter(); // 本來在房裡的，join 變 null 後上面的 effect 會做
  }, [drop, ready, enter]);
  const backToLobby = useCallback(() => { clearHash(); setError(""); setClosed(null); restart(); }, [restart]);

  // 按上一頁、在同一頁貼上別間房的連結（只有 # 後面變）
  useEffect(() => {
    const onHash = () => {
      if (joinRef.current && hashRoom() === joinRef.current.code) return; // 入座後自己改的網址
      retriedRef.current = null;
      setClosed(null); setError("");
      restart();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [restart]);

  /** 讀狀態回 403，這個座位不是我的了：房號留在網址重新加入一次，由伺服器說原因（被請出…）；加入成功卻又 403 就不再試 */
  const onForbidden = useCallback(() => {
    const code = joinRef.current?.code;
    if (!code) return;
    if (retriedRef.current !== code) { retriedRef.current = code; restart(); return; }
    retriedRef.current = null;
    backToLobby();
    setError(`房間 ${code} 的座位已經失效`);
  }, [restart, backToLobby]);

  // 以下是使用者自己按的：重新算一次自動重試
  const joinRoom = (code: string, name: string, save = true) => { retriedRef.current = null; start((stale) => joinJob(stale, code, name, save)); };
  const createRoom = (values: Record<string, number>, name: string, isPublic = true) => {
    retriedRef.current = null;
    start(async (stale) => {
      const r = await call<{ code: string }>("/api/game/create", { ...createBody(getMyId(), values), isPublic });
      if (stale()) return;
      if (r.status !== 200) {
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); } else setError(createError(r.body));
        return;
      }
      await joinJob(stale, r.body.code, name, true); // 開完房還要入座
    });
  };

  return {
    join, closed, busy, error, blocked, resume, invite,
    /** 正在照網址的房號進房 */
    entering: busy && !invite && typeof window !== "undefined" && !!hashRoom(),
    nameInit: () => initialName(storedName(), lineName),
    joinRoom, createRoom, resumeRoom: (code: string) => joinRoom(code, autoName(), false),
    backToLobby, onForbidden, clearBlocked: () => setBlocked(null),
  };
}
