"use client";

import { viewersFrom } from "@/components/spectate/useSpectateRoomFeed";
import type { SpectateViewers } from "@/lib/spectate/client";
import { useState, useEffect, useRef, useCallback } from "react";
import { getRealtimeClient } from "@/lib/realtime/client";
import { tileKey, sortTiles } from "@/lib/mahjong/tiles";
import type { Tile } from "@/lib/mahjong/tiles";
import { FlowerTracker, gameKeyOf } from "@/lib/mahjong/flowerTracker";
import { FlowerAnimGuard } from "@/lib/mahjong/flowerAnimGuard";
import { safeHand } from "@/lib/mahjong/handOrder"; // 和觀戰畫面共用同一個手牌排序
import { AutoDrawer, canAutoDraw, classifyDrawError, type DrawOutcome } from "@/lib/mahjong/autoDraw";
import { EyeDrawGate, StateRequestGate, canDiscardNow, ownConcealedKongMelds, readyAfterNextGame } from "@/lib/realtime/stateSync";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/realtime/syncPolicy";
import { EYE_DRAW_MS, FLOWER_FX_MS, FLOWER_STAGGER_MS } from "@/lib/mahjong/pace";
import { MJ_CLIENT_HEADER, MJ_CLIENT_CAPS } from "@/lib/mahjong/clientCaps";
import { OpeningSession, calibrateOpening, isDealRecord, openingActive, openingFromState, type MjOpening } from "@/components/mahjong/opening/realDeal";
import { polledDrawnTileId, swapFromState, reduceSwapHand, swapActApplied, swapDonePlayers, reduceSwapPublic, type SwapActBody, type SwapAuthority, type MjSwapLive, type MjSwapMine, type SwapHandMsg, type SwapPublicMsg, type SwapStateMsg } from "@/components/mahjong/opening/swapLive";

import type { HandStats, Meld, ScoreResult, RoomSettings, RoundInfo, Settlement, WaitTile, WinFx } from "@/lib/mahjong/gameState";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { closedFromEvent, closedFromResponse, type RoomClosedInfo } from "./roomClosed";
import { authHeaders, mjStorage } from "@/lib/account/clientAuth";
import { receiveFx, setFxRoom, type FxEvent } from "@/lib/mahjong/fx/transport";
import { receiveChat, type ChatMessage } from "@/lib/mahjong/chatClient";
import { chiKinds, forbidBy } from "@/lib/mahjong/chiForbid";
import { kickEventOf, kickOutcome, parseBody, type KickEvent, type KickResult } from "@/components/gameLobby/kick";

/** 兩組按鈕一樣（種類和牌都一樣）：沿用舊的，不換掉陣列 */
function sameActions(a: { type: string; tiles?: Tile[] }[], b: { type: string; tiles?: Tile[] }[]): boolean {
  const sig = (xs: { type: string; tiles?: Tile[] }[]) => xs.map((x) => `${x.type}:${(x.tiles ?? []).map((t) => t.id).join(".")}`).join("|");
  return sig(a) === sig(b);
}

function getMjId(): string {
  if (typeof window === "undefined") return "";
  // 遊客分頁各自一個玩家 id（localStorage 是所有分頁共用）
  const store = mjStorage();
  let id = store.getItem("mj_pid");
  if (!id) {
    id = Math.random().toString(36).slice(2, 10);
    store.setItem("mj_pid", id);
  }
  return id;
}

/** 「這一回合」的識別：第幾圈第幾局連幾＋牌牆剩幾張＋摸進的牌。牌牆張數在一局內只會變少，
 *  所以同一局每次摸牌都不同；牌 id 每局重複使用，要靠圈局區分不同局 */
function ownTurnKey(roundInfo: RoundInfo | undefined, wallCount: number, drawnTileId: number | null | undefined): string | null {
  if (drawnTileId == null) return null;
  const game = roundInfo ? `${roundInfo.currentRound}-${roundInfo.currentGame}-${roundInfo.dealerConsecutive}` : "";
  return `${game}|${wallCount}|${drawnTileId}`;
}

