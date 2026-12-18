"use client";
// 十三支（首頁第三張卡進來）：登入 → 大廳（開房／輸入房號）→ 等人（滿 4 人房主開局）→ 理牌 → 送出後等其他人
//   → 亮牌（開始比牌、三墩輪流翻、牌型特效、打槍、全壘打）→ 本局結算 → 下一局 …… → 整場總結算 → 回十三支大廳
// 房號放在網址 #room=1234：重新整理、斷線回來都用同一個房號再呼叫 join，伺服器認回原座位（同一局、同一手牌）
// 登入沿用麻將（LINE／測試用遊客）；資料同步見 components/thirteen/useThirteenRoom.ts
import GameToast from "@/components/gameLobby/GameToast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildDeck, handRuleOf, type Arrangement, type ThirteenMode } from "@/lib/thirteen";
import { useMjAuth } from "@/hooks/useAuth";
import { bindPrefsAccount } from "@/lib/account/prefs";
import { migrateOldSfxSwitch } from "@/components/thirteen/sfx";
import { AuthBar, GuestGate, LoginGate, PortraitHint } from "@/components/gameLobby/MjLobbyAuth";
import ThArrange from "@/components/thirteen/ThArrange";
import { useDraftSync } from "@/components/thirteen/useDraftSync";
import ThLobby, { ThBrand, thPrefs } from "@/components/thirteen/ThLobby";
import { InviteNamePrompt } from "@/components/gameLobby/GameLobby";
import EnteringRoom from "@/components/gameLobby/EnteringRoom";
import { initialName } from "@/components/gameLobby/name";
import { hashRoom, storedName, useRoomEntry, useRoomEntryEffects, type RoomEntryConfig } from "@/components/gameLobby/useRoomEntry";
import ThReveal from "@/components/thirteen/ThReveal";
import { ThFinalResult, type MatchStat } from "@/components/thirteen/ThResult";
import type { ThReveal as Reveal } from "@/components/thirteen/revealTimeline";
import ThWaiting from "@/components/thirteen/ThWaiting";
import { useThLeave } from "@/components/thirteen/ThLeave";
import ThSpectateHost from "@/components/thirteen/ThSpectateHost";
import { useSpectateManage } from "@/components/spectate/SpectateHost";
import ThSocial, { LAST_CHAT_GRACE_MS, type ThSocialPhase } from "@/components/gameTable/ThSocial";
import { applyFelt, loadFelt } from "@/components/gameTable/feltTheme";
import { clearLastJoin, confirmView, finalSeen, loadLastJoin, loadSeatIds, markFinalSeen, revealClock, revealScreen, saveLastJoin, saveSeatIds, sendConfirm, syncShow, type ConfirmState, type RevealShow } from "@/components/thirteen/roomScreen";
import { toServerArrangeSec } from "@/components/thirteen/arrangeTime";
import { apiJson, useThirteenRoom, type ThGameView } from "@/components/thirteen/useThirteenRoom";
import { cardSrc, deckSrcs, ghostSrcs } from "@/components/gameTable/cardArt";
import { preloadGhostFx } from "@/components/thirteen/ThRevealFx";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { thirteenIsLastHand, useBgm } from "@/lib/bgm";
import { useAutoUpdate } from "@/lib/autoUpdate";
import "@/components/thirteen/thRoom.css";
import { blockedFrom } from "@/components/roomCard/client";
import { RoomGone } from "@/components/RoomClosed";
import { preload } from "react-dom";
import { LOBBY_BG, TITLE } from "@/components/lobby/lobbyArt";
import { ViewersZone, WaitingSpectateCard } from "@/components/spectate/WaitingSpectate";

/** 本機送出要比伺服器截止早一點：倒數到 0 的自動送出才不會晚到被拒（伺服器到點也會自己代排） */
const SUBMIT_EARLY_MS = 1000;

