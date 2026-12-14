"use client";
// 十三支亮牌整段（小宜 v5）：開始比牌 → 三墩輪流翻＋牌型徽章＋牌型特效 → 打槍 → 全壘打 → 本局結算（確認倒數到伺服器的 nextHandAt，30 秒）。
// 等其他人送出的牌桌也是這一個元件（rv＝null）：開始比牌時牌桌、名牌沿用同一份，不拆掉重建。
//   拆掉的話，手指正按在名牌上的那一下 iPhone 不會給 click，互動卡點不開（老馬 2026-12-04，模擬器每次都重現）
// 時間軸起點 startAt（本機時間）由頁面給：一般局用伺服器的亮牌時間換算（四家同步、重新整理接著播），整場最後一局用第一次看到的時間
import type { FeltMenuItem } from "@/components/gamePrefs/FeltMenu";
import { useEffect, useMemo, useRef, useState } from "react";
import ThTable from "./ThTable";
import ThRevealFx from "./ThRevealFx";
import { ThRoundResult } from "./ThResult";
import { buildTimeline, frameAt, allOpen, type RevealFrame, type ThReveal as Reveal } from "./revealTimeline";
import type { ThGameView } from "./useThirteenRoom";
import "./thReveal.css";
import { shouldAutoConfirm } from "./roomScreen";
import { useRevealSfx } from "./sfx";

/** 本局結算確認鈕的倒數（v5 §5） */
export const CONFIRM_MS = 30_000; // 老柯 4b25124：結算面板出現後 30 秒（＝nextHandAt）沒人按也開下一局

type Desk = {
  view: ThGameView;
  /** 觀戰者：看誰那一桌、離開觀戰。本局結算的「確認」換成「離開觀戰」，不替任何人確認；最後一局照舊是「看總結算」（只換自己的畫面） */
  watch?: { seat: number; onLeave: () => void; /** 點名牌換人看（整場結束後不給） */ onPick?: (seat: number) => void };
  /** 觀戰管理、四家觀戰人數：轉給 ThTable */
  spectate?: { count: number; onOpen: () => void };
  menuItems?: FeltMenuItem[];
  viewers?: Record<string, number>;
};
/** 等其他人送出：只有倒數 */
type Waiting = { rv: null; now: number; clockSkew: number };
type Revealing = {
  rv: Reveal;
  startAt: number;
  /** 伺服器的 settleAt 換成本機時間（和 startAt 同一個時差）：結算面板照這個時間出現（審伯必修 2：改節奏前開的舊局照舊局存的時間結算）；
   *  沒有（預覽頁、沒有 settleAt 的舊紀錄）才用前端時間軸的長度 */
  settleAt?: number | null;
  /** 最晚這個時間（本機）自動確認：伺服器到點就會自己開下一局，倒數不能比它長；null＝只看 8 秒 */
  confirmBy: number | null;
  confirmed: boolean;
  /** 確認送出中、失敗原因（審伯必修 1：失敗要顯示、可以重按） */
  sending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  confirmLabel?: string;
  /** 聊天與互動（ThSocial）要用的階段：亮牌中是牌桌（全壘打、場內全壘打播放中 hold），結算面板出現後是 result。
   *  只往上報、不在這裡掛：互動元件掛在頁面固定的位置，換畫面不重裝（阿妍〈十三支丟道具沒反應〉2026-11-27） */
  onSocial?: (s: { phase: "table" | "result"; hold: boolean }) => void;
};
const NO_STEPS: ReturnType<typeof buildTimeline> = { steps: [], end: 0 };
const noop = () => {};

