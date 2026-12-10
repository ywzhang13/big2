"use client";
// 十三支觀戰（老闆 2026-12-03：跟麻將一樣；小宜〈觀戰-麻將換風格與十三支觀戰〉B 部分）。
//   大廳「加入房間」輸入已開局的房號 → 這一頁（?code=）：選玩家、申請 → 那位玩家同意 → 觀戰：理牌 → 亮牌 → 本局結算 → 下一局…… → 總結算 → 離開
//   選玩家、申請、拒絕、被收回的畫面和麻將共用（SpectatePicker）；牌桌、亮牌、結算用打牌同一組元件，只傳「在看誰那一桌」，沒有任何操作
//   理牌時只看得到同意的那位玩家的牌和他即時的排列（ThWatchHand；伺服器只給這一位，其他三家亮牌前一張都不給，見 useThirteenWatch）；他一送出就回到牌桌
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildDeck, handRuleOf } from "@/lib/thirteen";
import { useMjAuth } from "@/hooks/useMjAuth";
import { bindPrefsAccount } from "@/lib/mahjong/prefs";
import { clockSkew as skewOf, lookupRoom, requestSpectate, type SpectateLookupError, type SpectateRoom, type SpectateTarget } from "@/lib/mahjong/spectateClient";
import { SpxToast, useTick } from "@/components/mahjong/spectate/SpectateHost";
import SpectatePicker from "@/components/mahjong/spectate/SpectatePicker";
import { EyeIcon } from "@/components/mahjong/MjIcons";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import ThReveal from "@/components/thirteen/ThReveal";
import ThWatchHand from "@/components/thirteen/ThWatchHand";
import { ThFinalResult } from "@/components/thirteen/ThResult";
import ThSocial, { type ThSocialPhase } from "@/components/thirteen/ThSocial";
import type { ThReveal as Reveal } from "@/components/thirteen/revealTimeline";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import { revealClock, revealScreen, syncShow, type RevealShow } from "@/components/thirteen/roomScreen";
import { arrangingHand, useThirteenWatch, type ThWatchTarget } from "@/components/thirteen/useThirteenWatch";
import type { ThGameView } from "@/components/thirteen/useThirteenRoom";
import { clearWatch, loadWatch, resumeDecision, saveWatch } from "@/components/thirteen/watchResume";
import { cardSrc, deckSrcs, ghostSrcs } from "@/components/thirteen/cardArt";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { thirteenIsLastHand, useBgm } from "@/lib/bgm";
import { isDesk } from "@/lib/social/anchors";
import "@/components/thirteen/thRoom.css";
import "@/components/thirteen/thWatch.css";

/** 伺服器送到觀戰頻道的 payload.playerId（lib/mahjong/access.ts SPECTATORS；那支只在伺服器） */
const SPECTATOR_ID = "*spectators";