async function api<T>(method: "GET" | "POST", path: string, body?: Record<string, unknown>): Promise<T> {
  // 登入房每個動作都要帶登入 token（上線前的舊房不檢查，帶了也沒關係）
  // 前端能力標頭（決策 334）：美國麻將房的開始、同意、下一局，伺服器只放行看得懂換三張的新前端（沒帶＝舊分頁，回 409 client_outdated）
  const opts: RequestInit = { method, headers: { "Content-Type": "application/json", [MJ_CLIENT_HEADER]: MJ_CLIENT_CAPS, ...(await authHeaders()) } };
  if (body && method === "POST") opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(text || `API error ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** 伺服器說這個分頁是舊版（409 client_outdated：美國麻將房要新版才能開始／同意／下一局）→ 畫面提示 CLIENT_OUTDATED_MSG */
export const CLIENT_OUTDATED_MSG = "請重新整理網頁";
export function isClientOutdated(err: unknown): boolean {
  return (err as { status?: number } | null)?.status === 409 && /"client_outdated"/.test(String((err as Error | null)?.message ?? ""));
}

/** 伺服器的新玩法凍結開關（409 rules_frozen，回退用）：回伺服器給的中文提示；不是凍結＝null */
export function rulesFrozenMessage(err: unknown): string | null {
  if ((err as { status?: number } | null)?.status !== 409) return null;
  try {
    const b = JSON.parse(String((err as Error | null)?.message ?? "")) as { reason?: string; error?: string };
    return b.reason === "rules_frozen" && b.error ? b.error : null;
  } catch { return null; }
}

/** 補花特效的一顆膠囊：key 每次播放都換（同一家 1 秒內又補到時接續、重新播）；delay 秒 */
export interface MjFlowerFx {
  key: number;
  seat: number;
  tiles: Tile[];
  delay: number;
  /** 膠囊要停留多久（含一張一張跳出來的時間），ms */
  holdMs: number;
}

/** 開局動畫認局用：本人發牌順序（牌的 id，每局洗牌都不同） */
const dealKeyOf = (d: { order: Tile[] }) => d.order.map((t) => t.id).join(",");
/** 慢慢摸牌時也照常即時處理的事件：摸到的牌本身、剩餘張數和補花。
 *  mj_opponent_hands 不在這裡：它是別家（可能是正在慢慢摸牌的那家）打出後的權威快照，要跟著排隊，
 *  不能搶先套用、提早洩漏「這家已經打出了」（見 pendingEyeRevealSeatRef 的說明） */
const SLOW_DRAW_PASS = new Set(["mj_draw_tile", "mj_draw"]);
/** 摸牌回應回來後，摸牌事件還沒到：等這麼久就先用回應裡的那張牌放進手牌 */
const DRAW_BACKFILL_MS = 300;
/** 摸牌 API 的回應（app/api/mahjong/draw/route.ts） */
type DrawResponse = { drawnTile?: Tile | null; canWin?: boolean; autoWin?: boolean; addKongOptions?: number[]; flowerRob?: boolean; autoDiscarded?: unknown };
/** 成功後一定會收到自己的手牌事件的動作 */
const CLAIM_ACTIONS = new Set(["chi", "pong", "kong", "add_kong"]);
/** 摸牌、吃碰槓成功後這麼久都沒收到自己的手牌事件：補抓一次完整狀態（花、槓的選項、吃碰後的手牌） */
const MY_EVENT_REFETCH_MS = 1500;
const SLOW_DRAW_MS = 800;
/** 眼牌者摸牌：翻到正面後一律再停 1 秒，才自動打出或進結算 */
const SLOW_DRAW_PAUSE_MS = 1000;
/** 別家眼牌摸牌：翻完至少再看這麼久才放行打出（平常 mj_draw 起算的 EYE_PACE_MS 就夠，只有打出事件晚到才會拉長） */
const OPP_FLIP_LOOK_MS = 200;
/** 收到「輪到我、沒人能吃碰」（mj_turn_advance）後這麼久內開始該摸牌，就不等 AutoDrawer 的 DRAW_FIRST_MS 直接摸（決策 269） */
const TURN_ADVANCE_FRESH_MS = 2000;
/** 牌局節奏：直接拿伺服器 lib/mahjong/pace.ts 的數字，不要在這裡另外寫一份常數（老闆 2026-11-07 調過一次節奏，兩邊曾經對不齊） */
const EYE_PACE_MS = EYE_DRAW_MS;
const FLOWER_PACE_MS = FLOWER_FX_MS;
const FLOWER_STAGGER_PACE_MS = FLOWER_STAGGER_MS;
/** 輪詢看到的剩餘等待最多顯示這麼久（伺服器最多也只等 4 秒） */
const PACE_NOTE_MAX_MS = 4000;
/** 吃碰槓提示（小宜 2026-10-17 方向 C）播放時間 */
const CLAIM_FX_MS = 750;
let claimNoticeSeq = 0;
/** 眼牌者送出摸牌後，等摸到的牌（事件或 API 回應）最多等多久；正常幾百毫秒就到 */
const SLOW_DRAW_WAIT_MS = 6000;

export interface MjPlayer {
  id: string;
  name: string;
  seat: number;
  tileCount: number;
  flowers: Tile[];
  discards: Tile[];
  revealed: Meld[];
  isDealer: boolean;
  /** 這位玩家帳號的專屬胡牌特效代號（伺服器依帳號給，公開代號、不含帳號資料）；有的話先預載素材 */
  winFx?: WinFx;
  /** LINE 頭像網址（老柯 2026-10-29：開局時伺服器給，只收 https；訪客、沒頭像是 null） */
  avatarUrl?: string | null;
  /** 正在觀戰這位玩家的人數（老闆 2026-10-30 定案同桌公開；頁面由 state.spectate.counts 補上，名牌旁顯示） */
  viewerCount?: number;
}

/** 結算攤牌用的一家牌（贏家的 hand 不含胡的那張） */
export interface MjHandReveal {
  seat: number;
  name: string;
  hand: Tile[];
  revealed: Meld[];
  flowers: Tile[];
}

/** 贏家：winTile／from／waits 是新版後端才有，舊牌局沒有；winFx＝贏家帳號的專屬胡牌特效代號（自摸時才有） */
export interface MjWinner {
  seat: number;
  name: string;
  score: ScoreResult;
  winTile?: Tile;
  from?: number | null; // 自摸、八仙過海＝null
  waits?: WaitTile[];
  winFx?: WinFx;
}

/** 眼牌的人看到的一家手牌（mj_opponent_hands／state 的 opponentHands） */
export interface MjOpponentHand {
  seat: number;
  hand: Tile[];
  revealed: Meld[];
  drawnTileId: number | null;
}

export interface MjClientState {
  roomCode: string;
  status: "waiting" | "playing" | "finished";
  players: MjPlayer[];
  myId: string;
  mySeat: number;
  myHand: Tile[];
  currentTurn: number;
  dealerSeat: number;
  lastDiscard: { tile: Tile; from: number } | null;
  // 牌桌中間那張大牌：最近打出的一張，一直顯示到下一張打出（被吃碰槓走、換局才拿掉）；伺服器的 lastDiscard 在下一家摸牌後就清掉
  focusDiscard: { tile: Tile; from: number } | null;
  // 牌局節奏（老柯 paceUntil）：補花、眼牌摸牌的特效播放中，四家都在等；顯示「X 摸牌中…」「X 補花中…」「等待中…」
  // flip：別家眼牌摸牌時，翻開的那張（決策 269／271：自己也眼牌時在那家的摸牌格看到翻牌，牌面＝隨後自動打出／自動胡的那張）
  paceNote: { seat: number; kind: "eye" | "flower" | "wait"; flip?: { tile: Tile; win: boolean } } | null;
  availableActions: { type: string; tiles?: Tile[] }[];
  // 搶槓窗口：某家加槓中，等其他家決定要不要搶槓胡
  pendingAddKong: { seat: number; tile: Tile } | null;
  // 我目前的動作按鈕是搶槓胡（顯示「搶槓胡／不搶」）
  robKong: boolean;
  // 七搶一窗口：fromSeat 摸到第 8 張花（tile），robberSeat 有 7 張花在決定要不要搶
  pendingFlowerRob: { robberSeat: number; fromSeat: number; tile: Tile } | null;
  // 我目前的動作按鈕是七搶一（顯示「七搶一／不搶」）
  robFlower: boolean;
  // 已宣告地聽的座位（公開）：第一輪宣告眼牌的人由伺服器同時算地聽
  tingSeats: number[];
  // 已宣告眼牌的座位（公開）
  eyeSeats: number[];
  // 這次打牌可以一起宣告眼牌的牌 id（打出後仍聽牌）；空陣列＝現在不能宣告
  eyeOptions: number[];
  // 這次宣告眼牌會同時算地聽（第一輪）
  eyeWithTing: boolean;
  // 剛吃完、輪到我打牌時，不能打的牌型（和吃牌用的兩張湊成順子的牌，例如 "s5"；格式同 tileKind）；空陣列＝沒有限制
  chiForbidden: string[];
  // chiForbidden 是吃還是碰造成的（只用來選提示文字；chiForbidden 是空陣列時沒有意義）
  chiForbiddenBy: "chi" | "pong";
  // 我眼牌時才有：其他三家的手牌（暗槓含牌面）；null＝沒有資料，照舊畫牌背
  opponentHands: MjOpponentHand[] | null;
  // 正在播宣告特效的座位（播完自動移除）；both＝第一輪眼牌同時地聽（MIGI）
  declareFx: { seat: number; both: boolean }[];
  // 正在播補花特效的膠囊（別家補花用，播完自動移除）
  flowerFx: MjFlowerFx[];
  // 自己補花（老闆 2026-11-07 第三次更正）：摸牌格那張花上面要不要冒出「補花」字樣
  flowerLabel: boolean;
  // 補花動畫播完前（老闆 2026-11-08 第三次更正）：true 期間花不能被點、不能打出，見 needsDiscard
  flowerAnimating: boolean;
  // 眼牌後慢慢摸牌：只有眼牌的人自己看得到；tileId＝正在翻的那張，win＝翻開是胡牌（閃金框）
  slowDraw: { tileId: number; win: boolean } | null;
  winner?: MjWinner & { allHands?: MjHandReveal[] };
  // 一炮多響: all winners of this round (seat/name/score per winner).
  // Populated alongside `winner` when multiple players hu on the same discard.
  winners?: MjWinner[];
  wallRemaining: number;
  hostId: string;
  hasDrawn: boolean;
  drawnTileId: number | null;
  /** 別家手牌欄「摸到的那張空一格」用：剛真的摸進一張牌(含槓後、補花後補牌)的座位；吃／碰／槓、打牌後清空
   *  (老闆 2026-11-08 定案，只在前端用事件推出，不從伺服器的張數取模猜) */
  drawnSeat: number | null;
  actionNotice: { seat: number; type: string; key: number } | null;
  // Round system
  roomSettings?: RoomSettings;
  roundInfo?: RoundInfo;
  playerScores?: number[];
  settlement?: Settlement;
  gameOver?: boolean;
  /** 整場打完時每家的胡牌／放槍／自摸次數（老柯 2026-10-17，只有 gameOver 時伺服器才帶） */
  handStats?: HandStats;
  /** 這局剩下的牌牆（牌庫），依摸牌順序、第 0 張是下一張要摸的；只有一局結束時伺服器才帶（老柯 2026-10-17） */
  remainingWall?: Tile[];
  // Dice / door
  dice?: [number, number, number];
  doorSeat?: number;
  // Next-game ready check
  nextGameReady?: string[];
  nextGameAllReady?: boolean;
  // Leave request (離開需他家同意)
  leaveRequest?: {
    requesterId: string;
    requesterName: string;
    requesterSeat: number;
    approvedCount?: number;
    deniedCount?: number;
  };
  leaveResult?: "granted" | "denied" | null;
  /** 觀戰（老柯〈觀戰模式-前後端對接格式〉5.2、5.3）：每位玩家（playerId）被幾個人觀戰，同桌公開；舊伺服器沒有 */
  spectatorCounts?: Record<string, number>;
  /** 觀戰申請／同意／收回有變化就加 1（mj_spectate_request、mj_spectators）：申請卡和觀戰管理看到變化就重抓清單 */
  spectateTick?: number;
  /** 開局動畫（決策 334／350，本人視角）：伺服器帶了原始發牌（mj_deal_hand.deal）才有；播完清成 null。播完前莊家不能打牌（openingActive） */
  opening?: MjOpening | null;
  /** 美國麻將換三張（決策 334 第二批，components/mahjong/opening/swapLive.ts）：換牌中才有；換完清成 null。換牌中不能打牌 */
  swap?: MjSwapLive | null;
  /** 換三張：自己蓋出、拿到的牌（私人 mj_swap_hand） */
  swapMine?: MjSwapMine | null;
  /** 換完後莊家最早能打的時間（performance.now；最後一家拿牌的動畫播完，和伺服器 paceUntil 一致）；0＝不擋 */
  swapReadyAt?: number;
}

/** 換牌中、或換完但最後一家拿牌的動畫還沒播完：不能打牌（伺服器換牌中回 409） */
export const swapBlocking = (s: Pick<MjClientState, "swap" | "swapReadyAt">, now: number) => !!s.swap || now < (s.swapReadyAt ?? 0);

export { getMjId };

/** join 回應（登入房才有 playerId、privateChannel） */
/** 開局確認（老柯〈麻將開局確認 API〉2026-11-20）：房主按開始後 10 秒內四家都同意才發牌；id＝這一輪的編號（同意、取消都要帶）；deadline、serverNow 是伺服器毫秒 */
export interface MjStartConfirm { id: string; startedBy: string; readyIds: string[]; seatIds: string[]; deadline: number; serverNow: number }
/** 上一次開局確認為什麼沒開成（timeout＝有人沒按、host＝房主取消、seats_changed＝有人退出、suspended＝有人被暫停）；房主重按或開局後＝null */
export interface MjLastStartConfirm { reason: "timeout" | "host" | "seats_changed" | "suspended" | "cancelled"; missingIds: string[]; at: number; by?: string }
export interface MjConfirmInfo { startConfirm: MjStartConfirm | null; lastStartConfirm: MjLastStartConfirm | null; clockSkew: number }

export interface MjJoinInfo {
  roomId: string;
  playerId?: string;
  privateChannel?: string;
}

export function useMahjong(
  roomCode: string,
  playerName: string,
  // 登入房：401＝登入失效、403＝這個座位不是你的
  onAuthError?: (status: 401 | 403) => void
) {
  // 登入房：同一個 LINE 帳號換裝置再加入時，伺服器會回原本那台的玩家 id，之後一律用它
  const [myId, setMyId] = useState(getMjId);
  // 登入房：手牌等私人事件改走本人的座位頻道（名稱只從 join 回應或 state 的 myChannel 拿）
  const [privateChannel, setPrivateChannel] = useState<string | null>(null);
  const myIdRef = useRef(myId);
  myIdRef.current = myId;
  // 房主踢人的推播（老闆 2026-12-02）：被踢的是我 → 頁面回大廳；別人 → 畫面上方一條提示
  const [kickEvent, setKickEvent] = useState<KickEvent | null>(null);
  const kickSeqRef = useRef(0);
  const onAuthErrorRef = useRef(onAuthError);
  onAuthErrorRef.current = onAuthError;

  // 開局確認：一律照 GET state 的 startConfirm、lastStartConfirm（廣播只當「該重抓了」），重新整理也一樣；clockSkew＝伺服器 − 本機
  const [startCfm, setStartCfm] = useState<MjConfirmInfo>({ startConfirm: null, lastStartConfirm: null, clockSkew: 0 });
  // 拿到過一次伺服器的房間快照（GET state）：在這之前 state 只是預設值或 join 回應湊的，開局確認也還不知道（自動換新版用，lib/autoUpdate.ts）
  const [stateLoaded, setStateLoaded] = useState(false);
  const startCfmRef = useRef(startCfm);
  startCfmRef.current = startCfm;

  // 觀戰區（決策 287 F4）：mj_spectators 帶的 viewers（等人畫面的 WatchZone 用）
  // 觀戰區名單記著是哪一房的：換房後不沿用上一房（審伯 F4 R1）
  const [viewersAt, setViewersAt] = useState<{ rid: string; v: SpectateViewers } | null>(null);
  const vwSeqRef = useRef(0); // mj_spectators 廣播收過幾次
  const [state, setState] = useState<MjClientState>({
    roomCode,
    status: "waiting",
    players: [],
    myId,
    mySeat: -1,
    myHand: [],
    currentTurn: -1,
    dealerSeat: 0,
    lastDiscard: null,
    focusDiscard: null,
    paceNote: null,
    availableActions: [],
    pendingAddKong: null,
    robKong: false,
    pendingFlowerRob: null,
    robFlower: false,
    tingSeats: [],
    eyeSeats: [],
    eyeOptions: [],
    eyeWithTing: false,
    chiForbidden: [],
    chiForbiddenBy: "chi",
    opponentHands: null,
    declareFx: [],
    flowerFx: [],
    flowerLabel: false,
    flowerAnimating: false,
    slowDraw: null,
    wallRemaining: 0,
    hostId: "",
    hasDrawn: false,
    drawnTileId: null,
    drawnSeat: null,
    actionNotice: null,
  });

  const [roomId, setRoomId] = useState<string>("");
  const channelRef = useRef<RealtimeChannel | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  useEffect(() => setFxRoom(roomId), [roomId]);
  const discardingRef = useRef(false);
  // 房間已關閉（整場打完或解散後刪房）：顯示「這場已結束」，不再輪詢
  const [closed, setClosed] = useState<RoomClosedInfo | null>(null);
  // 座位頻道收到的自己的手牌通知（收到就記、排隊中也算；過時、重送的舊通知不算）：摸牌、吃碰槓後判斷這一次要的通知到了沒
  // （老闆 2026-12-17 摸牌沒摸到、吃下去卡住；審伯 R2：要分事件種類、摸牌要對到同一張牌，不能被別的通知湊數）
  const myRecvRef = useRef({ hand: 0, draw: 0, drawTileId: -1 });
  // 我打出、吃碰槓過幾次：補上的牌之後我已經動過，晚到的摸牌通知就不能把動作前的手牌蓋回來（審伯 R1）
  const myActsRef = useRef(0);
  // 摸牌回應先放進手牌的那一張（等它的摸牌通知；晚到時不重播補花、我動過就不套用）
  const drawBackfillRef = useRef<{ tileId: number; acts: number } | null>(null);
  // 摸牌、吃碰槓後的保險計時器：卸載、換局、房間結束時一律作廢（審伯 R3）
  const guardLifeRef = useRef(0);
  const guardTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  /** 這一輪（life）還有效才排、才執行：送出請求前記下 life，回應回來時已經換局或卸載就不排 */
  const guardLater = useCallback((life: number, ms: number, fn: () => void) => {
    if (guardLifeRef.current !== life) return;
    const t = setTimeout(() => { guardTimersRef.current.delete(t); if (guardLifeRef.current === life) fn(); }, ms);
    guardTimersRef.current.add(t);
  }, []);
  const endGuards = useCallback(() => {
    guardLifeRef.current++;
    guardTimersRef.current.forEach(clearTimeout);
    guardTimersRef.current.clear();
    drawBackfillRef.current = null;
  }, []);
  const closedRef = useRef(false);
  const autoDrawKickRef = useRef<() => void>(() => {}); // 自動摸牌（lib/mahjong/autoDraw.ts）：重連時馬上補摸
  const markClosed = useCallback((info: RoomClosedInfo) => {
    closedRef.current = true;
    endGuards();
    flowerAnimGuardRef.current.invalidate(); // 房間結束：補花動畫如果還沒播完，剩下的計時器都要失效，不能再寫 state（審伯 2026-11-08 必修②）
    // 已經有總分的就不要被沒有總分的蓋掉（例如先收到事件、之後輪詢回 404）
    setClosed((prev) => (prev && prev.players.length > 0 && info.players.length === 0 ? prev : info));
    // 老闆 2026-11-08 必修②：跟上面的 invalidate() 一起歸零，房間關閉畫面雖然會取代整個牌桌，
    // 但轉場那一瞬間也不該留著卡住的 flowerAnimating（一致性；不是卸載，可以寫 state）
    setState((prev) => (prev.flowerAnimating || prev.flowerLabel ? { ...prev, flowerAnimating: false, flowerLabel: false } : prev));
  }, [endGuards]);
  // 自己回合按「過」收起自摸胡／暗槓／加槓按鈕：記下是哪一張摸牌時收起的，輪詢就不再補回。
  // 只對「這一回合」有效：換局、別人出牌／吃碰槓、我重新摸牌都會清掉（牌 id 每局會重複使用）
  const dismissedOwnActionsRef = useRef<string | null>(null);
  // 公開頻道和座位頻道之間不保證到達順序：座位頻道的動作按鈕（吃碰槓胡、槓後補牌）可能比
  // 公開的 mj_discard／mj_action 先到。記下「上一個公開事件之後才收到的按鈕」，公開事件就不要把它清掉
  const freshPrivateActionsRef = useRef(false);
  // 宣告特效：同一個座位同一局只播一次（開新局清空）；第一次拿到牌局狀態時已經眼牌的座位不播（重新整理）
  const playedFxRef = useRef(new Set<number>());
  const fxInitRef = useRef(false);
  // 特效的移除計時器（每個座位一個）：開新局、同座位再播、卸載時都要取消，舊計時器才不會刪掉新局的特效
  const fxTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  // 宣告特效什麼時候播完（每個座位）：同一家正在播宣告特效時，補花膠囊延後到播完再出現
  const declareEndRef = useRef(new Map<number, number>());
  const playDeclareFx = useCallback((seat: number, both: boolean) => {
    if (playedFxRef.current.has(seat)) return;
    playedFxRef.current.add(seat);
    declareEndRef.current.set(seat, Date.now() + (both ? 1900 : 1300));
    setState((prev) => ({ ...prev, declareFx: [...prev.declareFx.filter((f) => f.seat !== seat), { seat, both }] }));
    // 牌桌中央出現→飛進名牌→名牌標示彈出：MIGI 1.41 秒飛到、1.9 秒結束；一般眼牌 0.83 秒飛到、1.3 秒結束
    clearTimeout(fxTimersRef.current.get(seat));
    fxTimersRef.current.set(seat, setTimeout(() => {
      fxTimersRef.current.delete(seat);
      setState((prev) => ({ ...prev, declareFx: prev.declareFx.filter((f) => f.seat !== seat) }));
    }, both ? 1900 : 1300));
  }, []);
  useEffect(() => {
    const timers = fxTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  // 補花特效（小宜 2026-10-16）：只在收到廣播時播，輪詢只記下來不播（重新整理不重播）。
  // 每個座位已經知道的花牌 id（跟著局走，見 FlowerTracker）；事件帶來的花牌和它比對，多出來的就是這次補的
  const flowerTrackerRef = useRef(new FlowerTracker());
  // 自己補花動畫的巢狀 setTimeout 序號保護（審伯 2026-11-08 必修②），見 lib/mahjong/flowerAnimGuard.ts
  const flowerAnimGuardRef = useRef(new FlowerAnimGuard());
  const flowerFxRef = useRef(new Map<number, MjFlowerFx>()); // 正在播的膠囊（同一家 1 秒內又補到時接續）
  const flowerTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const flowerKeyRef = useRef(0);
  const clearFlowerFx = useCallback(() => {
    flowerTimersRef.current.forEach(clearTimeout);
    flowerTimersRef.current.clear();
    flowerFxRef.current.clear();
  }, []);
  const playFlowerFx = useCallback((seat: number, tiles: Tile[], delay: number) => {
    const prevFx = flowerFxRef.current.get(seat);
    const left = (declareEndRef.current.get(seat) ?? 0) - Date.now();
    const allTiles = prevFx ? [...prevFx.tiles, ...tiles] : tiles;
    // 膠囊顯示多久：和伺服器的節奏（lib/mahjong/pace.ts paceMs）同一條公式——張數越多、顯示越久，才看得出一張一張補
    // （老闆 2026-11-07：連續補花要一張一張來，不要一次全部跳出來）
    const holdMs = FLOWER_PACE_MS + FLOWER_STAGGER_PACE_MS * Math.max(0, allTiles.length - 1);
    const fx: MjFlowerFx = {
      key: ++flowerKeyRef.current,
      seat,
      tiles: allTiles,
      delay: Math.max(delay, left > 0 ? left / 1000 : 0),
      holdMs,
    };
    flowerFxRef.current.set(seat, fx);
    setState((prev) => ({ ...prev, flowerFx: [...prev.flowerFx.filter((f) => f.seat !== seat), fx] }));
    clearTimeout(flowerTimersRef.current.get(seat));
    flowerTimersRef.current.set(seat, setTimeout(() => {
      flowerTimersRef.current.delete(seat);
      flowerFxRef.current.delete(seat);
      setState((prev) => ({ ...prev, flowerFx: prev.flowerFx.filter((f) => f.seat !== seat) }));
    }, fx.delay * 1000 + holdMs));
  }, []);
  /** 廣播事件帶來某家的花牌：有新補的花就播。這家還沒記過（剛重新整理）就只記不播 */
  const noteFlowers = useCallback((seat: number, flowers: Tile[]) => {
    const added = flowerTrackerRef.current.onEvent(seat, flowers);
    // 自己摸花已經在手牌最右邊顯示，不用再另外冒一個膠囊收進花牌堆（老闆 2026-11-07 更正：不要額外的收起動畫）
    if (added.length > 0 && seat !== stateRef.current.mySeat) playFlowerFx(seat, added, 0);
    return added; // 自己摸到花時 mj_draw_tile 要用這個順序，在手牌最右邊一張一張顯示（老闆 2026-11-07）
  }, [playFlowerFx]);
  useEffect(() => clearFlowerFx, [clearFlowerFx]);

  // 眼牌後慢慢摸牌（小宜 2026-10-16）：伺服器在同一個請求裡做完「摸牌→自動胡或自動打出」並一次廣播，
  // 所以眼牌的人送出摸牌時，先把收到的事件排隊（摸到的牌、剩餘張數／補花、三家手牌照常即時），
  // 摸到的牌翻開（0.8 秒）後再照原順序套用。只影響眼牌的人自己的畫面，其他三家完全不變。
  // 翻牌從「摸到的牌」到手時開始算（私人事件 mj_draw_tile，或摸牌 API 的回應，哪個先到用哪個），伺服器再慢也一定播完才打出。
  // 保險：兩者都沒到最多排 SLOW_DRAW_WAIT_MS；切到背景、摸牌失敗、卸載都立刻套用；排隊期間不採用輪詢
  // gen：每次開始排隊就加 1。輪詢送出後如果開始過排隊，回應就是過時的，不能套用（見 fetchState）
  // slowTile：已經開始翻的那張（事件和 API 回應都會到，第二個到的不能重新計時）
  // until：這次排隊預定放行的時間（holdAtLeast 用）
  const holdRef = useRef<{ on: boolean; gen: number; queue: (() => void)[]; timer?: ReturnType<typeof setTimeout>; refetch?: () => void; slowTile?: number; until?: number }>({ on: false, gen: 0, queue: [] });
  // 眼牌者的同一次摸牌：API 回應和 mj_draw_tile 只處理先到的那個（後到的在動畫播完、打出套用後才來也不能把牌加回去）
  const eyeDrawRef = useRef(new EyeDrawGate());
  // 我眼牌時，別家也眼牌者摸牌後：這家自動摸打在同一個請求裡做完，opponentHands 的快照拿到的已經是打出後
  // 的狀態（drawnTileId 一律是 null），而且不能胡就是打出剛摸到的那張，手牌內容前後完全沒變、沒有任何畫面
  // 證據能看到摸到了什麼（老闆回報「偶爾看不到別人摸的牌」，尤其對方也眼牌時更容易發生，根因就是這個）。
  // 這裡記下「正在等這家的打出事件」，mj_discard 一到就借用那張牌（打出的＝剛摸到的那張）做一份暫時的揭露
  // 畫面，撐到 mj_opponent_hands 的權威快照套用為止（見下面 mj_draw／mj_discard／mj_opponent_hands）
  const pendingEyeRevealSeatRef = useRef<number | null>(null);
  // 別家眼牌摸牌（決策 269，決策 271 改成只有自己也眼牌時才翻；節奏同觀戰 95714ea）：一般玩家拿不到摸到的牌，但眼牌的人不能胡就自動打出剛摸到的那張，
  // 能胡就自動胡（mj_game_over 的 winTile）。記下「正在等這家」，打出／胡牌事件一到就在那家的摸牌格翻開那張，
  // 排隊照舊從 mj_draw 起算 EYE_PACE_MS 才放行打出，所以不會比本人提早亮牌（本人的私人事件在同一批更前面）
  const pendingEyeFlipSeatRef = useRef<number | null>(null);
  // 收到 mj_turn_advance 且輪到我摸牌的時間（決策 269 C）：伺服器只有在沒人能吃碰時才送這個事件，
  // 所以不用再等 DRAW_FIRST_MS（那 0.25 秒原本是等吃碰按鈕的事件先到），見下面自動摸牌
  const turnAdvanceAtRef = useRef(0);
  // 自己的吃碰槓（有牌面）：老柯 2026-10-29 起公開的 mj_action 不帶別家暗槓牌面，自己暗槓時改用座位頻道 mj_hand_update.myRevealed
  const myRevealedRef = useRef<Meld[] | null>(null);
  const releaseHold = useCallback(() => {
    const h = holdRef.current;
    clearTimeout(h.timer);
    if (!h.on) return;
    h.on = false;
    h.slowTile = undefined;
    const queue = h.queue;
    const refetch = h.refetch;
    h.queue = [];
    h.refetch = undefined;
    // 保險：等的這家沒有打出（例如自動自摸結束整局），不能把揭露記號留到下一次不相干的摸牌
    pendingEyeRevealSeatRef.current = null;
    pendingEyeFlipSeatRef.current = null;
    setState((prev) => (prev.slowDraw || prev.paceNote?.flip ? { ...prev, slowDraw: null, paceNote: prev.paceNote?.flip ? null : prev.paceNote } : prev));
    queue.forEach((fn) => fn());
    refetch?.(); // 排隊期間丟掉的輪詢，停完再抓一次，收斂到伺服器狀態
  }, []);
  const holdFor = useCallback((ms: number) => {
    const h = holdRef.current;
    if (!h.on) h.gen++;
    h.on = true;
    clearTimeout(h.timer);
    h.until = Date.now() + ms;
    h.timer = setTimeout(releaseHold, ms);
  }, [releaseHold]);
  // 元件卸載（離開牌局頁、換房）：自己補花如果還在播，剩下的巢狀計時器要失效，不能在卸載後還寫 state
  // （審伯 2026-11-08 必修②；myGen 捕捉到的號碼跟卸載後的不一樣，setState 前都會先擋下來）
  useEffect(() => () => { flowerAnimGuardRef.current.invalidate(); endGuards(); }, [endGuards]);
  /** 顯示節奏提示 ms 毫秒（新的蓋掉舊的；舊的計時器到了不會清掉新的） */
  const paceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showPace = useCallback((note: NonNullable<MjClientState["paceNote"]>, ms: number) => {
    clearTimeout(paceTimerRef.current);
    setState((prev) => ({ ...prev, paceNote: note }));
    paceTimerRef.current = setTimeout(() => setState((prev) => (prev.paceNote === null ? prev : { ...prev, paceNote: null })), ms);
  }, []);
  useEffect(() => () => clearTimeout(paceTimerRef.current), []);
  // 開局動畫（決策 334／350）：同一局的 mj_game_start 和本人的 mj_deal_hand（帶 deal）都到了才開始播（OpeningSession）
  const openingSessionRef = useRef(new OpeningSession());
  // 同一局的開局動畫只播一次：用本人發牌順序認局（每局洗牌都不同）。讀狀態先接上動畫、開局事件後到（排隊到動畫播完才處理）時，
  // 不能再用處理當下的時間重播一次（莊家會多被擋一整段動畫）；反過來事件先開始播、讀狀態後到也一樣不重來
  const shownDealRef = useRef<string | null>(null); // 已經開始播過的那一局
  const dealKeyRef = useRef<string | null>(null); // 最近一次 mj_deal_hand 的那一局（開局事件那條路的 op 屬於它）
  const openingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(openingTimerRef.current), []);
  /** 開局動畫（或校準後的新版本）生效：莊家擋到 op.until、事件排隊到 op.until、時間到清掉 opening */
  const applyOpening = useCallback((op: MjOpening) => {
    const left = op.until - performance.now();
    holdFor(Math.max(0, left)); // 動畫播完、伺服器期限到之前收到的牌局事件（開局就八仙過海／七搶一的 mj_game_over、七搶一的按鈕）先排隊
    clearTimeout(openingTimerRef.current);
    openingTimerRef.current = setTimeout(() => setState((prev) => (prev.opening?.key === op.key ? { ...prev, opening: null } : prev)), Math.max(0, left));
  }, [holdFor]);
  const startOpening = useCallback((op: MjOpening) => {
    const dk = dealKeyRef.current;
    if (dk && shownDealRef.current === dk) return; // 這一局已經播過（讀狀態先接上了）
    if (op.origin + op.total - performance.now() <= 0 || document.hidden) return; // 在背景（看不到）就不播，照舊打
    if (openingActive(stateRef.current.opening, performance.now())) return; // 讀狀態已經接上同一局的動畫（狀態比私人事件先到）：不重來
    // 開局補花改由動畫演（別家補花膠囊在動畫裡）：舊的開局補花膠囊收掉
    shownDealRef.current = dk;
    clearFlowerFx();
    applyOpening(op);
    setState((prev) => ({ ...prev, opening: op, flowerFx: [] }));
    // 用伺服器的開局期限校準（mj_game_start 沒帶 paceUntil；別家補幾輪花看不到）：另外讀一次 state，只取 paceUntil、serverNow，
    // 不套用其他欄位（排隊中的輪詢照舊等 hold 結束）。讀不到就維持保守的 until（見 realDeal MjOpening）
    const rid = roomIdRef.current, pid = myIdRef.current;
    if (!rid || op.calibrated) return; // 開局事件已經帶了 paceUntil、對準過：不用再讀
    void api<{ gameState?: { paceUntil?: number; serverNow?: number } | null }>("GET", `/api/mahjong/state?roomId=${rid}&playerId=${pid}`).then((data) => {
      const g = data.gameState;
      if (!g?.paceUntil || !g.serverNow) return;
      const cur = stateRef.current.opening;
      if (cur?.key !== op.key) return; // 已經換局或播完
      const next = calibrateOpening(cur, g.paceUntil - g.serverNow, performance.now());
      applyOpening(next);
      setState((prev) => (prev.opening?.key === op.key ? { ...prev, opening: next } : prev));
    }).catch(() => {});
  }, [clearFlowerFx, applyOpening]);
  /** 從狀態接回開局動畫（重新整理、斷線回來；realDeal openingFromState）：已經在播（事件那條路開始的）就不重來；回傳有沒有接上 */
  const resumeSeqRef = useRef(0);
  const resumeOpening = useCallback((gs: { myDeal?: unknown; status?: string; players?: { id: string; seat: number; flowers?: Tile[] }[]; hand?: Tile[]; myDrawnTileId?: number;
    dealerSeat?: number; dice?: [number, number, number]; roomSettings?: RoomSettings } | null, pid: string, leftMs: number): boolean => {
    if (!gs?.myDeal || gs.status !== "playing" || !gs.players || document.hidden) return false;
    if (openingActive(stateRef.current.opening, performance.now())) return true;
    const dk = isDealRecord(gs.myDeal) ? dealKeyOf(gs.myDeal) : null;
    if (dk && shownDealRef.current === dk) return true; // 這一局已經由開局事件播過：不重來
    const mySeat = gs.players.find((p) => p.id === pid)?.seat ?? -1;
    const op = openingFromState({ key: -(++resumeSeqRef.current), deal: gs.myDeal, hand: safeHand(gs.hand ?? []), drawnTileId: gs.myDrawnTileId ?? null,
      flowers: [0, 1, 2, 3].map((s) => gs.players!.find((p) => p.seat === s)?.flowers ?? []), mySeat, dealerSeat: gs.dealerSeat ?? -1, dice: gs.dice,
      ruleOn: !!gs.roomSettings?.diceRule, leftMs, at: performance.now() });
    if (!op || op.origin + op.total <= performance.now()) return false;
    shownDealRef.current = dk;
    clearFlowerFx();
    applyOpening(op);
    setState((prev) => ({ ...prev, opening: op, flowerFx: [] }));
    return true;
  }, [clearFlowerFx, applyOpening]);
  /** 別家眼牌摸牌：打出／胡牌事件到了，在那家的摸牌格翻開這張（排隊已經放行、或在背景就不翻，直接套用） */
  const startOppFlip = useCallback((seat: number, tile: Tile, win: boolean) => {
    if (pendingEyeFlipSeatRef.current !== seat) return;
    pendingEyeFlipSeatRef.current = null;
    const h = holdRef.current;
    if (!h.on || document.hidden) return;
    if ((h.until ?? 0) - Date.now() < SLOW_DRAW_MS + OPP_FLIP_LOOK_MS) holdFor(SLOW_DRAW_MS + OPP_FLIP_LOOK_MS);
    showPace({ seat, kind: "eye", flip: { tile, win } }, Math.max(0, (h.until ?? 0) - Date.now()));
  }, [holdFor, showPace]);
  // 「解散被取消」（有人按了不同意）的紅字提示 3 秒後自動收掉（再發起新的投票時 mj_leave_request 也會清掉）
  useEffect(() => {
    if (state.leaveResult !== "denied") return;
    const t = setTimeout(() => setState((prev) => (prev.leaveResult === "denied" ? { ...prev, leaveResult: null } : prev)), 3000);
    return () => clearTimeout(t);
  }, [state.leaveResult]);
  // 牌局有新進展的編號（收到任何廣播、自己按吃碰槓過都加 1）：state 請求在路上時有進展，回應裡的吃碰槓按鈕已經過時，不能補回畫面
  const progressRef = useRef(0);
  // 我送出、還沒回來的吃碰槓過請求數：這段期間伺服器可能還沒處理到，state 回應裡的按鈕不能信
  const actionsInFlightRef = useRef(0);
  // 即時推播為主、輪詢只當保險：頻道是否訂閱上、上次抓完整狀態的時間、看過的最新牌局版本號（見 syncPolicy）
  const syncRef = useRef(new SyncPolicy());
  /** 訂閱廣播事件；慢慢摸牌期間，除了摸牌本身的事件以外都先排隊 */
  const onHeld = useCallback((ch: RealtimeChannel, event: string, fn: (msg: { payload: Record<string, unknown>; at: number }) => void) => {
    ch.on("broadcast", { event }, (msg) => {
      // 亂序晚到、比看過的最新版本還舊的牌局事件：不套用，免得畫面被蓋回舊狀態；內容還沒被完整狀態涵蓋（例如晚到的手牌）就補抓一次（見 syncPolicy）
      const sv = (msg.payload as Record<string, unknown> | undefined)?.sv;
      const svKey = typeof sv === "number" ? `${ch.topic}|${event}|${JSON.stringify(msg.payload)}` : "";
      if (typeof sv === "number" && syncRef.current.isStale(sv)) {
        const rid = roomIdRef.current;
        const dup = syncRef.current.wasApplied(svKey); // 同一個事件重送：內容已經套用過，不用補抓
        if (!dup && rid && !closedRef.current && syncRef.current.needsRefetchAfterStale(sv, Date.now())) fetchStateRef.current?.(rid);
        return;
      }
      if (svKey) syncRef.current.markApplied(svKey);
      const mine = (msg.payload as { playerId?: unknown } | undefined)?.playerId === myIdRef.current;
      if (mine && event === "mj_hand_update") myRecvRef.current.hand++;
      if (mine && event === "mj_draw_tile") { myRecvRef.current.draw++; myRecvRef.current.drawTileId = (msg.payload as { tile?: { id?: number } }).tile?.id ?? -1; }
      progressRef.current++;
      stateGateRef.current.noteLocalChange(); // 牌局變了：在這之前送出的 state 請求回來時不能整份蓋掉（老闆 2026-10-25 打出去畫面回朔）
      // at＝實際收到的時間：排隊到開局動畫播完才執行的事件（換牌倒數）要用這個換算期限，不能把排隊時間加回去
      const m = { payload: (msg.payload ?? {}) as Record<string, unknown>, at: performance.now() };
      const h = holdRef.current;
      if (h.on && !SLOW_DRAW_PASS.has(event)) h.queue.push(() => {
        // 排隊期間可能已經套用了更新的事件或狀態：已經比畫面舊就不改畫面，完整狀態還沒涵蓋它才補抓一次（見 syncPolicy.checkQueued）
        const v = syncRef.current.checkQueued(m.payload.sv, Date.now());
        if (v === "run") { fn(m); return; }
        const rid = roomIdRef.current;
        if (v === "refetch" && rid && !closedRef.current) fetchStateRef.current?.(rid);
      });
      else fn(m);
      // 事件帶的牌局版本號跳號＝中間漏了事件：馬上補抓完整狀態，不等保險輪詢（省量 2026-11-01）
      if (syncRef.current.noteVersion(m.payload.sv)) {
        const rid = roomIdRef.current;
        if (rid && !closedRef.current) fetchStateRef.current?.(rid);
      }
    });
  }, []);
  useEffect(() => {
    const hold = holdRef.current;
    const onVis = () => { if (document.hidden) releaseHold(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      clearTimeout(hold.timer);
    };
  }, [releaseHold]);
  // 同理：莊家的地聽選項（mj_deal_hand）可能比 mj_game_start 先到
  const dealtThisGameRef = useRef(false);
  // 整場打完（gameOver）後不再採用輪詢結果：比結束事件晚回來的舊輪詢會把畫面蓋回「打牌中」，
  // 房間一關就變成「這場已結束」而看不到最終結算
  const matchOverRef = useRef(false);
  // state 請求的編號：後送先回時，比較舊的回應不能蓋掉比較新的；回前景事件連發只多送一次（見 stateSync）
  const stateGateRef = useRef(new StateRequestGate());

  // Fetch full state from API (for reconnection / polling)
  const fetchState = useCallback(async (rid: string) => {
    if (closedRef.current) return;
    if (holdRef.current.on) { holdRef.current.refetch = () => fetchStateRef.current?.(rid); return; } // 慢慢摸牌中：伺服器已經是打出後的狀態，翻完再說
    const holdGen = holdRef.current.gen;
    syncRef.current.markSent(Date.now());
    const reqId = stateGateRef.current.begin();
    const vwAt = vwSeqRef.current;
    const progressAtSend = progressRef.current;
    const actionInFlightAtSend = actionsInFlightRef.current > 0;
    const myId = myIdRef.current; // applyJoin 換了玩家 id 後，還沒重新 render 也要用新的
    try {
      const data = await api<{
        roomId: string;
        code: string;
        status: string;
        gameState: {
          roomCode: string;
          status: string;
          players: {
            id: string;
            name: string;
            seat: number;
            tileCount: number;
            revealed: Meld[];
            flowers: Tile[];
            discards: Tile[];
            isDealer: boolean;
            winFx?: WinFx;
            avatarUrl?: string | null;
          }[];
          wallCount: number;
          currentTurn: number;
          lastDiscard: { tile: Tile; from: number } | null;
          dealerSeat: number;
          prevalentWind: number;
          turnCount: number;
          hasDrawn: boolean;
          winner?: Omit<MjWinner, "name">;
          winners?: Omit<MjWinner, "name">[];
          allHands?: MjHandReveal[]; // 一局結束後才有
          hand?: Tile[];
          myAvailableActions?: { type: string; tiles?: Tile[] }[];
          pendingAddKong?: { seat: number; tile: Tile };
          pendingFlowerRob?: { robberSeat: number; fromSeat: number; tile: Tile };
          myDrawnTileId?: number;
          tingSeats?: number[];
          eyeSeats?: number[];
          opponentHands?: MjOpponentHand[]; // 我眼牌、牌局進行中才有
          myChannel?: string; // 登入房才有
        } | null;
      }>("GET", `/api/mahjong/state?roomId=${rid}&playerId=${myId}`);
      if (matchOverRef.current) return;
      // 請求在路上時開始了慢慢摸牌：這份回應不能在翻牌＋停頓期間套用。還在排隊就等停完再抓，已經停完就由最新的請求重抓一次；
      // 比已經套用的回應舊（後送先回）：丟掉
      const verdict = stateGateRef.current.settle(reqId, holdGen, holdRef.current);
      if (verdict === "refetchAfterHold") { holdRef.current.refetch = () => fetchStateRef.current?.(rid); return; }
      if (verdict === "refetchNow") { fetchStateRef.current?.(rid); return; }
      if (verdict === "drop") return;
      const stateSv = (data.gameState as { stateVersion?: number } | null)?.stateVersion;
      // 回來的狀態比畫面上已經套用的版本還舊（例如伺服器快取落後）：不能蓋掉畫面，再抓一次（連續幾次都舊就等保險輪詢，見 syncPolicy）
      const svVerdict = syncRef.current.checkState(stateSv);
      if (svVerdict === "refetch") { if (!closedRef.current) fetchStateRef.current?.(rid); return; }
      if (svVerdict === "drop") return;
      // 觀戰區（決策 288）：讀狀態帶的 viewers 是第一次／重連／回前景的完整名單；請求途中收到過廣播就不用這份（廣播比較新）（等人中在最上層、開打中在 gameState 裡）
      const vw = viewersFrom(data.gameState ?? data);
      if (vw && vwAt === vwSeqRef.current) setViewersAt({ rid, v: vw });
      // 這份快照的版本跟目前靠事件推出來的最新版本一樣，代表這段時間沒有漏收任何事件：
      // 誰剛摸牌還沒打出（drawnSeat）這個快照本身看不出來的欄位，靠事件推出來的值已經是正確答案，
      // 不用被這次 setState 歸零。版本領先（代表真的有還沒收到的事件）才歸零，和原本「漏收事件/
      // 重新整理一律歸零」的規則不衝突，只是不再錯殺「自己打牌觸發的這次請求，比下一家的 mj_draw
      // 晚回來」這種沒有漏任何事件的正常情況（老闆 2026-11-08）
      const drawnSeatCaughtUp = syncRef.current.isAtLatest(stateSv);
      syncRef.current.noteVersion(stateSv, { fromState: true });
      // 牌局節奏：伺服器說特效還沒播完（重新整理、切回前景時接上），剩下的時間用伺服器的兩個時間相減，不用手機時鐘
      let openingResumed = false;
      {
        const g = data.gameState as { paceUntil?: number; serverNow?: number; currentTurn?: number } | null;
        const left = g?.paceUntil && g.serverNow ? g.paceUntil - g.serverNow : 0;
        // 開局動畫播到一半重新整理／斷線回來（決策 334）：狀態有 myDeal（還沒人打牌）、伺服器期限還沒到 → 從該播到的那一格接著播；接上了就不顯示「等待中…」
        const resumed = left > 0 && resumeOpening(data.gameState as Parameters<typeof resumeOpening>[0], myId, left);
        openingResumed = resumed;
        if (left > 0 && !resumed) showPace({ seat: g?.currentTurn ?? -1, kind: "wait" }, Math.min(left, PACE_NOTE_MAX_MS));
      }

      {
        // 開局確認：等人階段才有（開局後就是 null）；只有確認中才帶伺服器時間，拿來換算倒數
        const recvAt = Date.now();
        const top = data as { startConfirm?: MjStartConfirm | null; lastStartConfirm?: MjLastStartConfirm | null };
        const sc = data.gameState ? null : top.startConfirm ?? null;
        setStartCfm((prev) => ({ startConfirm: sc, lastStartConfirm: data.gameState ? null : top.lastStartConfirm ?? null, clockSkew: sc ? sc.serverNow - recvAt : prev.clockSkew }));
        setStateLoaded(true);
      }
      if (!data.gameState) {
        // Room exists but no game state yet — still in lobby
        // Update players from DB
        // 等人座位的大頭照（老柯 2026-11-20：lobbyPlayers 帶 avatarUrl，沒有是 null）
        const lobbyData = data as { lobbyPlayers?: { id: string; name: string; seat: number; avatarUrl?: string | null }[]; hostId?: string; roomSettings?: RoomSettings };
        const lobbyPlayers = lobbyData.lobbyPlayers || [];
        const hostId = lobbyData.hostId || "";
        const lobbySettings = lobbyData.roomSettings;
        if (lobbyPlayers.length > 0) {
          setState((prev) => {
            const players: MjPlayer[] = lobbyPlayers.map((p) => ({
              id: p.id, name: p.name, seat: p.seat, avatarUrl: p.avatarUrl ?? null,
              tileCount: 0, flowers: [], discards: [], revealed: [], isDealer: false,
            }));
            const mySeat = players.find((p) => p.id === myId)?.seat ?? prev.mySeat;
            return {
              ...prev,
              players,
              mySeat,
              hostId,
              ...(lobbySettings ? { roomSettings: lobbySettings } : {}),
            };
          });
        }
        return;
      }

      const gs = data.gameState;
      if (gs.myChannel) setPrivateChannel(gs.myChannel);
      const hand = gs.hand ? safeHand(gs.hand) : [];
      const mySeat = gs.players.find((p) => p.id === myId)?.seat ?? -1;
      // 漏接廣播時的保險：伺服器上已經不是收起時的那個回合，就清掉記號
      const turnKey = ownTurnKey(
        (gs as Record<string, unknown>).roundInfo as RoundInfo | undefined,
        gs.wallCount,
        gs.myDrawnTileId
      );
      if (gs.status !== "playing" || gs.currentTurn !== mySeat || turnKey !== dismissedOwnActionsRef.current) {
        dismissedOwnActionsRef.current = null;
      }
      // 自己回合的動作裡「declare_eye」不是按鈕，拆出來當眼牌選項
      const polledActions = gs.myAvailableActions?.filter((a) => a.type !== "declare_eye");
      const polledEye = gs.myAvailableActions?.find((a) => a.type === "declare_eye") as { tiles?: Tile[]; ting?: boolean } | undefined;
      const polledEyeIds = polledEye?.tiles?.map((t) => t.id);
      // 漏接 mj_eye_declared 的保險：輪詢發現新的眼牌座位就補播特效（第一次拿到狀態時不播，例如重新整理）
      const polledEyeSeats = gs.eyeSeats ?? [];
      if (polledEyeSeats.length === 0) playedFxRef.current.clear();
      if (!fxInitRef.current) {
        fxInitRef.current = true;
        polledEyeSeats.forEach((seat) => playedFxRef.current.add(seat));
      } else {
        polledEyeSeats.forEach((seat) => playDeclareFx(seat, (gs.tingSeats ?? []).includes(seat)));
      }
      const stillMyDiscard = gs.status === "playing" && gs.currentTurn === mySeat && gs.hasDrawn && !gs.lastDiscard;
      const pendingAddKong = gs.pendingAddKong ?? null;
      const pendingFlowerRob = gs.pendingFlowerRob ?? null;

      // 自己的花只靠 mj_draw_tile 這個即時事件來播（見下面 bindPrivateEvents 裡的註解）：
      // 這裡的輪詢如果連自己也記，會在事件送達前就把新花記成「已知」，事件來了反而讀不到新花，動畫整個不會播
      // （老闆 2026-11-08 查到：手牌裡完全看不到補花，根因就是這個輪詢和即時事件的賽跑，不是只有「補花」字樣沒做對）
      // 傳整份 players（含自己）＋ mySeat：onPoll 內部只在自己完全沒有基線時（重新整理、中途進房、漏事件）
      // 用快照補建一次，之後都不再動；換新局那個分支（漏收 mj_game_start）一樣會正確重建自己的基線
      // （審伯 2026-11-08 必修①）
      flowerTrackerRef.current.onPoll(gs.players, (gs as Record<string, unknown>).roundInfo as RoundInfo | undefined, mySeat);
      // 審伯 2026-11-08 複審必修：走到這裡代表輪詢拿到的是真的權威快照（前面已經擋掉過時、晚到、版本落後的
      // 回應），不是補花動畫自己發出的那次——這裡一律作廢本地還在播的補花動畫，接下來 setState 要套用的是
      // 快照本身的手牌／花數，不能讓舊動畫剩下的巢狀計時器晚一點又把畫面蓋回演到一半的樣子
      flowerAnimGuardRef.current.invalidate();
      // 換三張中重新整理／斷線回來（決策 334 第二批）：開局動畫還在播就先不接換牌畫面（和事件一樣排隊），動畫播完再讀一次狀態接上
      const swapGs = gs as SwapStateMsg;
      const swapWait = openingResumed && !!swapGs.swap;
      if (swapWait) holdRef.current.refetch = () => fetchStateRef.current?.(rid);
      const swapAt = performance.now();
      setState((prev) => {
        const sw = swapWait ? null : swapFromState(prev, swapGs, swapAt);
        return {
        ...prev,
        status: gs.status as MjClientState["status"],
        players: gs.players.map((p) => ({
          id: p.id,
          name: p.name,
          seat: p.seat,
          tileCount: p.tileCount,
          flowers: p.flowers,
          discards: p.discards,
          revealed: p.revealed,
          isDealer: p.isDealer,
          ...(p.winFx ? { winFx: p.winFx } : {}),
          ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
        })),
        myHand: sw?.myHand ?? hand,
        mySeat,
        // 老闆 2026-11-08 必修②：上面剛呼叫 invalidate() 作廢了可能還在播的補花動畫，但那只擋得住「之後」的
        // 回呼，已經寫進 state 的 flowerAnimating／flowerLabel 不會自己變回 false。這裡跟著快照一起歸零，
        // 不然 needsDiscard 會一直被卡在 false，玩家收到快照後反而不能打牌
        flowerAnimating: false,
        flowerLabel: false,
        currentTurn: gs.currentTurn,
        dealerSeat: gs.dealerSeat,
        // 搶槓窗口期間 lastDiscard 是加槓的牌，不是打出去的牌，不當棄牌顯示
        lastDiscard: pendingAddKong ? null : gs.lastDiscard,
        // 中間的大牌：伺服器有打出的牌就用它；沒有（下一家已經摸牌）就留著上一張，除非那張已經不在打出那家的海底（被吃碰槓胡走）
        focusDiscard: !pendingAddKong && gs.lastDiscard
          ? gs.lastDiscard
          : prev.focusDiscard && gs.players[prev.focusDiscard.from]?.discards?.some((t) => t.id === prev.focusDiscard!.tile.id)
            ? prev.focusDiscard
            : null,
        pendingAddKong,
        robKong: pendingAddKong != null && pendingAddKong.seat !== mySeat,
        pendingFlowerRob,
        robFlower: pendingFlowerRob != null && pendingFlowerRob.robberSeat === mySeat,
        // 輪到我且剛摸完牌：重新整理後把摸進的那張分開顯示
        // 換三張中（決策 334 第二批）：莊家第 17 張併在手牌裡，讀狀態拿到的 myDrawnTileId 不能把它分到摸牌格；換牌欄位照狀態接回（swapLive swapFromState）
        ...(sw ? { drawnTileId: sw.drawnTileId, swap: sw.swap, swapMine: sw.swapMine, swapReadyAt: sw.swapReadyAt } : { drawnTileId: polledDrawnTileId(prev, gs.myDrawnTileId) }),
        // 審伯 2026-11-08 複審必修＋老闆 2026-11-08 必修：這裡拿到的是權威快照，不是靠事件一路推出來的；
        // 快照沒有「誰剛摸牌」這個欄位（吃碰槓待出牌也是 hasDrawn=true，沒辦法用 currentTurn 分辨），
        // 沒辦法自己判斷。drawnSeatCaughtUp 為 false（這段時間真的漏收了事件，例如重新整理、中途進房）
        // 才歸零，之後只靠新的 mj_draw 設回真正摸牌的人，最多是正在等出牌的那家暫時貼緊，不會把空格
        // 錯留在別人身上；drawnSeatCaughtUp 為 true（版本跟事件推出來的一樣新，沒有漏任何事件）就保留
        // 事件已經推出來的值，不然自己打牌觸發的這次請求比下一家 mj_draw 晚回來時，會把剛摸牌那家正確
        // 的空格誤判成要清掉
        drawnSeat: drawnSeatCaughtUp ? prev.drawnSeat : null,
        wallRemaining: gs.wallCount,
        hasDrawn: gs.hasDrawn,
        // 請求送出時我的動作還在路上，或送出後已經有新進展（例如我按了過、上家已經打牌）：這份的按鈕是舊的，保留畫面上的。
        // 其他情況這份比收到的所有事件都新，以伺服器為準：漏接廣播時補出按鈕，畫面上殘留的舊按鈕（例如晚到的私人事件）也清掉
        availableActions: sw?.swapping ? [] : actionInFlightAtSend || progressRef.current !== progressAtSend
          ? prev.availableActions
          : turnKey != null && turnKey === dismissedOwnActionsRef.current
            ? []
            : sameActions(prev.availableActions, polledActions ?? []) ? prev.availableActions : (polledActions ?? []),
        tingSeats: gs.tingSeats ?? prev.tingSeats,
        eyeSeats: gs.eyeSeats ?? prev.eyeSeats,
        opponentHands: gs.status === "playing" ? gs.opponentHands ?? null : null,
        // 輪詢有帶（摸牌後）就用輪詢的；沒帶時（例如莊家開局沒摸牌）還是我的打牌回合就保留
        eyeOptions: sw?.swapping ? [] : polledEyeIds ?? (gs.myAvailableActions ? [] : stillMyDiscard ? prev.eyeOptions : []),
        eyeWithTing: sw?.swapping ? false : polledEye ? polledEye.ting === true : gs.myAvailableActions ? false : stillMyDiscard ? prev.eyeWithTing : false,
        // 吃牌限制：伺服器的牌局狀態為準（剛吃完、輪到我打牌時才有）
        chiForbidden: chiKinds((gs as { chiForbidden?: unknown }).chiForbidden),
        chiForbiddenBy: forbidBy((gs as { chiForbiddenBy?: unknown }).chiForbiddenBy),
        // 一局結束後 state 會帶四家手牌（allHands）；舊版沒有就保留廣播收到的
        winner: gs.winner
          ? {
              ...gs.winner,
              name: gs.players[gs.winner.seat]?.name ?? "",
              allHands: gs.allHands ?? prev.winner?.allHands,
            }
          : gs.status === "finished" && gs.allHands
            ? { seat: -1, name: "", score: { fans: [], totalFan: 0 }, allHands: gs.allHands } // 流局
            : prev.winner,
        winners: gs.winners
          ? gs.winners.length > 0
            ? gs.winners.map((w) => ({ ...w, name: gs.players[w.seat]?.name ?? "" }))
            : undefined
          : gs.status === "playing" ? undefined : prev.winners,
        // Round system fields from polling
        roomSettings: (gs as Record<string, unknown>).roomSettings as RoomSettings | undefined ?? prev.roomSettings,
        roundInfo: (gs as Record<string, unknown>).roundInfo as RoundInfo | undefined ?? prev.roundInfo,
        playerScores: (gs as Record<string, unknown>).playerScores as number[] | undefined ?? prev.playerScores,
        settlement: (gs as Record<string, unknown>).settlement as Settlement | undefined ?? prev.settlement,
        gameOver: (gs as Record<string, unknown>).gameOver as boolean | undefined ?? prev.gameOver,
        handStats: (gs as Record<string, unknown>).handStats as HandStats | undefined ?? prev.handStats,
        remainingWall: gs.status === "finished" ? (gs as Record<string, unknown>).remainingWall as Tile[] | undefined ?? prev.remainingWall : undefined,
        dice: (gs as Record<string, unknown>).dice as [number, number, number] | undefined ?? prev.dice,
        doorSeat: (gs as Record<string, unknown>).doorSeat as number | undefined ?? prev.doorSeat,
        nextGameReady: (gs as Record<string, unknown>).nextGameReady as string[] | undefined ?? prev.nextGameReady,
        spectatorCounts: (gs as Record<string, unknown>).spectatorCounts as Record<string, number> | undefined ?? prev.spectatorCounts,
        };
      });
    } catch (err) {
      // 房間已刪：410 附總結算；404 表示房間不在了但沒有紀錄（例如一局都沒打完就解散）
      const status = (err as { status?: number }).status;
      if (status === 410 || status === 404) {
        let body: unknown = null;
        try { body = JSON.parse((err as Error).message); } catch {}
        markClosed(status === 410 ? closedFromResponse(body) : { players: [] });
        return;
      }
      if (status === 401 || status === 403) {
        onAuthErrorRef.current?.(status);
        return;
      }
      console.error("[mj] fetchState failed:", err);
    }
  }, [markClosed, playDeclareFx, showPace, resumeOpening]);
  const fetchStateRef = useRef<((rid: string) => Promise<void>) | null>(null);
  useEffect(() => { fetchStateRef.current = fetchState; }, [fetchState]);

  // 只給本人的事件（手牌、摸到的牌、可以吃碰槓胡）。舊房送在房間頻道、登入房送在座位頻道，
  // 兩邊都掛上；payload 一樣帶 playerId，不是我的就略過
  // chRoom＝這個頻道屬於哪個房號（mj_chat 交給聊天模組核對，換房後才送達的舊房事件丟掉）
  const bindPrivateEvents = useCallback((ch: RealtimeChannel, myId: string, chRoom: string) => {
      // --- mj_deal_hand (private) ---
      onHeld(ch, "mj_deal_hand", ({ payload }) => {
        const { playerId, hand, flowers, eyeOptions, eyeWithTing, deal } = payload as {
          playerId: string;
          hand: Tile[];
          flowers: Tile[];
          eyeOptions?: number[]; // 莊家打第一張時可以一起宣告眼牌的牌
          eyeWithTing?: boolean;
          deal?: unknown; // 開局原始發牌（決策 334，格式見 DealRecord）；舊伺服器沒有＝不播開局動畫
        };
        if (playerId !== myId) return;
        dealtThisGameRef.current = true;
        // 莊家開局 17 張：伺服器把最後一張（含補花後補進的那張）當成摸進的牌；照樣分開放在最右邊，和重新整理後一致
        const dealtDrawn = hand.length % 3 === 2 ? hand[hand.length - 1]?.id ?? null : null;
        setState((prev) => ({
          ...prev,
          myHand: safeHand(hand),
          drawnTileId: dealtDrawn,
          eyeOptions: eyeOptions ?? [],
          eyeWithTing: eyeWithTing === true,
          // Update my flower count in players list
          players: prev.players.map((p) =>
            p.id === myId ? { ...p, flowers, tileCount: hand.length } : p
          ),
        }));
        if (isDealRecord(deal)) {
          dealKeyRef.current = dealKeyOf(deal);
          const op = openingSessionRef.current.onDeal({ deal, hand: safeHand(hand), drawnTileId: dealtDrawn, flowers: flowers ?? [], at: performance.now() });
          if (op) startOpening(op);
        }
      });

      // --- mj_swap_hand (private)：換三張中自己的手牌、蓋出的牌、拿到的牌；全部換完那一則帶開局選項（眼牌、天胡、暗槓，用換完的手牌判定） ---
      onHeld(ch, "mj_swap_hand", ({ payload }) => {
        const m = payload as unknown as SwapHandMsg;
        if (m.playerId !== myId || !Array.isArray(m.hand)) return;
        setState((prev) => {
          const next = reduceSwapHand(prev, m);
          return { ...next, players: next.players.map((p) => (p.id === myId ? { ...p, tileCount: m.hand.length } : p)) };
        });
      });

      // --- mj_draw_tile (private) ---
      onHeld(ch, "mj_draw_tile", ({ payload }) => {
        const { playerId, hand, flowers, canWin, canKong, kongOptions, addKongOptions, eyeOptions, eyeWithTing } = payload as {
          playerId: string;
          tile: Tile;
          hand: Tile[];
          flowers?: Tile[];
          canWin: boolean;
          canKong: boolean;
          kongOptions: number[][];
          addKongOptions?: number[];
          eyeOptions?: number[];
          eyeWithTing?: boolean;
        };
        if (playerId !== myId) return;
        // 摸牌回應已經先放了這張（DRAW_BACKFILL_MS）：花照記基線、不重播補花；我已經打出或槓了，這份是動作前的手牌，整個略過（審伯 R1）
        const bf = drawBackfillRef.current;
        const backfilled = bf !== null && (payload.tile as Tile | undefined)?.id === bf.tileId;
        if (backfilled) {
          drawBackfillRef.current = null;
          if (flowers) noteFlowers(stateRef.current.mySeat, flowers);
          if (myActsRef.current !== bf.acts) return;
        }
        dismissedOwnActionsRef.current = null; // 新摸的牌（含槓後補牌）重新判斷
        freshPrivateActionsRef.current = true;
        const actions: { type: string; tiles?: Tile[] }[] = [];
        if (canWin) {
          actions.push({ type: "win" });
        }
        if (canKong && kongOptions) {
          for (const group of kongOptions) {
            const tiles = hand.filter((t) => group.includes(t.id));
            actions.push({ type: "kong", tiles });
          }
        }
        for (const id of addKongOptions ?? []) {
          const tile = hand.find((t) => t.id === id);
          if (tile) actions.push({ type: "add_kong", tiles: [tile] });
        }
        const drawnTile = payload.tile as Tile;
        // 這一次眼牌摸牌已經由 API 回應處理過（可能動畫已播完、打出已套用）：整個略過
        if (drawnTile && !eyeDrawRef.current.claimEvent(drawnTile.id)) return;
        // 自己新補到的花（依序）：FlowerTracker 的基線只有這裡會動（mj_draw 那邊自己這家會跳過），不會被搶走
        const addedFlowers = flowers && !backfilled ? noteFlowers(stateRef.current.mySeat, flowers) : [];
        // 眼牌的人自己送出的摸牌：開始翻牌，翻開（0.8 秒）後再停 1 秒，才套用排隊中的自動打出／自動胡
        const slow = holdRef.current.on && drawnTile ? { tileId: drawnTile.id, win: canWin } : null;
        // API 回應已經先開始翻同一張：不重新計時
        if (slow && holdRef.current.slowTile !== drawnTile.id) {
          holdFor(SLOW_DRAW_MS + SLOW_DRAW_PAUSE_MS);
          holdRef.current.slowTile = drawnTile.id;
        }
        console.log("[mj] mj_draw_tile", { drawnTileId: drawnTile?.id, drawnDisplay: drawnTile?.display, handLen: hand.length });
        const applyFinal = () => {
          setState((prev) => ({
            ...prev,
            myHand: safeHand(hand),
            availableActions: slow ? [] : actions, // 眼牌的人不用按：伺服器已經自動胡或打出
            slowDraw: slow,
            eyeOptions: eyeOptions ?? [],
            eyeWithTing: eyeWithTing === true,
            robKong: false,
            hasDrawn: true,
            drawnTileId: drawnTile?.id ?? null,
            flowerLabel: false,
            flowerAnimating: false,
            // Update flowers if provided (補花)
            players: flowers
              ? prev.players.map((p) =>
                  p.id === myId ? { ...p, flowers, tileCount: hand.length } : p
                )
              : prev.players,
          }));
        };
        if (addedFlowers.length > 0) {
          // 老闆 2026-11-07 第三次更正：花先跟平常摸到的牌一樣出現在摸牌格，停約一半時間（FLOWER_PACE_MS / 2）
          // 才在那張牌上冒出「補花」字樣，再停另一半時間才補下一張；連續補花、槓後補花一樣一張一張來。
          // 伺服器已經把整串補花都結清，這裡用「前一手的手牌＋這張花」在前端重演一次給大家看
          holdFor(addedFlowers.length * FLOWER_PACE_MS + (slow ? SLOW_DRAW_MS + SLOW_DRAW_PAUSE_MS : 0));
          // 審伯 2026-11-08 必修②：巢狀 setTimeout 原本沒存、取消不了，換新局、換房、卸載、伺服器快照
          // 已經更新時，舊的回呼還是會在之後把手牌蓋回補花演到一半的樣子。這裡用 holdRef.gen 當序號——
          // 每次開始一段新的補花動畫都重新發一個號碼，markClosed／mj_game_start／卸載都會把 gen 再加 1，
          // 之後每個 setTimeout 的回呼先比對自己拿到的號碼還是不是目前這個，不是就直接不寫 state
          const myGen = flowerAnimGuardRef.current.start();
          const isStale = () => flowerAnimGuardRef.current.isStale(myGen);
          // 防呆：摸到的那張不該已經在基底裡（回應先放的那張上面已經整個略過補花動畫）
          const base0 = stateRef.current.myHand.filter((t) => t.id !== drawnTile?.id);
          const half = FLOWER_PACE_MS / 2;
          const showFlower = (i: number) => {
            if (isStale()) return;
            const tile = addedFlowers[i];
            // 老闆 2026-11-08 查到：牌 id 每局會重複使用，base0 原本的手牌裡可能剛好有張舊 id
            // 跟這張新補的花撞號；用 id 去手牌裡找，找到的反而是撞號的那張舊牌（畫面看起來像白板之類的），
            // 不是真的花。這裡把這張花的 id 從 base0 濾掉再疊上「只有這一張」花——上一張花這時候已經算進
            // 花數、不留在手牌主列，張數才會跟正常摸一張牌一樣只多一張，不會連續補花時越疊越多（老闆 2026-11-08 第二次更正）
            const dedupedBase = base0.filter((t) => t.id !== tile.id);
            // 老闆 2026-11-08 再查到：safeHand 本來是防呆用的，會把 suit "f" 的花整張濾掉——
            // 這一步補花動畫就是故意要讓花暫時出現在手牌裡，用 safeHand 反而直接把剛塞進去的花
            // 濾光了，摸牌格的 drawnTileId 找不到人、退回去顯示手牌最後一張（才會看到白板、西風這些
            // 不相干的牌）。這裡改用 sortTiles（只排序、不濾花），applyFinal 那邊維持用 safeHand
            // flowerAnimating：動畫播完前花不能被點、不能打出（見下面 needsDiscard），其他牌照舊
            // 要等 applyFinal 真正定案才能打，節奏跟原本「補花完才可出牌」一樣，不會因為先設 hasDrawn
            // 就被提早點開
            setState((prev) => ({ ...prev, myHand: sortTiles([...dedupedBase, tile]), drawnTileId: tile.id, hasDrawn: true, availableActions: [], slowDraw: null, flowerLabel: false, flowerAnimating: true }));
            setTimeout(() => {
              if (isStale()) return;
              setState((prev) => ({ ...prev, flowerLabel: true }));
              setTimeout(() => {
                if (isStale()) return;
                if (i + 1 < addedFlowers.length) showFlower(i + 1); else applyFinal();
              }, half);
            }, half);
          };
          showFlower(0);
        } else {
          applyFinal();
        }
      });

      // --- mj_available_actions (private) ---
      onHeld(ch, "mj_available_actions", ({ payload }) => {
        const { playerId, actions, robKong, robFlower } = payload as {
          playerId: string;
          actions: { type: string; playerSeat: number; tiles?: Tile[] }[];
          robKong?: boolean;
          robFlower?: boolean;
        };
        if (playerId !== myId) return;
        freshPrivateActionsRef.current = true;
        setState((prev) => ({
          ...prev,
          robKong: robKong === true,
          robFlower: robFlower === true,
          availableActions: actions.map((a) => ({
            type: a.type,
            tiles: a.tiles,
          })),
        }));
      });

      // --- mj_hand_update (private, after action) ---
      onHeld(ch, "mj_hand_update", ({ payload }) => {
        const { playerId, hand, drawnTileId, eyeOptions, eyeWithTing, chiForbidden, chiForbiddenBy, myRevealed } = payload as {
          playerId: string;
          hand: Tile[];
          myRevealed?: Meld[]; // 自己暗槓時才有：自己的吃碰槓（有牌面）
          drawnTileId?: number;
          eyeOptions?: number[]; // 吃、碰後要打牌：可以一起宣告眼牌的牌
          eyeWithTing?: boolean;
          chiForbidden?: unknown; // 吃、碰完後這一輪不能打的牌型
          chiForbiddenBy?: unknown; // "chi"／"pong"
        };
        if (playerId !== myId) return;
        if (myRevealed) myRevealedRef.current = myRevealed;
        // 老闆 2026-11-08 必修①：這份是吃／碰／槓後的權威手牌（不是補花動畫自己發出的那次）。槓的話，伺服器
        // 的廣播批次一定是先送這個 mj_hand_update，補牌（含槓後補花）的 mj_draw_tile 才接在後面送（見
        // app/api/mahjong/action/route.ts 的 mjBroadcastBatch 呼叫順序：mj_action → mj_hand_update →
        // drawEvents）。所以這裡作廢的一定是「比這次更新更早開始」的動畫——槓後補花要用的那段動畫這時候
        // 根本還沒開始（start() 要等一下 mj_draw_tile 到才會呼叫），不會被這裡誤傷
        flowerAnimGuardRef.current.invalidate();
        setState((prev) => ({
          ...prev,
          // 自己暗槓：自己座位的吃碰槓整份換成有牌面的版本（公開的 mj_action 只有蓋著的牌）
          ...(myRevealed ? { players: prev.players.map((p) => (p.seat === prev.mySeat ? { ...p, revealed: myRevealed } : p)) } : {}),
          myHand: safeHand(hand),
          // Authoritative: kong → replacement tile id; chi/pong → null
          drawnTileId: drawnTileId ?? null,
          ...(eyeOptions ? { eyeOptions, eyeWithTing: eyeWithTing === true } : {}),
          chiForbidden: chiKinds(chiForbidden),
          chiForbiddenBy: forbidBy(chiForbiddenBy),
          // 跟上面的 invalidate() 一起：萬一真的作廢了一段還沒播完的動畫，flowerAnimating／flowerLabel
          // 要跟著歸零，不然 needsDiscard 會卡在 false，玩家收到這份權威手牌後反而不能打牌
          flowerAnimating: false,
          flowerLabel: false,
        }));
      });

      // --- mj_effect (private)：互動特效。不跟牌局節奏排隊，收到就交給特效模組（id 去重） ---
      ch.on("broadcast", { event: "mj_effect" }, ({ payload }) => {
        const { playerId, effect } = payload as { playerId: string; effect: FxEvent };
        if (playerId === myId) receiveFx(effect);
      });

      // --- mj_chat (private)：打字聊天、語音訊息（老柯〈聊天與語音訊息〉）。不跟牌局節奏排隊；聊天模組用 id 去重，不是目前這一場的丟掉 ---
      ch.on("broadcast", { event: "mj_chat" }, ({ payload }) => {
        const { playerId, message } = payload as { playerId: string; message: ChatMessage };
        if (playerId === myId) receiveChat(message, playerId, chRoom);
      });

      // --- mj_spectate_request (private)：有人申請觀戰我（老柯對接格式 5.1）。不跟牌局節奏排隊；申請卡收到變化自己去抓 manage 清單 ---
      ch.on("broadcast", { event: "mj_spectate_request" }, ({ payload }) => {
        if ((payload as { playerId?: string }).playerId !== myId) return;
        setState((prev) => ({ ...prev, spectateTick: (prev.spectateTick ?? 0) + 1 }));
      });

      // --- mj_opponent_hands (private)：我眼牌時，三家手牌的完整快照（直接整份取代） ---
      onHeld(ch, "mj_opponent_hands", ({ payload }) => {
        const { playerId, opponentHands } = payload as { playerId: string; opponentHands: MjOpponentHand[] };
        if (playerId !== myId) return;
        setState((prev) => (prev.status === "playing" ? { ...prev, opponentHands } : prev));
      });
  }, [noteFlowers, holdFor, onHeld, startOpening]);

  // 方案 B 卡 M3：先拿通行票（房間公開頻道＋自己的座位頻道，10 分鐘），拿到才訂閱私人頻道；拿不到就靠保險輪詢（斷線時每 5 秒）。
  // rtGen：0＝還沒有票（或被收回），拿到票、換新票要重開頻道就 +1，下面兩個訂閱 effect 跟著重開
  const [rtGen, setRtGen] = useState(0);
  useEffect(() => {
    if (!roomId || !myId || !playerName) return;
    const rt = getRealtimeClient();
    const sync = syncRef.current;
    let disposed = false;
    // 換票被拒（403／410）：頻道已退訂，問一次伺服器這間房還在不在。還在（200、版本不比看過的舊）或已經不在房裡（403）→ 照「被房主踢」回大廳；
    // 房間沒了（404／410）→ 交給 fetchState 照原本的關房處理；回舊版本、5xx、網路斷不算數，每次保險輪詢檢查（2.5 秒）再問
    let revokePending = false, probing = false;
    const probeRevoked = async () => {
      if (probing || !revokePending || disposed) return;
      probing = true;
      try {
        const r = await fetch(`/api/mahjong/state?roomId=${roomId}&playerId=${myId}`, { headers: await authHeaders() });
        if (disposed || !revokePending) return;
        if (r.status === 404 || r.status === 410) { revokePending = false; void fetchStateRef.current?.(roomId); return; }
        const body = r.status === 200 ? ((await r.json()) as { gameState?: { stateVersion?: unknown } | null }) : null;
        if (disposed || !revokePending) return;
        if (r.status === 403 || (body && !sync.isStale(body.gameState?.stateVersion))) {
          revokePending = false;
          setKickEvent({ seq: ++kickSeqRef.current, self: true, name: "" });
        }
      } catch {
        // 網路錯誤：下一輪再問
      } finally {
        probing = false;
      }
    };
    rt.joinRoom({ game: "mahjong", roomId, playerId: myId }, {
      onRevoked: () => { if (disposed) return; setRtGen(0); revokePending = true; void probeRevoked(); },
      // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開
      onResubscribe: () => { if (!disposed) setRtGen((n) => n + 1); },
    }).then(() => { if (!disposed) setRtGen((n) => n + 1); }, (err) => console.warn("[mj] realtime ticket failed:", err));
    const poll = setInterval(() => { if (revokePending) void probeRevoked(); }, POLL_TICK_MS);
    return () => {
      disposed = true;
      clearInterval(poll);
      rt.leaveRoom(); // 不再換票
      setRtGen(0);
    };
  }, [roomId, myId, playerName]);

  // 登入房：另外訂閱本人的座位頻道（房間頻道照舊訂閱）
  useEffect(() => {
    if (!privateChannel || !playerName || rtGen === 0) return;
    const rt = getRealtimeClient();
    const ch = rt.channel(privateChannel);
    // 座位頻道名稱是 mj-<房號>-p-<雜湊>（lib/account/access.ts privateChannelName）
    bindPrivateEvents(ch, myId, /^mj-(.+?)-p-/.exec(privateChannel)?.[1] ?? "");
    const sync = syncRef.current;
    ch.subscribe((status) => {
      sync.setChannel("private", status === "SUBSCRIBED");
      // 訂閱好之前送的私人事件收不到，用 state 補（斷線重連後再訂閱上也一樣）
      if (status === "SUBSCRIBED" && roomIdRef.current) fetchState(roomIdRef.current);
    });
    return () => {
      sync.removeChannel("private");
      rt.removeChannel(ch);
    };
  }, [privateChannel, playerName, myId, bindPrivateEvents, fetchState, rtGen]);

  // 換房間：版本號從這間房重新算；保險輪詢、網路恢復、回前景補抓也在這裡（不等票：沒票時靠它每 5 秒補）。
  // 審伯必修：座位編號不是跨房間的唯一值，換房後舊房間留下的揭露記號如果不清掉，新房間剛好同一個座位打牌時會被誤套用（見跨房測試）
  useEffect(() => {
    if (!playerName || !roomCode || !myId) return;
    const sync = syncRef.current;
    sync.resetVersion();
    // 保險輪詢（省量 2026-11-01）：牌局靠即時推播更新。即時連線正常時，25 秒沒拿過完整狀態才補抓一次；
    // 連線斷了、還沒重連上時照舊每 5 秒；分頁在背景時不抓（回前景由下面的 onResume 馬上抓）
    const pollTimer = setInterval(() => {
      const rid = roomIdRef.current;
      if (!rid || closedRef.current) return;
      if (sync.due(Date.now(), document.hidden)) fetchState(rid);
    }, POLL_TICK_MS);
    // 網路恢復：馬上補抓，不等即時連線重連或下一次輪詢
    const onOnline = () => {
      const rid = roomIdRef.current;
      if (document.hidden || !rid || closedRef.current) return;
      fetchState(rid);
    };
    window.addEventListener("online", onOnline);
    // iPhone 主畫面 App／Safari 從背景回來：計時器和即時連線可能停過，馬上重抓一次，不等下一輪輪詢（最多 5 秒）
    const onResume = () => {
      const rid = roomIdRef.current;
      if (document.hidden || !rid || closedRef.current) return;
      if (!stateGateRef.current.allowResume(Date.now())) return; // visibilitychange＋pageshow 連發：只抓一次
      fetchState(rid);
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("pageshow", onResume);
    return () => {
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("pageshow", onResume);
      window.removeEventListener("online", onOnline);
      clearInterval(pollTimer);
      pendingEyeRevealSeatRef.current = null;
    };
  }, [roomCode, playerName, myId, fetchState]);

  // Subscribe to Supabase Realtime（方案 B 卡 M3：拿到票才訂閱，房間頻道一樣是 mj-<房號>）
  useEffect(() => {
    if (!playerName || !roomCode || !myId || rtGen === 0) return;

    const rt = getRealtimeClient();
    const channel = rt.channel(`mj-${roomCode}`);

    // --- mj_spectators (public)：有人同意、拒絕或收回觀戰（老柯對接格式 5.2）：名牌旁的人數、觀戰管理清單都要更新 ---
    channel.on("broadcast", { event: "mj_spectators" }, ({ payload }) => {
      const counts = (payload as { counts?: Record<string, number> }).counts;
      setState((prev) => ({ ...prev, ...(counts ? { spectatorCounts: counts } : {}), spectateTick: (prev.spectateTick ?? 0) + 1 }));
      const vw = viewersFrom(payload);
      if (vw) { vwSeqRef.current++; setViewersAt({ rid: roomIdRef.current, v: vw }); }
    });

    // --- 開局確認（mj_start_confirm／mj_start_ready／mj_start_cancelled）：都只當「該重抓了」，誰同意、截止時間、為什麼沒開成都讀 state ---
    for (const ev of ["mj_start_confirm", "mj_start_ready", "mj_start_cancelled"]) {
      channel.on("broadcast", { event: ev }, () => {
        if (ev === "mj_start_cancelled") setStartCfm((prev) => ({ ...prev, startConfirm: null })); // 先關視窗，原因等 state
        const rid = roomIdRef.current;
        if (rid && !closedRef.current) fetchStateRef.current?.(rid);
      });
    }

    // --- mj_player_joined ---
    // 等人時改名也走這個事件（renamed: true，名字照下面「已在座就換名字」更新）；入座和改名都帶 avatarUrl（老柯 2026-11-20）
    onHeld(channel, "mj_player_joined", ({ payload }) => {
      const { playerId, name, seat, avatarUrl } = payload as {
        playerId: string;
        name: string;
        seat: number;
        avatarUrl?: string | null;
      };
      const av = avatarUrl === undefined ? {} : { avatarUrl };
      setState((prev) => {
        if (prev.status !== "waiting") return prev;
        const exists = prev.players.find((p) => p.id === playerId);
        let players: MjPlayer[];
        if (exists) {
          players = prev.players.map((p) =>
            p.id === playerId ? { ...p, name, seat, ...av } : p
          );
        } else {
          players = [
            ...prev.players,
            {
              id: playerId,
              name,
              seat,
              ...av,
              tileCount: 0,
              flowers: [],
              discards: [],
              revealed: [],
              isDealer: false,
            },
          ];
        }
        players.sort((a, b) => a.seat - b.seat);
        const hostPlayer = players.find((p) => p.seat === 0);
        const mySeat = playerId === myId ? seat : prev.mySeat;
        return {
          ...prev,
          players,
          mySeat,
          // 已知房主就照舊：房主退出、房主轉交後，新進來坐到座位 1 的人不是房主（老闆 2026-10-24）
          hostId: prev.hostId || hostPlayer?.id || "",
        };
      });
    });

    // --- mj_player_left：有人在等人時退出房間（POST /api/mahjong/leave）：座位空出來、房主照伺服器給的 ---
    onHeld(channel, "mj_player_left", ({ payload }) => {
      const { playerId, hostId } = payload as { playerId: string; hostId?: string | null };
      // 被房主踢（kicked: true）：名字要在拿掉座位前取
      const ke = kickEventOf(payload, myIdRef.current, (id) => stateRef.current.players.find((p) => p.id === id)?.name, ++kickSeqRef.current);
      if (ke) setKickEvent(ke);
      setState((prev) => {
        if (prev.status !== "waiting") return prev;
        return { ...prev, players: prev.players.filter((p) => p.id !== playerId), hostId: hostId ?? prev.hostId };
      });
    });

    // --- mj_game_start ---
    onHeld(channel, "mj_game_start", ({ payload }) => {
      eyeDrawRef.current.reset(); // 上一局沒處理完的摸牌作廢（牌 id 每局重複使用）
      pendingEyeRevealSeatRef.current = null; // 上一局還沒等到打出的揭露記號不能帶到新的一局（牌 id 每局重複使用）
      pendingEyeFlipSeatRef.current = null;
      myRevealedRef.current = null; // 上一局自己暗槓留下的吃碰槓不能帶到這一局
      dismissedOwnActionsRef.current = null;
      playedFxRef.current.clear();
      // 上一局還在播的宣告特效：取消移除計時器，畫面立即清空（見下方 declareFx: []）
      fxTimersRef.current.forEach(clearTimeout);
      fxTimersRef.current.clear();
      declareEndRef.current.clear();
      clearFlowerFx(); // 上一局的補花膠囊同理（見下方 flowerFx: []）
      // 上一局自己補花的動畫如果還沒播完就換局了，剩下的巢狀計時器要失效，不能再把這一局的手牌
      // 蓋回上一局補花演到一半的樣子（審伯 2026-11-08 必修②）；myGen 捕捉到的號碼跟這裡不一樣就不會寫 state
      flowerAnimGuardRef.current.invalidate();
      endGuards(); // 上一局摸牌、吃碰槓的保險計時器作廢（牌 id 每局重複使用）
      const msg = payload as {
        currentTurn: number;
        dealerSeat: number;
        prevalentWind: number;
        wallCount: number;
        players: {
          id: string;
          name: string;
          seat: number;
          tileCount: number;
          revealed: Meld[];
          flowers: Tile[];
          discards: Tile[];
          isDealer: boolean;
          winFx?: WinFx;
          avatarUrl?: string | null;
        }[];
        roundInfo?: RoundInfo;
        playerScores?: number[];
        dice?: [number, number, number];
        doorSeat?: number;
        paceUntil?: number | null; // 開局動畫的伺服器期限（老柯第二段起有，搭配 serverNow 換算）
        serverNow?: number;
      };
      const gsAt = performance.now();
      const mySeat = msg.players.find((p) => p.id === myId)?.seat ?? -1;
      setState((prev) => ({
        ...prev,
        status: "playing",
        mySeat,
        currentTurn: msg.currentTurn,
        dealerSeat: msg.dealerSeat,
        wallRemaining: msg.wallCount,
        lastDiscard: null,
        focusDiscard: null,
        paceNote: null,
        availableActions: [],
        pendingAddKong: null,
        robKong: false,
        pendingFlowerRob: null,
        robFlower: false,
        tingSeats: [],
        eyeSeats: [],
        declareFx: [],
        flowerFx: [],
        flowerLabel: false,
        flowerAnimating: false,
        opponentHands: null,
        // 這一局的發牌（座位頻道）還沒到：先清空手牌，不能露出上一局的牌（老闆決策 226：新局開始閃 0.幾秒上一局手牌）；先到就保留
        myHand: dealtThisGameRef.current ? prev.myHand : [],
        // 座位頻道的發牌（含莊家的眼牌選項）可能先到，先到就保留
        eyeOptions: dealtThisGameRef.current ? prev.eyeOptions : [],
        eyeWithTing: dealtThisGameRef.current ? prev.eyeWithTing : false,
        chiForbidden: [],
        // 上一局最後摸進的牌 id 不能留到新局（牌 id 每局重複使用）；座位頻道的發牌先到就保留它標的那張
        drawnTileId: dealtThisGameRef.current ? prev.drawnTileId : null,
        // 開新局：莊家一開始的 17 張是發牌給的，不是「摸」的，不用空格（老闆 2026-11-08）
        drawnSeat: null,
        hasDrawn: msg.currentTurn === msg.dealerSeat, // dealer starts with 17
        players: msg.players.map((p) => ({
          id: p.id,
          name: p.name,
          seat: p.seat,
          tileCount: p.tileCount,
          flowers: p.flowers || [],
          discards: p.discards || [],
          revealed: p.revealed || [],
          isDealer: p.isDealer,
          ...(p.winFx ? { winFx: p.winFx } : {}), // 開局廣播也帶座位代號（老柯第二版），一開局就能預載
          ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}), // 開局廣播也帶 LINE 頭像（老柯 2026-10-29），和 winFx 一樣要保留
        })),
        winner: undefined,
        winners: undefined,
        settlement: undefined,
        gameOver: false,
        handStats: undefined,
        remainingWall: undefined,
        ...(msg.roundInfo ? { roundInfo: msg.roundInfo } : {}),
        ...(msg.playerScores ? { playerScores: msg.playerScores } : {}),
        ...(msg.dice ? { dice: msg.dice } : {}),
        ...(msg.doorSeat != null ? { doorSeat: msg.doorSeat } : {}),
        nextGameReady: [],
        nextGameAllReady: false,
        opening: null,
        swap: null,
        swapMine: null,
        swapReadyAt: 0,
      }));
      // 開局補花：每家開局的花都是剛補的；依座位順序（自己→下家→對家→上家）每隔 0.12 秒出現
      const opening = flowerTrackerRef.current.onGameStart(msg.players.map((p) => ({ seat: p.seat, flowers: p.flowers || [] })), msg.roundInfo);
      // 開局動畫：本人的原始發牌先到了就從這裡開始播（開局補花由動畫演，不放舊的膠囊）
      const op = openingSessionRef.current.onGameStart({ dealerSeat: msg.dealerSeat, mySeat, dice: msg.dice, ruleOn: !!stateRef.current.roomSettings?.diceRule,
        flowers: [0, 1, 2, 3].map((s) => msg.players.find((p) => p.seat === s)?.flowers ?? []), at: gsAt,
        ...(msg.paceUntil && msg.serverNow ? { leftMs: msg.paceUntil - msg.serverNow } : {}) });
      if (op) startOpening(op);
      else for (const p of opening) playFlowerFx(p.seat, p.flowers, mySeat < 0 ? 0 : ((p.seat - mySeat + 4) % 4) * 0.12);
    });

    // --- mj_swap (public)：美國麻將換三張的進度（決策 334 第二批；沒有牌面）。換完（done）記下莊家最早能打的時間 ---
    onHeld(channel, "mj_swap", ({ payload, at }) => {
      setState((prev) => {
        const next = reduceSwapPublic(prev, payload as SwapPublicMsg, at);
        return prev.swap && !next.swap ? { ...next, players: swapDonePlayers(next.players, next.dealerSeat, next.mySeat) } : next;
      });
    });

    bindPrivateEvents(channel, myId, roomCode);

    // --- mj_draw (public) ---
    onHeld(channel, "mj_draw", ({ payload }) => {
      const { seat, tileCount, wallCount, flowers } = payload as {
        seat: number;
        tileCount: number;
        wallCount: number;
        flowers?: Tile[];
      };
      // 牌局節奏（和伺服器的 paceUntil 一致）：別家是眼牌者時，伺服器在同一個請求裡摸牌＋自動打出，事件一次送來；
      // 其他三家也要等他翻牌＋停 1 秒（補到花再加 1 秒）才看到打出和輪到下一家，所以接下來的事件先排隊。
      // 別家補花（不是眼牌者）：伺服器會等膠囊播完才處理下一個動作，這裡只顯示「補花中」
      const cur = stateRef.current;
      const newFlowerN = Math.max(0, (flowers?.length ?? 0) - (cur.players.find((p) => p.seat === seat)?.flowers.length ?? 0));
      const gotFlower = newFlowerN > 0;
      // 這次補了幾張花，停留時間就跟著張數拉長（和伺服器 paceMs 同一條公式），不然連補兩張看起來還是只等一張的時間
      const flowerPaceMs = gotFlower ? FLOWER_PACE_MS + FLOWER_STAGGER_PACE_MS * (newFlowerN - 1) : 0;
      if (seat !== cur.mySeat && cur.eyeSeats.includes(seat) && !document.hidden) {
        const ms = EYE_PACE_MS + flowerPaceMs;
        holdFor(ms);
        showPace({ seat, kind: "eye" }, ms);
        // 我也眼牌、看得到這家的手牌：記下來等這家打出（剛摸到的那張），借那張牌做暫時揭露（見 mj_discard）
        pendingEyeRevealSeatRef.current = cur.eyeSeats.includes(cur.mySeat) ? seat : null;
        // 翻牌只給「自己也已經眼牌」的人看（決策 271）；自己沒眼牌照舊只停＋「摸牌中…」
        pendingEyeFlipSeatRef.current = cur.eyeSeats.includes(cur.mySeat) ? seat : null;
      } else {
        pendingEyeRevealSeatRef.current = null;
        pendingEyeFlipSeatRef.current = null;
        if (gotFlower && seat !== cur.mySeat) showPace({ seat, kind: "flower" }, flowerPaceMs);
      }
      // 自己補到花交給 mj_draw_tile 處理（那邊才看得到完整手牌，可以把花牌放進手牌最右邊）；
      // 這裡先叫過一次會把 FlowerTracker 的基線吃掉，mj_draw_tile 那邊就看不到新補的花了，所以跳過自己
      if (flowers && seat !== cur.mySeat) noteFlowers(seat, flowers);
      setState((prev) => ({
        ...prev,
        wallRemaining: wallCount,
        hasDrawn: true,
        // 這家真的摸進一張牌（含槓後、補花後補牌）：別家手牌欄那張空一格就看這個，不是張數取模（老闆 2026-11-08）
        drawnSeat: seat,
        // 七搶一不搶後會重送摸牌事件；若又要等七搶一，後面的 pending 事件會再設回來
        pendingFlowerRob: null,
        robFlower: false,
        players: prev.players.map((p) =>
          p.seat === seat ? { ...p, tileCount, ...(flowers ? { flowers } : {}) } : p
        ),
      }));
    });

    // --- mj_discard ---
    onHeld(channel, "mj_discard", ({ payload }) => {
      dismissedOwnActionsRef.current = null;
      const { seat, tile } = payload as {
        seat: number;
        tile: Tile;
        availableActions: { type: string; playerSeat: number }[];
      };
      const keepEarlyActions = freshPrivateActionsRef.current;
      freshPrivateActionsRef.current = false;
      setState((prev) => ({
        ...prev,
        lastDiscard: { tile, from: seat },
        focusDiscard: { tile, from: seat },
        // Clear actions — new mj_available_actions will re-populate after this
        // arrives (server sends mj_discard first, action broadcasts second).
        // 登入房的按鈕走座位頻道，可能比這個事件先到：這張牌有給我按鈕就保留
        availableActions:
          keepEarlyActions && (payload as { availableActions?: { playerSeat: number }[] }).availableActions?.some((a) => a.playerSeat === prev.mySeat)
            ? prev.availableActions
            : [],
        eyeOptions: [],
        eyeWithTing: false,
        chiForbidden: [],
        drawnTileId: prev.mySeat === seat ? null : prev.drawnTileId,
        // 打出後那張就收回去了，不管是摸到的還是吃碰來的都要貼緊（老闆 2026-11-08）
        drawnSeat: prev.drawnSeat === seat ? null : prev.drawnSeat,
        players: prev.players.map((p) =>
          p.seat === seat
            ? {
                ...p,
                // Bug #5: prevent duplicate discards
                discards: p.discards.some((d) => d.id === tile.id)
                  ? p.discards
                  : [...p.discards, tile],
                tileCount: p.tileCount - 1,
              }
            : p
        ),
        // If not my discard, keep hand; if mine, remove that tile
        myHand:
          prev.mySeat === seat
            ? prev.myHand.filter((t) => t.id !== tile.id)
            : prev.myHand,
      }));
    });

    // --- mj_discard（另外直接訂閱，不進排隊；配合 mj_draw 設的 pendingEyeRevealSeatRef） ---
    // 我也眼牌、剛標記在等這家打出：眼牌自動摸打的規則是「不能胡就打出剛摸到的那張」，所以打出的這張
    // 就是剛摸到的那張，借它做一份暫時的揭露（手牌多放這張＋標成剛摸到），讓眼牌者真的看得到摸了什麼，
    // 撐到 mj_opponent_hands 的權威快照套用為止（那份快照已經移出 SLOW_DRAW_PASS，會跟著排隊，不會搶先
    // 蓋掉這份揭露）。不用等排隊：這份本來就是要立刻顯示給使用者看的暫時畫面，跟 mj_draw／mj_draw_tile
    // 一樣繞過節奏關卡
    channel.on("broadcast", { event: "mj_discard" }, ({ payload }) => {
      const { seat, tile } = payload as { seat: number; tile: Tile };
      startOppFlip(seat, tile, false);
      if (pendingEyeRevealSeatRef.current !== seat) return;
      pendingEyeRevealSeatRef.current = null;
      setState((prev) => {
        const hands = prev.opponentHands;
        const idx = hands?.findIndex((h) => h.seat === seat) ?? -1;
        if (!hands || idx === -1 || hands[idx].hand.some((t) => t.id === tile.id)) return prev;
        return {
          ...prev,
          opponentHands: hands.map((h, i) => (i === idx ? { ...h, hand: [...h.hand, tile], drawnTileId: tile.id } : h)),
        };
      });
    });
    // 別家眼牌摸到就自動胡（自摸）：沒有打出事件，牌面用這局結束事件的 winTile（結算本身照舊排隊，翻完才出）
    channel.on("broadcast", { event: "mj_game_over" }, ({ payload }) => {
      const w = (payload as { winners?: { seat: number; winTile?: Tile; from?: number | null }[] }).winners?.[0];
      if (w?.winTile && w.from == null) startOppFlip(w.seat, w.winTile, true);
    });

    // --- mj_action (chi/pong/kong) ---
    onHeld(channel, "mj_action", ({ payload }) => {
      const noticeKey = ++claimNoticeSeq;
      dismissedOwnActionsRef.current = null;
      const msg = payload as {
        type: string;
        seat: number;
        tiles: Tile[];
        tileCount?: number;
      };
      const keepEarlyActions = freshPrivateActionsRef.current;
      freshPrivateActionsRef.current = false;
      // 自己暗槓用的 myRevealed：在 setState 外面取出並清掉（用完就丟，不留給下一次槓）
      const pendingMyRevealed = myRevealedRef.current;
      const ownHiddenKongNow = msg.type === "concealed_kong" && msg.seat === stateRef.current.mySeat;
      if (ownHiddenKongNow) myRevealedRef.current = null;
      setState((prev) => {
        const meld: Meld = {
          type: msg.type as Meld["type"],
          tiles: msg.tiles,
          from: prev.lastDiscard?.from,
        };
        // If I'm the one who did chi/pong/kong, immediately remove the used
        // tiles from my hand to avoid a brief window where stale tiles are
        // clickable before mj_hand_update arrives (causes "卡住" feel).
        // 自己暗槓：公開廣播只有蓋著的 4 張（沒有牌面也沒有真的 id），改用座位頻道的 myRevealed；
        // 還沒到就先不加這一副（不畫空白牌），等 mj_hand_update 整份更正
        const ownHiddenKong = msg.type === "concealed_kong" && msg.seat === prev.mySeat;
        // 剛好多一副才採用（舊的、或 mj_hand_update 已經先套用過都不採用）
        const mine = ownHiddenKong ? ownConcealedKongMelds(prev.players.find((p) => p.seat === prev.mySeat)?.revealed ?? [], pendingMyRevealed) : null;
        const meldTileIds = new Set((ownHiddenKong ? (mine ?? []).flatMap((m) => m.tiles) : msg.tiles).map((t) => t.id));
        const updatedHand =
          msg.seat === prev.mySeat
            ? prev.myHand.filter((t) => !meldTileIds.has(t.id))
            : prev.myHand;
        return {
          ...prev,
          currentTurn: msg.seat,
          lastDiscard: null,
          // 被吃碰槓走的那張已經不在海底：中間的大牌一起拿掉
          focusDiscard: prev.focusDiscard && meldTileIds.has(prev.focusDiscard.tile.id) ? null : prev.focusDiscard,
          // 我槓完補牌的按鈕（槓上開花、再槓）走座位頻道，可能比這個事件先到
          availableActions: keepEarlyActions && msg.seat === prev.mySeat ? prev.availableActions : [],
          hasDrawn: true, // after chi/pong/kong player must discard (or already drew for kong)
          // 吃、碰、(連續)吃碰、槓都是「拿別家或自己手上的牌湊成一副」，不是摸牌：那張不空格、貼緊；
          // 明槓補牌會再收到一次 mj_draw，到時候才會重新空格（老闆 2026-11-08）
          drawnSeat: prev.drawnSeat === msg.seat ? null : prev.drawnSeat,
          actionNotice: { seat: msg.seat, type: msg.type, key: noticeKey },
          myHand: updatedHand,
          // 被吃碰槓拿走的那張從打出那家的海底拿掉（和伺服器輸出的 state 一致，不用等輪詢）
          players: prev.players.map((p) => {
            const discards = p.discards.filter((t) => !meldTileIds.has(t.id));
            if (ownHiddenKong && p.seat === msg.seat) return { ...p, discards, revealed: mine ?? p.revealed, tileCount: msg.tileCount ?? p.tileCount };
            return p.seat === msg.seat
              ? {
                  ...p,
                  discards,
                  // 輪詢可能比這個事件先拿到吃碰完的狀態：同一組已經在了就不再加（不然會暫時出現兩組）
                  revealed: p.revealed.some((m) => m.tiles.length === msg.tiles.length && msg.tiles.every((t) => m.tiles.some((x) => x.id === t.id)))
                    ? p.revealed
                    : [...p.revealed, meld],
                  tileCount: msg.tileCount ?? p.tileCount,
                }
              : { ...p, discards };
          }),
        };
      });
      // 吃碰槓提示（吃碰區原地閃）0.75 秒後收掉；之後又有人吃碰就不動新的那個
      setTimeout(() => {
        setState((prev) => (prev.actionNotice?.key === noticeKey ? { ...prev, actionNotice: null } : prev));
      }, CLAIM_FX_MS);
    });

    // --- mj_add_kong_pending (public): 加槓中，等其他家決定要不要搶槓 ---
    onHeld(channel, "mj_add_kong_pending", ({ payload }) => {
      const { seat, tile, tileCount } = payload as {
        seat: number;
        tile: Tile;
        tileCount: number;
      };
      setState((prev) => ({
        ...prev,
        pendingAddKong: { seat, tile },
        availableActions: [],
        robKong: false,
        players: prev.players.map((p) =>
          p.seat === seat ? { ...p, tileCount } : p
        ),
      }));
    });

    // --- mj_eye_declared (public)：有人打牌時一起宣告眼牌；ting＝第一輪同時算地聽（雙色特效） ---
    onHeld(channel, "mj_eye_declared", ({ payload }) => {
      const { seat, ting } = payload as { seat: number; tile: Tile; ting?: boolean };
      setState((prev) => ({
        ...prev,
        eyeSeats: prev.eyeSeats.includes(seat) ? prev.eyeSeats : [...prev.eyeSeats, seat],
        tingSeats: ting && !prev.tingSeats.includes(seat) ? [...prev.tingSeats, seat] : prev.tingSeats,
      }));
      playDeclareFx(seat, ting === true);
    });

    // --- mj_ting_declared (public): 第一輪宣告眼牌時伺服器同時算地聽 ---
    onHeld(channel, "mj_ting_declared", ({ payload }) => {
      const { seat } = payload as { seat: number; tile: Tile };
      setState((prev) => ({
        ...prev,
        tingSeats: prev.tingSeats.includes(seat) ? prev.tingSeats : [...prev.tingSeats, seat],
      }));
    });

    // --- mj_flower_rob_pending (public): 有人摸到第 8 張花，等 7 張花的人決定要不要七搶一 ---
    onHeld(channel, "mj_flower_rob_pending", ({ payload }) => {
      const { robberSeat, fromSeat, tile } = payload as {
        robberSeat: number;
        fromSeat: number;
        tile: Tile;
      };
      setState((prev) => ({
        ...prev,
        pendingFlowerRob: { robberSeat, fromSeat, tile },
        availableActions: [],
        robFlower: false,
      }));
    });

    // --- mj_add_kong (public): 加槓完成，把那組碰升成槓（不新增一組） ---
    onHeld(channel, "mj_add_kong", ({ payload }) => {
      const noticeKey = ++claimNoticeSeq;
      const { seat, tile, tileCount } = payload as {
        seat: number;
        tile: Tile;
        tileCount: number;
      };
      setState((prev) => ({
        ...prev,
        currentTurn: seat,
        pendingAddKong: null,
        robKong: false,
        actionNotice: { seat, type: "add_kong", key: noticeKey },
        myHand:
          seat === prev.mySeat
            ? prev.myHand.filter((t) => t.id !== tile.id)
            : prev.myHand,
        players: prev.players.map((p) => {
          if (p.seat !== seat) return p;
          // 輪詢可能已經先拿到升級後的槓，找不到同種的碰就不動
          const idx = p.revealed.findIndex(
            (m) => m.type === "pong" && tileKey(m.tiles[0]) === tileKey(tile)
          );
          const revealed =
            idx === -1
              ? p.revealed
              : p.revealed.map((m, i) =>
                  i === idx ? { ...m, type: "kong" as const, tiles: [...m.tiles, tile] } : m
                );
          return { ...p, revealed, tileCount };
        }),
      }));
      setTimeout(() => {
        setState((prev) => (prev.actionNotice?.key === noticeKey ? { ...prev, actionNotice: null } : prev));
      }, CLAIM_FX_MS);
    });

    // --- mj_turn_advance (from discard when no actions, to avoid flash) ---
    onHeld(channel, "mj_turn_advance", ({ payload }) => {
      const { currentTurn, hasDrawn } = payload as {
        currentTurn: number;
        hasDrawn: boolean;
      };
      if (currentTurn === stateRef.current.mySeat && !hasDrawn) turnAdvanceAtRef.current = Date.now();
      setState((prev) => ({
        ...prev,
        currentTurn,
        hasDrawn,
      }));
    });

    // --- mj_pass ---
    onHeld(channel, "mj_pass", ({ payload }) => {
      const { seat: _seat, allPassed, currentTurn: newTurn, hasDrawn: newHasDrawn } = payload as {
        seat: number;
        allPassed?: boolean;
        currentTurn?: number;
        hasDrawn?: boolean;
      };
      setState((prev) => ({
        ...prev,
        // Only clear my own action buttons if *I* was the one passing. Do not
        // clear based on `allPassed` — in edge cases (stale broadcasts, out-of-
        // order delivery) that can hide my still-valid chi/pong button before
        // I've had a chance to decide. A legitimate allPassed=true always
        // implies my own pass already cleared them earlier.
        availableActions:
          prev.mySeat === _seat ? [] : prev.availableActions,
        robKong: prev.mySeat === _seat ? false : prev.robKong,
        robFlower: prev.mySeat === _seat ? false : prev.robFlower,
        ...(allPassed ? { pendingFlowerRob: null } : {}),
        // When allPassed, server sends authoritative turn state so currentTurn
        // + hasDrawn update together (no "輪到你摸牌" flash).
        ...(allPassed && newTurn != null && newHasDrawn != null
          ? { currentTurn: newTurn, hasDrawn: newHasDrawn }
          : {}),
      }));
    });

    // --- mj_leave_request ---
    onHeld(channel, "mj_leave_request", ({ payload }) => {
      const { requesterId, requesterName, requesterSeat } = payload as {
        requesterId: string;
        requesterName: string;
        requesterSeat: number;
      };
      setState((prev) => ({
        ...prev,
        leaveRequest: { requesterId, requesterName, requesterSeat, approvedCount: 0, deniedCount: 0 },
        leaveResult: null,
      }));
    });

    // --- mj_leave_vote ---
    // --- mj_room_closed：這場已寫紀錄並刪房（最終結算照常顯示） ---
    onHeld(channel, "mj_room_closed", ({ payload }) => {
      markClosed(closedFromEvent(payload));
    });

    onHeld(channel, "mj_leave_vote", ({ payload }) => {
      const { approvedCount, deniedCount, result, requesterSeat, requesterName } = payload as {
        voterId: string;
        voterSeat: number;
        approve: boolean;
        approvedCount: number;
        deniedCount: number;
        result: "granted" | "denied" | "vote";
        requesterSeat: number;
        requesterName: string;
      };
      // 四家同意解散：房間會被關掉，先停在「這場已結束」，總分等 mj_room_closed 帶來
      if (result === "granted") markClosed({ endReason: "dissolved", players: [] });
      setState((prev) => ({
        ...prev,
        leaveRequest:
          result === "vote"
            ? {
                requesterId: prev.leaveRequest?.requesterId ?? "",
                requesterName,
                requesterSeat,
                approvedCount,
                deniedCount,
              }
            : undefined,
        leaveResult: result === "granted" ? "granted" : result === "denied" ? "denied" : prev.leaveResult,
        // If granted, game becomes finished
        ...(result === "granted" ? { status: "finished" as const } : {}),
      }));
    });

    // --- mj_next_game_ready (partial readiness or all ready) ---
    onHeld(channel, "mj_next_game_ready", ({ payload }) => {
      const { readyIds, allReady } = payload as { readyIds: string[]; allReady?: boolean };
      setState((prev) => ({
        ...prev,
        nextGameReady: readyIds,
        nextGameAllReady: allReady === true,
      }));
    });

    // --- mj_game_over ---
    onHeld(channel, "mj_game_over", ({ payload }) => {
      dismissedOwnActionsRef.current = null;
      freshPrivateActionsRef.current = false;
      dealtThisGameRef.current = false;
      openingSessionRef.current.reset(); // 這一局的開局事件不能配到下一局
      endGuards(); // 這一局結束：摸牌、吃碰槓的保險計時器作廢
      if ((payload as { gameOver?: boolean }).gameOver) matchOverRef.current = true;
      // 牌局結束：三家手牌改看結算攤牌（allHands），不再顯示眼牌視角
      setState((prev) => ({ ...prev, opponentHands: null }));
      const msg = payload as {
        winnerSeat: number;
        winnerName: string | null;
        score: ScoreResult | null;
        winners?: MjWinner[];
        allHands: MjHandReveal[];
        settlement?: Settlement;
        playerScores?: number[];
        roundInfo?: RoundInfo;
        gameOver?: boolean;
        handStats?: HandStats;
        remainingWall?: Tile[];
        winFx?: WinFx; // 贏家帳號的專屬胡牌特效代號（自摸時才有）
      };
      // 放槍被胡走的那張（不是自摸）從海底拿掉，和伺服器輸出的 state 一致
      const wonFromDiscard = new Set((msg.winners ?? []).filter((w) => w.from != null && w.winTile).map((w) => w.winTile!.id));
      setState((prev) => ({
        ...prev,
        players: wonFromDiscard.size
          ? prev.players.map((p) => ({ ...p, discards: p.discards.filter((t) => !wonFromDiscard.has(t.id)) }))
          : prev.players,
        status: "finished",
        availableActions: [],
        // 搶槓胡：結算畫面靠 lastDiscard 顯示「某某 放槍」，把加槓的牌放回來
        lastDiscard: prev.pendingAddKong
          ? { tile: prev.pendingAddKong.tile, from: prev.pendingAddKong.seat }
          : prev.lastDiscard,
        pendingAddKong: null,
        robKong: false,
        pendingFlowerRob: null,
        robFlower: false,
        winner:
          msg.winnerSeat >= 0
            ? {
                ...msg.winners?.find((w) => w.seat === msg.winnerSeat),
                seat: msg.winnerSeat,
                name: msg.winnerName || "",
                score: msg.score || { fans: [], totalFan: 0 },
                allHands: msg.allHands,
                ...(msg.winFx ? { winFx: msg.winFx } : {}),
              }
            : {
                seat: -1,
                name: "",
                score: { fans: [], totalFan: 0 },
                allHands: msg.allHands,
              },
        winners: msg.winners && msg.winners.length > 0 ? msg.winners : undefined,
        settlement: msg.settlement,
        playerScores: msg.playerScores ?? prev.playerScores,
        roundInfo: msg.roundInfo ?? prev.roundInfo,
        gameOver: msg.gameOver ?? false,
        handStats: msg.handStats ?? prev.handStats,
        remainingWall: msg.remainingWall ?? prev.remainingWall,
      }));
    });

    const sync = syncRef.current;
    channel.subscribe((status) => {
      sync.setChannel("room", status === "SUBSCRIBED");
      if (status === "SUBSCRIBED") {
        console.log("[mj] connected to room", roomCode);
        const rid = roomIdRef.current;
        if (rid) {
          fetchState(rid); // 第一次訂閱上、斷線重連後再訂閱上：都補抓一次
          autoDrawKickRef.current(); // 斷線期間該摸的牌：馬上補
        }
      }
    });

    channelRef.current = channel;


    return () => {
      sync.removeChannel("room");
      rt.removeChannel(channel);
      channelRef.current = null;
    };
  }, [roomCode, playerName, myId, fetchState, markClosed, bindPrivateEvents, playDeclareFx, playFlowerFx, noteFlowers, clearFlowerFx, onHeld, holdFor, showPace, startOppFlip, rtGen, endGuards, startOpening]);

  const isHost = state.hostId === myId || (state.hostId === "" && state.mySeat === 0);

  // --- API calls ---

  /** 動作 API：登入房回 401／403 時通知頁面（退回登入閘門／回大廳），錯誤照樣往外丟 */
  const call = useCallback(async (path: string, body: Record<string, unknown>) => {
    try {
      return await api("POST", path, body);
    } catch (err) {
      const status = (err as { status?: number }).status;
      // 開局時房裡有人被暫停（房卡，403 player_suspended）不是登入問題：不回大廳，由等人畫面跳「不能開局」
      const playerSuspended = status === 403 && /"player_suspended"/.test((err as Error).message);
      if ((status === 401 || status === 403) && !playerSuspended) onAuthErrorRef.current?.(status);
      throw err;
    }
  }, []);

  const createRoom = useCallback(async () => {
    const data = await api<{ code: string; roomId: string }>("POST", "/api/mahjong/create", {
      hostId: myId,
    });
    return data;
  }, [myId]);

  const joinRoom = useCallback(
    async (code: string, name: string) => {
      const data = await api<{ seat: number; roomId: string }>("POST", "/api/mahjong/join", {
        code,
        playerId: myId,
        name,
      });
      return data;
    },
    [myId]
  );

  // 開始遊戲（老闆 2026-11-20）：房主按開始＝發起開局確認，倒數 10 秒、四家都同意伺服器才發牌；回應的確認馬上讀一次狀態接上
  const startGame = useCallback(async () => {
    const rid = roomIdRef.current;
    if (!rid) return;
    try {
      await call("/api/mahjong/start", {
        roomId: rid,
        playerId: myId,
      });
    } finally { fetchStateRef.current?.(rid); }
  }, [myId, call]);

  /** 開局確認：按「同意」，帶畫面上這一輪的編號。409 stale_confirm（上一輪）、started（已開局）＝重讀狀態就好、不顯示錯誤；
   *  403 player_suspended 回 body 給頁面跳「不能開局」 */
  const confirmStart = useCallback(async (): Promise<{ ok: boolean; message?: string; body?: unknown }> => {
    const rid = roomIdRef.current;
    const confirmId = startCfmRef.current.startConfirm?.id;
    if (!rid || !confirmId) return { ok: false, message: "這次開局已經取消" };
    try {
      await call("/api/mahjong/start-confirm", { roomId: rid, playerId: myIdRef.current, confirmId });
      return { ok: true };
    } catch (err) {
      const m = (err as Error).message;
      if (/stale_confirm|"started"/.test(m)) return { ok: true };
      if (isClientOutdated(err)) return { ok: false, message: CLIENT_OUTDATED_MSG };
      const frozen = rulesFrozenMessage(err);
      if (frozen) return { ok: false, message: frozen };
      let body: unknown = null;
      try { body = JSON.parse(m); } catch { /* 不是 JSON */ }
      return { ok: false, body, message: /expired/.test(m) ? "時間到了，請房主重新開始" : /no_confirm/.test(m) ? "這次開局已經取消" : "送出失敗，請再按一次" };
    } finally { fetchStateRef.current?.(rid); }
  }, [call]);

  /** 開局確認：取消對戰（v3：倒數結束後四家都能按；帶這一輪的編號；上一輪的 409 stale_confirm＝重讀狀態就好） */
  const cancelStart = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    const rid = roomIdRef.current;
    const confirmId = startCfmRef.current.startConfirm?.id;
    if (!rid || !confirmId) return { ok: true };
    try {
      await call("/api/mahjong/start-cancel", { roomId: rid, playerId: myIdRef.current, confirmId });
      return { ok: true };
    } catch (err) {
      if (/stale_confirm/.test((err as Error).message)) return { ok: true };
      return { ok: false, message: "取消失敗，請再按一次" };
    } finally { fetchStateRef.current?.(rid); }
  }, [call]);

  /** 倒數到 0：麻將沒有 tick，讀一次狀態，伺服器就會判斷要不要作廢 */
  const refreshState = useCallback(() => { const rid = roomIdRef.current; if (rid) fetchStateRef.current?.(rid); }, []);

  /**
   * 摸牌回應回來後，座位頻道的摸牌通知（mj_draw_tile）漏掉的保險（老闆 2026-12-17「輪到自己摸牌卻沒摸到」）：
   * DRAW_BACKFILL_MS 後還沒收到「這一張」的摸牌通知，就先用回應裡的那張牌放進手牌（加自摸胡、加槓按鈕）；
   * MY_EVENT_REFETCH_MS 後還是沒收到，補抓一次完整狀態（花、暗槓選項以伺服器為準）。通知正常到就什麼都不做、不多打 API。
   * recv0＝送出摸牌前收到過幾個摸牌通知；life＝送出前的保險輪次（卸載、換局後回來的回應不排）
   */
  const backfillDraw = useCallback((rid: string, life: number, recv0: number, res: DrawResponse) => {
    const tile = res.drawnTile;
    // 這一次的摸牌通知到了沒：回應有牌就要對到同一張（別的通知不算）；沒牌（流局等）就看有沒有新的摸牌通知
    const got = () => { const r = myRecvRef.current; return r.draw !== recv0 && (!tile || r.drawTileId === tile.id); };
    const missed = () => !got() && roomIdRef.current === rid && !closedRef.current;
    if (tile && !res.autoDiscarded && !res.autoWin && !res.flowerRob) guardLater(life, DRAW_BACKFILL_MS, () => {
      const cur = stateRef.current;
      // 還在等這一張：輪到我、手牌是「該摸牌」的張數、手上還沒有這張（事件晚到、補抓已經套用就不重複放）
      if (!missed() || cur.status !== "playing" || cur.currentTurn !== cur.mySeat || cur.myHand.length % 3 !== 1 || cur.myHand.some((t) => t.id === tile.id)) return;
      progressRef.current++;
      stateGateRef.current.noteLocalChange(); // 在這之前送出的 state 請求回來時不能把這張牌拿掉
      dismissedOwnActionsRef.current = null;
      freshPrivateActionsRef.current = true;
      drawBackfillRef.current = { tileId: tile.id, acts: myActsRef.current };
      setState((prev) => {
        if (prev.currentTurn !== prev.mySeat || prev.myHand.length % 3 !== 1 || prev.myHand.some((t) => t.id === tile.id)) return prev;
        const hand = safeHand([...prev.myHand, tile]);
        const actions: { type: string; tiles?: Tile[] }[] = res.canWin ? [{ type: "win" }] : [];
        for (const id of res.addKongOptions ?? []) {
          const t = hand.find((x) => x.id === id);
          if (t) actions.push({ type: "add_kong", tiles: [t] });
        }
        return { ...prev, myHand: hand, availableActions: actions, hasDrawn: true, drawnTileId: tile.id, drawnSeat: prev.mySeat };
      });
    });
    guardLater(life, MY_EVENT_REFETCH_MS, () => { if (missed() && stateRef.current.status === "playing") fetchStateRef.current?.(rid); });
  }, [guardLater]);

  /** 摸牌：回傳結果給自動摸牌決定要不要重試（lib/mahjong/autoDraw.ts） */
  const drawTileAction = useCallback(async (): Promise<DrawOutcome> => {
    const rid = roomIdRef.current;
    if (!rid) return "retry";
    const cur = stateRef.current;
    const eye = cur.eyeSeats.includes(cur.mySeat) && !document.hidden;
    const drawToken = eyeDrawRef.current.start(eye);
    const recv0 = myRecvRef.current.draw, life = guardLifeRef.current;
    if (eye) holdFor(SLOW_DRAW_WAIT_MS); // 眼牌：先排隊，收到摸到的牌再翻（在背景就不翻，直接套用）
    try {
      const res = (await call("/api/mahjong/draw", {
        roomId: rid,
        playerId: myId,
      })) as DrawResponse | null;
      const h = holdRef.current;
      const tile = res?.drawnTile;
      // 私人事件還沒到（不同頻道、順序不保證）：用 API 回應的那張先開始翻，打出等翻完＋停 1 秒。
      // 事件已經先處理過這一次摸牌就什麼都不做（不重新計時、不蓋掉新狀態）
      if (eye && tile && eyeDrawRef.current.claimResponse(drawToken, tile.id)) {
        if (!h.on) return "ok"; // 排隊已經結束（等太久保險放行）：打出已套用，不能再把牌加回去
        holdFor(SLOW_DRAW_MS + SLOW_DRAW_PAUSE_MS);
        h.slowTile = tile.id;
        setState((prev) => ({
          ...prev,
          myHand: prev.myHand.some((t) => t.id === tile.id) ? prev.myHand : safeHand([...prev.myHand, tile]),
          slowDraw: { tileId: tile.id, win: res?.canWin === true || res?.autoWin === true },
          availableActions: [],
          hasDrawn: true,
          drawnTileId: tile.id,
        }));
      } else if (eye && !tile && h.on && h.slowTile === undefined) {
        releaseHold(); // 沒摸到牌（例如進入七搶一）：直接套用
      } else if (!eye && res) {
        backfillDraw(rid, life, recv0, res);
      }
    } catch (err) {
      releaseHold();
      // 「已經摸過牌了」（吃碰後的廣播還沒到、或回應遺失後重送）、「等待其他玩家動作中」都是正常情況：
      // 交給自動摸牌分類——過時就重抓狀態、等吃碰就晚點再問、網路／伺服器錯誤就退避重試
      const outcome = classifyDrawError(err);
      if (outcome === "retry") console.warn("[mj] draw failed, will retry:", err);
      return outcome;
    }
    return "ok";
  }, [myId, call, holdFor, releaseHold, backfillDraw]);

  /** 換三張（POST /api/mahjong/swap）：pick 蓋 3 張、take 從某家拿第幾個位置、decide 莊家換不換、timeout 倒數到 0。
   *  伺服器說已經換完（done）但這裡還在換牌中（漏收事件）：收掉換牌畫面、重抓狀態 */
  const swapAct = useCallback(async (body: SwapActBody | { action: "timeout" }): Promise<boolean> => {
    const rid = roomIdRef.current;
    if (!rid) return false;
    const handBefore = stateRef.current.myHand.length;
    try {
      const r = (await call("/api/mahjong/swap", { roomId: rid, playerId: myId, ...body })) as { phase?: string } | undefined;
      if (r?.phase === "done" && stateRef.current.swap) {
        setState((prev) => ({ ...prev, swap: null, swapReadyAt: 0 }));
        fetchState(rid);
      }
      return true;
    } catch (err) {
      console.error("[mj] swap failed:", body.action, err);
      fetchState(rid);
      if (body.action === "timeout") return false;
      const status = (err as { status?: number }).status;
      if (status != null && status >= 400 && status < 500) return false;
      // 網路斷或 5xx：可能已經生效、只是回應遺失 → 先問伺服器現在的狀態再決定要不要解鎖（見 swapActApplied）
      const still: SwapAuthority = await (body.action === "decide"
        ? api<{ phase?: string }>("POST", "/api/mahjong/swap", { roomId: rid, playerId: myId, action: "timeout" }).then((r) => ({ phase: r.phase }))
        : api<{ gameState?: { hand?: Tile[] } | null }>("GET", `/api/mahjong/state?roomId=${rid}&playerId=${myId}`).then((d) => ({ hand: d.gameState?.hand }))
      ).catch(() => null);
      return swapActApplied(body, status, handBefore, still);
    }
  }, [myId, call, fetchState]);
  const swapPick = useCallback((tileIds: number[]) => swapAct({ action: "pick", tileIds }), [swapAct]);
  const swapTake = useCallback((fromSeat: number, index: number) => swapAct({ action: "take", fromSeat, index }), [swapAct]);
  const swapDecide = useCallback((again: boolean) => swapAct({ action: "decide", again }), [swapAct]);
  // 倒數到 0 送一次 timeout（伺服器沒有計時器，靠請求結算過期的步驟）；沒動靜（時鐘差）就每 2 秒再送，直到換段
  useEffect(() => {
    const sw = state.swap;
    if (!sw) return;
    let id: ReturnType<typeof setTimeout>;
    const fire = () => { void swapAct({ action: "timeout" }); id = setTimeout(fire, 2000); };
    id = setTimeout(fire, Math.max(0, sw.deadline - performance.now()) + 150);
    return () => clearTimeout(id);
  }, [state.swap, swapAct]);
  // 換完、等最後一家拿牌的動畫：時間到重畫一次（needsDiscard 才會變 true）
  useEffect(() => {
    const left = (state.swapReadyAt ?? 0) - performance.now();
    if (!(left > 0)) return;
    const id = setTimeout(() => setState((prev) => ({ ...prev, swapReadyAt: 0 })), left);
    return () => clearTimeout(id);
  }, [state.swapReadyAt]);

  const discardTile = useCallback(
    async (tileId: number, declareEye?: boolean) => {
      const rid = roomIdRef.current;
      if (!rid) return;
      if (openingActive(stateRef.current.opening, performance.now())) return; // 開局動畫還沒播完
      if (swapBlocking(stateRef.current, performance.now())) return; // 換三張中（決策 334 第二批）
      // Bug #16: prevent double-discard race condition
      if (discardingRef.current) return;
      discardingRef.current = true;
      myActsRef.current++;
      freshPrivateActionsRef.current = false;
      stateGateRef.current.beginLocal(); // 打出前（和伺服器處理完之前）送出的 state 回應不能把這張牌放回手上
      // Optimistically remove tile from hand + mark hasDrawn=false so UI
      // doesn't keep showing "輪到你打牌" during the pending-action window
      setState((prev) => {
        const tile = prev.myHand.find((t) => t.id === tileId);
        return {
          ...prev,
          myHand: prev.myHand.filter((t) => t.id !== tileId),
          availableActions: [],
          eyeOptions: [],
          eyeWithTing: false,
          chiForbidden: [],
          drawnTileId: null,
          drawnSeat: prev.drawnSeat === prev.mySeat ? null : prev.drawnSeat,
          hasDrawn: false,
          lastDiscard: tile ? { tile, from: prev.mySeat } : prev.lastDiscard,
          focusDiscard: tile ? { tile, from: prev.mySeat } : prev.focusDiscard,
        };
      });
      try {
        await call("/api/mahjong/discard", {
          roomId: rid,
          playerId: myId,
          tileId,
          ...(declareEye ? { declareEye: true } : {}),
        });
      } catch (err) {
        console.error("[mj] discard failed:", err);
        // Revert on failure — poll will fix state
        const rid2 = roomIdRef.current;
        if (rid2) fetchState(rid2);
      } finally {
        discardingRef.current = false;
        if (stateGateRef.current.endLocal()) fetchState(rid); // 打牌請求在路上時丟掉過輪詢：現在補抓
      }
    },
    [myId, fetchState, call]
  );

  const doAction = useCallback(
    async (actionType: string, tiles?: Tile[]) => {
      const rid = roomIdRef.current;
      if (!rid) return;
      // 自己回合（摸牌後）的「過」只是不做自摸胡／暗槓／加槓，不送後端：
      // 後端在沒有等待窗口時收到 pass 會直接跳到下一家
      const cur = stateRef.current;
      if (
        actionType === "pass" &&
        cur.currentTurn === cur.mySeat &&
        cur.hasDrawn &&
        !cur.robKong &&
        !cur.robFlower &&
        !cur.pendingAddKong &&
        !cur.pendingFlowerRob
      ) {
        // 地聽／眼牌後不能換牌：不胡就打出剛摸到的那張
        if ((cur.tingSeats.includes(cur.mySeat) || cur.eyeSeats.includes(cur.mySeat)) && cur.drawnTileId != null) {
          await discardTile(cur.drawnTileId);
          return;
        }
        dismissedOwnActionsRef.current = ownTurnKey(cur.roundInfo, cur.wallRemaining, cur.drawnTileId);
        setState((prev) => ({ ...prev, availableActions: [] }));
        return;
      }
      // Optimistically clear action buttons immediately
      freshPrivateActionsRef.current = false;
      stateGateRef.current.beginLocal();
      progressRef.current++;
      actionsInFlightRef.current++;
      setState((prev) => ({ ...prev, availableActions: [] }));
      let failed = false;
      myActsRef.current++;
      const recv0 = { ...myRecvRef.current }, acts0 = myActsRef.current, life = guardLifeRef.current;
      try {
        const res = await call("/api/mahjong/action", {
          roomId: rid,
          playerId: myId,
          actionType,
          tiles: tiles?.map((t) => t.id),
        });
        console.log(`[mj] action ${actionType} success`, res);
      } catch (err) {
        console.error(`[mj] action ${actionType} failed:`, err, { tiles: tiles?.map(t => ({ id: t.id, display: t.display })) });
        failed = true;
      } finally {
        // 請求回來了：在路上時送出的 state 請求，回應一律當作過時
        actionsInFlightRef.current--;
        progressRef.current++;
      }
      const refetch = stateGateRef.current.endLocal(); // 動作在路上時丟掉過輪詢：補抓一次
      // Resync state from server to recover（要在上面放行之後，這份回應的按鈕才會採用）
      if (failed || refetch) fetchState(rid);
      else if (CLAIM_ACTIONS.has(actionType)) {
        // 吃碰槓成功後通知漏掉的保險（老闆 2026-12-17「吃下去就卡住」）：MY_EVENT_REFETCH_MS 後這一次要的通知沒到
        // （吃碰＝新手牌；槓＝新手牌和補到的牌兩種都要；加槓＝新手牌或補到的牌），或吃碰槓的公開通知漏了、畫面還不能打牌，就補抓一次。
        // 只算送出之後收到、不過時的那幾種（審伯 R2）；正常收到就不多打 API
        guardLater(life, MY_EVENT_REFETCH_MS, () => {
          const cur = stateRef.current, r = myRecvRef.current;
          if (roomIdRef.current !== rid || closedRef.current || cur.status !== "playing") return;
          const hand = r.hand !== recv0.hand, drew = r.draw !== recv0.draw;
          const got = actionType === "kong" ? hand && drew : actionType === "add_kong" ? hand || drew : hand;
          // 加槓可能進搶槓等待、槓後補花動畫或七搶一等待中：本來就還不能打牌，只看通知；我已經打出去也不用看
          const waiting = actionType === "add_kong" || cur.flowerAnimating || cur.pendingFlowerRob != null || cur.robFlower;
          const canDiscard = waiting || myActsRef.current !== acts0 || (cur.currentTurn === cur.mySeat && cur.hasDrawn && cur.myHand.length % 3 === 2);
          if (!got || !canDiscard) fetchStateRef.current?.(rid);
        });
      }
    },
    [myId, fetchState, discardTile, call, guardLater]
  );

  /**
   * 等人階段退出房間（POST /api/mahjong/leave）：回傳 null＝已經離開（成功，或伺服器說本來就不在房內 404），
   * 字串＝失敗要顯示的提示；開局了（409）順便重抓狀態，畫面換成牌桌、走原本的投票離開
   */
  /** 房主踢人（POST /api/mahjong/kick，帶登入）：不經過 call（403 not_host 不是登入問題，不能把人退回大廳）；只有 401 交給登入處理 */
  const kickPlayer = useCallback(async (targetPlayerId: string): Promise<KickResult> => {
    const rid = roomIdRef.current;
    if (!rid) return { ok: false, message: "操作失敗，請重新整理" };
    try {
      await api("POST", "/api/mahjong/kick", { roomId: rid, targetPlayerId });
      return { ok: true };
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0;
      if (status === 401) onAuthErrorRef.current?.(401);
      fetchState(rid);
      return kickOutcome(status, parseBody((err as Error).message));
    }
  }, [fetchState]);

  const leaveWaiting = useCallback(async (): Promise<string | null> => {
    const rid = roomIdRef.current;
    if (!rid) return null;
    try {
      await call("/api/mahjong/leave", { roomId: rid });
      return null;
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 404) return null;
      if (status === 409) {
        fetchState(rid);
        return /game_in_progress/.test((err as Error).message) ? "牌局已經開始，不能直接退出" : "退出失敗，請再試一次";
      }
      if (status === 401 || status === 403) return null; // 頁面已經由 onAuthError 處理（退回登入或回大廳）
      return "退出失敗，請再試一次";
    }
  }, [call, fetchState]);

  const requestLeave = useCallback(async () => {
    const rid = roomIdRef.current;
    if (!rid) return;
    try {
      await call("/api/mahjong/leave-request", {
        roomId: rid,
        playerId: myId,
      });
    } catch (err) {
      console.error("[mj] leave-request failed:", err);
    }
  }, [myId, call]);

  const voteLeave = useCallback(
    async (approve: boolean) => {
      const rid = roomIdRef.current;
      if (!rid) return;
      try {
        await call("/api/mahjong/leave-vote", {
          roomId: rid,
          playerId: myId,
          approve,
        });
      } catch (err) {
        console.error("[mj] leave-vote failed:", err);
      }
    },
    [myId, call]
  );

  /**
   * 按「下一局」：成功就先把自己標成已同意（不用等 mj_next_game_ready 廣播；第 4 個按、已經開新局時不標，見 readyAfterNextGame）；
   * 被拒絕（這局其實還沒結束／整場已結束／房間不在／網路錯誤）回傳要顯示的訊息，並馬上重抓狀態，讓畫面跟上伺服器。
   * 登入失效、座位不是自己的（401／403）由 onAuthError 處理，不另外顯示。
   */
  const nextGame = useCallback(async (): Promise<string | null> => {
    const rid = roomIdRef.current;
    if (!rid) return null;
    const pressedGame = gameKeyOf(stateRef.current.roundInfo); // 按的是哪一局的結算
    try {
      const res = (await call("/api/mahjong/next-game", {
        roomId: rid,
        playerId: myId,
      })) as { started?: boolean } | null;
      // 第 4 個按（started）或回應到之前已經換局：不動；第 1～3 個：先把自己標成已同意
      setState((prev) => {
        const ready = readyAfterNextGame(prev, myId, res, pressedGame);
        return ready ? { ...prev, nextGameReady: ready } : prev;
      });
      return null;
    } catch (err) {
      console.error("[mj] next-game failed:", err);
      const status = (err as { status?: number }).status;
      if (status === 401 || status === 403) return null;
      if (isClientOutdated(err)) return CLIENT_OUTDATED_MSG;
      const frozen = rulesFrozenMessage(err);
      if (frozen) return frozen;
      fetchStateRef.current?.(rid);
      let msg = "";
      try { msg = (JSON.parse((err as Error).message) as { error?: string }).error ?? ""; } catch {}
      if (status === 400 && msg) return `${msg}，已重新整理牌局`;
      if (status === 404) return "房間已經不在了";
      return "沒有送出，請再按一次";
    }
  }, [myId, call]);

  const setRoomIdExternal = useCallback((id: string) => {
    setRoomId(id);
    roomIdRef.current = id;
    // Fetch state immediately on reconnect — don't wait for 5s polling tick
    if (id) {
      fetchState(id);
    }
  }, [fetchState]);

  /** join 成功：登入房改用伺服器回的玩家 id、訂閱座位頻道，再開始抓狀態 */
  const applyJoin = useCallback((info: MjJoinInfo) => {
    if (info.playerId && info.playerId !== myIdRef.current) {
      myIdRef.current = info.playerId;
      setMyId(info.playerId);
      setState((prev) => ({ ...prev, myId: info.playerId! }));
    }
    if (info.privateChannel) setPrivateChannel(info.privateChannel);
    setRoomIdExternal(info.roomId);
  }, [setRoomIdExternal]);

  const isMyTurn = state.currentTurn === state.mySeat;
  const needsDraw = isMyTurn && !state.hasDrawn && state.status === "playing";
  // 輪到我打牌（lib/realtime/stateSync.ts canDiscardNow）：摸到的牌真的進手牌、沒在翻牌／補花／搶槓窗口
  // 開局動畫播完前（決策 334：伺服器只等 4 秒，前端要自己擋）莊家不能打第一張
  const needsDiscard = canDiscardNow(state) && !openingActive(state.opening, performance.now()) && !swapBlocking(state, performance.now());

  // Auto-draw: when it's my turn and I need to draw, do it automatically
  // BUT NOT if there are pending actions OR I just discarded (pending
  // chi/pong/kong/win window on my own discard).
  const justDiscarded =
    state.lastDiscard != null && state.lastDiscard.from === state.mySeat;
  // 老闆 2026-11-04／11-27：原本條件成立時只送一次，請求失敗後條件沒變就再也不送，牌局卡住。
  // 改成該摸牌的期間由 AutoDrawer 負責到底：失敗退避重試、過時重抓狀態、回前景和重連馬上補；同時只有一個請求在路上
  // 房間關了（摸牌 404 → 重抓也 404 → markClosed）也要停，不然會一直送摸牌（代審 R1）
  const shouldAutoDraw = canAutoDraw({ needsDraw, mySeat: state.mySeat, actionCount: state.availableActions.length, justDiscarded, closed: closed !== null });
  const drawFnRef = useRef(drawTileAction);
  useEffect(() => { drawFnRef.current = drawTileAction; }, [drawTileAction]);
  const [autoDraw] = useState(() => new AutoDrawer<ReturnType<typeof setTimeout>>({
    draw: () => drawFnRef.current(),
    sync: () => { const rid = roomIdRef.current; if (rid && !closedRef.current) void fetchStateRef.current?.(rid); },
    isHidden: () => document.hidden,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
  }));
  useEffect(() => {
    if (!shouldAutoDraw) { autoDraw.stop(); return; }
    autoDraw.start();
    // 決策 269 C（老柯 12-18 報告第五節第 3 項）：是 mj_turn_advance 讓我該摸牌的（伺服器確定沒人能吃碰）就馬上摸；
    // 靠輪詢、mj_pass 等其他路徑發現輪到我時，照舊等 DRAW_FIRST_MS
    if (Date.now() - turnAdvanceAtRef.current < TURN_ADVANCE_FRESH_MS) { turnAdvanceAtRef.current = 0; autoDraw.kick(); }
  }, [shouldAutoDraw, autoDraw]);
  useEffect(() => {
    autoDrawKickRef.current = () => autoDraw.kick();
    return () => { autoDrawKickRef.current = () => {}; autoDraw.stop(); };
  }, [autoDraw]);
  // 回前景、網路恢復：馬上補摸（即時連線重連在上面的 channel.subscribe 也會叫一次）
  useEffect(() => {
    const kick = () => autoDraw.kick();
    document.addEventListener("visibilitychange", kick);
    window.addEventListener("pageshow", kick);
    window.addEventListener("online", kick);
    return () => {
      document.removeEventListener("visibilitychange", kick);
      window.removeEventListener("pageshow", kick);
      window.removeEventListener("online", kick);
    };
  }, [autoDraw]);

  return {
    kickEvent,
    kickPlayer,
    state,
    spectatorViewers: viewersAt && viewersAt.rid === roomId ? viewersAt.v : null,
    isHost,
    isMyTurn,
    needsDraw,
    needsDiscard,
    startGame,
    startConfirm: startCfm,
    stateLoaded,
    confirmStart,
    cancelStart,
    refreshState,
    nextGame,
    requestLeave,
    voteLeave,
    drawTile: drawTileAction,
    discardTile,
    swapPick,
    swapTake,
    swapDecide,
    doAction,
    setRoomId: setRoomIdExternal,
    applyJoin,
    closed,
    markClosed,
    createRoom,
    joinRoom,
    leaveWaiting,
    /** 目前的房間 id（聊天綁定「這一場」用） */
    roomId,
  };
}
