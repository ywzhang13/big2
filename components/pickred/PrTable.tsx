"use client";
// 撿紅點牌桌（小宜設計稿第二版 §2；老闆第三輪決策 14～20）：名牌、中央看板＋牌堆、散落的海底、自己的手牌。
// 所有看得到牌面的牌（手牌、海底、飛行中的牌）畫在同一層、用牌的 id 當 key；位置改了就從舊位置補動畫過去（motion 指定秒數和緩動），
// 所以「出牌 → 配對 → 收進名牌」只要一步一步改 disp。
// 牌的元素照 id 排序畫（不照手牌／海底／飛行中分組）：出牌時元素不會在 DOM 裡搬家，WebKit 搬動 <img> 會閃一下白（決策 18）。
// 拖曳出牌（決策 16）：手牌按住拖到可以吃的海底牌上，那張亮金框，放開就出牌並吃那張；沒有可吃的牌時拖到桌面就出牌；點選照舊。
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { matchesIn, points, type Card } from "@/lib/pickred";
import { cardSrc, CARD_BACK_SRC } from "@/components/thirteen/cardArt";
import type { Card as ThCard } from "@/lib/cards/deck";
import { eatableHand, type Disp } from "./disp";
import { geo, backPose, handPose, midShift, pilePose, seaPose, spotOf, tipPose, type Orient, type Pose, type Spot } from "./layout";
import { SEAT_NAMES } from "./previewGame";
import PrFeltMenu from "./PrFeltMenu";
import GamePlate from "@/components/GamePlate";
import { dropTarget } from "./layout";
import { MY_TURN_ATTR, usePrTurnRemind } from "./turnRemind";
import SpectateBadge from "@/components/mahjong/spectate/SpectateBadge";

export const EASE_OUT = "cubic-bezier(.2,.8,.2,1)";
export const EASE_IO = "ease-in-out";

/** 下一次畫面更新的動畫：dur 毫秒；spawn＝新出現的牌從哪裡飛來（有給就蓋過原本的位置）；delay＝個別延遲（發牌一張一張發） */
/** turn：這幾張牌原地翻面（牌墩翻牌，決策 49）——繞直軸翻過來（看得出翻上來），不是牌背淡出 */
export interface Motion { dur: number; ease: string; spawn?: Record<string, Pose>; delay?: Record<string, number>; turn?: Record<string, boolean> }

const src = (c: Card) => cardSrc({ ...c, deck: 1 } as ThCard);
const BW = 60, BH = 84;
export const cardTransform = (p: Pose, sx = p.w / BW) => `translate(${p.x - BW / 2}px, ${p.y - BH / 2}px) rotate(${p.a}deg) scale(${sx}, ${p.h / BH})`;
const same = (a: Pose, b: Pose) => Math.abs(a.x - b.x) < .5 && Math.abs(a.y - b.y) < .5 && Math.abs(a.a - b.a) < .5 && Math.abs(a.w - b.w) < .5 && Math.abs(a.h - b.h) < .5 && a.up === b.up;
const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

interface CardItem { key: string; card: Card | null; pose: Pose; z: number; cls: string; onTap?: () => void; drag?: boolean; turn?: boolean }

export interface TableProps {
  disp: Disp;
  orient: Orient;
  motion: Motion;
  totals: number[];
  info: string;
  note: string | null;
  pops: Record<number, { gain: number; key: number }>; // 看板跳分（座位 → +幾分）
  tongsha: number | null;                              // 通殺那家（看板數字變紅金）
  pileFx: { kind: "shuffle" | "cut"; key: number } | null;
  onHand: (c: Card) => void;
  onSea: (c: Card) => void;
  /** 拖曳放開：targetId＝放在哪張可以吃的海底牌上（null＝放在桌面） */
  onDrop: (c: Card, targetId: string | null) => void;
  /** 試玩頁自己的選單（右上角小鈕）；不給就沒有 */
  onDev?: () => void;
  /** 四家名字（照座位）；不給＝試玩頁的電腦名字 */
  names?: readonly string[];
  /** 四家 LINE 大頭照（照座位）；不給＝名字第一個字 */
  avatars?: readonly (string | null)[];
  /** ≡ 選單多的列（正式房間：解散房間） */
  menuItems?: { label: string; onClick: () => void; attr?: string }[];
  /** ≡ 選單的「觀戰管理・n 人」（正式房間，牌局進行中） */
  spectate?: { count: number; onOpen: () => void };
  /** 四家被幾人觀戰（照座位）：名牌旁的眼睛，0 人不顯示 */
  viewers?: readonly number[];
  /** 觀戰者點別家名牌換人看（座位）；不給＝名牌不能點 */
  onPick?: (seat: number) => void;
  children?: ReactNode;
}

