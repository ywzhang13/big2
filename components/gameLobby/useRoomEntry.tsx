"use client";
// 進房流程（撿紅點、十三支共用；共用合併 C5）：邀請連結、重新整理回座、回到房間、換帳號、被踢、已不在這間房（403）
//   房號放在網址 #room=1234；登入好就照網址房號入座（這個分頁上次坐過的直接用存的房間 id），沒有房號就查有沒有還沒打完的房
// 分兩支 hook，因為牌局那支（usePickredRoom／useThirteenRoom）要吃 join、又要把 forbidden／kickEvent 交回來：
//   useRoomEntry（狀態＋動作，先呼叫）→ 牌局 hook(entry.join) → useRoomEntryEffects(entry, room)（登入入座、403、被踢）
// 開房欄位、牌桌畫面、各款自己的狀態都留在各款頁面
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { mjStorage } from "@/lib/mahjong/clientAuth";
import type { useMjAuth } from "@/hooks/useMjAuth";
import { KickedNotice } from "@/components/gameLobby/GameLobby";
import { initialName, inviteNeedsName, loadGameName, saveGameName } from "@/components/gameLobby/name";
import BlockedDialog from "@/components/roomCard/BlockedDialog";
import { blockedFrom, type Blocked } from "@/components/roomCard/client";
import { refreshMyCards } from "@/components/roomCard/useMyCards";
import type { KickEvent } from "@/components/gameLobby/kick";

/** 入座結果（撿紅點 PrJoin、十三支 ThJoin 同一個形狀） */
export interface EntryJoin { roomId: string; code: string; playerId: string; seat: number; channel: string }
type ApiResult<T> = { status: number; body: T & { error?: string; message?: string } };
/** 各款的 API 呼叫（prApi／apiJson） */
export type EntryApi = <T = Record<string, unknown>>(path: string, init?: RequestInit) => Promise<ApiResult<T>>;

/** 各款設定：請放在模組最上層當常數（會進 useCallback 的相依，每次重繪換新的會一直重跑） */
export interface RoomEntryConfig {
  /** 網址 /api/<game>/…、/<game>/watch */
  game: "pickred" | "thirteen";
  api: EntryApi;
  /** 這台的玩家 id 存在 mjStorage 的哪個 key（pr_pid／th_pid） */
  pidKey: string;
  /** 這個分頁上次入座的房間（重新整理恢復用）；load 只在房號一樣時回傳 */
  lastJoin: { load: (code: string) => EntryJoin | null; save: (j: EntryJoin) => void; clear: () => void };
  /** 加入失敗時依 error 代碼換成的字（撿紅點 full →「這房已經坐滿了」）；回 undefined 走伺服器 message → 404「找不到這個房號」→「加入失敗」 */
  joinError?: (error: string | undefined) => string | undefined;
}

type EntryAuth = Pick<ReturnType<typeof useMjAuth>, "status" | "user">;

