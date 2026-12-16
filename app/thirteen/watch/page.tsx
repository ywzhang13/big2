"use client";
// 十三支觀戰（老闆 2026-12-03：跟麻將一樣；小宜〈觀戰-麻將換風格與十三支觀戰〉B 部分）。
//   大廳「加入房間」輸入已開局的房號 → 這一頁（?code=）：選玩家、申請 → 那位玩家同意 → 觀戰：理牌 → 亮牌 → 本局結算 → 下一局…… → 總結算 → 離開
//   選玩家、申請、拒絕、被收回的畫面和麻將共用（SpectatePicker），流程和撿紅點、大老二共用（useSpectateFlow）；牌桌、亮牌、結算用打牌同一組元件，只傳「在看誰那一桌」，沒有任何操作
//   理牌時只看得到同意的那位玩家的牌和他即時的排列（ThWatchHand；伺服器只給這一位，其他三家亮牌前一張都不給，見 useThirteenWatch）；他一送出就回到牌桌
import { useCallback, useEffect, useState } from "react";
import { buildDeck, handRuleOf } from "@/lib/thirteen";
import { SpxToast } from "@/components/mahjong/spectate/SpectateHost";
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
import { arrangingHand, useThirteenWatch } from "@/components/thirteen/useThirteenWatch";
import type { ThGameView } from "@/components/thirteen/useThirteenRoom";
import { useSpectateFlow } from "@/components/spectate/useSpectateFlow";
import { cardSrc, deckSrcs, ghostSrcs } from "@/components/thirteen/cardArt";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { thirteenIsLastHand, useBgm } from "@/lib/bgm";
import "@/components/thirteen/thRoom.css";
import "@/components/thirteen/thWatch.css";

/** 伺服器送到觀戰頻道的 payload.playerId（lib/account/access.ts SPECTATORS；那支只在伺服器） */
const SPECTATOR_ID = "*spectators";

export default function ThirteenWatchPage() {
  // 選玩家、申請、等同意、重新整理接回、離開、換人看：共用流程（components/spectate/useSpectateFlow）
  const [showState, setShow] = useState<RevealShow<Reveal> | null>(null);
  const [finalKey, setFinalKey] = useState<string | null>(null); // 末局按了「看總結算」（只換自己的畫面）
  const resetShow = useCallback(() => { setShow(null); setFinalKey(null); }, []);
  const flow = useSpectateFlow({ game: "thirteen", resumeKey: "th_watch_target", lobby: "/thirteen", onReset: resetShow }, useThirteenWatch);
  const { target, account, toast, home, leave, onPick } = flow;
  useEffect(() => { applyFelt(loadFelt(), false); }, []);

  // ---- 觀戰中 ----
  const [revealSocial, setRevealSocial] = useState<{ key: string; phase: "table" | "result"; hold: boolean } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { view, closed, clockSkew, draft } = flow.watch;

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
          <ThFinalResult watching players={closed.players} mySeat={target.seat} hands={last?.handNo ?? closed.handsPlayed ?? null} stats={closed.stats ?? null} onLobby={home} baseScore={last?.baseScore ?? closed.baseScore ?? null} />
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
      <SpectatePicker {...flow.pickerProps} lede="" watchLabel="進入觀戰" />
      {portrait}
    </>
  );
}
