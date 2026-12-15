"use client";
// 十三支（首頁第三張卡進來）：登入 → 大廳（開房／輸入房號）→ 等人（滿 4 人房主開局）→ 理牌 → 送出後等其他人
//   → 亮牌（開始比牌、三墩輪流翻、牌型特效、打槍、全壘打）→ 本局結算 → 下一局 …… → 整場總結算 → 回十三支大廳
// 房號放在網址 #room=1234：重新整理、斷線回來都用同一個房號再呼叫 join，伺服器認回原座位（同一局、同一手牌）
// 登入沿用麻將（LINE／測試用遊客）；資料同步見 components/thirteen/useThirteenRoom.ts
import GameToast from "@/components/gameLobby/GameToast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildDeck, handRuleOf, type Arrangement, type ThirteenMode } from "@/lib/thirteen";
import { useMjAuth } from "@/hooks/useMjAuth";
import { bindPrefsAccount } from "@/lib/mahjong/prefs";
import { migrateOldSfxSwitch } from "@/components/thirteen/sfx";
import { mjStorage } from "@/lib/mahjong/clientAuth";
import { AuthBar, GuestGate, LoginGate, PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import ThArrange from "@/components/thirteen/ThArrange";
import { useDraftSync } from "@/components/thirteen/useDraftSync";
import ThLobby, { ThBrand } from "@/components/thirteen/ThLobby";
import { InviteNamePrompt, KickedNotice } from "@/components/gameLobby/GameLobby";
import EnteringRoom from "@/components/gameLobby/EnteringRoom";
import { initialName, inviteNeedsName, loadGameName, saveGameName } from "@/components/gameLobby/name";
import ThReveal from "@/components/thirteen/ThReveal";
import { ThFinalResult, type MatchStat } from "@/components/thirteen/ThResult";
import type { ThReveal as Reveal } from "@/components/thirteen/revealTimeline";
import ThWaiting from "@/components/thirteen/ThWaiting";
import { useThLeave } from "@/components/thirteen/ThLeave";
import ThSpectateHost from "@/components/thirteen/ThSpectateHost";
import { useSpectateManage } from "@/components/mahjong/spectate/SpectateHost";
import ThSocial, { LAST_CHAT_GRACE_MS, type ThSocialPhase } from "@/components/thirteen/ThSocial";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import { clearLastJoin, confirmView, finalSeen, loadLastJoin, loadSeatIds, markFinalSeen, revealClock, revealScreen, saveLastJoin, saveSeatIds, sendConfirm, syncShow, type ConfirmState, type RevealShow } from "@/components/thirteen/roomScreen";
import { toServerArrangeSec } from "@/components/thirteen/arrangeTime";
import { apiJson, useThirteenRoom, type ThGameView, type ThJoin } from "@/components/thirteen/useThirteenRoom";
import { cardSrc, deckSrcs, ghostSrcs } from "@/components/thirteen/cardArt";
import { preloadGhostFx } from "@/components/thirteen/ThRevealFx";
import { warmImages } from "@/lib/perf/tableFirst";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { thirteenIsLastHand, useBgm } from "@/lib/bgm";
import { useAutoUpdate } from "@/lib/autoUpdate";
import "@/components/thirteen/thRoom.css";
import BlockedDialog from "@/components/roomCard/BlockedDialog";
import { blockedFrom, type Blocked } from "@/components/roomCard/client";
import { RoomGone } from "@/components/RoomClosed";
import { refreshMyCards } from "@/components/roomCard/useMyCards";
import { preload } from "react-dom";
import { LOBBY_BG, TITLE } from "@/components/lobby/lobbyArt";

/** 本機送出要比伺服器截止早一點：倒數到 0 的自動送出才不會晚到被拒（伺服器到點也會自己代排） */
const SUBMIT_EARLY_MS = 1000;

function playerId(): string {
  const store = mjStorage();
  let id = store.getItem("th_pid");
  if (!id) { id = Math.random().toString(36).slice(2, 10); store.setItem("th_pid", id); }
  return id;
}
const hashRoom = () => /(?:^|[#&])room=(\d{4})/.exec(window.location.hash)?.[1] ?? null;
/** LINE 登入回來帶的 ?room=1234（老柯 b1a68fa）：讀到就換回 #room=（比照麻將 getRoomFromQuery） */
function adoptQueryRoom(): void {
  const room = new URLSearchParams(window.location.search).get("room");
  if (room && /^\d{4}$/.test(room)) window.history.replaceState(window.history.state, "", `${window.location.pathname}#room=${room}`);
}
/** 分頁存的「上次入座的房間」（重新整理恢復用，見 components/thirteen/roomScreen.ts） */
const tabStore = () => window.sessionStorage;
/** 這台存的暱稱（三款共用 game_name；遊客分頁存 sessionStorage，同麻將）。第一次讀會把麻將手動改過的 mj_name、大老二的 big2_name 搬過來 */
const storedName = () => loadGameName(mjStorage(), { mj: mjStorage(), big2: window.localStorage });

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
  const [join, setJoin] = useState<ThJoin | null>(null);
  // iPhone：在房間裡用 ambient 模式，跟背景音樂混音（不暫停音樂）；靜音開關打開時沒聲音；錄完語音回喇叭（大廳不改；lib/gameAudioSession.ts）
  useGameAudioSession(!!join);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 開房、加入、開局被伺服器擋下（房卡 v1.2 2-4 帳號已暫停、2-5 不能開局）
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const blockedDialog = <BlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />;
  const [resume, setResume] = useState<{ code: string; status: string } | null>(null);
  const [invite, setInvite] = useState<string | null>(null); // 點邀請連結進來、這台還沒存過名字：先問名字（小宜 v1.1 §6）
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

  const guest = !!auth.user?.isGuest;
  const lineName = auth.user?.displayName ?? null;
  /** 不經過暱稱欄的入座（回到房間、已經有名字的邀請連結）：這台存的名字 → LINE 名稱前 8 個字 */
  const autoName = useCallback(() => initialName(storedName(), lineName).name || "玩家", [lineName]);

  /** save：名字是玩家在暱稱欄按「建立房間」「加入」送出的，成功才存成 game_name */
  const doJoin = useCallback(async (code: string, name: string, save = false) => {
    setBusy(true); setError("");
    try {
      const r = await apiJson<{ roomId: string; seat: number; playerId: string; channel: string }>("/api/thirteen/join",
        { method: "POST", body: JSON.stringify({ code, playerId: playerId(), name }) });
      if (r.status !== 200) {
        // 已經開局、自己不在這桌（含開局前被房主請出的人）：改去申請觀戰（同麻將）；觀戰只限 LINE 帳號。頁內換頁，背景音樂不從頭
        if (r.body.error === "started") {
          if (hashRoom() === code) history.replaceState(null, "", window.location.pathname);
          if (guest) setError("需要 LINE 登入才能觀戰");
          else router.push(`/thirteen/watch?code=${code}`);
          return;
        }
        const block = blockedFrom(r.body);
        if (block) { setBlocked(block); refreshMyCards(); }
        else setError(r.body.message ?? (r.status === 404 ? "找不到這個房號" : "加入失敗"));
        if (hashRoom() === code) history.replaceState(null, "", window.location.pathname);
        return;
      }
      const j = { roomId: r.body.roomId, code, playerId: r.body.playerId, seat: r.body.seat, channel: r.body.channel };
      if (save) saveGameName(mjStorage(), name);
      setInvite(null);
      saveLastJoin(tabStore(), j);
      setJoin(j);
      if (hashRoom() !== code) window.location.hash = `room=${code}`;
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }, [guest, router]);

  async function doCreate(arrangeSec: number, totalHands: number, baseScore: number, name: string, mode: ThirteenMode) {
    setBusy(true); setError("");
    try {
      const c = await apiJson<{ roomId: string; code: string }>("/api/thirteen/create", { method: "POST", body: JSON.stringify({ hostId: playerId(), arrangeSec: toServerArrangeSec(arrangeSec), totalHands, baseScore, ...(mode === "ghost" ? { mode } : {}) }) }); // 彩金房不帶 mode（和改之前送的一樣）
      if (c.status !== 200) {
        const block = blockedFrom(c.body);
        if (block) { setBlocked(block); refreshMyCards(); } else setError(c.body.message ?? "開房失敗");
        return;
      }
      await doJoin(c.body.code, name, true);
    } catch {
      setError("網路不穩，請再試一次");
    } finally { setBusy(false); }
  }

  // 登入好：網址有房號就直接入座（重新整理、邀請連結）；沒有就查有沒有還沒打完的房
  useEffect(() => {
    if (!loggedIn || join) return;
    adoptQueryRoom();
    const code = hashRoom();
    // 重新整理：網址的房號就是上次入座的那間 → 直接用存的房間 id 讀狀態（末局亮牌、總結算中房間已經關了也讀得到 410 紀錄；
    // 房號被別場重用也不會用 join 誤入新場）。審伯必修 1
    const saved = code ? loadLastJoin(tabStore(), code) : null;
    if (saved) { setJoin(saved); return; }
    if (code) {
      if (inviteNeedsName(storedName())) setInvite(code); // 第一次用邀請連結：問名字
      else void doJoin(code, autoName());                 // 存過名字：直接入座
      return;
    }
    apiJson<{ room: { code: string; status: string } | null }>("/api/thirteen/my-room")
      .then((r) => setResume(r.status === 200 && r.body.room ? { code: r.body.room.code, status: r.body.room.status } : null))
      .catch(() => {});
  }, [loggedIn, join, doJoin, autoName]);

  // 倒數用的時鐘；理牌截止時間（伺服器時間）過了就請伺服器推進一次（代排、亮牌由伺服器決定）
  const view = room.view;
  const { forbidden } = room;
  useEffect(() => {
    if (!forbidden) return;
    clearLastJoin(tabStore());
    setJoin(null); // join 清空後上面的 effect 會照網址房號重新 join
  }, [forbidden]);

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
    history.replaceState(null, "", window.location.pathname);
    clearLastJoin(tabStore());
    setInvite(null);
    setJoin(null);
    setShow(null);
    setConfirmedKey(null);
  };
  const leaveRoom = async () => {
    const r = await room.leave();
    if (r.ok) backToLobby();
    return r;
  };
  // 被房主請出房間（th_player_left kicked: true，是我）：回十三支大廳，蓋「你已被請出房間」（按「知道了」才關；老闆 2026-12-02）
  const [kickedFrom, setKickedFrom] = useState("");
  const kickedSelf = room.kickEvent?.self ? room.kickEvent : null;
  const joinCode = join?.code ?? "";
  useEffect(() => {
    if (!kickedSelf || !joinCode) return;
    setKickedFrom(joinCode);
    backToLobby();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只看這一次被踢（backToLobby 每次重繪都是新的）
  }, [kickedSelf]);
  const kickedDialog = kickedFrom ? <KickedNotice code={kickedFrom} onClose={() => setKickedFrom("")} /> : null;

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
    return <><InviteNamePrompt game="thirteen" className="mjl" brand={<ThBrand />} top={<AuthBar user={auth.user!} onSignOut={auth.signOut} />} code={invite}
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
      onAgree={agree} onCancel={room.cancelStart} onTimeUp={() => void room.tick()} onKick={room.kickPlayer} kickEvent={room.kickEvent} />{blockedDialog}</>;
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
