"use client";
// 十三支的聊天與互動（小宜〈十三支共用聊天互動 v1〉§2～5）：用三款共用的 SocialChatDock、SocialFxMenu，這裡只交十三支的錨點和規則。
//   phase：
//   聊天鈕：三款共用的右下圓鈕（components/social/chatFab.css；小宜〈三款遊戲 iPhone UI 修正規格 v1〉P2、A3），三個階段同一個位置，這裡不再量
//   ・table（等其他人、亮牌）：聊天室右緣貼右家牌列左緣 −8、下緣在聊天鈕上面 8、往上到 ≡ 鈕下方（規格 P3，不再蓋左家）；泡泡貼四家名牌（§3）；點名牌丟道具，還在理牌的人只出「理牌中」
//   ・arrange（理牌）：聊天室右緣貼右欄；泡泡疊在聊天鈕上方、帶頭像（LINE 大頭照，沒有就名字第一個字）；不能丟、不播收到的特效
//   ・result（本局結算）：聊天室右緣對齊聊天鈕右緣；按「查看牌桌」時照牌桌的位置；不顯示泡泡、不能丟、特效層清空
//   hold：全壘打、場內全壘打播放中，收到的互動先排著，播完照順序補播；牌型大字、打槍時不等
// 即時事件：伺服器把 mj_chat、mj_effect 送到自己的座位頻道（join.channel，useThirteenRoom 已經訂閱那個頻道收 th_ 事件）。
//   這裡不改 useThirteenRoom：同一個頻道物件上另外掛 mj_chat、mj_effect 兩個監聽（Supabase 同名頻道回傳同一個物件）；
//   useThirteenRoom 重建頻道（斷線、換房）時，下一輪檢查會在新的物件上再掛一次（每個物件只掛一次）
// 換階段（理牌 → 牌桌 → 結算）時這個元件會換位置重掛：聊天狀態不清，離開房間（卸載後沒有再掛回來）才清空
import { useCallback, useEffect, useState } from "react";
import { getRealtimeClient } from "@/lib/realtime/client";
import { bindSocialChat, receiveSocialChat, socialChatSession, subscribeSocialChatClosed, type SocialChatSession } from "@/lib/social/chatClient";
import { receiveSocialFx } from "@/lib/social/fx/transport";
import type { ChatMessage, EffectEvent } from "@/lib/social/events";
import { isDesk, rectOf, type Box } from "@/lib/social/anchors";
import type { MenuPlacement, SocialMenuPlace } from "@/lib/social/fx/place";
import SocialChatDock, { type SocialDockLayout, type StackPlace } from "@/components/social/SocialChatDock";
import SocialFxMenu from "@/components/social/SocialFxMenu";
import { bindChatLog, setChatLogOpen } from "@/components/social/chatLog";
import { useSocialChatFeed } from "@/components/social/useSocialChatFeed";
import { preloadFxGently } from "@/lib/social/fx/index";
import { preloadRevealFx } from "../thirteen/ThRevealFx";
import { preloadSfx } from "../thirteen/sfx";
import type { ThJoin } from "../thirteen/useThirteenRoom";

/** 丟道具素材理牌時就在背景載（老馬 2026-12-04：原本送出後才載，開始比牌時按鈕還是灰的）。
 *  先後：牌面（preloadRevealFx 裡等）→ 亮牌圖 → 亮牌音效 → 丟道具素材，慢速網路下亮牌不會被丟道具擠到後面。載過了直接回來 */
const preloadToss = () => preloadFxGently(preloadRevealFx().then(preloadSfx));

export type ThSocialPhase = "table" | "arrange" | "result";
export const CHAT_URL = "/api/thirteen/chat";
export const EFFECT_URL = "/api/thirteen/effect";
const historyUrl = (roomId: string) => `/api/thirteen/chat/history?roomId=${encodeURIComponent(roomId)}`;