export const hashRoom = () => /(?:^|[#&])room=(\d{4})/.exec(window.location.hash)?.[1] ?? null;
/** LINE 登入回來帶的 ?room=1234（老柯 b1a68fa）：讀到就換回 #room=（比照麻將 getRoomFromQuery） */
export function adoptQueryRoom(): void {
  const room = new URLSearchParams(window.location.search).get("room");
  if (room && /^\d{4}$/.test(room)) window.history.replaceState(window.history.state, "", `${window.location.pathname}#room=${room}`);
}
/** 這台存的暱稱（共用 game_name；遊客分頁存 sessionStorage，同麻將）。第一次讀會把麻將的 mj_name、大老二的 big2_name 搬過來 */
export const storedName = () => loadGameName(mjStorage(), { mj: mjStorage(), big2: window.localStorage });
function playerIdOf(key: string): string {
  const store = mjStorage();
  let id = store.getItem(key);
  if (!id) { id = Math.random().toString(36).slice(2, 10); store.setItem(key, id); }
  return id;
}

/** 進房的狀態和動作（不含 effect；effect 在 useRoomEntryEffects，排在牌局 hook 之後） */
export function useRoomEntry(cfg: RoomEntryConfig, auth: EntryAuth) {
  const router = useRouter();
  const [join, setJoin] = useState<EntryJoin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 開房、加入、開局被伺服器擋下（房卡 v1.2 2-4 帳號已暫停、2-5 不能開局）
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const blockedDialog = <BlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />;
  const [resume, setResume] = useState<{ code: string; status: string } | null>(null);
  const [invite, setInvite] = useState<string | null>(null); // 點邀請連結進來、這台還沒存過名字：先問名字（小宜 v1.1 §6）
  const [kickedFrom, setKickedFrom] = useState("");
  const kickedDialog = kickedFrom ? <KickedNotice code={kickedFrom} onClose={() => setKickedFrom("")} /> : null;
  const loggedIn = auth.status === "in" && !!auth.user;
  const guest = !!auth.user?.isGuest;
  const lineName = auth.user?.displayName ?? null;
  /** 不經過暱稱欄的入座（回到房間、已經有名字的邀請連結）：這台存的名字 → LINE 名稱前 8 個字 */
  const autoName = useCallback(() => initialName(storedName(), lineName).name || "玩家", [lineName]);

  /** save：名字是玩家在暱稱欄按「建立房間」「加入」送出的，成功才存成 game_name */
  const doJoin = useCallback(async (code: string, name: string, save = false) => {
    setBusy(true); setError("");
    try {
      const r = await cfg.api<{ roomId: string; seat: number; playerId: string; channel: string }>(`/api/${cfg.game}/join`,
        { method: "POST", body: JSON.stringify({ code, playerId: playerIdOf(cfg.pidKey), name }) });
      if (r.status !== 200) {
        // 已經開局、自己不在這桌（含開局前被房主請出的人）：改去申請觀戰；觀戰只限 LINE 帳號。頁內換頁，背景音樂不從頭
        if (r.body.error === "started") {
          if (hashRoom() === code) history.replaceState(null, "", window.location.pathname);
          if (guest) setError("需要 LINE 登入才能觀戰");
          else router.push(`/${cfg.game}/watch?code=${code}`);
          return;
        }
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); }
        else setError(cfg.joinError?.(r.body.error) ?? r.body.message ?? (r.status === 404 ? "找不到這個房號" : "加入失敗"));
        if (hashRoom() === code) history.replaceState(null, "", window.location.pathname);
        return;
      }
      const j: EntryJoin = { roomId: r.body.roomId, code, playerId: r.body.playerId, seat: r.body.seat, channel: r.body.channel };
      if (save) saveGameName(mjStorage(), name);
      setInvite(null);
      cfg.lastJoin.save(j);
      setJoin(j);
      if (hashRoom() !== code) window.location.hash = `room=${code}`;
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }, [cfg, guest, router]);

  /** 開房：body 是各款的開房欄位（hostId 這裡補），開好用同一個名字入座 */
  async function doCreate(body: object, name: string) {
    setBusy(true); setError("");
    try {
      const r = await cfg.api<{ roomId: string; code: string }>(`/api/${cfg.game}/create`, { method: "POST", body: JSON.stringify({ hostId: playerIdOf(cfg.pidKey), ...body }) });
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

  /** 回大廳：清掉網址的房號、這個分頁存的入座，離開這間房 */
  const backToLobby = () => {
    history.replaceState(null, "", window.location.pathname);
    cfg.lastJoin.clear();
    setInvite(null);
    setJoin(null);
    setResume(null);
  };

  return { cfg, loggedIn, join, setJoin, busy, error, resume, setResume, invite, setInvite, setBlocked, blockedDialog,
    kickedFrom, setKickedFrom, kickedDialog, lineName, autoName, doJoin, doCreate, backToLobby };
}
export type RoomEntry = ReturnType<typeof useRoomEntry>;

/** 進房的 effect：登入好就入座、已經不在這間房（403）、被房主請出。
 *  backToLobby：各款回大廳時還要清自己的狀態就傳自己的（裡面要呼叫 entry.backToLobby） */
export function useRoomEntryEffects(entry: RoomEntry, room: { forbidden: boolean; kickEvent: KickEvent | null }, backToLobby: () => void = entry.backToLobby) {
  const { cfg, loggedIn, join, setJoin, setInvite, setResume, setKickedFrom, doJoin, autoName } = entry;

  // 登入好：網址有房號就直接入座（重新整理、邀請連結）；沒有就查有沒有還沒打完的房
  useEffect(() => {
    if (!loggedIn || join) return;
    adoptQueryRoom();
    const code = hashRoom();
    // 重新整理：網址的房號就是上次入座的那間 → 直接用存的房間 id 讀狀態（最後一局關房後也讀得到 410 紀錄；房號被別場重用也不會誤入新場）
    const saved = code ? cfg.lastJoin.load(code) : null;
    if (saved) { setJoin(saved); return; }
    if (code) {
      if (inviteNeedsName(storedName())) setInvite(code); // 第一次用邀請連結：問名字
      else void doJoin(code, autoName());                 // 存過名字：直接入座
      return;
    }
    cfg.api<{ room: { code: string; status: string } | null }>(`/api/${cfg.game}/my-room`)
      .then((r) => setResume(r.status === 200 && r.body.room ? { code: r.body.room.code, status: r.body.room.status } : null))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 和改之前一樣只看這四個（cfg 是常數、setter 不會變）
  }, [loggedIn, join, doJoin, autoName]);

  // 已經不在這間房（403）：清掉存的入座，join 清空後上面的 effect 會照網址房號重新 join
  const { forbidden } = room;
  useEffect(() => {
    if (!forbidden) return;
    cfg.lastJoin.clear();
    setJoin(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同上
  }, [forbidden]);

  // 被房主請出房間（kicked: true，是我）：回大廳，蓋「你已被請出房間」（按「知道了」才關；老闆 2026-12-02）
  const kickedSelf = room.kickEvent?.self ? room.kickEvent : null;
  const joinCode = join?.code ?? "";
  useEffect(() => {
    if (!kickedSelf || !joinCode) return;
    setKickedFrom(joinCode);
    backToLobby();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只看這一次被踢（backToLobby 每次重繪都是新的）
  }, [kickedSelf]);
}