export default function ThirteenWatchPage() {
  const router = useRouter();
  const auth = useMjAuth();
  const lineIn = auth.status === "in" && !!auth.user && !auth.user.isGuest;
  const account = lineIn ? auth.user!.id : "";
  const [code, setCode] = useState("");
  const [room, setRoom] = useState<SpectateRoom | null>(null);
  const [error, setError] = useState<SpectateLookupError | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string } | null>(null);
  const [target, setTarget] = useState<ThWatchTarget | null>(null);
  const [revokedBy, setRevokedBy] = useState<{ seat: number; name: string } | null>(null);
  const [desk, setDesk] = useState(false);
  useEffect(() => {
    const f = () => setDesk(isDesk(window.innerWidth, window.innerHeight));
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  useEffect(() => { applyFelt(loadFelt(), false); }, []);
  useEffect(() => { if (auth.status !== "checking") bindPrefsAccount(account ? { id: account, isGuest: false } : null); }, [auth.status, account]);

  // ---- 選玩家、申請（流程同 app/mahjong/watch/page.tsx） ----
  // 時差只在拿到新的查房資料時算一次；每次重畫都重算的話會抵消經過的時間，查房失敗時倒數就停住、過期也不失效（審伯 THW-R1）
  const skew = useMemo(() => skewOf(room?.serverNow), [room]);
  useTick(!!room && !target);
  const flash = useCallback((text: string) => {
    setToast({ text });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 2500);
  }, []);
  const lookup = useCallback(async (c: string) => {
    setBusy(true);
    const r = await lookupRoom(c, "thirteen");
    setBusy(false);
    if (r.ok) { setRoom(r.data); setError(null); } else { setRoom(null); setError(r.error); }
  }, []);
  // 大廳帶 ?code= 進來：確認登入後直接查房（只做一次）。
  // 這個分頁剛才在看同一個房號（重新整理、重新進頁）：同一場就直接回到那一桌，最後一局已經關房也能接回總結算（watchResume）
  const autoDone = useRef(false);
  const autoOpen = useCallback(async (line: boolean) => {
    const saved = loadWatch(window.sessionStorage);
    const c = new URLSearchParams(window.location.search).get("code") ?? saved?.code ?? null;
    if (!c || !/^\d{4}$/.test(c)) return;
    setCode(c);
    if (!line) { setError("not_line"); return; }
    if (!saved || saved.code !== c) { void lookup(c); return; }
    setBusy(true);
    const r = await lookupRoom(c, "thirteen");
    setBusy(false);
    const d = resumeDecision(saved, c, r, Date.now());
    if (d.kind === "resume") { if (r.ok) setRoom(r.data); setTarget(d.target); return; }
    if (d.drop) clearWatch(window.sessionStorage);
    if (r.ok) { setRoom(r.data); setError(null); } else { setRoom(null); setError(r.error); }
  }, [lookup]);
  useEffect(() => {
    if (autoDone.current || (auth.status !== "in" && auth.status !== "out")) return;
    const t = setTimeout(() => { autoDone.current = true; void autoOpen(lineIn); }, 0);
    return () => clearTimeout(t);
  }, [auth.status, lineIn, autoOpen]);
  // 四位的狀態每 2 秒向伺服器更新；分頁在背景不拿，回前景馬上拿
  const listCode = target ? null : room?.code ?? null;
  useEffect(() => {
    if (!listCode) return;
    let alive = true;
    const refresh = async () => {
      const r = await lookupRoom(listCode, "thirteen");
      if (!alive) return;
      if (r.ok) setRoom(r.data);
      else if (r.error !== "network") { setRoom(null); setError(r.error); } // 申請途中房間結束了：回到入口說明，不留在按不動的名單
    };
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 2000);
    const onVis = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [listCode]);
  const apply = async (t: SpectateTarget) => {
    if (!room) return;
    const r = await requestSpectate(room.roomId, t.playerId, "thirteen");
    if (r.ok) flash("已送出觀戰申請");
    else if (r.error === "cooldown") flash("同一位玩家 30 秒內只能申請一次");
    else if (r.error === "already_pending") flash("已經在等對方回應");
    else if (r.error === "already_approved") flash("對方已經同意了");
    else flash("申請失敗，請再試一次");
    const rr = await lookupRoom(room.code, "thirteen");
    if (rr.ok) setRoom(rr.data);
  };

  // ---- 觀戰中 ----
  const [showState, setShow] = useState<RevealShow<Reveal> | null>(null);
  const [finalKey, setFinalKey] = useState<string | null>(null); // 末局按了「看總結算」（只換自己的畫面）
  const [revealSocial, setRevealSocial] = useState<{ key: string; phase: "table" | "result"; hold: boolean } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const stopWatching = () => { clearWatch(window.sessionStorage); setTarget(null); setShow(null); setFinalKey(null); };
  const watch = useThirteenWatch(target, (why) => {
    const t = target;
    stopWatching(); // 先把牌桌拿掉，再顯示提示（同麻將）；存的目標一起清掉
    if (why === "revoked" && t) { setRevokedBy({ seat: t.seat, name: t.name }); void lookup(t.code); }
    else { setRoom(null); setError("ended"); }
  });
  const { view, closed, clockSkew, draft } = watch;
  const start = (seat: number, r = room) => {
    const p = r?.players.find((x) => x.seat === seat);
    if (!r || !p) return;
    setRevokedBy(null); setShow(null); setFinalKey(null);
    setTarget({ roomId: r.roomId, code: r.code, playerId: p.playerId, seat: p.seat, name: p.name });
  };
  // 正在看的目標存在這個分頁（重新整理接回用）；每次拿到新畫面就更新時間，太久沒在看的不接回
  useEffect(() => { if (target) saveWatch(window.sessionStorage, target, Date.now()); }, [target, view]);
  /** 回十三支大廳（總結算的「離開觀戰」、整場結束後的離開、直向提示的返回） */
  const home = () => { clearWatch(window.sessionStorage); router.push("/thirteen"); };
  /** 離開觀戰：牌局還在打 → 回玩家清單（同麻將，不撤銷對方的同意）；整場結束（房間已經關了，查房只會 404）→ 回十三支大廳 */
  const leave = () => { const c = target?.code; if (closed) { home(); return; } stopWatching(); if (c) void lookup(c); };
  // 點名牌換人看（老闆 12-07：點到沒同意的只提示，不自動申請）：先查最新的同意狀態；查的途中再點不算，查完目標已經換了（離開、被收回）就作廢
  const targetRef = useRef(target);
  useEffect(() => { targetRef.current = target; }, [target]);
  const switching = useRef(false);
  const pick = async (seat: number) => {
    const t = target;
    if (!t || closed || switching.current || seat === t.seat) return;
    switching.current = true;
    const r = await lookupRoom(t.code, "thirteen");
    switching.current = false;
    if (targetRef.current !== t) return;
    if (!r.ok) { if (r.error === "network") flash("切換失敗，請再試一次"); return; } // 房間結束了：觀戰畫面自己會接到總結算
    if (r.data.roomId !== t.roomId) return; // 房號已經是別場
    setRoom(r.data);
    if (r.data.players.find((x) => x.seat === seat)?.status !== "approved") { flash("這位玩家還沒同意觀戰"); return; }
    start(seat, r.data);
  };
  // 給牌桌、理牌層的是同一個函式（ThTable 有 memo，每次換新函式會白重畫）
  const pickRef = useRef(pick);
  useEffect(() => { pickRef.current = pick; });
  const onPick = useCallback((seat: number) => void pickRef.current(seat), []);

  useEffect(() => { if (target) warmImages(deckSrcs(buildDeck())); }, [target]);
  const ghostRoom = view?.mode === "ghost";
  useEffect(() => { if (ghostRoom) warmImages(ghostSrcs()); }, [ghostRoom]); // 鬼牌房：三張鬼牌牌面先在背景載（鬼衝三大字由 ThTable 載）
  const luckyRank = view?.luckyCard?.rank ?? null;
  useEffect(() => { if (luckyRank !== null) warmImages(buildDeck().filter((c) => c.rank === luckyRank).map((c) => cardSrc(c, luckyRank))); }, [luckyRank]);
  const arranging = view?.phase === "arranging" && !closed;
  useEffect(() => {
    if (!arranging) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [arranging]);

  // 亮牌、結算：和玩家同一條時間軸（伺服器的 revealedAt、settleAt），不會比玩家早看到
  const finalHand = closed?.endReason === "completed" ? closed.finalHand : null;
  const show = syncShow(showState, target?.roomId ?? null, finalHand ?? view?.reveal ?? null, !!finalHand, now);
  if (show !== showState) setShow(show);
  const newHandStarted = !!show && view?.phase === "arranging" && view.handNo > show.rv.handNo;
  const screen = revealScreen({ hasShow: !!show, showFinal: !!show?.final, confirmed: !!show && finalKey === show.key, newHandStarted, closed: !!closed });

  useGameAudioSession(!!target);
  // 背景音樂照十三支玩家的規則（app/thirteen/page.tsx）：選玩家 A；牌局 B，最後一局 C；總結算 D 一次
  useBgm(!target ? "lobby" : screen === "final" || screen === "closed" ? "end"
    : show && screen === "reveal" ? (show.final || thirteenIsLastHand(show.rv.handNo, view?.settings.totalHands) ? "final" : "game")
    : view ? (thirteenIsLastHand(view.handNo, view.settings.totalHands) ? "final" : "game") : "lobby");

  const portrait = <PortraitHint label="返回大廳" onClick={home} />;

  if (target) {
    const tag = (result = false, arr = false) => <div className={`th-watch-tag${result ? " is-result" : ""}${arr ? " is-arr" : ""}`} data-th-watching={target.seat}><EyeIcon size={16} />觀戰中</div>;
    /** 聊天、互動：只看得到，不能說、不能丟（同麻將） */
    const social = (phase: ThSocialPhase, hold = false) => (view && account ? (
      <ThSocial key="th-social" phase={phase} hold={hold} join={{ roomId: target.roomId, code: target.code, playerId: SPECTATOR_ID, seat: target.seat, channel: view.channels.spectator }}
        account={account} guest={false} watching players={view.players} hand={show?.final ? show.rv.handNo : view.handNo} revealed={!!show?.final || view.phase === "revealed"} last={!!show?.final} />
    ) : null);
    if (show && screen === "reveal") {
      const rv = show.rv;
      const tableView: ThGameView = view ?? {
        status: "finished", code: target.code, sv: 0, phase: "revealed", handNo: rv.handNo, settings: { arrangeSec: 0, totalHands: rv.handNo }, serverNow: 0, arrangeDeadline: null,
        players: [0, 1, 2, 3].map((seat) => ({ id: `s${seat}`, seat, submitted: true, name: closed?.players.find((p) => p.seat === seat)?.playerName ?? "" })), me: null, reveal: rv,
      };
      const { startAt } = revealClock({ revealedAt: rv.revealedAt ?? null, settleAt: rv.settleAt ?? null }, clockSkew, now, show.startAt);
      const rs = revealSocial?.key === show.key ? revealSocial : { phase: "table" as const, hold: false };
      return (
        <>
          <ThReveal key="th-desk" view={tableView} rv={rv} startAt={startAt} settleAt={rv.settleAt != null ? rv.settleAt - clockSkew : null} confirmBy={null} confirmed={false}
            confirmLabel="看總結算" onConfirm={() => { if (show.final) setFinalKey(show.key); }} watch={{ seat: target.seat, onLeave: leave, onPick: closed ? undefined : onPick }} viewers={view?.spectatorCounts}
            onSocial={(s) => setRevealSocial((p) => (p?.key === show.key && p.phase === s.phase && p.hold === s.hold ? p : { key: show.key, ...s }))} />
          {social(rs.phase, rs.hold)}
          {tag(rs.phase === "result")}
          {rs.phase === "table" && <button type="button" className="th-watch-leave" onClick={leave} data-th-watch-leave="">離開觀戰</button>}
          <div className="th-watch-toast"><SpxToast text={toast?.text ?? null} /></div>
          {portrait}
        </>
      );
    }
    if (closed) {
      // 整場總結算（打完，或中途解散有紀錄）
      const last = closed.finalHand;
      return (
        <div className="th-bg">
          <ThFinalResult watching players={closed.players} mySeat={target.seat} hands={last?.handNo ?? closed.handsPlayed ?? 0} stats={closed.stats ?? null} onLobby={home} baseScore={last?.baseScore ?? null} />
          {tag(true)}
          {portrait}
        </div>
      );
    }
    if (!view) return <div className="th-room th-loading" data-th-watch-loading>進入觀戰中…</div>;
    // 理牌中：同意者的牌和即時排列蓋在牌桌上面（牌桌留在底下，他一送出或開牌就拿掉這層，牌桌不用重建）
    const th = arrangingHand(view);
    const plate = (seat: number) => {
      const p = view.players.find((x) => x.seat === seat);
      return { seat, name: p?.name ?? "", score: view.playerScores?.[seat] ?? 0, avatarUrl: p?.avatarUrl ?? null, submitted: !!p?.submitted };
    };
    return (
      <>
        {/* 和亮牌同一個元件、同一個 key：開始比牌時牌桌不拆掉重建 */}
        <ThReveal key="th-desk" view={view} rv={null} now={now} clockSkew={clockSkew} watch={{ seat: target.seat, onLeave: leave, onPick }} viewers={view.spectatorCounts} />
        {th && (
          <ThWatchHand hand={th.hand} rows={draft?.rows ?? null} snap={draft?.snap ?? true}
            rule={handRuleOf(view.scoreRule ?? "v1", view.luckyCard?.rank ?? null)} ghost={ghostRoom} lucky={view.luckyCard ?? null}
            target={plate(th.seat)} others={[1, 2, 3].map((k) => plate((th.seat + k) % 4))}
            left={view.arrangeDeadline !== null ? Math.max(0, Math.ceil((view.arrangeDeadline - (now + clockSkew)) / 1000)) : 0} onPick={onPick} />
        )}
        {social("table")}
        {tag(false, !!th)}
        <button type="button" className="th-watch-leave" onClick={leave} data-th-watch-leave="">離開觀戰</button>
        <div className="th-watch-toast"><SpxToast text={toast?.text ?? null} /></div>
        {portrait}
      </>
    );
  }

  return (
    <>
      <SpectatePicker
        game="thirteen" code={code} setCode={setCode} room={room} skew={skew} error={error} setError={setError} busy={busy} lineIn={lineIn} desk={desk}
        lede="" hint="觀戰只能看，不能操作、聊天或發語音" watchLabel="進入觀戰"
        onLookup={lookup} onLogin={() => auth.signIn(null)} onHome={home} onBack={() => { setRoom(null); setRevokedBy(null); }} onApply={apply} onWatch={start} toast={toast}
        revoked={revokedBy ? { ...revokedBy, note: "已經離開這一桌", cta: "回到玩家清單", onCta: () => setRevokedBy(null) } : null}
      />
      {portrait}
    </>
  );
}