/** 座位 → 共用名牌的 data-fx-seat（相對自己）：自己 b、右家 r、對家 t、左家 l */
export const plateKey = (seat: number, mySeat: number) => (["b", "r", "t", "l"] as const)[(((seat - mySeat) % 4) + 4) % 4];
/** 選單位置（§4-1）：左家放名牌右邊、右家放左邊，垂直置中；對家放左邊、上緣對齊 */
export const menuPlacement = (key: string): MenuPlacement =>
  key === "l" ? { side: "right", align: "center" } : key === "r" ? { side: "left", align: "center" } : { side: "left", align: "top" };

const GAP = 7;
/** 泡泡（§3）：左家、右家、自己在名牌上方往上疊；對家在名牌左側往下疊 */
export function tableStack(key: string, p: Box, vw: number, vh: number): StackPlace {
  if (key === "t") return { pos: { right: vw - p.left + GAP, top: p.top }, dir: "down", align: "end" };
  if (key === "r") return { pos: { right: vw - p.right, bottom: vh - p.top + GAP }, dir: "up", align: "end" };
  return { pos: { left: p.left, bottom: vh - p.top + GAP }, dir: "up", align: "start" };
}

/** 三個階段的版面（量好的框進來、算出位置；ThSocial 每次重排呼叫，測試直接餵數字） */
export type Measured = {
  vw: number; vh: number;
  /** ≡ 鈕 */ menu: Box | null;
  /** 自己的名牌（牌桌） */ me: Box | null;
  /** 理牌：右欄、844×390 舞台、送出鈕、手牌（16 張時會伸到右欄下方） */ side: Box | null; stage: Box | null; submit: Box | null; hand: Box | null;
  /** 結算：外框、確認鈕 */ frame: Box | null; ok: Box | null;
  /** 牌桌：右家的牌列加名牌（聊天室右緣貼它的左緣） */ right?: Box | null;
};
export function phaseDock(phase: ThSocialPhase, m: Measured, btn: Box, width: number): { left: number; top: number; bottom: number } | null {
  const top0 = m.menu ? m.menu.bottom + 8 : 8;
  // 牌桌；結算按「查看牌桌」（外框收起，看得到牌桌）時也用這個位置（審伯 iPhone UI 初審 R1：原本回 null，聊天鈕按了沒有聊天室）
  if (phase === "table" || (phase === "result" && !m.frame)) return { left: (m.right ? m.right.left : btn.right) - 8 - width, top: top0, bottom: btn.top - 8 };
  if (phase === "arrange") {
    if (!m.side) return null;
    const left = m.side.right - width;
    // 不蓋手牌：手牌伸進聊天室的範圍（16 張）就停在手牌上緣上面（小宜稿是 13 張，手牌到不了右欄）
    const handTop = m.hand && m.hand.right > left ? m.hand.top : Infinity;
    return { left, top: top0, bottom: Math.min(btn.top, handTop) - 6 };
  }
  return m.frame ? { left: btn.right - width, top: m.frame.top + 56, bottom: btn.top - 8 } : null;
}

/** 好幾個元素合起來的範圍 */
function unionOf(sel: string): Box | null {
  const rs = [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
  return rs.length ? { left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)), right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)) } : null;
}
function measure(): Measured {
  return {
    vw: window.innerWidth, vh: window.innerHeight, menu: rectOf(".th-menu .mjm-menu"), me: rectOf('[data-fx-seat="b"]'),
    side: rectOf(".th-side"), stage: rectOf(".th-arr-stage"), submit: rectOf(".th-btn-submit"), hand: unionOf(".th-hand .th-card"),
    frame: rectOf(".gr:not(.peek) .gr-in"), ok: rectOf(".gr:not(.peek) .gr-btn"),
    right: unionOf('.th-table [data-th-pos="right"] .th-seat2 img, .th-table [data-th-pos="right"] [data-fx-seat]'),
  };
}

