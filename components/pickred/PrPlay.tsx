"use client";
// 撿紅點單機試玩（老闆 2026-12-08）：不開房、不接 API，頁面裡直接跑老柯的規則引擎；一支手機從洗牌打到整場結算。
//   視角（左上角選單）：我是莊家＝一直看莊家那一家；我不是莊家＝留在同一家，輪到他當莊才換到下一家；輪流＝誰要動手就切到誰（一支手機輪流操作四家）。
//   莊家／閒家視角時，其他三家由電腦出牌。畫面一律只拿這個視角的 viewFor 和送給他的事件（防外洩照正式連線的做法）。
//   ?fast=1 動畫和電腦出牌都 4 倍速（自動測試用）；?auto=1 自己這家也交給電腦（自動測試用）。
import { useEffect, useRef, useState } from "react";
import {
  createMatch, recordHand, settleHand, viewFor,
  type Card, type HandResult, type HandState, type MatchState, type RedealReason, type Seat,
} from "@/lib/pickred";
import { applyFelt, loadFelt } from "@/components/thirteen/feltTheme";
import PrTable from "./PrTable";
import { dispFromView, emptyDisp, liftCard } from "./disp";
import { PrFinalResult, PrRoundResult } from "./PrResult";
import { PortraitHint } from "@/components/mahjong/MjLobbyAuth";
import { GEO, TIMING } from "./layout";
import { actor, apply, beginHand, botAct, eventsFor, redealWaiting, SEAT_NAMES, type Act, type Rig } from "./previewGame";
import { cue, landingCues, play, preloadSfx } from "./sfx";
import { FX_EARLY, FX_LATE, finaleCast, preloadFx, type FxKind } from "./PrFx";
import { ABORT, DEMO_NAME, DeskOverlays, mk, preloadFaces, UI0, usePrDesk } from "./desk";
import "./pickred.css";

export type ViewMode = "dealer" | "other" | "hot";
declare global { interface Window {
  __prDebug?: () => { cut: string | null; turn: number; phase: string | null; viewer: Seat; dealer: Seat | null; results: number; hand: string[] };
  /** 自動測試用：把這局直接結算成指定原始得分（通殺 [280,0,0,0]、拚零分 [0,…]），走一般結算流程（審伯 R1 驗收） */
  __prSettle?: (raw: number[]) => void;
} }

