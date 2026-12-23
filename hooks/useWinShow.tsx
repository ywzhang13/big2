"use client";
// 胡牌演出（大牌段 → 自摸／胡浮層或隕石 → 結算）的排程，打牌頁（app/mahjong/page.tsx）和觀戰頁（app/mahjong/watch/page.tsx）共用同一份：
// 老馬 2026-10-30 從打牌頁原封搬出來（邏輯、時間、跳過都沒改），觀戰者才會看到和玩家本人一樣的播法和順序。
//   useWinShow：這一手要不要播、播到哪一段、結算要不要先等（holdResult）；WinShowLayer：把浮層、隕石、大牌段畫出來
import { useEffect, useState } from "react";
import type { MjWinner, MjHandReveal } from "@/hooks/useMahjong";
import type { RoundInfo, Settlement } from "@/lib/mahjong/gameState";
import type { Tile } from "@/lib/mahjong/tiles";
import BigWin8Fx, { preloadBigWin8 } from "@/components/mahjong/BigWin8Fx";
import MeteorFx, { preloadMeteorFx } from "@/components/mahjong/MeteorFx";
import ZimoFx, { preloadZimoFx, CANVAS_ART_WAIT, zimoFxArtOk } from "@/components/mahjong/ZimoFx";
import WinCelebration from "@/components/mahjong/WinCelebration";
import { winFanTotal } from "@/components/mahjong/MjResultMobile";
import { bigWinKey, bigWinPlayed, markBigWinPlayed, pickBigWin, type BigWinPick } from "@/lib/mahjong/bigWin";
import { zimoVoiceGate } from "@/lib/mahjong/zimoVoiceGate";
import { installWinShowTapGuard, WIN_SHOW_TAP_MAX_MS, WIN_SHOW_TAP_TAIL_MS } from "@/lib/mahjong/winShowTapGuard";
import { artOkWithin, CELE_MS, isCanvasFx, isZimoFxNew, planWinShow, zfxPlanToCele, type WinShowStage } from "@/lib/mahjong/winShow";

const FLOWER_WIN_NAMES = ["八仙過海", "七搶一"];

type Winner = MjWinner & { allHands?: MjHandReveal[] };
/** 這一次胡牌第一次看到時的內容；tileId：胡的那張，一開始沒帶就等有帶的時候補 */
type HeldWin = { hand: string; winner: Winner; tileId: number | undefined; zimo: boolean; pick: BigWinPick | null; plan: WinShowStage[] };

/** status／winner／roundInfo：牌局狀態；roomId：房間 id（播過的記號用）；roomOk：房間還開著（或整場打完的最後一局），false＝不播；
 *  lastHand：整場最後一局，一般胡牌的浮層也播完才出結算 */