/** 分頁存的「上次入座的房間」（重新整理恢復用，見 components/thirteen/roomScreen.ts） */
const tabStore = () => window.sessionStorage;
/** 進房流程（components/gameLobby/useRoomEntry.tsx）的十三支設定；加入失敗照伺服器 message（沒有額外換字） */
const TH_ENTRY: RoomEntryConfig = {
  game: "thirteen",
  api: apiJson,
  pidKey: "th_pid",
  lastJoin: { load: (code) => loadLastJoin(tabStore(), code), save: (j) => saveLastJoin(tabStore(), j), clear: () => clearLastJoin(tabStore()) },
};

export default function ThirteenPage() {
  const router = useRouter();
  // 大廳背景圖和招牌字一開頁就抓（伺服器產生的 HTML 就帶 <link rel="preload">），不用等程式下載、執行完才由 <img> 去要（阿妍〈預先載入素材〉卡 A）
  preload(LOBBY_BG.thirteen.src, { as: "image", fetchPriority: "high" });
  preload(TITLE.thirteen.ink, { as: "image", fetchPriority: "high" });
  return (
    <>
      <ThirteenScreens />
      {/* 手機直向：蓋一層「請轉橫向」（同麻將；畫面照常掛著、連線不斷） */}
      <PortraitHint label="返回首頁" onClick={() => router.push("/")} />
    </>
  );
}

