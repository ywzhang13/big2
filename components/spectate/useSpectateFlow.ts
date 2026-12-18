"use client";
// 觀戰頁共用的流程（阿妍規劃 B5：從十三支觀戰頁抽出來，十三支、撿紅點、大老二共用）：
//   大廳帶 ?code= 進來 → 選玩家、申請 → 等那位玩家同意 → 觀戰 → 被收回／整場結束／離開；重新整理接回原本那一桌（watchResume）
//   這裡只管「在看誰」：讀畫面、即時更新、牌桌都是每款自己的 useWatch（傳進來，用 target 讀畫面，被收回、房間不在時呼叫 onExit）
//   選玩家畫面用 SpectatePicker（和麻將同一個），pickerProps 直接展開給它
//   決策 283 F2：查到房間＝房間畫面（等人中也進得來）；等人中 5 秒重查、有人同意我就聽公開頻道（useSpectateRoomFeed）；等人中→開打、已被同意就自動進牌桌
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMjAuth } from "@/hooks/useAuth";
import { bindPrefsAccount } from "@/lib/account/prefs";
import { clockSkew as skewOf, lookupRoom, requestSpectate, type SpectateGame, type SpectateLookupError, type SpectateRoom, type SpectateTarget } from "@/lib/spectate/client";
import { useTick } from "@/components/spectate/SpectateHost";
import { autoWatchSeat, roomPollMs, useSpectateRoomFeed } from "./useSpectateRoomFeed";
import { clearWatch, loadWatch, resumeDecision, saveWatch, type WatchTarget } from "./watchResume";

export interface SpectateFlowConfig {
  /** 查房、申請走 /api/<game>/spectate/room、request */
  game: SpectateGame;
  /** 重新整理接回存在 sessionStorage 的 key（每款不同） */
  resumeKey: string;
  /** 離開觀戰、整場結束回到的大廳網址 */
  lobby: string;
  /** 開始看、換人看、停止看時，清掉這款自己的畫面狀態（例如十三支的亮牌進度） */
  onReset?: () => void;
}
/** 每款自己的讀畫面 hook：view 每次更新都會刷新「最後還在看」的時間；closed＝整場已經結束（離開直接回大廳、名牌不能點） */
export type UseWatch<W extends { view: unknown; closed: unknown }> = (target: WatchTarget | null, onExit: (why: "revoked" | "gone") => void) => W;