// ---- 這一場的聊天狀態：重掛時不清，卸載後 1.5 秒沒有再掛回來才清（離開房間） ----
let mounted = 0;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;
function useSession(s: SocialChatSession | null) {
  const key = s ? `${s.account}|${s.roomId}|${s.roomCode}|${s.myId}|${s.mySeat}` : "";
  useEffect(() => {
    if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
    mounted++;
    return () => {
      mounted--;
      if (mounted > 0) return;
      releaseTimer = setTimeout(() => { releaseTimer = null; if (mounted === 0) { bindSocialChat(null); bindChatLog(null); setChatLogOpen(false); } }, 1500);
    };
  }, []);
  useEffect(() => { if (s) bindSocialChat(s); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- key 已涵蓋 s 的每個欄位
}

// ---- 座位頻道上的 mj_chat、mj_effect ----
type Ch = ReturnType<ReturnType<typeof getRealtimeClient>["channel"]>;
const hooked = new WeakSet<Ch>();
function useSeatChannel(join: ThJoin) {
  useEffect(() => {
    if (!join.channel) return;
    const sb = getRealtimeClient(); // 頻道在頻道專用連線上（方案 B 卡 M2），不在登入連線
    const topic = `realtime:${join.channel}`;
    const hook = () => {
      // 頻道由 useThirteenRoom 建立和訂閱；還沒建立（子元件的 effect 比頁面的早跑）就等下一輪
      const ch = sb.getChannels().find((c) => c.topic === topic);
      if (!ch || hooked.has(ch)) return;
      hooked.add(ch);
      ch.on("broadcast", { event: "mj_chat" }, ({ payload }) => {
        const p = payload as { playerId?: string; message?: ChatMessage } | null;
        const s = socialChatSession();
        if (p?.message && s) receiveSocialChat(p.message, p.playerId, s.roomCode);
      });
      ch.on("broadcast", { event: "mj_effect" }, ({ payload }) => {
        const p = payload as { playerId?: string; effect?: EffectEvent } | null;
        const s = socialChatSession();
        // 換房後同一個分頁的 playerId 不變：舊房頻道晚到的不能播在新房，所以連房間一起比
        if (p?.effect && s && s.roomId === join.roomId && p.playerId === s.myId) receiveSocialFx(p.effect);
      });
    };
    hook();
    const t = setInterval(hook, 1000);
    return () => clearInterval(t);
  }, [join.channel, join.roomId]);
}

function useDesk(): boolean {
  const [desk, setDesk] = useState(() => typeof window !== "undefined" && isDesk(window.innerWidth, window.innerHeight));
  useEffect(() => {
    const f = () => setDesk(isDesk(window.innerWidth, window.innerHeight));
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return desk;
}

/** 最後一局送聊天被伺服器拒絕、或寬限時間到了之後，玩家聊天室標題列的字 */
export const LAST_READONLY = "本場已結束，僅能觀看";
/** 最後一局關房後伺服器還收聊天的時間：settleAt 之後這麼久（同 lib/thirteen/server.ts LAST_HAND_FX_GRACE_MS，那支只在伺服器） */
export const LAST_CHAT_GRACE_MS = 3000;

/** 大老二牌桌自己的版面（同 SocialDockLayout，座位換成相對位置） */
export type SocialTableLayout = {
  dock: (btn: Box, width: number) => { left: number; top: number; bottom: number };
  stack: (key: string) => StackPlace | null;
  stackCeil: (key: string) => number | null;
  stackFloor: (key: string) => number | null;
};

export default function ThSocial({ phase, join, account, guest, watching = false, players, hand, revealed = false, hold = false, last = false, sendUntil = null, canToss = true, chatUrl = CHAT_URL, effectUrl = EFFECT_URL, historyUrlOf = historyUrl, historyEmptyOn403 = false, fxKey, tableLayout, placementOf = menuPlacement, adjustMenu, preloadFx = preloadToss }: {
  phase: ThSocialPhase;
  join: ThJoin;
  /** 登入帳號 id */
  account: string;
  /** 訪客：只看得到聊天室、不能發、不能丟 */
  guest: boolean;
  /** 觀戰者：看得到聊天、泡泡、互動特效，不能發、不能丟（join 的 playerId 是 "*spectators"、channel 是自己的觀戰頻道、seat 是被看那位的座位） */
  watching?: boolean;
  /** 四家（submitted＝已送出三墩；還在理牌的人不能丟） */
  players: { id: string; name: string; seat: number; submitted: boolean; avatarUrl?: string | null }[];
  /** 換局就收起選單（第幾局） */
  hand: number;
  /** 已經在亮牌：沒有人在理牌了 */
  revealed?: boolean;
  /** 全壘打、場內全壘打播放中 */
  hold?: boolean;
  /** true＝整場最後一局的比牌（老闆 12-07 選 B）：房間亮牌就關，聊天鈕、聊天室照樣掛，已收到的訊息留著、不讀聊天紀錄（已經刪了）；
   *  伺服器還收（比牌後寬限，老柯 feat/th-chat-grace）就照常送；一被拒（410 room_closed）或過了 sendUntil 就改成只能看 */
  last?: boolean;
  /** 最後一局：伺服器收聊天到什麼時候（本機時間；寬限過了伺服器回 404，前端分不出來，所以照時間收起輸入） */
  sendUntil?: number | null;
  /** false＝拿不到四家的 playerId（最後一局重新整理）：只收不送 */
  canToss?: boolean;
  /** 撿紅點（盤點 F1，2026-12-09）：聊天、互動、聊天紀錄的網址；不給＝十三支的 */
  chatUrl?: string;
  effectUrl?: string;
  historyUrlOf?: (roomId: string) => string;
  /** 撿紅點觀戰頁：讀聊天紀錄回 403（還沒被同意、全部被收回）當成沒有紀錄，只列即時收到的；不給＝十三支照舊 */
  historyEmptyOn403?: boolean;
  /** 撿紅點（盤點 F2）：座位 → 名牌 data-fx-seat（撿紅點名牌用絕對座位號）；不給＝十三支的相對位置 b／r／t／l。泡泡往哪邊疊照舊看相對位置 */
  fxKey?: (seat: number) => string;
  /** 大老二（決策 167）：牌桌的聊天室、泡泡位置，選單放哪一邊、再挪到哪；key 是相對位置 b／r／t／l。不給＝十三支的。要傳固定的物件和函式 */
  tableLayout?: SocialTableLayout;
  placementOf?: (key: string) => MenuPlacement;
  adjustMenu?: (key: string, at: SocialMenuPlace, h: number) => SocialMenuPlace;
  /** 撿紅點：丟道具素材怎麼預先載（撿紅點不用十三支的亮牌圖和音效，不給就會先下載那 2.8MB 才載丟道具）；不給＝十三支的 */
  preloadFx?: () => Promise<boolean>;
}) {
  const desk = useDesk();
  const mySeat = join.seat;
  useSession(account ? { account, roomId: join.roomId, roomCode: join.code, myId: join.playerId, mySeat, chatUrl } : null);
  useSeatChannel(join);
  useEffect(() => { void preloadFx(); }, [preloadFx]);
  // 最後一局送出被拒的那一房（換房就不算）
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => (last ? subscribeSocialChatClosed(() => setRefused(join.roomId)) : undefined), [last, join.roomId]);
  const [expired, setExpired] = useState<number | null>(null); // 已經過了的 sendUntil
  useEffect(() => {
    if (!last || sendUntil === null) return;
    const t = setTimeout(() => setExpired(sendUntil), Math.max(0, sendUntil - Date.now()));
    return () => clearTimeout(t);
  }, [last, sendUntil]);
  const sendClosed = last && (refused === join.roomId || (sendUntil !== null && expired === sendUntil));
  useSocialChatFeed({ account, roomId: join.roomId, me: join.playerId, historyUrl: last ? null : historyUrlOf(join.roomId), keepOnClose: last, emptyOn403: historyEmptyOn403 });

  const own = phase === "table" ? tableLayout : undefined, rel = (seat: number) => plateKey(seat, mySeat);
  const layout: SocialDockLayout = own ? {
    dock: own.dock, stack: (seat) => own.stack(rel(seat)), stackCeil: (seat) => own.stackCeil(rel(seat)), stackFloor: (seat) => own.stackFloor(rel(seat)),
  } : {
    dock: (btn, width) => phaseDock(phase, measure(), btn, width),
    stack: (seat, btn) => {
      if (phase === "result") return null;
      const vw = window.innerWidth, vh = window.innerHeight;
      // 理牌：聊天鈕上方往上疊；右緣對齊右欄右緣（貼聊天鈕右緣的話，長一點的訊息會蓋到 16 張手牌的最後幾張）
      if (phase === "arrange") { const side = rectOf(".th-side"); return btn && side ? { pos: { right: vw - side.right, bottom: vh - btn.top + 6 }, dir: "up", align: "end" } : null; }
      const key = plateKey(seat, mySeat), p = rectOf(`[data-fx-seat="${fxKey ? fxKey(seat) : key}"]`);
      return p ? tableStack(key, p, vw, vh) : null;
    },
    stackCeil: () => (phase === "arrange" ? rectOf(".th-btn-submit")?.bottom ?? null : null),
  };
  const initials = Object.fromEntries(players.map((p) => [p.seat, Array.from(p.name)[0] ?? ""]));
  const avatars = Object.fromEntries(players.map((p) => [p.seat, p.avatarUrl ?? null])); // 理牌泡泡頭像用名牌同一張 LINE 大頭照（老闆 12-06）

  const keyOf = useCallback((seat: number) => (fxKey ? fxKey(seat) : plateKey(seat, mySeat)), [mySeat, fxKey]);
  const placement = useCallback((seat: number) => placementOf(plateKey(seat, mySeat)), [mySeat, placementOf]);
  const adjust = useCallback((seat: number, at: SocialMenuPlace, h: number) => (adjustMenu ? adjustMenu(plateKey(seat, mySeat), at, h) : at), [mySeat, adjustMenu]);
  const arranging = useCallback((seat: number) => (!revealed && players.find((p) => p.seat === seat)?.submitted === false ? "理牌中" : null), [revealed, players]);
  const thinkBelow = useCallback((seat: number) => {
    const plate = rectOf(`[data-fx-seat="${keyOf(seat)}"]`), think = rectOf(`[data-gp-thinking="${seat}"]`);
    return plate && think && think.top >= plate.bottom - 1 ? think : null; // 只有對家的思考中泡泡在名牌下面
  }, [keyOf]);

  return (
    <>
      <SocialChatDock canSend={!guest && !watching && !sendClosed} guest={guest} desk={desk} layout={layout} bubbles={phase !== "result"} oneStack={phase === "arrange"}
        initials={initials} avatars={avatars} mySeat={mySeat} phase={phase} readOnlyText={sendClosed && !guest && !watching ? LAST_READONLY : undefined} />
      {/* 結算也掛著、只是不能丟（enabled＝false）：亮牌中正在播的、排隊的特效照常播完（阿妍〈十三支丟道具沒反應〉2026-11-27） */}
      {(phase === "table" || phase === "result") && (
        <SocialFxMenu players={players} mySeat={mySeat} enabled={!guest && !watching && canToss && phase === "table"} desk={desk} hand={String(hand)} roomId={join.roomId} effectUrl={effectUrl}
          keyOf={keyOf} placement={placement} adjustMenu={adjust} blockedReason={arranging} noteBelow={thinkBelow} hold={hold} preload={preloadFx} />
      )}
    </>
  );
}
