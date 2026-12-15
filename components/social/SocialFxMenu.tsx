"use client";
// 三款共用的互動道具（小宜〈十三支共用聊天互動 v1〉§4、§6：從麻將 MjFx 抽出來，網址、名牌錨點、選單位置、能不能丟都由遊戲傳進來）。
//   ・點對方名牌（命中範圍至少 44×44，以名牌中心往外擴）→ 名牌旁跳出直排選單 → 點一下就丟。點自己沒反應；點選單外、4 秒沒操作、換局、卸載都收起
//   ・遊戲說這家現在不能丟（例如十三支「理牌中」）：不開選單，名牌下方出現那句提示 1.8 秒
//   ・選單最下面「關閉互動」：不播這位玩家丟給自己的特效，只在這一房有效
//   ・按了道具馬上有回饋（按鈕亮一下，不等伺服器）；素材還在載也收，先寫「已送出」，載好再播（老馬 2026-12-04）
//   ・收到的特效交給播放引擎；hold＝true 時（十三支全壘打、場內全壘打播放中）、素材還沒載好時先排著，之後照順序一則一則補播；素材一直載不好就在名牌下更正「沒播出」。
//     排著的只屬於這一局、這一房、這次看著畫面的時候：換局、換房、離場、切到背景就清掉，進結算照樣播完；關閉某人的互動，他丟給我、還沒播的也拿掉。卸載（離開牌桌）時特效層整層清空；
//     十三支換畫面不卸載、進結算只把 enabled 關掉，正在播的、排著的照常播完（阿妍〈十三支丟道具沒反應〉2026-11-27）
//   ・只有 LINE 登入、已入座的人能丟（enabled）；訪客看得到特效但不能丟
// 特效層 pointer-events: none，不擋牌桌操作。互動音效音量、靜音跟著共用設定（usePrefs）
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FX_ICON, FX_LABEL, MENU_ORDER, abortFx, bindFxBlockRoom, createFxMenu, dropQueuedFx, isFxReady, onFxBlock, playSocialFx, setFxBlocked, setFxLayer, setFxVolume, shouldPlayFx, unlockAudio, useFxBlocked, type FxKind } from "@/lib/social/fx";
import { bindSocialFxTable, expireSocialFx, sendSocialFx, socialFxCooldownLeft, subscribeSocialFx, type SocialFxMessage } from "@/lib/social/fx/transport";
import { createFxReplay } from "@/lib/social/fx/replay";
import { noteUnderPlate, placeBesidePlate, type MenuPlacement, type SocialMenuPlace } from "@/lib/social/fx/place";
import { rectOf, type Box } from "@/lib/social/anchors";
import { fxGain, usePrefs } from "@/lib/mahjong/prefs";

const MIN_HIT = 44;
const NOTE_MS = 1800;
/** 「沒播出」的更正多留一下：離按下去可能很久了 */
const LOST_MS = 4000;
/** 按下道具，按鈕亮多久 */
const PRESSED_MS = 700;

const asIs = (_seat: number, at: SocialMenuPlace) => at;