export default function PrPlay({ initial }: { initial: { mode: ViewMode; fast: boolean; auto: boolean } }) {
  const handRef = useRef<HandState | null>(null);
  const desk = usePrDesk({ fast: initial.fast, dealer: () => handRef.current!.dealer });
  const {
    stage, ms, frame, ui, setUi, uiRef, pops, setPops, ts, setTs, finaleStop, pileFx, setPileFx,
    dispRef, viewerRef, tokRef, tsShownRef, red5Ref, holdRef, keyRef, startFx, nextTok, finale, sleep, put, runEvents,
  } = desk;

  const [mode, setModeState] = useState<ViewMode>(initial.mode);
  const [matchView, setMatchView] = useState<MatchState | null>(null);

  const matchRef = useRef<MatchState | null>(null);
  const modeRef = useRef<ViewMode>(initial.mode);
  const busyRef = useRef(false);
  const cutIndexRef = useRef<number | null>(null);
  const resultsRef = useRef<HandResult[]>([]);
  const botTimer = useRef<ReturnType<typeof setTimeout> | null>(null);


  const human = (seat: Seat) => !initial.auto && (modeRef.current === "hot" || seat === viewerRef.current);
  const pickViewer = (h: HandState): Seat => {
    const m = modeRef.current;
    if (m === "dealer") return h.dealer;
    if (m === "other") return viewerRef.current !== h.dealer ? viewerRef.current : (((h.dealer + 1) % 4) as Seat); // 不是莊家就留在原本那家，輪到他當莊才換到下一家
    return actor(h) ?? viewerRef.current;
  };
  /** 照這個視角的 view 重新對齊畫面（不播動畫） */
  const sync = () => {
    const h = handRef.current;
    if (!h) return;
    put(dispFromView(viewFor(h, viewerRef.current), dispRef.current, human(viewerRef.current)));
  };

  // ── 一局開始：洗牌 0.9 秒 → 等莊家切牌 ──
  const startHand = async (tok: number, rig: Rig = "none") => {
    const m = matchRef.current!;
    const viewer0 = pickViewer({ dealer: m.dealer, phase: "cut" } as HandState);
    const { hand, cutIndex } = beginHand(m, rig, viewer0);
    handRef.current = hand;
    cutIndexRef.current = cutIndex;
    tsShownRef.current = false;
    red5Ref.current.clear();
    setTs(null);
    setPops({});
    viewerRef.current = pickViewer(hand);
    setUi({ ...UI0 });
    put(emptyDisp(viewerRef.current, hand.dealer));
    sync();
    setPileFx({ kind: "shuffle", key: keyRef.current++ });
    play("shuffle", 0.7);
    await sleep(ms(900), tok);
    await advance(tok);
  };

  const newMatch = async () => {
    const tok = nextTok();
    if (botTimer.current) clearTimeout(botTimer.current);
    busyRef.current = false;
    holdRef.current = null;
    resultsRef.current = [];
    const firstDealer = 3 as Seat; // 試玩固定：首局莊家是左上那家（阿國師），視角另外選
    matchRef.current = createMatch({ rounds: 1, baseScore: 1, double130: false }, firstDealer);
    setMatchView(matchRef.current);
    await preloadFaces();
    if (tok !== tokRef.current) return;
    try { await startHand(tok); } catch (e) { if (e !== ABORT) throw e; }
  };

  // ── 現在該誰動手：真人就等點，電腦就排時間出牌 ──
  const advance = async (tok: number) => {
    const h = handRef.current!;
    if (tok !== tokRef.current) return;
    if (h.phase === "settled") {
      await sleep(ms(500), tok);
      const r = h.result!;
      // 通殺／拚零分（雙零分同拚零分）：先播 5 秒演出，播完（或字樣落地後點掉）才出結算面板
      if (r.kind !== "normal") await finale(r.kind === "tongsha" ? "tongsha" : "zero", finaleCast(r, SEAT_NAMES), tok);
      resultsRef.current = [...resultsRef.current, r];
      setUi({ note: null, result: r }); // 結算不播鑼聲和落袋聲（決策 54）
      return;
    }
    if (h.phase === "anomaly") { setUi({ note: "這局異常，不結算" }); return; }
    viewerRef.current = pickViewer(h); // 輪流：切到要動手的那家；莊家／閒家：跟著這局的莊家
    sync();
    const viewer = viewerRef.current;
    if (h.phase === "cut") {
      if (human(h.dealer)) { setUi({ cutPick: true, note: null }); return; }
      if (viewer !== h.dealer) setUi({ note: "莊家切牌中" });
      return schedule(tok, h.dealer, ms(1200));
    }
    if (h.phase === "redeal") {
      const waiting = redealWaiting(h);
      const bot = waiting.find((p) => !human(p));
      const v = viewFor(h, viewer);
      if (v.redeal?.mine && !v.redeal.answered && human(viewer)) {
        setUi({ redeal: { reasons: v.redeal.mine, four: fourOf(h, viewer, v.redeal.mine), who: viewer }, note: null });
      } else setUi({ note: "等待玩家操作", redeal: null });
      if (bot !== undefined) schedule(tok, bot, ms(900));
      return;
    }
    if ((h.phase === "play" || h.phase === "choose") && !human(h.current)) schedule(tok, h.current, ms(h.phase === "choose" ? TIMING.botChoose : TIMING.bot));
  };
  /** 莊家四同：那四張牌（手牌＋切到的牌＋海底），從這個視角拿得到的資料裡找 */
  const fourOf = (h: HandState, seat: Seat, reasons: RedealReason[]): Card[] => {
    if (!reasons.includes("dealerFour")) return [];
    const v = viewFor(h, seat);
    const all = [...v.hand, ...(v.cutCard ? [v.cutCard] : []), ...v.sea];
    for (let r = 2; r <= 14; r++) { const xs = all.filter((c) => c.rank === r); if (xs.length >= 4) return xs.slice(0, 4); }
    return [];
  };
  const schedule = (tok: number, seat: Seat, delay: number) => {
    if (botTimer.current) clearTimeout(botTimer.current);
    botTimer.current = setTimeout(() => {
      if (tok !== tokRef.current) return;
      const h = handRef.current!;
      const a = botAct(h, seat);
      if (a) void act(seat, a);
    }, delay);
  };

  // ── 送出一個動作，照事件順序播動畫 ──
  const act = async (seat: Seat, a: Act) => {
    if (busyRef.current) return;
    const tok = tokRef.current;
    const h = handRef.current!;
    if (a.kind === "cut" && cutIndexRef.current !== null) a = { kind: "cut", index: cutIndexRef.current };
    const r = apply(h, seat, a);
    if (!r.ok) { console.warn("[pickred] 動作被擋", a, r.error); sync(); return; }
    busyRef.current = true;
    handRef.current = r.state;
    if (a.kind === "cut") cutIndexRef.current = null;
    try {
      await runEvents(eventsFor(r.events, viewerRef.current), tok);
      busyRef.current = false;
      if (r.state.phase === "cut") { // 重洗：回到切牌，先洗牌
        sync();
        setPileFx({ kind: "shuffle", key: keyRef.current++ });
        play("shuffle", 0.7);
        await sleep(ms(900), tok);
      }
      await advance(tok);
    } catch (e) { busyRef.current = false; if (e !== ABORT) throw e; }
  };

  // ── 點擊 ──
  const onHand = (c: Card) => {
    if (busyRef.current) return;
    const h = handRef.current!, seat = viewerRef.current;
    if (h.phase !== "play" || h.current !== seat || !human(seat)) return;
    const d = dispRef.current;
    if (d.lift === c.id) return;
    const lifted = liftCard({ ...d, lift: null, cand: null }, c);
    if (lifted) { put(lifted); return; } // 多張可吃：浮起來，等點海底那張（可以改點別張手牌）
    void act(seat, { kind: "play", cardId: c.id });
  };
  /** 手牌拖到海底那張放開＝直接吃那張；拖到桌面空白（只有一種吃法或吃不到）＝照點擊出牌（決策 16） */
  const onDrop = (c: Card, targetId: string | null) => {
    if (busyRef.current) return;
    const h = handRef.current!, seat = viewerRef.current;
    if (h.phase !== "play" || h.current !== seat || !human(seat)) return;
    void act(seat, targetId ? { kind: "play", cardId: c.id, targetId } : { kind: "play", cardId: c.id });
  };
  const onSea = (c: Card) => {
    if (busyRef.current) return;
    const h = handRef.current!, seat = viewerRef.current, d = dispRef.current;
    if (!human(seat) || h.current !== seat) return;
    if (h.phase === "play" && d.lift) void act(seat, { kind: "play", cardId: d.lift, targetId: c.id });
    else if (h.phase === "choose") void act(seat, { kind: "choose", targetId: c.id });
  };
  const onCut = (index: number) => { const h = handRef.current!; void act(h.dealer, { kind: "cut", index }); };
  const onRedeal = (choice: "redeal" | "continue") => {
    const who = uiRef.current.redeal?.who;
    if (who === undefined) return;
    setUi({ redeal: null });
    void act(who, { kind: "redeal", choice });
  };
  const onNext = async () => {
    const h = handRef.current!, m = matchRef.current!;
    setUi({ result: null });
    const nm = recordHand(m, h);
    matchRef.current = nm;
    setMatchView(nm);
    if (nm.finished) { setUi({ final: true }); return; }
    const tok = nextTok();
    try { await startHand(tok); } catch (e) { if (e !== ABORT) throw e; }
  };
  const setMode = (mm: ViewMode) => {
    modeRef.current = mm;
    setModeState(mm);
    const h = handRef.current;
    if (!h) return;
    // 視角立刻切換：只換畫面資料的來源（viewFor 的座位），牌局不動；演出中不重跑結算（不然會結算兩次）
    if (busyRef.current || finaleStop.current) return;
    viewerRef.current = pickViewer(h);
    setUi({ cutPick: false, redeal: null, note: null });
    const tok = tokRef.current;
    void advance(tok).catch((e) => { if (e !== ABORT) throw e; });
  };
  const rigNow = async (rig: Rig) => {
    const tok = nextTok();
    if (botTimer.current) clearTimeout(botTimer.current);
    busyRef.current = false;
    setUi({ ...UI0 });
    try { await startHand(tok, rig); } catch (e) { if (e !== ABORT) throw e; }
  };
  /** 我來切牌（決策 38）：視角換成莊家、重開這一局，從洗牌、切牌、看底牌一路到重洗判斷都自己操作 */
  const cutNow = (rig: Rig) => {
    modeRef.current = "dealer";
    setModeState("dealer");
    void rigNow(rig);
  };
  /** 試玩選單「演出」：單獨播一次特效和它的聲音（不影響牌局） */
  const demo = (kind: FxKind) => {
    setUi({ menu: false });
    if (kind === "tongsha" || kind === "zero") {
      // 假結算：我是贏家，三家各輸 70（底分 1）
      const me = viewerRef.current, final = [0, 1, 2, 3].map((s) => (s === me ? 210 : -70));
      finale(kind, finaleCast({ kind, final, items: [{ key: kind, seat: me }] }, SEAT_NAMES), tokRef.current).catch((e) => { if (e !== ABORT) throw e; });
      return;
    }
    const pair: Record<string, [Card, Card]> = {
      "a-red": [mk("H", 14), mk("C", 9)], "a-spade": [mk("S", 14), mk("H", 9)], "a-club": [mk("C", 14), mk("D", 9)], red5: [mk("H", 5), mk("D", 5)],
    };
    const [c, t] = pair[kind];
    cue(landingCues(c, t, { mine: true, red5: kind === "red5" }), ms);
    startFx(kind);
  };


  useEffect(() => {
    // 自動測試用：查切到的牌、回合數（試玩頁整局本來就在這個頁面的記憶體裡；正式連線的畫面拿不到這些）
    window.__prDebug = () => ({ cut: handRef.current?.cutCard?.id ?? null, turn: handRef.current?.turn ?? 0, phase: handRef.current?.phase ?? null, viewer: viewerRef.current, dealer: handRef.current?.dealer ?? null, results: resultsRef.current.length, hand: handRef.current?.hands[viewerRef.current]?.map((c) => c.id) ?? [] });
    window.__prSettle = (raw) => {
      const h = handRef.current, m = matchRef.current;
      if (!h || !m) return;
      if (botTimer.current) clearTimeout(botTimer.current);
      handRef.current = { ...h, phase: "settled", result: settleHand(raw, null, { baseScore: m.settings.baseScore, double130: false }) };
      void advance(tokRef.current).catch((e) => { if (e !== ABORT) throw e; });
    };
    applyFelt(loadFelt(), false);
    preloadSfx(); // 音效進牌桌就載（約 0.3 MB）
    preloadFx(FX_EARLY); // 三張 A、雙紅五先載；漫畫等這局快打完（fx README §2）
    void newMatch();
    return () => { nextTok(); if (botTimer.current) clearTimeout(botTimer.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const m = matchView;
  const hand = handRef.current;
  const handNo = hand?.handNo ?? 1;
  const info = m ? `第 ${Math.ceil(handNo / 4)} 輪・第 ${((handNo - 1) % 4) + 1}／4 局　底分 ${m.settings.baseScore}` : "";
  const { orient } = stage;
  const g = GEO[orient];
  const d = frame.disp;

  return (
    <div className="pr-root" data-pr-phase={hand?.phase} data-pr-viewer={viewerRef.current} data-pr-dealer={hand?.dealer} data-pr-busy={busyRef.current ? 1 : 0}>
      <div className={`pr-stage is-${orient}`} style={{ width: g.W, height: g.H, transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.s})` }}>
        <PrTable disp={d} orient={orient} motion={frame.motion} totals={m?.totals ?? [0, 0, 0, 0]} info={info} note={ui.note} pops={pops} tongsha={ts} pileFx={pileFx}
          onHand={onHand} onSea={onSea} onDrop={onDrop} onDev={() => { preloadFx(FX_LATE); setUi({ menu: !uiRef.current.menu }); }}>
          <DeskOverlays desk={desk} onCut={onCut} onRedeal={onRedeal} />
          {ui.menu && (
            <div className="pr-dev" data-pr="menu">
              <div className="pr-dev-row"><span>視角</span>
                {(["dealer", "other", "hot"] as ViewMode[]).map((k) => (
                  <button key={k} className={mode === k ? "is-on" : ""} onClick={() => setMode(k)}>{k === "dealer" ? "我是莊家" : k === "other" ? "我不是莊家" : "輪流操作四家"}</button>
                ))}
              </div>
              <div className="pr-dev-row"><span>切牌</span>
                <button onClick={() => cutNow("none")} data-pr="cutnow">我來切牌</button>
                <button onClick={() => cutNow("offer")}>切完可選重洗</button>
                <button onClick={() => cutNow("forced")}>切完強制重洗</button>
              </div>
              <div className="pr-dev-row"><span>重發</span>
                <button onClick={() => void rigNow("none")}>一般</button>
                <button onClick={() => void rigNow("offer")}>可選重洗</button>
                <button onClick={() => void rigNow("forced")}>強制重洗</button>
                <button onClick={() => void rigNow("red5")}>雙紅五</button>
              </div>
              <div className="pr-dev-row"><span>演出</span>
                {(["a-red", "a-spade", "a-club", "red5", "tongsha", "zero"] as FxKind[]).map((k) => (
                  <button key={k} onClick={() => demo(k)} data-pr-demo={k}>{DEMO_NAME[k]}</button>
                ))}
                <button onClick={() => { setUi({ menu: false }); void newMatch(); }}>重新開始</button>
              </div>
            </div>
          )}
        </PrTable>
      </div>
      {ui.result && m && hand && (
        <PrRoundResult r={ui.result} captured={viewFor(hand, viewerRef.current).captured} me={viewerRef.current} handNo={handNo}
          totals={m.totals} last={handNo >= m.totalHands} zoom={stage.s} onNext={onNext} />
      )}
      {ui.final && m && <PrFinalResult m={m} results={resultsRef.current} me={viewerRef.current} zoom={stage.s} onLobby={() => void newMatch()} />}
      <PortraitHint label="返回首頁" onClick={() => { location.href = "/"; }} />
    </div>
  );
}