export function useWinShow({ winner, status, roundInfo, roomId, roomOk, lastHand }: {
  winner: Winner | undefined; status: string; roundInfo: RoundInfo | undefined; roomId: string; roomOk: boolean; lastHand: boolean;
}) {
  // Detect win type for celebration overlay
  const isZimoWin =
    winner != null &&
    winner.seat >= 0 &&
    winner.score.fans.some((f) => f.name.includes("自摸") || f.name === "天胡"); // 天胡沒有自摸台，但一定是自摸
  const isRonWin =
    winner != null &&
    winner.seat >= 0 &&
    !isZimoWin;
  // 八仙過海／七搶一：花牌立刻胡，沒有自摸或放槍
  const flowerWinName = winner?.score.fans.find((f) => FLOWER_WIN_NAMES.includes(f.name))?.name;

  // Celebration overlay (shown briefly on all players' screens)
  const [celebrationMode, setCelebrationMode] = useState<"zimo" | "ron" | null>(null);
  const liveHand = `${roundInfo?.currentRound}-${roundInfo?.currentGame}-${roundInfo?.dealerConsecutive}`;
  const showWinner = status === "finished" && winner && winner.seat >= 0 ? winner : null;
  // 這一次胡牌：第一次看到時就把局別、贏家、要播什麼固定下來，演出只認這一份。之後重抓狀態、局別晚到或更正（審伯 R1）都不重播、不重新計時。
  // 換成新的一次：離開結算（開了下一局；漏收開局事件時上一手的 winner 留著也一樣）、換人胡、或胡的牌不同（整局都漏收）。局別不拿來判斷，分不出是更正還是換局
  const [held, setHeld] = useState<HeldWin | null>(null);
  let win = showWinner ? held : null;
  if (showWinner && (!win || win.winner.seat !== showWinner.seat || (win.tileId != null && showWinner.winTile && win.tileId !== showWinner.winTile.id))) {
    const pick = pickBigWin(showWinner);
    win = { hand: liveHand, winner: showWinner, tileId: showWinner.winTile?.id, zimo: isZimoWin, pick, plan: planWinShow({ pick, zimo: isZimoWin, winFx: showWinner.winFx }) };
  } else if (win && win.tileId == null && showWinner?.winTile) win = { ...win, tileId: showWinner.winTile.id };
  if (win !== held) setHeld(win);
  /** 這一手的局別：結算中用固定下來的那份（配音 useTableVoice 也用這個，局別更正才不會當成換局、把扣著的「自摸」丟掉） */
  const handKey = win?.hand ?? liveHand;
  // 一般胡牌（沒有大牌、沒有專屬特效）播哪一種浮層；大牌（見 lib/mahjong/bigWin.ts）、帳號專屬的特效：整串由下面的 winShow 依序播，這裡不播。
  // effect 只看字串，不看 winner 物件：每次重抓狀態都是新物件，浮層播到一半重抓會把收浮層的計時器清掉、浮層模式一直留著，
  // 結算的按鈕就被 winShowTapGuard 擋到上限 15 秒（老闆 2026-12-04：結算按鈕全部沒反應）
  const plainCele = win?.plan.join() === "cele" ? (win.zimo ? "zimo" : "ron") : null;
  const plainKey = plainCele && win && `${win.hand}|${win.winner.seat}|${win.winner.winTile?.id}`;
  /** 浮層已經播完的那一手（只有最後一局的結算要看） */
  const [plainDone, setPlainDone] = useState<typeof plainKey>(null);
  useEffect(() => {
    if (!plainCele) return;
    setCelebrationMode(plainCele);
    const t = setTimeout(() => { setCelebrationMode(null); setPlainDone(plainKey); }, CELE_MS[plainCele]);
    // 換局、離開時還沒播完：計時器和浮層一起收，下一手胡牌那一刻才不會先閃出上一手的「自摸」
    // 「播完」也一起清：觀戰切換視角會重播同一手，結算要再等一次
    return () => { clearTimeout(t); setCelebrationMode(null); setPlainDone(null); };
  }, [plainKey, plainCele]);

  // 胡牌演出（大牌胡牌特效 2026-10-23、帳號專屬隕石自摸 2026-10-25、八台大牌新版＋大牌先播 2026-10-25，順序見 lib/mahjong/winShow.ts）：
  //   一般人大牌：大牌專屬段 → 自摸／胡浮層 → 結算；帳號專屬隕石（伺服器給 winner.winFx="meteor"）自摸：（大牌專屬段 →）隕石自摸 → 結算；
  //   天胡、八仙過海、七搶一：只播大牌專屬段。一般胡牌（沒有大牌、沒有專屬特效）照舊由上面的浮層播，不擋結算（整場最後一局例外）。
  //   大牌段排第一：播完不卸下，只留暗幕墊在後面那一段底下，整串結束才收（交接時牌桌不會先亮一下）。
  //   10 種大牌都用新版 BigWin8Fx（八台 7 種、16 台以上的天胡、字一色、大四喜；天胡播完直接結算，隕石帳號也一樣）。
  // 這一局結束、順位第一的贏家才看（四家各自看到同一份結果）。播過就記在這個分頁（重新整理、斷線重連不重播）。播的時候先不出結算浮層，播完（或跳過）才出
  type WinShow = { key: string; plan: WinShowStage[]; i: number; pick: BigWinPick | null; seat: number; zimo: boolean; tile: Tile | undefined; name: string; winFx?: string };
  const [winShow, setWinShow] = useState<WinShow | null>(null);

  // 整場打完（completed）時伺服器結算後馬上關房：最後一局照樣播，播完才出最終結算；解散等其他原因關房不播（審伯 2026-10-23）
  const winShowKey = win && win.plan.join() !== "cele" && roomOk ? bigWinKey(roomId, win.hand, win.winner) : null;
  useEffect(() => {
    if (!win || !winShowKey || bigWinPlayed(winShowKey)) return;
    const { winner: showWinner, plan: showPlan, pick: showPick, zimo: isZimoWin, hand: handKey } = win;
    const key = winShowKey;
    const show: WinShow = { key, plan: showPlan, i: 0, pick: showPick, seat: showWinner.seat, zimo: isZimoWin, tile: showWinner.winTile, name: showWinner.name, winFx: showWinner.winFx };
    // 這一手會演出「自摸」字（浮層、自摸特效、隕石）：配音的「自摸」先扣住，字出現那一刻才唸（老闆 2026-11-28，lib/mahjong/zimoVoiceGate.ts）。
    // 一定要在這裡同步做：頁面裡 useWinShow 排在 useTableVoice 前面，同一次更新會先跑到這裡
    if (isZimoWin && showPlan.some((st) => st === "cele" || st === "zfx" || st === "meteor")) zimoVoiceGate.arm(handKey);
    // 下一個畫面才掛上；「記下播過」和「掛上特效」放在同一刻，中間不會有一次重繪讓結算浮層先閃出來。
    // 素材還沒載好就先等它載好再播，最多等 1.5 秒，第一次播也不會閃空白：
    //   ・隕石（例如伺服器沒先告訴我們房間裡有這個帳號）
    //   ・大牌新版 10 種：只有這一手真的是那一種時才下載那一種的圖、牌型名字型、專屬音效（八台約 0.3～0.6MB、16 台約 0.7～1.3MB），一般牌局不下載
    let cancelled = false;
    const loads: Promise<unknown>[] = [];
    if (showPlan.includes("meteor")) loads.push(preloadMeteorFx());
    // 自摸特效庫的新特效（雷霆、風暴、冰封、黑洞、櫻花）：只有這一手真的要播那一種才下載那一種（約 0.8～1.3MB）
    if (showPlan.includes("zfx") && isZimoFxNew(showWinner.winFx)) loads.push(preloadZimoFx(showWinner.winFx));
    // 單一畫布的特效（櫻花紛飛、如來神掌）要等圖解碼好才開播（載好才開始算時間），不然會空播；載不到、或等超過 CANVAS_ART_WAIT：退回金色自摸浮層（小宜規格第 5、10 節；審伯 2026-11-05）
    const fxWin = showWinner.winFx;
    const artGate = showPlan.includes("zfx") && isCanvasFx(fxWin)
      ? artOkWithin(zimoFxArtOk(fxWin), CANVAS_ART_WAIT).then((ok) => { if (!ok) show.plan = zfxPlanToCele(show.plan); })
      : Promise.resolve();
    if (showPick) loads.push(preloadBigWin8(showPick.theme));
    const ready = loads.length ? Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve();
    // 不在這裡預熱（老闆 2026-10-25：來不及預熱就直接播，不能讓玩家多等）
    void Promise.all([ready, artGate]).then(() => setTimeout(() => {
      if (cancelled || bigWinPlayed(key)) return;
      markBigWinPlayed(key);
      setWinShow(show);
    }));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只看這一手的識別：同一手只啟動一次
  }, [winShowKey]);
  // 換局、離開房間：還沒播完的收掉
  const winShowLive = winShow && winShow.key === winShowKey ? winShow : null;
  // 局別或胡的牌更正過：更正後的識別也記成播過，重新整理才不會因為識別不同又播一次
  const fixedKey = winShowKey && bigWinKey(roomId, liveHand, showWinner);
  useEffect(() => { if (winShowKey && fixedKey && fixedKey !== winShowKey && bigWinPlayed(winShowKey)) markBigWinPlayed(fixedKey); }, [winShowKey, fixedKey, winShowLive]);
  const winStage = winShowLive ? winShowLive.plan[winShowLive.i] : null;
  // 這一手的演出還沒播（剛結束、下一個畫面才掛上）或正在播：先不出結算浮層。
  // 整場最後一局（老闆 2026-12-15）：一般胡牌也等浮層播完，不然結算和「總積分榜」分頁會先露在浮層底下
  const winShowHoldResult = (!!winShowKey && (!!winShowLive || !bigWinPlayed(winShowKey))) || (lastHand && !!plainKey && plainDone !== plainKey);
  const nextWinStage = () => setWinShow((w) => (w && w.i + 1 < w.plan.length ? { ...w, i: w.i + 1 } : null));
  /** 自摸特效開播時才發現圖沒好：這一段換成金色自摸浮層 */
  const zfxToCele = () => setWinShow((w) => (w ? { ...w, plan: zfxPlanToCele(w.plan) } : w));
  const endWinShow = () => { setCelebrationMode(null); setWinShow(null); };
  // 浮層那一段（排在大牌段後面，是最後一段）：照原本長度播完才出結算；底下墊著大牌段留下的暗幕，浮層淡入時牌桌不會先亮一下。
  // 播放中不能跳過（老闆 2026-12-02），點擊由下面的 installWinShowTapGuard 擋
  useEffect(() => {
    if (winStage !== "cele" || !winShowLive) return;
    const mode = winShowLive.zimo ? "zimo" : "ron";
    setCelebrationMode(mode);
    if (mode === "zimo") zimoVoiceGate.cue(handKey); // 金色自摸浮層一出來「自摸」字就在
    const t = setTimeout(endWinShow, CELE_MS[mode]); // 最後一段：浮層和整串同一刻收
    return () => { clearTimeout(t); setCelebrationMode(null); }; // 換局、關房時還沒播完：計時器和浮層一起收，不會只清掉其中一個
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 每一段只排一次
  }, [winStage, winShowLive?.key]);
  // 演出結束、跳過、換局、離開：配音還扣著的照樣唸出來（例如字出現前就跳過）
  useEffect(() => {
    if (!winShowLive) return;
    const h = handKey;
    return () => zimoVoiceGate.release(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只看這一段演出掛上／收掉
  }, [winShowLive?.key]);
  // 演出播放中（特效、大牌段、隕石、金色浮層；一般胡牌的浮層也算）：點擊、Enter、Space 都不跳過，也點不到底下的結算和按鈕；
  // 結束後再擋 WIN_SHOW_TAP_TAIL_MS，連點的最後一下不會按到剛出來的結算（老闆 2026-12-02，lib/mahjong/winShowTapGuard.ts）
  const winShowPlaying = !!winShowLive || !!celebrationMode;
  useEffect(() => {
    if (!winShowPlaying) return;
    const off = installWinShowTapGuard(window);
    const cap = setTimeout(off, WIN_SHOW_TAP_MAX_MS);
    return () => { clearTimeout(cap); setTimeout(off, WIN_SHOW_TAP_TAIL_MS); };
  }, [winShowPlaying]);

  return { handKey, isZimoWin, isRonWin, flowerWinName, celebrationMode, showWinner, winShowKey, winShowLive, winStage, winShowHoldResult, endWinShow, nextWinStage, zfxToCele };
}

export type WinShowState = ReturnType<typeof useWinShow>;

/** 浮層（一般胡牌，或大牌後面那一段）、隕石、大牌段；mySeat：隕石鏡頭朝誰（觀戰者傳目前視角的座位）；
 *  settlement：這一局的結算，浮層的「共 N 台」要含骰規加台，和結算明細同一個數 */
export function WinShowLayer({ ws, winner, settlement, mySeat, mobile }: { ws: WinShowState; winner: Winner | undefined; settlement?: Settlement; mySeat: number; mobile: boolean }) {
  const { celebrationMode, flowerWinName, winShowLive, winStage, endWinShow, nextWinStage, zfxToCele } = ws;
  return (
    <>
      {/* Celebration overlay — shown briefly on all 4 screens before settlement */}
      {celebrationMode && winner && winner.seat >= 0 && (
        <WinCelebration mode={celebrationMode} flowerWinName={flowerWinName} name={winner.name} totalFan={winFanTotal(winner.score.totalFan, settlement)} />
      )}

      {/* 帳號專屬「隕石自摸」：取代自摸浮層；接在大牌專屬段後面（或單獨播），播完出結算，點畫面任一處跳過 */}
      {winShowLive && winStage === "meteor" && (
        <MeteorFx key={`mt|${winShowLive.key}`} seat={winShowLive.seat} mySeat={mySeat} mobile={mobile} tile={winShowLive.tile} name={winShowLive.name}
          onTitle={() => zimoVoiceGate.cue(ws.handKey)} onDone={(skipped) => (skipped ? endWinShow() : nextWinStage())} />
      )}
      {/* 自摸特效庫的新特效（雷霆、風暴、冰封、黑洞、櫻花）：播完接自摸浮層；播完不卸下（只留暗幕墊在浮層底下），整串結束才收。點畫面任一處跳過整串 */}
      {winShowLive && isZimoFxNew(winShowLive.winFx) && winShowLive.plan.indexOf("zfx") >= 0 && winShowLive.plan.indexOf("zfx") <= winShowLive.i && (
        <ZimoFx key={`zf|${winShowLive.key}`} fx={winShowLive.winFx} seat={winShowLive.seat} mySeat={mySeat} mobile={mobile} tile={winShowLive.tile} name={winShowLive.name}
          onTitle={() => zimoVoiceGate.cue(ws.handKey)} onArtFail={zfxToCele} onDone={(skipped) => (skipped ? endWinShow() : winStage === "zfx" ? nextWinStage() : undefined)} />
      )}
      {/* 大牌胡牌特效：蓋在牌桌上（pointer-events: none），排第一段；播完不卸下（只留暗幕），等後面的浮層／隕石播完一起收。點畫面任一處跳過整串。
          和隕石同時掛著，key 要和隕石分開（同一層兄弟用同一個 key，React 會多掛一個收不掉的隕石） */}
      {winShowLive && winShowLive.pick && (
        <BigWin8Fx key={`big|${winShowLive.key}`} theme={winShowLive.pick.theme} title={winShowLive.pick.title} fan={winShowLive.pick.fan} seat={winShowLive.seat}
          mobile={mobile} winTile={winShowLive.tile} hand={winner?.allHands?.find((h) => h.seat === winShowLive.seat)?.hand} name={winShowLive.name}
          onDone={(skipped) => (skipped ? endWinShow() : nextWinStage())} />
      )}
    </>
  );
}