export default function ThReveal({ view, rv, now: waitNow = 0, clockSkew = 0, startAt = 0, settleAt = null, confirmBy = null, confirmed = false, sending = false, error = null, onConfirm = noop, confirmLabel, onSocial, watch, spectate, menuItems, viewers }:
  Desk & (Waiting | Revealing) & Partial<Omit<Waiting, "rv"> & Omit<Revealing, "rv">>) {
  const tl = useMemo(() => (rv ? buildTimeline(rv) : NO_STEPS), [rv]);
  const hand = rv?.handNo ?? null;
  // 這一局亮牌的時鐘：換成亮牌、換局的那一刻就重讀時間（不能沿用等人時的舊時間）
  const [clock, setClock] = useState(() => ({ hand, now: Date.now() }));
  if (clock.hand !== hand) setClock(() => ({ hand, now: Date.now() })); // React 會丟掉這一次、馬上用新時間重算
  const now = clock.now;
  useEffect(() => {
    if (hand === null) return;
    const id = setInterval(() => setClock({ hand, now: Date.now() }), 100);
    return () => clearInterval(id);
  }, [hand]);
  const t = now - startAt;
  const panelAt = settleAt ?? startAt + tl.end;
  const showPanel = !!rv && now >= panelAt;
  const frame = !rv || showPanel ? allOpen() : frameAt(tl, Math.max(0, t));
  // 牌桌只在內容變了（翻牌、光暈、看板、彈孔、結算）才重畫，不跟著 0.1 秒的時鐘每次重畫（老馬 2026-12-04）：內容一樣就沿用同一個物件，ThTable 的 memo 才會跳過
  const look = JSON.stringify([frame.open, frame.glow, frame.board, frame.shot, showPanel]);
  const [drawn, setDrawn] = useState<{ look: string; reveal: { rv: Reveal; frame: RevealFrame; settled: boolean } } | null>(null);
  const table = !rv ? null : drawn?.look === look && drawn.reveal.rv === rv ? drawn : { look, reveal: { rv, frame, settled: showPanel } };
  if (table !== drawn) setDrawn(table);
  const autoAt = Math.min(panelAt + CONFIRM_MS, confirmBy ?? Infinity);
  const secondsLeft = Math.max(0, Math.ceil((autoAt - now) / 1000));
  useRevealSfx(tl.steps, rv ? t : Infinity, view.me?.seat ?? (watch ? -1 : 0), rv?.result.values); // 音效跟著時間軸（小宜 v8-B §6）；每墩落定唸那一家的牌型

  // 倒數到了自動確認；失敗（斷線、伺服器拒絕）隔 3 秒再試，不會卡在「已確認」
  const over = !!rv?.over;
  const lastAuto = useRef<number | null>(null);
  useEffect(() => {
    if (watch && !over) return; // 觀戰者不能確認
    if (showPanel && shouldAutoConfirm({ now, autoAt, confirmed, sending, lastAutoAt: lastAuto.current })) { lastAuto.current = now; onConfirm(); }
  }, [showPanel, confirmed, sending, now, autoAt, onConfirm, watch, over]);

  const socialPhase = showPanel ? "result" : "table";
  // 只有全壘打、場內全壘打（各 5 秒、蓋滿畫面）要互動先排著；開始比牌、牌型大字、打槍時馬上疊著播（老馬 2026-12-04）
  const socialHold = !!rv && !showPanel && t >= 0 && frame.active.some((s) => s.kind === "homerun" || s.kind === "insidehr");
  const onSocialRef = useRef(onSocial);
  useEffect(() => { onSocialRef.current = onSocial; }, [onSocial]);
  useEffect(() => { onSocialRef.current?.({ phase: socialPhase, hold: socialHold }); }, [hand, socialPhase, socialHold]); // 只在變了、換局的時候報

  const names = [0, 1, 2, 3].map((s) => view.players.find((p) => p.seat === s)?.name ?? "");
  // 誰按了確認（老闆 2026-11-19：跟麻將一樣顯示誰在等誰）：伺服器的 nextReady（按了確認的玩家 id）；自己按了以伺服器收下為準（confirmed）
  const meSeat = view.me?.seat ?? null;
  const bottomSeat = meSeat ?? watch?.seat ?? 0;
  const ready = over ? null : [0, 1, 2, 3].map((s) => {
    const p = view.players.find((x) => x.seat === s);
    return { seat: s, name: p?.name ?? "", ok: !!p && (!!view.nextReady?.includes(p.id) || (s === meSeat && confirmed)) };
  });
  return (
    <>
      <ThTable view={view} now={rv ? 0 : waitNow} clockSkew={clockSkew} reveal={table?.reveal} watchSeat={watch?.seat} onPick={watch?.onPick} spectate={spectate} menuItems={menuItems} viewers={viewers} />
      {/* 起點到了（t ≥ 0）才掛特效：伺服器把起點排在決定亮牌之後 1.2 秒（REVEAL_TIMING.LEAD_MS，老柯 2026-11-19），收到時 t 通常是負的；
          提早掛，「開始比牌」大字會比開頭音效（t＝0 才播）早出現、四家也不同步。t＜0 時牌桌照第 0 秒（牌蓋著、看板隱藏） */}
      {rv && !showPanel && t >= 0 && <ThRevealFx key={hand} active={frame.active} t={t} mySeat={bottomSeat} names={names} />}
      {rv && showPanel && (
        <ThRoundResult key={hand} rv={rv} names={names} mySeat={bottomSeat} secondsLeft={secondsLeft} confirmed={confirmed} sending={sending} error={error}
          onConfirm={onConfirm} confirmLabel={confirmLabel} ready={ready} onWatchLeave={watch?.onLeave} />
      )}
    </>
  );
}