export default function SocialFxMenu({ players, mySeat, enabled, desk, hand, roomId, effectUrl, keyOf, placement, adjustMenu = asIs, blockedReason, noteBelow, hold = false, preload }: {
  players: { id: string; name: string; seat: number }[];
  mySeat: number;
  /** LINE 登入、已入座 */
  enabled: boolean;
  desk: boolean;
  /** 換局就收起選單和提示（例：第幾局） */
  hand: string;
  roomId: string;
  /** 例：/api/thirteen/effect */
  effectUrl: string;
  /** 座位 → 名牌的 data-fx-seat 值（十三支：b／r／t／l） */
  keyOf: (seat: number) => string;
  /** 選單在名牌哪一邊、怎麼對齊 */
  placement: (seat: number) => MenuPlacement;
  /** 選填（大老二）：照 placement 算好之後，遊戲再挪一次；要傳固定的函式 */
  adjustMenu?: (seat: number, at: SocialMenuPlace, h: number) => SocialMenuPlace;
  /** 這家現在不能丟的原因（例：「理牌中」）；null＝可以 */
  blockedReason?: (seat: number) => string | null;
  /** 名牌下面掛著的東西（提示要放在它下面），例如思考中泡泡 */
  noteBelow?: (seat: number) => Box | null;
  /** true＝先別播收到的特效（排著，false 時照順序播） */
  hold?: boolean;
  /** 載丟道具素材（載過了直接回來；失敗回 false，再呼叫一次就重試） */
  preload: () => Promise<boolean>;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menu] = useState(() => createFxMenu());
  const { target, note, now } = useSyncExternalStore(menu.subscribe, menu.get, menu.get);
  const [place, setPlace] = useState<(SocialMenuPlace & { seat: number }) | null>(null);
  const [pressed, setPressed] = useState<{ kind: FxKind; n: number } | null>(null);
  const [deny, setDeny] = useState<{ seat: number; text: string } | null>(null);
  const denyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setFxLayer(layerRef.current);
    void preload();
    Object.values(FX_ICON).forEach((u) => { const i = new Image(); i.src = u; void i.decode().catch(() => {}); });
    return () => { abortFx(); setFxLayer(null); };
  }, [preload]);
  useEffect(() => {
    bindSocialFxTable(roomId ? { effectUrl, roomId, players: players.map((p) => ({ id: p.id, seat: p.seat })), mySeat } : null);
  }, [effectUrl, roomId, players, mySeat]);
  useEffect(() => () => bindSocialFxTable(null), []); // 離場（卸載）：解除這一桌，送出中的請求晚到一律作廢（審伯 R1）
  const gain = fxGain(usePrefs());
  useEffect(() => setFxVolume(gain), [gain]);

  const myId = players.find((p) => p.seat === mySeat)?.id ?? "";
  const blockKey = roomId && myId ? `${roomId}|${myId}|${mySeat}` : null;
  useEffect(() => { bindFxBlockRoom(blockKey); }, [blockKey]);

  // 換局、不能用了、卸載：選單和提示立刻清空，送出中的結果作廢
  useLayoutEffect(() => () => menu.reset(), [menu, hand, enabled]);
  useEffect(() => () => { if (denyTimer.current) clearTimeout(denyTimer.current); }, []);

  useEffect(() => {
    if (!pressed) return;
    const t = setTimeout(() => setPressed(null), PRESSED_MS);
    return () => clearTimeout(t);
  }, [pressed]);

  // 收到特效：hold 時、素材還沒載好時先排著
  const holdRef = useRef(hold);
  const keyRef = useRef(keyOf);
  useEffect(() => { holdRef.current = hold; keyRef.current = keyOf; }, [hold, keyOf]);
  const say = (seat: number, text: string, ms = NOTE_MS) => {
    setDeny({ seat, text });
    if (denyTimer.current) clearTimeout(denyTimer.current);
    denyTimer.current = setTimeout(() => setDeny(null), ms);
  };
  useEffect(() => {
    const replay = createFxReplay<SocialFxMessage>({
      canPlay: () => !holdRef.current && isFxReady(),
      ready: isFxReady,
      play: (m) => {
        if (!shouldPlayFx(m, mySeat)) return; // 被關閉互動的玩家丟給我的：不播
        const k = keyRef.current;
        playSocialFx({ kind: m.kind, fromKey: k(m.from), toKey: k(m.to), meKey: k(mySeat), fromId: m.fromId });
      },
      onGiveUp: (list) => { const mine = list.filter((m) => m.from === mySeat).pop(); if (mine) say(mine.to, "素材沒載好，這次沒播出", LOST_MS); },
    });
    const drop = () => { replay.clear(); dropQueuedFx(() => true); expireSocialFx(); };
    const off = subscribeSocialFx((m) => {
      if (document.hidden) return;
      replay.push(m);
      if (!isFxReady()) void preload().then((ok) => { if (!ok) replay.giveUp(); }); // 之前載失敗的在這裡重試；這次也失敗就更正
    });
    const offBlock = onFxBlock(() => {
      replay.keep((m) => shouldPlayFx(m, mySeat));
      const me = keyRef.current(mySeat);
      dropQueuedFx((j) => !shouldPlayFx({ fromId: j.fromId ?? "", to: String(j.to) === me ? mySeat : -1 }, mySeat));
    });
    const hide = () => { if (document.hidden) drop(); };
    document.addEventListener("visibilitychange", hide);
    const t = setInterval(replay.tick, 150);
    return () => { off(); offBlock(); document.removeEventListener("visibilitychange", hide); clearInterval(t); drop(); };
  }, [mySeat, hand, roomId, preload]);

  // 點名牌：在 document 上判斷點到哪一家
  useEffect(() => {
    if (!enabled) return;
    const others = players.filter((p) => p.seat !== mySeat).map((p) => p.seat);
    const hit = (x: number, y: number) => others.find((seat) => {
      const r = rectOf(`[data-fx-seat="${keyOf(seat)}"]`);
      if (!r) return false;
      const w = Math.max(r.right - r.left, MIN_HIT), h = Math.max(r.bottom - r.top, MIN_HIT), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      return Math.abs(x - cx) <= w / 2 && Math.abs(y - cy) <= h / 2;
    });
    const inMenu = (t: EventTarget | null) => !!menuRef.current && t instanceof Node && menuRef.current.contains(t);
    const down = (e: PointerEvent) => { if (!inMenu(e.target) && hit(e.clientX, e.clientY) === undefined) menu.close(); };
    const click = (e: MouseEvent) => {
      if (inMenu(e.target)) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("button, a, input, [role='button']") && !el.closest("[data-fx-seat]")) return; // 名牌附近的其他按鈕照它自己的作用
      const seat = hit(e.clientX, e.clientY);
      if (seat === undefined) return;
      const why = blockedReason?.(seat) ?? null;
      if (why) {
        menu.close();
        say(seat, why);
        return;
      }
      setDeny(null);
      unlockAudio();
      menu.toggle(seat);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("click", click);
    window.addEventListener("resize", menu.close);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("click", click); window.removeEventListener("resize", menu.close); };
  }, [enabled, players, mySeat, menu, keyOf, blockedReason]);

  // 選單位置：照遊戲指定的那一邊，超出畫面夾回來
  useLayoutEffect(() => {
    if (target == null || target === mySeat || !menuRef.current) return;
    const plate = rectOf(`[data-fx-seat="${keyOf(target)}"]`);
    if (!plate) return;
    const m = menuRef.current;
    setPlace({ seat: target, ...adjustMenu(target, placeBesidePlate(placement(target), plate, m.offsetWidth, m.offsetHeight, innerWidth, innerHeight), m.offsetHeight) });
  }, [target, mySeat, desk, keyOf, placement, adjustMenu]);

  const fire = async (kind: FxKind) => {
    if (!enabled) return;
    unlockAudio();
    menu.touch();
    const same = menu.guard();
    setPressed((p) => ({ kind, n: (p?.n ?? 0) + 1 }));
    if (holdRef.current || !isFxReady()) menu.flash("已送出"); // 要等一下才播的先說收到了；被擋（冷卻、失敗）下面會換成原因
    const r = await sendSocialFx(kind, target);
    if (!same() || (!r.ok && r.reason === "stale")) return; // 舊 session 的結果：不出任何提示
    menu.touch();
    if (r.ok) return;
    if (r.reason === "closed") return menu.close(); // 這一桌已經結束：收起選單就好，不跳錯誤
    const sec = Math.ceil((r.leftMs ?? 0) / 1000);
    menu.flash(r.reason === "busy" ? "送出中…" : r.reason === "cooldown" ? `冷卻中，還要 ${sec} 秒`
      : r.reason === "target_protected" ? `對方剛被打過，還要 ${sec} 秒` : r.reason === "target_arranging" ? "理牌中"
      : r.reason === "failed" ? "送出失敗" : "先選一位玩家");
  };

  const who = players.find((p) => p.seat === target);
  const blocked = useFxBlocked(who?.id);
  const pos = place && place.seat === target ? place : null;
  const open = enabled && target != null && target !== mySeat && !!who;
  const tip = open ? note : null;
  const tipSeat = tip ? target : deny?.seat ?? null;
  const tipText = tip ?? deny?.text ?? null;
  const tipPlate = tipSeat != null ? rectOf(`[data-fx-seat="${keyOf(tipSeat)}"]`) : null;
  const tipAt = tipPlate ? noteUnderPlate(tipPlate, noteBelow?.(tipSeat!) ?? null) : null;
  return (
    <>
      <div ref={layerRef} className="mjfx-layer" data-fx-layer />
      {open && (
        <div ref={menuRef} className={`mjfx-menu ${desk ? "d" : "m"} col`} data-fx-menu={target} data-fx-side={pos?.arrowSide}
          role="group" aria-label={`丟特效給 ${who.name}`} style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }} onPointerDown={menu.touch}>
          {pos && <i className={`arr ${pos.arrowSide}`} style={{ top: pos.arrow }} aria-hidden="true" />}
          <div className="kinds">
            {MENU_ORDER.map((k) => {
              const left = socialFxCooldownLeft(k, now);
              return (
                <button type="button" key={k} data-fx-kind={k} data-fx-pressed={pressed?.kind === k ? pressed.n : undefined} onClick={() => fire(k)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={FX_ICON[k]} alt="" />
                  <span>{FX_LABEL[k]}</span>
                  {left > 0 && <b className="cd" data-fx-cd>{Math.ceil(left / 1000)}</b>}
                </button>
              );
            })}
          </div>
          <div className="block">
            <span id={`scfx-block-${target}`}>關閉互動</span>
            <button type="button" role="switch" aria-checked={blocked} aria-labelledby={`scfx-block-${target}`} data-fx-block={who.id}
              className={`mjp-switch ${blocked ? "on" : ""}`} onClick={() => { menu.touch(); setFxBlocked(who.id, !blocked); }}>
              <i />
            </button>
          </div>
        </div>
      )}
      {tipText && tipAt && (
        <p className="mjfx-note" data-fx-note={tipText === deny?.text && !tip ? "deny" : "menu"} role="status" style={{ left: tipAt.left, top: tipAt.top, width: tipAt.width }}>
          {tipText}
        </p>
      )}
    </>
  );
}