export function useSpectateFlow<W extends { view: unknown; closed: unknown }>({ game, resumeKey, lobby, onReset }: SpectateFlowConfig, useWatch: UseWatch<W>) {
  const router = useRouter();
  const auth = useMjAuth();
  const lineIn = auth.status === "in" && !!auth.user && !auth.user.isGuest;
  const account = lineIn ? auth.user!.id : "";
  const [code, setCode] = useState("");
  const [room, setRoom] = useState<SpectateRoom | null>(null);
  const [error, setError] = useState<SpectateLookupError | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string } | null>(null);
  const [target, setTarget] = useState<WatchTarget | null>(null);
  const [revokedBy, setRevokedBy] = useState<{ seat: number; name: string } | null>(null);
  useEffect(() => { if (auth.status !== "checking") bindPrefsAccount(account ? { id: account, isGuest: false } : null); }, [auth.status, account]);
  const resetRef = useRef(onReset);
  useEffect(() => { resetRef.current = onReset; }, [onReset]);

  // ---- 選玩家、申請（流程同 app/mahjong/watch/page.tsx） ----
  // 時差只在拿到新的查房資料時算一次；每次重畫都重算的話會抵消經過的時間，查房失敗時倒數就停住、過期也不失效（審伯 THW-R1）
  // 只跟查房給的 serverNow 走（審伯 F2-R1）：觀戰區廣播只換 viewers、serverNow 不變，不能拿舊的伺服器時間重算、把倒數往回拉
  const serverNow = room?.serverNow;
  const skew = useMemo(() => skewOf(serverNow), [serverNow]);
  useTick(!!room && !target);
  const flash = useCallback((text: string) => {
    setToast({ text });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 2500);
  }, []);
  // 收到新的查房資料都走這裡：記住上一次是等人中還是開打中，等人中→開打、已被同意就直接進牌桌（startRef：start 在下面定義）
  const statusRef = useRef<SpectateRoom["status"]>(undefined);
  const startRef = useRef<(seat: number, r: SpectateRoom) => void>(() => {});
  const takeRoom = useCallback((d: SpectateRoom) => {
    const was = statusRef.current;
    statusRef.current = d.status;
    setRoom(d);
    const seat = autoWatchSeat(was, d);
    if (seat != null) startRef.current(seat, d);
  }, []);
  const lookup = useCallback(async (c: string) => {
    setBusy(true);
    const r = await lookupRoom(c, game);
    setBusy(false);
    if (r.ok) { takeRoom(r.data); setError(null); } else { setRoom(null); setError(r.error); }
  }, [game, takeRoom]);
  // 大廳帶 ?code= 進來：確認登入後直接查房（只做一次）。
  // 這個分頁剛才在看同一個房號（重新整理、重新進頁）：同一場就直接回到那一桌，最後一局已經關房也能接回總結算（watchResume）
  const autoDone = useRef(false);
  const autoOpen = useCallback(async (line: boolean) => {
    const saved = loadWatch(window.sessionStorage, resumeKey);
    const c = new URLSearchParams(window.location.search).get("code") ?? saved?.code ?? null;
    if (!c || !/^\d{4}$/.test(c)) return;
    setCode(c);
    if (!line) { setError("not_line"); return; }
    if (!saved || saved.code !== c) { void lookup(c); return; }
    setBusy(true);
    const r = await lookupRoom(c, game);
    setBusy(false);
    const d = resumeDecision(saved, c, r, Date.now());
    if (d.kind === "resume") { if (r.ok) setRoom(r.data); setTarget(d.target); return; }
    if (d.drop) clearWatch(window.sessionStorage, resumeKey);
    if (r.ok) { takeRoom(r.data); setError(null); } else { setRoom(null); setError(r.error); }
  }, [lookup, game, resumeKey, takeRoom]);
  useEffect(() => {
    if (autoDone.current || (auth.status !== "in" && auth.status !== "out")) return;
    const t = setTimeout(() => { autoDone.current = true; void autoOpen(lineIn); }, 0);
    return () => clearTimeout(t);
  }, [auth.status, lineIn, autoOpen]);
  // 四位的狀態定時向伺服器更新（等人中 5 秒、開打中 2 秒）；分頁在背景不拿，回前景馬上拿
  const listCode = target ? null : room?.code ?? null;
  const listStatus = room?.status;
  const refreshRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!listCode) return;
    let alive = true;
    const refresh = async () => {
      const r = await lookupRoom(listCode, game);
      if (!alive) return;
      if (r.ok) takeRoom(r.data);
      else if (r.error !== "network") { setRoom(null); setError(r.error); } // 申請途中房間結束了：回到入口說明，不留在按不動的名單
    };
    refreshRef.current = () => void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, roomPollMs(listStatus));
    const onVis = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; refreshRef.current = () => {}; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [listCode, listStatus, game, takeRoom]);
  useSpectateRoomFeed(game, target ? null : room, (v) => setRoom((r) => (r ? { ...r, viewers: v } : r)), () => refreshRef.current());
  const apply = async (t: SpectateTarget) => {
    if (!room) return;
    const r = await requestSpectate(room.roomId, t.playerId, game);
    if (r.ok) flash("已送出觀戰申請");
    else if (r.error === "cooldown") flash("同一位玩家 30 秒內只能申請一次");
    else if (r.error === "already_pending") flash("已經在等對方回應");
    else if (r.error === "already_approved") flash("對方已經同意了");
    else if (r.error === "spectate_full") flash("觀戰已滿");
    else flash("申請失敗，請再試一次");
    const rr = await lookupRoom(room.code, game);
    if (rr.ok) takeRoom(rr.data);
  };

  // ---- 觀戰中 ----
  const stopWatching = () => { clearWatch(window.sessionStorage, resumeKey); setTarget(null); resetRef.current?.(); };
  const watch = useWatch(target, (why) => {
    const t = target;
    stopWatching(); // 先把牌桌拿掉，再顯示提示（同麻將）；存的目標一起清掉
    if (why === "revoked" && t) { setRevokedBy({ seat: t.seat, name: t.name }); void lookup(t.code); }
    else { setRoom(null); setError("ended"); }
  });
  const { view, closed } = watch;
  const start = (seat: number, r = room) => {
    const p = r?.players.find((x) => x.seat === seat);
    if (!r || !p) return;
    setRevokedBy(null); resetRef.current?.();
    setTarget({ roomId: r.roomId, code: r.code, playerId: p.playerId, seat: p.seat, name: p.name });
  };
  useEffect(() => { startRef.current = start; });
  // 正在看的目標存在這個分頁（重新整理接回用）；每次拿到新畫面就更新時間，太久沒在看的不接回
  useEffect(() => { if (target) saveWatch(window.sessionStorage, resumeKey, target, Date.now()); }, [target, view, resumeKey]);
  /** 回這款的大廳（總結算的「離開觀戰」、整場結束後的離開、直向提示的返回） */
  const home = () => { clearWatch(window.sessionStorage, resumeKey); router.push(lobby); };
  /** 離開觀戰：牌局還在打 → 回玩家清單（同麻將，不撤銷對方的同意）；整場結束（房間已經關了，查房只會 404）→ 回大廳 */
  const leave = () => { const c = target?.code; if (closed) { home(); return; } stopWatching(); if (c) void lookup(c); };
  // 點名牌換人看（老闆 12-07：點到沒同意的只提示，不自動申請）：先查最新的同意狀態；查的途中再點不算，查完目標已經換了（離開、被收回）就作廢
  const targetRef = useRef(target);
  useEffect(() => { targetRef.current = target; }, [target]);
  const switching = useRef(false);
  const pick = async (seat: number) => {
    const t = target;
    if (!t || closed || switching.current || seat === t.seat) return;
    switching.current = true;
    const r = await lookupRoom(t.code, game);
    switching.current = false;
    if (targetRef.current !== t) return;
    if (!r.ok) { if (r.error === "network") flash("切換失敗，請再試一次"); return; } // 房間結束了：觀戰畫面自己會接到總結算
    if (r.data.roomId !== t.roomId) return; // 房號已經是別場
    setRoom(r.data);
    if (r.data.players.find((x) => x.seat === seat)?.status !== "approved") { flash("這位玩家還沒同意觀戰"); return; }
    start(seat, r.data);
  };
  // 給牌桌、理牌層的是同一個函式（牌桌有 memo，每次換新函式會白重畫）
  const pickRef = useRef(pick);
  useEffect(() => { pickRef.current = pick; });
  const onPick = useCallback((seat: number) => void pickRef.current(seat), []);

  /** 選玩家畫面（SpectatePicker）要的東西；lede、watchLabel、prefs 由各頁自己給 */
  const pickerProps = {
    game, code, setCode, room, skew, error, setError, busy, lineIn,
    onLookup: lookup, onLogin: () => auth.signIn(null), onHome: home, onApply: apply, onWatch: start, toast,
    revoked: revokedBy ? { ...revokedBy, note: "已經離開這一桌", cta: "回到玩家清單", onCta: () => setRevokedBy(null) } : null,
  };
  return { watch, target, account, toast, home, leave, onPick, pickerProps };
}