function ThirteenScreens() {
  const router = useRouter();
  const auth = useMjAuth();
  const entry = useRoomEntry(TH_ENTRY, auth);
  const { join, busy, error, resume, setBlocked, blockedDialog, kickedDialog, invite, lineName, autoName, doJoin } = entry;
  // iPhone：在房間裡用 ambient 模式，跟背景音樂混音（不暫停音樂）；靜音開關打開時沒聲音；錄完語音回喇叭（大廳不改；lib/gameAudioSession.ts）
  useGameAudioSession(!!join);
  const [arrangeKey, setArrangeKey] = useState(0);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const room = useThirteenRoom(join);
  useEffect(() => { applyFelt(loadFelt(), false); }, []); // 簡約牌桌：用本機記的那一款（v7 §1；設定在特效測試頁可以切）
  useEffect(() => { warmImages(deckSrcs(buildDeck())); }, []); // 牌優先：進大廳就在背景先載整副牌面，開局時手牌不用一張張等（lib/perf/tableFirst.ts）
  const loggedIn = auth.status === "in" && !!auth.user;
  // 共用設定（聲音）跟著登入的人：和麻將同一份（LINE 帳號存伺服器、訪客和沒登入存這台 mj.prefs.v4）；
  // 綁好之後把舊的十三支音效開關 th_sfx 轉一次（有帳號時等伺服器的設定回來再轉）
  const prefsUserId = auth.status === "in" ? auth.user?.id ?? null : null;
  const prefsGuest = !!auth.user?.isGuest;
  useEffect(() => {
    if (auth.status === "checking") return; // 還不知道是誰：先用這台的
    bindPrefsAccount(prefsUserId ? { id: prefsUserId, isGuest: prefsGuest } : null);
    const ctrl = new AbortController(); // 登出、換帳號、離開頁面：取消還沒跑完的轉換
    void migrateOldSfxSwitch({ account: prefsUserId && !prefsGuest ? prefsUserId : null, signal: ctrl.signal });
    return () => ctrl.abort();
  }, [auth.status, prefsUserId, prefsGuest]);

  /** 開房：十三支的開房欄位（理牌秒數換成伺服器的、彩金房不帶 mode，和改之前送的一樣），開好用同一個名字入座 */
  const doCreate = (arrangeSec: number, totalHands: number, baseScore: number, name: string, mode: ThirteenMode, isPublic: boolean) =>
    entry.doCreate({ arrangeSec: toServerArrangeSec(arrangeSec), totalHands, baseScore, ...(mode === "ghost" ? { mode } : {}), isPublic }, name);

  // 倒數用的時鐘；理牌截止時間（伺服器時間）過了就請伺服器推進一次（代排、亮牌由伺服器決定）
  const view = room.view;
  const deadline = view && view.status !== "waiting" ? view.arrangeDeadline : null;
  const arranging = !!view && view.status !== "waiting" && view.phase === "arranging";
  const luckyRank = view && view.status !== "waiting" ? view.luckyCard?.rank ?? null : null;
  // 牌優先：彩金點數每局才定，知道了就先載這個點數的 4 張金卡（自己手上和亮牌時別家的），不用等到亮出來才下載
  // 鬼牌房（老闆 2026-12-10 決策 85）：等人時就先載三張鬼牌牌面和鬼衝三大字（彩金房不載）
  const ghostRoom = view?.mode === "ghost";
  useEffect(() => { if (ghostRoom) { warmImages(ghostSrcs()); void preloadGhostFx(); } }, [ghostRoom]);
  useEffect(() => { if (luckyRank !== null) warmImages(buildDeck().filter((c) => c.rank === luckyRank).map((c) => cardSrc(c, luckyRank))); }, [luckyRank]);
  useEffect(() => {
    if (!arranging) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [arranging]);
  const deadlineRef = useRef<number | null>(null);
  const skewRef = useRef(0);
  useEffect(() => { deadlineRef.current = deadline; skewRef.current = room.clockSkew; }, [deadline, room.clockSkew]);
  const pastDeadline = arranging && deadline !== null && now + room.clockSkew > deadline + 500;
  const { tick } = room;
  useEffect(() => { if (pastDeadline) void tick(); }, [pastDeadline, tick]);

  const onSubmit = useCallback(async (a: Arrangement) => {
    setNotice("");
    const r = await room.submit(a);
    if (r.ok) return;
    // 截止時間過了／已經送出：伺服器已代排或已收過，等重抓的狀態換成牌桌（不能重來，否則新畫面倒數已是 0 又會馬上送出）
    if (r.error === "time_up" || r.error === "already_submitted" || r.error === "not_arranging") return;
    setNotice(r.message ?? "送出失敗");
    // 其他原因沒收、時間還夠：理牌畫面重來一次
    if (deadlineRef.current !== null && deadlineRef.current - (Date.now() + skewRef.current) > 2000) setArrangeKey((k) => k + 1);
  }, [room]);

  // ---- 亮牌與結算 ----
  // 起點＝伺服器的亮牌時間 revealedAt 換成本機時間（四家同步、重新整理接著播）；結算面板在 settleAt、確認倒數到 nextHandAt（老柯 4b25124）。
  // 整場最後一局：伺服器亮牌同時就關房，只拿得到 410 附的紀錄（finalHand，一樣有 revealedAt）
  const [showState, setShow] = useState<RevealShow<Reveal> | null>(null);
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null); // 末局「看總結算」（本機）
  const [confirmSt, setConfirmSt] = useState<ConfirmState>(null);        // 一般局「確認」：照伺服器回應（審伯必修 1）
  /** 亮牌畫面回報給互動元件的階段（哪一局的亮牌、牌桌或結算、全壘打、場內全壘打播放中） */
  const [revealSocial, setRevealSocial] = useState<{ key: string; phase: "table" | "result"; hold: boolean } | null>(null);
  const closedRec = room.closed?.record ?? null;
  const finalHand = closedRec?.endReason === "completed" ? closedRec.finalHand : null;
  const liveReveal = view && view.status !== "waiting" && view.phase === "revealed" ? view.reveal : null;
  const nextHandAt = view && view.status !== "waiting" ? view.nextHandAt ?? null : null;
  const roomId = join?.roomId ?? null;
  // 換局在畫面算的時候就換（syncShow），不等 useEffect：不然新一局亮牌進來的第一個畫面還是上一局，上一局的結算面板會閃一下
  // eslint-disable-next-line react-hooks/purity -- 原本就照畫面當下的時間換局；進房流程搬走後 lint 才看得到這頁（之前頁內有 try/finally 整頁跳過）
  const show = syncShow(showState, roomId, finalHand ?? liveReveal, !!finalHand, Date.now());
  if (show !== showState) setShow(show);
  // 總結算中重新整理：這場的總結算已經看過 → 直接回總結算，不重播末局亮牌（審伯必修 1）
  const showKey = show?.key ?? null, showFinal = !!show?.final;
  useEffect(() => {
    if (showKey && showFinal && roomId && finalSeen(tabStore(), roomId)) setConfirmedKey(showKey);
  }, [showKey, showFinal, roomId]);
  /** 整場累計（伺服器）：關房後用 410 紀錄的，還在打用讀狀態的 */
  const matchStats: MatchStat[] | null = (closedRec?.stats ?? (view && view.status !== "waiting" ? view.stats : null)) ?? null;

  // 亮牌、本局結算、整場總結算（下一局開始發牌了就回理牌畫面）
  const newHandStarted = !!show && !!view && view.status !== "waiting" && view.phase === "arranging" && view.handNo > show.rv.handNo;
  // 非末局亮牌、本局結算確認前或確認後收到解散關房：不再播亮牌、等下一局，直接進下面的關房總結算（審伯必修 2）
  const screen = revealScreen({ hasShow: !!show, showFinal: !!show?.final, confirmed: !!show && confirmedKey === show.key, newHandStarted, closed: !!room.closed });
  // 自動換新版（lib/autoUpdate.ts）：大廳（邀請取名、送出中不算；建立／加入表單由 ThLobby 回報不安全）、等人（還沒有開局確認）、整場總結算、房間已關才重新整理；理牌、亮牌、本局結算都不動
  useAutoUpdate(!loggedIn || (!join && !busy && !invite) || (!!view && view.status === "waiting" && !view.startConfirm) || screen === "final"
    || (!!room.closed && screen !== "reveal"));

  // 背景音樂（lib/bgm.ts）：大廳、等人 A；理牌、牌桌、亮牌 B，最後一局 C；整場總結算 D 一次
  const playing = !!view && view.status !== "waiting";
  useBgm(screen === "final" || (!!room.closed && !!closedRec && !!join && screen !== "reveal") ? "end"
    : show && screen === "reveal" ? (show.final || thirteenIsLastHand(show.rv.handNo, playing ? view.settings.totalHands : undefined) ? "final" : "game")
    : join && playing ? (thirteenIsLastHand(view.handNo, view.settings.totalHands) ? "final" : "game")
    : "lobby");

  // 觀戰（老闆 2026-12-03：同麻將，由被看的那位玩家同意、拒絕、收回）：申請卡、☰ 觀戰管理、名牌旁人數
  const spectateActive = !!join && playing && !room.closed;
  const spx = useSpectateManage(join?.roomId ?? "", join?.playerId ?? "", room.spectateTick, spectateActive, "thirteen");
  const [showSpectate, setShowSpectate] = useState(false);
  const spectateMenu = spectateActive ? { count: spx.info?.approved.length ?? 0, onOpen: () => setShowSpectate(true) } : undefined;
  // 自己的人數以管理清單為準（和 ☰ 觀戰管理同一個數字）
  const viewers = join && spx.info ? { ...room.spectatorCounts, [join.playerId]: spx.info.approved.length } : room.spectatorCounts;
  // 理牌中把排列送給同意看自己的觀戰者（沒人在看就不送；見 useDraftSync）
  const arrangingNow = playing && view.phase === "arranging" && !!view.me && !view.me.arrangement && view.arrangeDeadline !== null;
  // 同步器跟著理牌畫面（同 ThArrange 的 key）：送出失敗、理牌畫面重建就換新的（審伯 R1）
  const draft = useDraftSync(join, arrangingNow ? `${view.handNo}-${arrangeKey}` : null, arrangingNow ? view.handNo : null, spectateMenu?.count ?? 0);
  const { stop: stopDraft } = draft;
  const onSubmitArr = useCallback((a: Arrangement) => { stopDraft(); void onSubmit(a); }, [stopDraft, onSubmit]);

  // 中途解散（決策 157、158）：☰「解散房間」、確認框、投票視窗；等人、關房、整場最後一局亮牌沒有
  const leave = useThLeave(join && view && view.status !== "waiting" && !room.closed ? view : null, join?.playerId ?? "", room);

  // 互動元件要的四家：有牌局狀態就用狀態的，順便把 playerId 存在這個分頁；最後一局比牌中重新整理只有紀錄（沒有 playerId），用存的，沒存到就只收不送
  const tablePlayers = view && view.status !== "waiting" ? view.players : null;
  useEffect(() => { if (roomId && tablePlayers) saveSeatIds(tabStore(), roomId, tablePlayers); }, [roomId, tablePlayers]);
  const recPlayers = finalHand ? closedRec?.players ?? null : null, myId = join?.playerId ?? "", mySeat = join?.seat ?? 0;
  const recSeats = useMemo(() => {
    if (tablePlayers || !recPlayers || !roomId) return null;
    const ids = loadSeatIds(tabStore(), { roomId, seat: mySeat, playerId: myId });
    return { canToss: !!ids, players: [0, 1, 2, 3].map((seat) => ({ id: ids?.[seat] ?? (seat === mySeat ? myId : `s${seat}`), seat, submitted: true, name: recPlayers.find((p) => p.seat === seat)?.playerName ?? "" })) };
  }, [tablePlayers, recPlayers, roomId, mySeat, myId]);
  const social4 = view && view.status !== "waiting" ? { players: view.players, canToss: true, hand: view.handNo, revealed: view.phase === "revealed" }
    : recSeats ? { ...recSeats, hand: 0, revealed: true } : null;

  const goHome = () => router.push("/");
  /** 回十三支大廳：清掉網址的房號、離開這間房（useThirteenRoom 的關閉訊息跟著房間 id，離開後就不再顯示結束畫面） */
  const backToLobby = () => {
    entry.backToLobby();
    setShow(null);
    setConfirmedKey(null);
  };
  const leaveRoom = async () => {
    const r = await room.leave();
    if (r.ok) backToLobby();
    return r;
  };
  // 進房：登入好照網址房號入座、已經不在這間房（403）重新 join、被房主請出（th_player_left kicked: true，是我）回十三支大廳
  useRoomEntryEffects(entry, room, backToLobby);

  if (!loggedIn) {
    return (
      <div className="mjl mjl-lobby flex-1 bg-[#0f2a1a]">
        {auth.guestMode ? (
          <GuestGate checking={auth.status === "checking"} roomCode={null} onSubmit={auth.signInGuest} onBack={goHome} />
        ) : (
          <LoginGate status={auth.status === "in" ? "checking" : auth.status} roomCode={null} errorText={auth.errorText} handoff={auth.handoff}
            onCancelPairing={auth.cancelPairing} onContinueHere={auth.continueHere} onLogin={() => auth.signIn(null)} onBack={goHome} />
        )}
      </div>
    );
  }

  /** 觀戰申請卡、觀戰管理：和 social 一樣用固定的 key，換畫面不重裝（倒數、剛按過的不會重來） */
  const spectate = (phase: ThSocialPhase) => (spectateActive && join ? (
    <ThSpectateHost key="th-spectate" phase={phase} info={spx.info} roomId={join.roomId} playerId={join.playerId} onChanged={() => void spx.reload()}
      manage={showSpectate} onCloseManage={() => setShowSpectate(false)} />
  ) : null);

  /** 聊天與互動（小宜〈十三支共用聊天互動 v1〉）：理牌、牌桌、本局結算三個階段都掛，位置由 ThSocial 照階段量。
   *  key 固定（阿妍〈十三支丟道具沒反應〉2026-11-27）：理牌、牌桌、亮牌、結算各畫面都回傳「<>畫面 + 這一個</>」，React 靠 key 認出是同一個，
   *  換畫面不重裝——原本重裝會清掉正在播的特效、收起打開的選單、丟掉亮牌中排隊的特效。
   *  整場最後一局亮牌就關房（老闆 2026-12-04）：照樣掛著、規則一樣；聊天室留著，伺服器拒收後只能看（老闆 12-07 B 案）；view 可能停在理牌中，所以 revealed、第幾局照紀錄 */
  const social = (phase: ThSocialPhase, hold = false) => (join && social4 && auth.user ? (
    <ThSocial key="th-social" phase={phase} hold={hold} join={join} account={auth.user.id} guest={!!auth.user.isGuest} players={social4.players} canToss={social4.canToss}
      hand={show?.final ? show.rv.handNo : social4.hand} revealed={!!show?.final || social4.revealed} last={!!show?.final}
      sendUntil={show?.final && show.rv.settleAt != null ? show.rv.settleAt - room.clockSkew + LAST_CHAT_GRACE_MS : null} />
  ) : null);

  if (show && join && (screen === "reveal" || screen === "final")) {
    const rv = show.rv;
    const names = [0, 1, 2, 3].map((seat) => (view && view.status !== "waiting" ? view.players.find((p) => p.seat === seat)?.name : undefined)
      ?? closedRec?.players.find((p) => p.seat === seat)?.playerName ?? "");
    if (screen === "final") {
      return (
        <div className="th-bg">
          <div className="th-felt" />
          <ThFinalResult players={names.map((playerName, seat) => ({ seat, playerName, totalScore: rv.playerScores[seat] ?? 0 }))}
            mySeat={join.seat} hands={rv.handNo} stats={matchStats} onLobby={backToLobby} baseScore={rv.baseScore ?? null} />
        </div>
      );
    }
    // 重新整理時房間已經關了（沒有狀態）：用紀錄的名字湊一個牌桌
    const tableView: ThGameView = view && view.status !== "waiting" ? view : {
      status: "finished", code: join.code, sv: 0, phase: "revealed", handNo: rv.handNo, settings: { arrangeSec: 0, totalHands: rv.handNo },
      serverNow: 0, arrangeDeadline: null, players: names.map((name, seat) => ({ id: `s${seat}`, name, seat, submitted: true })),
      me: { seat: join.seat, hand: [], arrangement: null }, reveal: rv,
    };
    // 起點、結算面板都照伺服器時間（revealedAt、settleAt）＋時差換算；410 才拿到的末局一樣（審伯必修 2）
    // eslint-disable-next-line react-hooks/purity -- 同上：起點照畫面當下的時間換算
    const { startAt } = revealClock({ revealedAt: rv.revealedAt ?? null, settleAt: rv.settleAt ?? null }, room.clockSkew, Date.now(), show.startAt);
    const cv = confirmView(confirmSt, show.key, view && view.status !== "waiting" ? view.nextReady : undefined, join.playerId);
    // 亮牌中是牌桌（全壘打、場內全壘打播放中 hold），結算面板出現後是 result：由 ThReveal 往上報，互動元件掛在這一層（不在 ThReveal 裡面），換畫面不重裝
    const rs = revealSocial?.key === show.key ? revealSocial : { phase: "table" as const, hold: false };
    return (<>
      <ThReveal key="th-desk" view={tableView} rv={rv} startAt={startAt} settleAt={rv.settleAt != null ? rv.settleAt - room.clockSkew : null}
        confirmBy={!show.final && nextHandAt !== null ? nextHandAt - room.clockSkew : null}
        confirmed={!show.final && cv.confirmed} sending={!show.final && cv.sending} error={show.final ? null : cv.error}
        confirmLabel={show.final ? "看總結算" : "確認"}
        onSocial={(s) => setRevealSocial((p) => (p?.key === show.key && p.phase === s.phase && p.hold === s.hold ? p : { key: show.key, ...s }))}
        onConfirm={() => {
          if (show.final) { setConfirmedKey(show.key); markFinalSeen(tabStore(), join.roomId); return; }
          void sendConfirm(room.next, show.key, setConfirmSt);
        }} spectate={spectateMenu} menuItems={show.final ? undefined : leave.menuItems} viewers={viewers} />
      {social(rs.phase, rs.hold)}
      {show.final ? null : spectate(rs.phase)}
      {leave.node}
    </>);
  }

  // 整場結束（例如中途解散）：伺服器有紀錄就直接給總結算，沒有就一行字＋回大廳
  if (room.closed && closedRec && join) {
    // 舊的解散紀錄沒帶局數、底分：用關房前最後的牌局畫面（打到一半的那一局不算）
    const last = view && view.status !== "waiting" ? view : null;
    return (
      <div className="th-bg">
        <div className="th-felt" />
        <ThFinalResult players={closedRec.players} mySeat={join.seat} hands={closedRec.finalHand?.handNo ?? closedRec.handsPlayed ?? (last && (last.phase === "revealed" ? last.handNo : last.handNo - 1))}
          stats={matchStats} onLobby={backToLobby} baseScore={closedRec.finalHand?.baseScore ?? closedRec.baseScore ?? last?.settings.baseScore ?? null} />
      </div>
    );
  }

  if (room.closed) return <RoomGone title={room.closed.message} backLabel="回十三支大廳" onBack={backToLobby} attrs={{ "data-th-back-lobby": "" }} />;

  if (!join && invite) {
    return <><InviteNamePrompt game="thirteen" className="mjl" brand={<ThBrand />} top={<AuthBar user={auth.user!} onSignOut={auth.signOut} prefs={thPrefs} />} code={invite}
      initialName={initialName(storedName(), lineName)} busy={busy} error={error} onJoin={(name) => void doJoin(invite, name, true)} onBack={backToLobby} />{blockedDialog}</>;
  }
  if (!join || !view) {
    if (join || (busy && hashRoom())) return <EnteringRoom data-th-loading="" />;
    return <><ThLobby user={auth.user!} onSignOut={auth.signOut} busy={busy} error={error} resume={resume} nameInit={initialName(storedName(), lineName)}
      onCreate={doCreate} onJoin={(code, name) => void doJoin(code, name, true)} onResume={(code) => void doJoin(code, autoName())} onHome={goHome}
      onRecords={() => router.push("/records?game=thirteen")} />{blockedDialog}{kickedDialog}</>;
  }

  if (view.status === "waiting") {
    const start = async () => {
      const r = await room.start();
      const block = r.ok ? null : blockedFrom(r.body, join.code);
      if (block) { setBlocked(block); return { ok: true }; } // 已經跳視窗說明，等人畫面不再另外寫錯誤
      return r;
    };
    // 開局確認：四家都同意、發牌前伺服器再查一次暫停（403 player_suspended）→ 跟開始被擋一樣跳「不能開局」視窗
    const agree = async (confirmId: string) => {
      const r = await room.confirmStart(confirmId);
      const block = r.ok ? null : blockedFrom((r as { body?: unknown }).body, join.code);
      if (block) { setBlocked(block); return { ok: true }; }
      return r;
    };
    return <><ThWaiting view={view} myPlayerId={join.playerId} clockSkew={room.clockSkew} onStart={start} onLeave={leaveRoom}
      onAgree={agree} onCancel={room.cancelStart} onTimeUp={() => void room.tick()} onKick={room.kickPlayer} kickEvent={room.kickEvent}
      watch={<ViewersZone viewers={room.spectatorViewers} />} />{blockedDialog}
      {/* 等人中也收觀戰申請（決策 287 F4）；開打後換回牌桌上的小卡 */}
      <WaitingSpectateCard game="thirteen" roomId={join.roomId} playerId={join.playerId} tick={room.spectateTick} /></>;
  }

  const me = view.me;
  if (view.phase === "arranging" && me && !me.arrangement && view.arrangeDeadline !== null) {
    return (
      <>
        <ThArrange key={`${view.handNo}-${arrangeKey}`} cards={me.hand} deadline={view.arrangeDeadline - room.clockSkew - SUBMIT_EARLY_MS} onSubmit={onSubmitArr}
          rule={handRuleOf(view.scoreRule ?? "v1", view.luckyCard?.rank ?? null)} ghost={ghostRoom} lucky={view.luckyCard ?? null} spectate={spectateMenu} menuItems={leave.menuItems} onRowsChange={draft.onRowsChange} />
        {notice && <GameToast tone="error" role="alert">{notice}</GameToast>}
        {social("arrange")}
        {spectate("arrange")}
        {leave.node}
      </>
    );
  }
  // 和亮牌同一個元件、同一個 key：開始比牌時牌桌不拆掉重建
  return <><ThReveal key="th-desk" view={view} rv={null} now={now} clockSkew={room.clockSkew} spectate={spectateMenu} menuItems={leave.menuItems} viewers={viewers} />{social("table")}{spectate("table")}{leave.node}</>;
}