export default function PrTable(p: TableProps) {
  const { disp: d, orient: o } = p;
  const g = geo(o);
  const spot = (seat: number) => spotOf(seat as 0 | 1 | 2 | 3, d.me);

  // ── 有牌面的牌：手牌、海底、飛行中、莊家的底牌 ──
  const [drag, setDrag] = useState<{ id: string; cands: string[]; hover: string | null } | null>(null);
  const cands = drag ? drag.cands : d.cand;
  const gains: Record<string, number> = drag ? Object.fromEntries(drag.cands.map((id) => {
    const t = d.sea.find((c) => c?.id === id)!, c = d.hand.find((h) => h.id === drag.id)!;
    return [id, points(c) + points(t)];
  })) : d.gains;
  const items: CardItem[] = [];
  const eatable = drag ? [] : eatableHand(d); // 能吃的手牌金框（決策 120）；拖曳中只看拖的那張對海底的金框
  d.hand.forEach((c, i) => {
    const lifted = d.lift === c.id;
    items.push({ key: c.id, card: c, pose: handPose(o, i, d.hand.length, lifted ? 14 : 0), z: lifted ? 26 : 20,
      cls: lifted || eatable.includes(c.id) ? "is-gold" : d.handDim ? "is-dim" : "", onTap: d.handTap ? () => p.onHand(c) : undefined, drag: d.handTap, turn: d.handTap });
  });
  d.sea.forEach((c, i) => {
    if (!c) return;
    const cand = cands?.includes(c.id);
    const hover = drag?.hover === c.id;
    items.push({ key: c.id, card: c, pose: seaPose(o, i), z: 10 + (i >= 26 ? 1 : 0), cls: cands ? (hover ? "is-hover" : cand ? "is-cand" : "is-dim") : d.glow?.includes(c.id) ? "is-glow" : "", onTap: cand && !drag ? () => p.onSea(c) : undefined });
  });
  for (const [key, f] of Object.entries(d.floats)) {
    items.push({ key, card: f.card, pose: f.at(o), z: f.z, cls: [f.gold ? "is-gold" : "", f.flash ? "is-flash" : ""].join(" ") });
  }
  if (d.cutTip && !d.floats[d.cutTip.id]) items.push({ key: d.cutTip.id, card: d.cutTip, pose: tipPose(o), z: 5, cls: "" });
  const order = [...items].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)); // DOM 順序固定（見檔頭）
  // 輪到自己出牌（決策 115）：太久沒出牌照麻將響「滴滴」、手牌輕抖（整排金暈已依決策 120 拿掉，改成能吃的牌金框）
  usePrTurnRemind(d.handTap);

  // ── 位置變了就補動畫（FLIP：先畫在新位置，再從舊位置動回來） ──
  const els = useRef(new Map<string, HTMLDivElement>());
  const prev = useRef(new Map<string, Pose>());
  /** 拖曳放開的位置：下一個動畫從這裡飛（不是從手牌列） */
  const dropFrom = useRef(new Map<string, Pose>());
  const lastOrient = useRef(o);
  const lastMotion = useRef<Motion | null>(null);
  useLayoutEffect(() => {
    // 同一個 motion 只播一次（其他原因重畫時不重播，例如橫幅、視窗開關）
    const m = p.motion, fresh = m !== lastMotion.current, rm = reduced(), turned = lastOrient.current !== o;
    lastMotion.current = m;
    lastOrient.current = o;
    const next = new Map<string, Pose>();
    for (const it of items) {
      next.set(it.key, it.pose);
      const el = els.current.get(it.key);
      if (!el) continue;
      let from = m.spawn?.[it.key] ?? (fresh ? dropFrom.current.get(it.key) : undefined) ?? prev.current.get(it.key);
      if (fresh) dropFrom.current.delete(it.key);
      if (!fresh || !from || turned || m.dur <= 0 || same(from, it.pose)) continue;
      el.getAnimations().forEach((a) => a.cancel());
      const delay = m.delay?.[it.key] ?? 0;
      if (rm) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, delay, fill: "backwards" }); continue; }
      // 移動只平移、不轉（老闆決策 33）：起點直接用終點的角度，海底散落的固定角度照留
      const turnBack = from.a - it.pose.a;
      from = { ...from, a: it.pose.a };
      const flip = from.up !== it.pose.up;
      if (flip && m.turn?.[it.key]) {
        // 牌墩原地翻面（決策 49）：前半繞直軸轉到側面（看到牌背），後半從另一側轉回來（看到牌面）；位置只平移、不轉
        const T = (p: Pose, deg: number) => `${cardTransform(p)} perspective(240px) rotateY(${deg}deg)`;
        const mid = { ...it.pose, x: (from.x + it.pose.x) / 2, y: (from.y + it.pose.y) / 2, w: (from.w + it.pose.w) / 2, h: (from.h + it.pose.h) / 2 };
        el.animate([{ transform: T(from, 0), offset: 0 }, { transform: T(mid, 90), offset: 0.5 }, { transform: T(mid, -90), offset: 0.5 }, { transform: T(it.pose, 0), offset: 1 }],
          { duration: m.dur, easing: EASE_IO, delay, fill: "backwards" });
        const back = el.querySelector<HTMLElement>(".pr-back");
        back?.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5 }, { opacity: 0, offset: 1 }], { duration: m.dur, delay, fill: "backwards" });
        continue;
      }
      // 翻面不壓扁（決策 43：別家出牌看起來像在轉）：一律只平移，牌背在中段淡出換成牌面
      el.animate([{ transform: cardTransform(from) }, { transform: cardTransform(it.pose) }], { duration: m.dur, easing: flip ? EASE_IO : m.ease, delay, fill: "backwards" });
      if (flip) {
        const back = el.querySelector<HTMLElement>(".pr-back");
        const a = from.up ? 0 : 1, b = it.pose.up ? 0 : 1, opt = { duration: m.dur, delay, fill: "backwards" as const };
        const fade = (x: number, y: number) => [{ opacity: x, offset: 0 }, { opacity: x, offset: 0.3 }, { opacity: y, offset: 0.7 }, { opacity: y, offset: 1 }];
        back?.animate(fade(a, b), opt);
        // 他家出牌（決策 142）：牌背照他家的方向離開，整路不轉，中段淡出、正著的牌面同時淡入（牌面、影子、金光先藏著，才不會從橫放的牌背底下露出來）
        if (a === 1 && Math.abs(turnBack) > 45) {
          back?.animate([{ transform: `rotate(${turnBack}deg)` }, { transform: `rotate(${turnBack}deg)` }], opt);
          el.querySelector("img:not(.pr-back)")?.animate(fade(0, 1), opt);
          el.animate([{ boxShadow: "none", offset: 0 }, { boxShadow: "none", offset: 0.7 }, { offset: 1 }], opt);
          el.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 0.6, offset: 1 }], { ...opt, pseudoElement: "::after" }); // 吃牌的金光（.is-flash）是正著的框，等牌面出來才亮
        }
      }
    }
    prev.current = next;
  });

  // ── 牌堆洗牌、切牌 ──
  const pileA = useRef<HTMLDivElement>(null), pileB = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!p.pileFx || reduced()) return;
    const A = pileA.current, B = pileB.current;
    if (!A || !B) return;
    if (p.pileFx.kind === "shuffle") {
      // 分成左右兩疊、各往外 28px 傾斜 ±6° 再合起來，做 3 次（0.3 × 3，平順）
      const k = (s: number): Keyframe[] => [{ transform: "none" }, { transform: `translateX(${28 * s}px) rotate(${6 * s}deg)` }, { transform: "none" }];
      A.animate(k(-1), { duration: 300, iterations: 3, easing: EASE_IO });
      B.animate(k(1), { duration: 300, iterations: 3, easing: EASE_IO });
    } else {
      // 切牌：上半疊抬起來移到旁邊，下半疊疊上去（0.5，快出）
      A.animate([{ transform: "none", zIndex: 2 }, { transform: "translate(0,-16px)", offset: .3, zIndex: 2 }, { transform: "translate(46px,-8px)", offset: .65, zIndex: 0 }, { transform: "none", zIndex: 0 }], { duration: 500, easing: EASE_OUT });
      B.animate([{ transform: "none", zIndex: 1 }, { transform: "translate(-10px,0)", offset: .65, zIndex: 1 }, { transform: "none", zIndex: 3 }], { duration: 500, easing: EASE_OUT });
    }
  }, [p.pileFx]);

  // ── 拖曳 ──
  const dragRef = useRef<{ id: string; card: Card; x0: number; y0: number; moved: boolean; cands: string[]; hover: string | null; pose: Pose } | null>(null);
  const clickBlock = useRef(false);
  const toStage = (el: HTMLElement, cx: number, cy: number) => {
    const r = (el.closest(".pr-stage") as HTMLElement).getBoundingClientRect(), k = r.width / g.W;
    return { x: (cx - r.left) / k, y: (cy - r.top) / k };
  };
  const onDown = (it: CardItem) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (!it.drag || !it.card || e.button > 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const sea = d.sea.filter((c): c is Card => !!c);
    dragRef.current = { id: it.key, card: it.card, x0: e.clientX, y0: e.clientY, moved: false, cands: matchesIn(it.card, sea).map((c) => c.id), hover: null, pose: it.pose };
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dr = dragRef.current;
    if (!dr) return;
    if (!dr.moved && Math.hypot(e.clientX - dr.x0, e.clientY - dr.y0) < 8) return;
    const el = e.currentTarget, pt = toStage(el, e.clientX, e.clientY);
    const first = !dr.moved;
    if (first) { dr.moved = true; el.getAnimations().forEach((a) => a.cancel()); }
    const g2 = geo(o).hand;
    dr.pose = { x: pt.x, y: pt.y - 20, a: 0, w: g2.w * 1.05, h: g2.h * 1.05, up: true }; // 牌在手指上面一點，看得到要放的那張
    el.style.transform = cardTransform(dr.pose);
    el.style.zIndex = "70";
    const t = dropTarget(o, d.sea, dr.cands, dr.pose.x, dr.pose.y);
    const hover = t.kind === "sea" ? t.id : null;
    if (first || hover !== dr.hover) { dr.hover = hover; setDrag({ id: dr.id, cands: dr.cands, hover }); }
  };
  const onUp = (it: CardItem) => (e: React.PointerEvent<HTMLDivElement>) => {
    const dr = dragRef.current;
    dragRef.current = null;
    if (!dr || !dr.moved) return; // 沒拖＝點一下，交給 onClick
    clickBlock.current = true;
    setDrag(null);
    const el = e.currentTarget;
    const t = dropTarget(o, d.sea, dr.cands, dr.pose.x, dr.pose.y);
    const back = () => { // 放回手牌列
      el.style.zIndex = String(it.z);
      el.style.transform = cardTransform(it.pose);
      el.animate([{ transform: cardTransform(dr.pose) }, { transform: cardTransform(it.pose) }], { duration: 200, easing: EASE_OUT });
    };
    if (t.kind === "sea") { dropFrom.current.set(dr.id, dr.pose); p.onDrop(dr.card, t.id); return; }
    if (t.kind === "table" && dr.cands.length <= 1) { dropFrom.current.set(dr.id, dr.pose); p.onDrop(dr.card, null); return; }
    back();
    if (t.kind === "table") p.onHand(dr.card); // 多張可吃卻放在桌面：浮起來、亮可以吃的牌，等點選
  };
  /** 系統取消拖曳（來電、捲動手勢、iOS 收走觸控）：不出牌，牌放回手牌列（審伯 R2）。
   *  不擋下一次點擊：取消後不會有 click，擋了反而吃掉玩家的第一下 */
  const onCancel = (it: CardItem) => (e: React.PointerEvent<HTMLDivElement>) => {
    const dr = dragRef.current;
    dragRef.current = null;
    if (!dr || !dr.moved) return;
    setDrag(null);
    const el = e.currentTarget;
    el.style.zIndex = String(it.z);
    el.style.transform = cardTransform(it.pose);
    el.animate([{ transform: cardTransform(dr.pose) }, { transform: cardTransform(it.pose) }], { duration: 200, easing: EASE_OUT });
  };

  const [bx, by, bw, bh] = g.board;
  const pp = pilePose(o);
  const [dw, dh] = g.deck;
  const spots: [Spot, number][] = [0, 1, 2, 3].map((s) => [spot(s), s]);
  const pile = d.pileCount > 0 ? [0, 1, 2].slice(0, Math.min(3, d.pileCount)) : [];

  return (
    <>
      <PrFeltMenu items={p.menuItems} spectate={p.spectate} />
      {p.onDev && <button className="pr-abs pr-devbtn" aria-label="試玩選單" onClick={p.onDev} data-pr="devbtn">試玩</button>}
      <div className="pr-abs pr-info" style={{ left: g.info[0], top: g.info[1] }}>{p.info}</div>
      {spots.map(([sp, seat]) => {
        const [x, y] = g.plate[sp], sc = p.totals[seat], pop = p.pops[seat];
        const plate = (
          // 三款共用名牌（盤點 A2）：輪到誰整塊金（on）、莊家膠囊放 badge（和麻將 DealerBadge 同一段標記，不 import 整個麻將牌桌）、特效錨點用絕對座位號（fxSeat）、吃到分時分數彈一下（scoreKey）
          <GamePlate key={`gp${seat}`} seat={sp} fxSeat={seat} plateId={seat} name={(p.names ?? SEAT_NAMES)[seat]} avatarUrl={p.avatars?.[seat] ?? null} score={sc} me={sp === "b"} on={d.current === seat}
            badge={d.dealer === seat ? <span className="mj-gp-dl" data-plate-dealer={0}>莊</span> : undefined} scoreKey={pop?.key} style={{ left: x, top: y }}
            viewers={p.viewers?.[seat] ? <SpectateBadge count={p.viewers[seat]} /> : undefined} />
        );
        // 觀戰者換人看：外面包一層 display:contents 的按鈕（版面不變，同十三支 PickPlate、.th-pick）；自己正在看的那家（下方）不能點
        const pick = p.onPick && sp !== "b" ? p.onPick : undefined;
        return pick ? <button key={`gp${seat}`} type="button" className="th-pick" data-th-pick={seat} aria-label={`看${(p.names ?? SEAT_NAMES)[seat]}的視角`} onClick={() => pick(seat)}>{plate}</button> : plate;
      })}
      {spots.filter(([sp]) => sp !== "b").map(([sp, seat]) => {
        return Array.from({ length: d.handCounts[seat] }, (_, i) => {
          const b = backPose(o, sp as Exclude<Spot, "b">, i);
          // eslint-disable-next-line @next/next/no-img-element
          return <img key={`bk${seat}-${i}`} className="pr-sm" src={CARD_BACK_SRC} alt="" data-backs={sp} style={{ left: b.x - b.w / 2, top: b.y - b.h / 2, width: b.w, height: b.h, transform: `rotate(${b.a}deg)` }} />;
        });
      })}
      {/* 中央看板：四邊是四家這一局吃到的分數（上＝對家、左右、下＝自己），正中央是公共牌堆 */}
      <div className={`pr-abs pr-board ${d.boardOn ? "" : "is-off"}`} style={{ left: bx, top: by, width: bw, height: bh, ["--er" as string]: `${g.bd.row}px`, ["--ec" as string]: `${g.bd.col}px`, ["--ef" as string]: `${g.bd.font}px` }}>
        {spots.map(([sp, seat]) => {
          const pop = p.pops[seat];
          return (
            <div key={`be${seat}`} className={`pr-be is-${sp} ${sp === "l" || sp === "r" ? "is-v" : ""} ${sp === "b" ? "is-me" : ""} ${p.tongsha === seat ? "is-ts" : ""} ${pop ? "is-pop" : ""}`} style={{ gridArea: sp }} data-board={seat}>
              <b key={pop?.key}>{d.scores[seat]}</b>
              {pop && <span key={`g${pop.key}`} className="pr-plus">+{pop.gain}</span>}
            </div>
          );
        })}
      </div>
      <div className="pr-pile" style={{ left: pp.x - dw / 2, top: pp.y - dh / 2, width: dw, height: dh }}>
        <div ref={pileA} style={{ position: "absolute", inset: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {pile.length > 0 && <img src={CARD_BACK_SRC} alt="" style={{ left: 2, top: 2 }} />}
        </div>
        <div ref={pileB} style={{ position: "absolute", inset: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {pile.slice(1).map((i) => <img key={i} src={CARD_BACK_SRC} alt="" style={{ left: 2 - i, top: 2 - i }} />)}
        </div>
      </div>
      <div className="pr-cnt" style={{ left: pp.x + dw / 2 - 12, top: pp.y + dh / 2 - 13, opacity: d.boardOn ? 1 : 0 }} data-pile>{d.pileCount}</div>
      {d.cutTip && <div className="pr-abs pr-tag" style={{ left: g.tip[0] + 32, top: g.tip[1] + 12 }}>底牌</div>}

      {order.map((it) => (
        <div key={it.key} ref={(el) => { if (el) els.current.set(it.key, el); else els.current.delete(it.key); }}
          className={`pr-card ${it.pose.up ? "" : "is-down"} ${it.cls} ${it.onTap ? "is-tap" : ""} ${it.drag ? "is-drag" : ""} ${drag?.id === it.key ? (drag.hover ? "is-dragging is-over" : "is-dragging") : ""}`}
          style={{ transform: cardTransform(it.pose), zIndex: it.z }}
          data-card={it.card?.id ?? undefined} data-where={it.key.startsWith("deal") ? "deal" : undefined} {...(it.turn ? { [MY_TURN_ATTR]: "" } : {})}
          onPointerDown={onDown(it)} onPointerMove={it.drag ? onMove : undefined} onPointerUp={onUp(it)} onPointerCancel={onCancel(it)}
          onClick={() => { if (clickBlock.current) { clickBlock.current = false; return; } it.onTap?.(); }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {it.card && <img src={src(it.card)} alt="" draggable={false} />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="pr-back" src={CARD_BACK_SRC} alt="" draggable={false} />
        </div>
      ))}
      {cands && d.sea.map((c, i) => {
        if (!c || !cands.includes(c.id)) return null;
        const sp = seaPose(o, i);
        return <div key={`gain${c.id}`} className="pr-gain" style={{ left: sp.x, top: sp.y + sp.h / 2 - 9 }}>+{gains[c.id]}</div>;
      })}
      {p.note && <div className="pr-abs pr-note" style={{ left: g.W / 2 + midShift(o), top: g.note }}>{p.note}</div>}
      {p.children}
    </>
  );
}
