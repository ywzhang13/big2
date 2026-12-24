"use client";
// 麻將觀戰模式（小宜〈麻將觀戰模式-UIUX完整規格-2026-10-30〉；老闆 2026-10-30 定案：只限 LINE 登入、不延遲、被觀戰者可收回、效力到房間結束、只能看）。
// 獨立路由 /mahjong/watch：一般打牌頁和大老二頁都不載入這支。
//   入口（輸入房號）→ 錯誤（房號不存在、未開局、沒有 LINE 登入、自己在這桌、已結束、網路）→ 選玩家申請（等待／拒絕／冷卻，倒數用伺服器時間）
//   → 觀戰（頂部「觀戰中・○○視角」、右側視角抽屜切換、離開觀戰）→ 被收回：先清掉手牌再顯示提示
// 觀戰中牌桌用一般牌桌元件畫，但所有操作都不接（不出牌、不吃碰槓胡、不眼牌）。
// 聊天、語音、互動（2026-11-13）：看得到、聽得到（名牌旁泡泡、互動動畫、聊天室），不能說、不能丟，聊天室寫「觀戰中，僅能觀看」。
import MjFixedRatio from "@/components/mahjong/MjFixedRatio";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMobileBoard, useMobileLandscape, useRotateSnap } from "@/components/mahjong/useMobileBoard";
import { PortraitHint } from "@/components/gameLobby/MjLobbyAuth";
import type { Tile } from "@/lib/mahjong/tiles";
import type { MjHandReveal } from "@/hooks/useMahjong";
import type { WinFx } from "@/lib/mahjong/gameState";
import { getRealtimeClient } from "@/lib/realtime/client";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/realtime/syncPolicy";
import { EYE_DRAW_MS, FLOWER_FX_MS, FLOWER_STAGGER_MS } from "@/lib/mahjong/pace";
import { useMjAuth } from "@/hooks/useAuth";
import MjBoard from "@/components/mahjong/MjBoard";
import MjBoardMobile from "@/components/mahjong/MjBoardMobile";
import MjFlowerFx from "@/components/mahjong/MjFlowerFx";
import MjPrefsPanel from "@/components/mahjong/MjPrefsPanel";
import MjResultMobile from "@/components/mahjong/MjResultMobile";
import { useWinShow, WinShowLayer } from "@/hooks/useWinShow";
import { mahjongBgm, useBgm } from "@/lib/bgm";
import { preloadFx, unlockAudio } from "@/lib/social/fx/engine";
import { useGameAudioSession } from "@/lib/gameAudioSession";
import { useTableSounds, useTableVoice } from "@/hooks/useTableSounds";
import { voiceSnapshotOf } from "@/lib/mahjong/tableVoice";
import MjTableMenu from "@/components/mahjong/MjTableMenu";
import MjSeatSwitch from "@/components/mahjong/spectate/MjSeatSwitch";
import SpectatePicker from "@/components/spectate/SpectatePicker";
import { SpxToast, useTick } from "@/components/spectate/SpectateHost";
import {
  clockSkew, fetchView, lookupRoom, requestSpectate, toSpectateView,
  type SpectateLookupError, type SpectateRoom, type SpectateTarget, type SpectateView,
} from "@/lib/spectate/client";
import MjChat, { MjChatButton } from "@/components/mahjong/MjChat";
import MjChatLogBox, { useMjChatFeed } from "@/components/mahjong/MjChatLog";
import MjFx from "@/components/mahjong/MjFx";
import { useNotchSide } from "@/components/gameTable/useNotchSide";
import { autoWatchSeat, roomPollMs, useSpectateRoomFeed } from "@/components/spectate/useSpectateRoomFeed";
import { clearWatch, loadWatch, RESUME_MS, resumeDecision, saveWatch, type SavedWatch, type WatchTarget } from "@/components/spectate/watchResume";
import MjWatchFinal, { type MjWatchRecord } from "@/components/mahjong/spectate/MjWatchFinal";
import "@/components/spectate/spectate.css";
import { mjRuleTags } from "@/components/mahjong/mjLobbySections";
import MjOpeningStage from "@/components/mahjong/opening/MjOpeningStage";
import { openingDiceKind, openingFromState, type MjOpening } from "@/components/mahjong/opening/realDeal";
import MjSwapLive from "@/components/mahjong/opening/MjSwapLive";
import type { SwapBoard } from "@/components/mahjong/opening/MjSwap";
import { swapFromState, type MjSwapLive as MjSwapState, type MjSwapMine, type SwapStateMsg } from "@/components/mahjong/opening/swapLive";

const WIND = ["東", "南", "西", "北"];
/** 房間畫面有申請在等回應時多久重查一次 */
export const PENDING_POLL_MS = 1500;
const noop = () => {};
const swapNoop = async () => false; // 觀戰換三張：不能操作
/** 重新整理接回（阿妍〈麻將觀戰補強規劃〉M1）：正在看誰存在這個分頁，key 同其他款的做法、麻將自己一個 */
export const MJ_WATCH_KEY = "mj_watch_target";
const store = () => window.sessionStorage;

// 翻牌動畫播放時長（審伯首審必修②）：跟 hooks/useMahjong.ts 的 SLOW_DRAW_MS 同一個值，
// 玩家自己畫面的翻牌動畫也是播這麼久，兩邊對齊
export const WATCH_FLIP_MS = 800;
/** 吃碰槓閃字停多久（同 hooks/useMahjong.ts CLAIM_FX_MS） */
const CLAIM_FX_MS = 750;

/** pull() 拿到 403／404／410（房間不見了或被收回權限）時，要不要當成「房間關閉」自動退出（老闆 2026-11-08）：
 * 整場打完伺服器會刪房，下一次一定會拿到 404／410——如果已經看過最後一把的結算（gameOver＋winner），
 * 這次不是房間中途關閉，是預期中的事，結算畫面留著，觀戰者自己按「離開觀戰」才離開；
 * 403（主動收回觀戰權限）不受影響，照舊立刻退出；還沒看過最後一把結算時，404／410 照舊視為房間關閉 */
export function shouldExitOnRoomGone(status: 403 | 404 | 410, sawFinalSettlement: boolean): boolean {
  return status === 403 || !sawFinalSettlement;
}

/** 重新整理、重新進頁時要不要接回存的那一家（M1／M2；拆成純函式給 tests/_mj-watch-resume.ts 測，行為同 91d3dfb／9907dc6）：
 *  watch＝直接看那一家（房間還在＝查房的座位；房間不在了、10 分鐘內＝讀紀錄看總積分榜）；picker＝照一般流程（drop＝存的作廢）。
 *  房間還在時共用規則不看時間，麻將這裡另外擋：超過 10 分鐘沒在看就不接回（房間不在了的由共用規則擋）；那位不在這桌了也作廢 */
export function mjResumePlan(saved: SavedWatch | null, code: string, r: Parameters<typeof resumeDecision>[2], now: number):
  { kind: "watch"; target: WatchTarget } | { kind: "picker"; drop: boolean } {
  if (!saved || saved.code !== code) return { kind: "picker", drop: false };
  const d = now - saved.at < RESUME_MS ? resumeDecision(saved, code, r, now) : { kind: "picker" as const, drop: true };
  if (d.kind === "picker") return d;
  if (!r.ok) return { kind: "watch", target: d.target };
  const p = r.data.players.find((x) => x.playerId === d.target.playerId);
  return p ? { kind: "watch", target: { ...d.target, seat: p.seat } } : { kind: "picker", drop: true };
}

/** 410 沒附紀錄（整場打完、房間正在關）最多再抓幾次、間隔多久；用完就當「已結束」退出（阿妍規劃第四節第 8 點） */
export const ENDED_RETRY_MAX = 10;
export const ENDED_RETRY_MS = 1000;
/** 403／404／410 怎麼處理（阿妍〈麻將觀戰補強規劃〉M2，照十三支 watchOutcome）：
 *  keep＝在線看過最後一把結算，畫面留著（不換成只有總積分榜的紀錄版，第 9 點）；final＝410 附紀錄，停止讀取、顯示總積分榜；
 *  retry＝410 還沒有紀錄，等一下再抓（有上限）；exit＝照舊退出（403 收回、404、重抓用完） */
export function roomGoneOutcome(status: 403 | 404 | 410, body: Record<string, unknown>, sawFinalSettlement: boolean, retries: number):
  { kind: "keep" | "exit" } | { kind: "final"; record: MjWatchRecord } | { kind: "retry"; ms: number } {
  if (!shouldExitOnRoomGone(status, sawFinalSettlement)) return { kind: "keep" };
  if (status !== 410) return { kind: "exit" };
  const rec = body.record as MjWatchRecord | undefined;
  if (rec && Array.isArray(rec.players)) return { kind: "final", record: rec };
  return retries < ENDED_RETRY_MAX ? { kind: "retry", ms: ENDED_RETRY_MS } : { kind: "exit" };
}

/** mj_game_over 廣播的內容（app/api/mahjong/action/route.ts 的 gameOverEvent()）：每一局結束都會發一次，
 *  不是只有整場最後一局才有；流局時 winnerSeat＝-1、winnerName／score 都是 null（審伯必修②） */
export interface GameOverPayload {
  winnerSeat: number; winnerName: string | null; score: unknown;
  // winFx：贏家帳號的專屬自摸特效代號，伺服器在 winners[] 這個陣列裡用物件展開整份 WinnerEntry 帶過來
  // （lib/mahjong/events.ts 的 gameOverEvent），不在上面單獨的 winnerSeat／score 這幾個欄位裡
  winners: { seat: number; name: string; score: unknown; winFx?: WinFx }[];
  allHands?: MjHandReveal[];
  settlement: unknown; playerScores?: number[]; roundInfo: unknown; gameOver: boolean;
  remainingWall?: Tile[]; handStats?: unknown;
}

/** 把 mj_game_over 的內容套進目前畫面（老闆 2026-11-08）：伺服器在同一個請求裡「先廣播這個事件、才刪房」，
 *  所以廣播一定會送到，但緊接著的 404／410（房間已經刪掉）不一定還拿得到資料——這個事件本身就夠蓋出結算畫面，
 *  不用等那次注定會撲空的輪詢。view 是 null（還沒拿過任何一次視角，事件比第一次 view 早到）時不套，
 *  等正常的 pull() 建立基線，不會卡在載入中以外的狀態。
 *  胡牌和流局都要能正常顯示（審伯必修②）：流局（winnerSeat < 0）用跟玩家自己畫面同一套空值
 *  {fans:[], totalFan:0}（照 hooks/useMahjong.ts 輪詢分支的流局寫法），不會因為 score 是 null 讓
 *  MjResultMobile 讀 winner.score.fans 壞掉；局結束時帶入伺服器已經給的 allHands，四家攤牌才看得到 */
export function applyGameOverEvent(view: SpectateView | null, p: GameOverPayload): SpectateView | null {
  if (!view) return view;
  const isDraw = p.winnerSeat == null || p.winnerSeat < 0;
  // winFx 沒有單獨帶在 winnerSeat／score 旁邊，要從 winners[] 裡找回同一個座位的那筆（老闆 2026-11-08：
  // 這裡漏了這個欄位，觀戰的人會先看到沒有 winFx 的這份、播出預設的金色自摸浮層，等下一次 pull() 拿到
  // 補上 winFx 的完整快照，才換成玩家自己設定的特效，變成播兩次）
  const winFx = isDraw ? undefined : p.winners?.find((w) => w.seat === p.winnerSeat)?.winFx;
  const winner = (isDraw
    ? { seat: -1, name: "", score: { fans: [], totalFan: 0 }, allHands: p.allHands }
    : { seat: p.winnerSeat, name: p.winnerName ?? "", score: p.score, allHands: p.allHands, ...(winFx ? { winFx } : {}) }) as SpectateView["winner"];
  return {
    ...view,
    status: "finished",
    winner,
    winners: (p.winners ?? []) as SpectateView["winners"],
    settlement: p.settlement as SpectateView["settlement"],
    playerScores: p.playerScores ?? view.playerScores,
    roundInfo: p.roundInfo as SpectateView["roundInfo"],
    gameOver: p.gameOver,
    remainingWall: p.remainingWall ?? view.remainingWall,
    handStats: p.handStats as SpectateView["handStats"],
  };
}

/** mj_draw 這一次要晚幾毫秒才讓觀戰者拉到最新資料（老闆 2026-11-08）：和玩家自己畫面同一條公式
 *  （hooks/useMahjong.ts 的 mj_draw 處理）——那家正在眼牌才要「慢慢摸」（EYE_DRAW_MS），剛好疊到補花
 *  （FLOWER_FX_MS + 每多一張疊 FLOWER_STAGGER_MS）就兩段相加，不是眼牌、也沒補花就是 0（不用慢摸） */
export function computeEyeDrawDelayMs(seat: number, eyeSeats: number[], newFlowerCount: number): number {
  const eyeMs = eyeSeats.includes(seat) ? EYE_DRAW_MS : 0;
  const flowerMs = newFlowerCount > 0 ? FLOWER_FX_MS + FLOWER_STAGGER_MS * (newFlowerCount - 1) : 0;
  return eyeMs + flowerMs;
}

/** 觀戰拉到的狀態 → 要播的開局動畫（決策 334）：被看那家的 myDeal（有人打牌後就不給）＋伺服器期限，和本人同一份（realDeal openingFromState）。
 *  cur＝正在播的那一份：還沒到期限就沿用（不重播）；gameStartAt＝收到 mj_game_start 的時間（在場看開局才有，和本人同一個起點）。
 *  沒有 myDeal、不在打牌中、期限已過、動畫已播完＝null（照舊直接顯示手牌） */
export function watchOpeningOf(gs: unknown, v: Pick<SpectateView, "status" | "players" | "mySeat" | "myHand" | "dealerSeat" | "dice" | "roomSettings">,
  cur: MjOpening | null, gameStartAt: number | null, key: number, now = performance.now()): MjOpening | null {
  if (cur && now < cur.until) return cur;
  const g = (gs ?? {}) as { myDeal?: unknown; myDrawnTileId?: number | null; paceUntil?: number; serverNow?: number;
    swap?: { round?: number; phase?: string }; mySwap?: { myPile?: Tile[] } };
  const left = g.paceUntil && g.serverNow ? g.paceUntil - g.serverNow : 0;
  if (!g.myDeal || v.status !== "playing" || !(left > 0)) return null;
  // 換三張：被看那家開局動畫還沒播完就先蓋了 3 張（伺服器收），手牌少了這 3 張對不上發牌，要補回去才接得上
  const hand = g.swap?.round === 1 && g.swap.phase === "pick" && g.mySwap?.myPile?.length ? [...v.myHand, ...g.mySwap.myPile] : v.myHand;
  const op = openingFromState({ key, deal: g.myDeal, hand, drawnTileId: g.myDrawnTileId ?? null,
    flowers: [0, 1, 2, 3].map((s) => v.players.find((p) => p.seat === s)?.flowers ?? []), mySeat: v.mySeat, dealerSeat: v.dealerSeat,
    dice: v.dice, ruleOn: !!v.roomSettings?.diceRule, leftMs: left, at: now, origin: gameStartAt ?? undefined });
  return op && now < op.origin + op.total ? op : null;
}

/** 觀戰的換三張畫面（決策 334 第二批）：被看那一家的換牌狀態（swap 公開、mine＝他蓋出的牌和拿到的牌、readyAt＝換完後莊家最早能打的時間） */
export type WatchSwap = { swap: MjSwapState | null; mine: MjSwapMine | null; readyAt: number };
export const NO_WATCH_SWAP: WatchSwap = { swap: null, mine: null, readyAt: 0 };
/** 觀戰拉到的狀態 → 換三張畫面（和本人讀狀態同一個換算 swapFromState，中途進來、重新整理都接得上；換完的狀態沒有 swap＝不顯示）。
 *  開局動畫還在播（opening）就先不接，和本人一樣等動畫播完（播完會補拉一次）。
 *  prevHand＝上一份畫面的手牌：換完那一刻狀態已經沒有 mySwap，最後一家自動拿的 3 張＝這次手牌多出來的（本人那邊由換完的私人事件給），
 *  接在這一輪已拿到的後面，飛入的牌面才對得上 */
export function watchSwapOf(gs: unknown, cur: WatchSwap, opening: boolean, at = performance.now(), prevHand: Tile[] = []): WatchSwap {
  if (opening) return cur;
  const g = (gs ?? {}) as SwapStateMsg;
  const s = swapFromState({ swap: cur.swap, swapMine: cur.mine, swapReadyAt: cur.readyAt, drawnTileId: null }, g, at);
  let mine = s.swapMine;
  if (cur.swap && !s.swap && mine) {
    const had = new Set(prevHand.map((t) => t.id));
    const added = (g.hand ?? []).filter((t) => t.suit !== "f" && !had.has(t.id));
    if (added.length) mine = { ...mine, received: [...mine.received, ...added] };
  }
  return s.swap === cur.swap && s.swapReadyAt === cur.readyAt && JSON.stringify(mine) === JSON.stringify(cur.mine) ? cur : { swap: s.swap, mine, readyAt: s.swapReadyAt };
}

/** pull() 要不要被「慢慢摸牌」關卡擋下來（老闆 2026-11-08）：不管是誰呼叫 pull()（定時輪詢、soonAfter
 *  排的那次、visibilitychange、online），只要還沒到 until 時間就擋住，摸到的牌不會提早出現 */
export function isHeldForSlowDraw(hold: { on: boolean; until: number }, now: number): boolean {
  return hold.on && now < hold.until;
}

/** 剛拿到新的一張牌（drawnTileId 變了）而且正在看的這家是眼牌的人，才播翻牌動畫；不是眼牌、或張數沒變
 *  （不是真的摸到新牌，例如重新整理拿到同一份快照）都不播（老闆 2026-11-08） */
export function shouldShowSlowDrawFlip(view: Pick<SpectateView, "drawnTileId" | "eyeSeats" | "mySeat">, prevDrawnTileId: number | null): boolean {
  return view.drawnTileId != null && view.drawnTileId !== prevDrawnTileId && view.eyeSeats.includes(view.mySeat);
}

/** 延後套用的結算（mj_game_over，眼牌那家正在慢慢摸時）在真的要套用「畫面」前，要不要被取消／忽略
 *  （審伯首審必修③）：alive=false（換視角、離開觀戰、effect 重跑）或這段等待期間已經換了新局
 *  （viewRef 現在的 roundInfo 跟排程當下不一樣，表示有更新的快照先蓋過去了）都要跳過，不能把舊結算蓋回去。
 *  注意：finalSettlementRef／viewRef 本身是在收到事件的當下「立刻」同步更新的（不受這個函式影響），
 *  這裡只控制「要不要呼叫 setView 把畫面換成這份結算」 */
export function shouldApplyDelayedSettlement(alive: boolean, currentRoundInfo: unknown, scheduledRoundInfo: unknown): boolean {
  return alive && JSON.stringify(currentRoundInfo) === JSON.stringify(scheduledRoundInfo);
}

/** 從「已經處理完」的最新快照（newView）找出 seat 剛摸到的那張牌：一般摸牌後自動打出＝newView.lastDiscard
 *  那張；自摸結束＝newView.winner／winners 裡 seat 那家的 winTile。兩種都找不到（例如槓後補牌、連續吃碰
 *  這類不是「摸一張就定案」的事件）回傳 null，呼叫端退回原本整段延遲、不翻牌的做法（審伯首審必修②） */
export function findJustDrawnTile(newView: Pick<SpectateView, "lastDiscard" | "status" | "winner" | "winners">, seat: number): Tile | null {
  if (newView.lastDiscard && newView.lastDiscard.from === seat) return newView.lastDiscard.tile;
  if (newView.status === "finished") {
    if (newView.winner?.seat === seat && newView.winner.winTile) return newView.winner.winTile;
    const w = newView.winners?.find((x) => x.seat === seat);
    if (w?.winTile) return w.winTile;
  }
  return null;
}

/** 摸牌當下（t=0）就能播正確翻牌動畫的關鍵：以「摸牌前的舊快照」oldView 為底（審伯複審必修②——
 *  不能用已經處理完的 newView 當底，那樣棄牌堆、海底、currentTurn 全部會是「打出後」的樣子，等於
 *  提早洩漏結果；也不會混進已核准觀戰那家以外的任何新資料，因為整份都原封不動沿用 oldView），
 *  只在被觀戰那家的手牌多放一張剛摸到的牌（findJustDrawnTile 找出來的那張），讓翻牌動畫在 t=0
 *  立刻顯示正確的牌，不用等到最終狀態（可能已經是打出後或結算）才看得到 */
export function buildMidDrawView(oldView: SpectateView, tile: Tile): SpectateView {
  return { ...oldView, myHand: [...oldView.myHand, tile], drawnTileId: tile.id };
}

/** 別家（也眼牌）摸牌、正在看的這家眼牌看得到他的手牌（決策 314）：t=0 的暫時畫面。
 *  以已經處理完的 newView 為底、只把那家「自動打出剛摸到的牌」這一步倒回去（手牌放回那張並標成剛摸到、海底拿掉、
 *  還輪到他、中間大牌是上一家打的那張）——和玩家本人畫面（hooks/useMahjong.ts mj_discard 的暫時揭露、打出事件排隊）一樣。
 *  不用 oldView 當底：那家自動摸打很快，oldView 可能還沒拉到上一家打出的那張，1.8 秒內上一家會像還沒打。
 *  不是「打出剛摸到的那張」（自摸結束）就沿用 oldView 為底、只在那家手牌多放這張 */
export function buildMidOppDrawView(oldView: SpectateView, newView: SpectateView, seat: number, tile: Tile): SpectateView {
  const put = (v: SpectateView) => v.opponentHands?.map((h) => (h.seat === seat && !h.hand.some((t) => t.id === tile.id) ? { ...h, hand: [...h.hand, tile], drawnTileId: tile.id } : h)) ?? null;
  if (newView.status !== "playing" || newView.lastDiscard?.from !== seat || newView.lastDiscard.tile.id !== tile.id) return { ...oldView, opponentHands: put(oldView) };
  const prevSeat = (seat + 3) % 4;
  const prevTile = newView.players.find((p) => p.seat === prevSeat)?.discards.at(-1);
  return {
    ...newView,
    currentTurn: seat, hasDrawn: true, lastDiscard: null,
    focusDiscard: prevTile ? { tile: prevTile, from: prevSeat } : oldView.focusDiscard,
    players: newView.players.map((p) => (p.seat === seat ? { ...p, discards: p.discards.filter((t) => t.id !== tile.id), tileCount: p.tileCount + 1 } : p)),
    opponentHands: put(newView),
  };
}

/** 收到 mj_draw 時要不要走 stagedEyeReveal（t=0 先拉已處理完的狀態、照本人時間軸重播剛摸到的牌）：
 *  正在看的這家自己摸牌（沒疊補花）；或別家眼牌者摸牌、而正在看的這家看得到他的手牌（眼牌，opponentHands 有那家；決策 314）。
 *  看的這家沒眼牌就沒有 opponentHands，維持原本整段延遲、不揭露 */
export function shouldStageEyeReveal(cur: Pick<SpectateView, "opponentHands"> | null, seat: number, viewSeat: number | null, ms: number, newFlowerN: number): boolean {
  if (ms <= 0) return false;
  if (seat === viewSeat) return newFlowerN === 0;
  return !!cur?.opponentHands?.some((h) => h.seat === seat);
}

/** 別家手牌欄「摸到的那張空一格」（決策 320）：和打牌畫面的 drawnSeat 同一條規則——真的摸進一張才空，吃碰槓拿到的不空
 *  （老闆 2026-11-08）。mj_draw 記下摸牌那家、伺服器給的張數、是哪一局；畫面上那家還是這個張數（還沒打出、沒吃碰槓）
 *  而且是同一局才空格。打出、吃碰槓張數一定會變，空格自動收回，漏收事件也不會一直留著 */
export type WatchDrawn = { seat: number; tileCount: number; hand: string };
export const watchHandKey = (v: Pick<SpectateView, "roundInfo">) => `${v.roundInfo?.currentRound}-${v.roundInfo?.currentGame}-${v.roundInfo?.dealerConsecutive}`;
export function watchDrawnSeat(drawn: WatchDrawn | null, v: Pick<SpectateView, "players" | "roundInfo"> | null): number | null {
  if (!drawn || !v || watchHandKey(v) !== drawn.hand) return null;
  return v.players.find((p) => p.seat === drawn.seat)?.tileCount === drawn.tileCount ? drawn.seat : null;
}
/** 收到別家 mj_draw 就先把他的張數換成伺服器給的（打牌畫面的 mj_draw 也是立刻加一張），空格跟著出現；
 *  眼牌那家慢慢摸時拉取被擋住，不先換的話這段時間看不到他摸牌。正在看的那家自己的手牌照舊等拉取 */
export function applyDrawCount(v: SpectateView, seat: number, tileCount: number): SpectateView {
  if (seat === v.mySeat || !v.players.some((p) => p.seat === seat && p.tileCount !== tileCount)) return v;
  return { ...v, players: v.players.map((p) => (p.seat === seat ? { ...p, tileCount } : p)) };
}

/** 中間「最後打出那張」大牌（決策 322 B2）：打牌畫面是收到打出事件就直接換；觀戰靠抓整份資料，打出到下一家摸牌太快時，
 *  抓到的資料裡「最後打出」已經被清掉，會退回更早的那張。這裡用最近一次打出事件補上：同一局、那張還在打出那家的海底
 *  （沒被吃碰槓胡走）才用；伺服器資料有「最後打出」時以伺服器為準 */
export type WatchDiscard = { tile: Tile; from: number; hand: string };
export function withDiscardFocus(v: SpectateView, evt: WatchDiscard | null): SpectateView {
  if (!evt || v.status !== "playing" || v.lastDiscard || watchHandKey(v) !== evt.hand) return v;
  if (v.focusDiscard?.tile.id === evt.tile.id && v.focusDiscard.from === evt.from) return v;
  if (!v.players.find((p) => p.seat === evt.from)?.discards.some((t) => t.id === evt.tile.id)) return v;
  return { ...v, focusDiscard: { tile: evt.tile, from: evt.from } };
}

/** 節奏提示（決策 322 B5，同 hooks/useMahjong.ts 的 mj_draw）：別家眼牌摸牌「○○ 摸牌中…」、別家補花「○○ 補花中…」，
 *  時間和伺服器的節奏同一條公式；正在看的那家自己摸牌不顯示（打牌畫面本人也不顯示） */
export type WatchPace = { seat: number; kind: "eye" | "flower" | "wait" };
export function drawPaceNote(seat: number, viewSeat: number | null, eyeSeats: number[], newFlowerN: number): { note: WatchPace; ms: number } | null {
  if (seat === viewSeat) return null;
  const ms = computeEyeDrawDelayMs(seat, eyeSeats, newFlowerN);
  if (eyeSeats.includes(seat)) return { note: { seat, kind: "eye" }, ms };
  return newFlowerN > 0 ? { note: { seat, kind: "flower" }, ms } : null;
}
/** 抓到的資料裡伺服器說特效還沒播完（剛進來、重新整理接回）：「等待中…」剩下的時間（同 useMahjong fetchState，最多 4 秒） */
export function serverPaceLeft(g: { paceUntil?: number; serverNow?: number }): number {
  const left = g.paceUntil && g.serverNow ? g.paceUntil - g.serverNow : 0;
  return left > 0 ? Math.min(left, 4000) : 0;
}

/** 被看那家自己補花重演要拿哪一份當底（決策 322 B7）：補完停在他的回合、手上有剛摸進的那張、不是眼牌（一般情況）
 *  就用補完的最終畫面，只把剛摸進那張拿掉（上一家打出、輪到他、牌牆張數都對）；不然（眼牌已自動打出、自摸結束、抓不到）用舊畫面 */
export function flowerRevealBase(oldView: SpectateView, fin: SpectateView | null): { view: SpectateView; hand: Tile[]; useFinal: boolean } {
  if (fin && fin.status === "playing" && fin.currentTurn === fin.mySeat && fin.drawnTileId != null && !fin.eyeSeats.includes(fin.mySeat)) {
    return { view: fin, hand: fin.myHand.filter((t) => t.id !== fin.drawnTileId), useFinal: true };
  }
  return { view: oldView, hand: oldView.myHand.filter((t) => t.suit !== "f"), useFinal: false };
}

/** 正在看的那家自己補花（決策 322 B7，同 hooks/useMahjong.ts mj_draw_tile）：每張花先出現在摸牌格，停一半時間冒出「補花」字，
 *  再停一半換下一張；全部演完時伺服器的節奏也剛好結束，再抓到的就是補完的手牌。回傳每一步（第幾毫秒、手牌、摸牌格、有沒有字） */
export function flowerSteps(base: Tile[], added: Tile[], paceMs = FLOWER_FX_MS): { at: number; hand: Tile[]; drawnTileId: number; label: boolean }[] {
  return added.flatMap((tile, i) => {
    const hand = [...base.filter((t) => t.id !== tile.id), tile];
    return [{ at: i * paceMs, hand, drawnTileId: tile.id, label: false }, { at: i * paceMs + paceMs / 2, hand, drawnTileId: tile.id, label: true }];
  });
}

function MahjongWatchPageInner() {
  const auth = useMjAuth();
  const phoneLandscape = useMobileLandscape();
  // 手機橫拿：和打牌頁一樣標動態島在哪邊，沒有動態島那一側只留 10px（右側填滿，老闆 2026-11-29；觀戰漏套 2026-12-09）
  useNotchSide(phoneLandscape);
  // 手機牌桌（和打牌頁一樣：橫拿過再轉直拿時留著不卸，只蓋轉向提示）；以下版面分流都看這個
  const mobile = useMobileBoard(phoneLandscape);
  useRotateSnap(phoneLandscape);
  const lineIn = auth.status === "in" && !!auth.user && !auth.user.isGuest;
  const [code, setCode] = useState("");
  const [room, setRoom] = useState<SpectateRoom | null>(null);
  const [error, setError] = useState<SpectateLookupError | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; assertive?: boolean } | null>(null);
  const [viewSeat, setViewSeat] = useState<number | null>(null);
  const seatRef = useRef<number | null>(null); // 觀戰中事件處理用的座位（開局換座位時跟著改，不重訂頻道）
  // 正在看的那一家（M2：讀畫面靠這個，不靠 room——房間關掉、重新整理接回時 room 是空的）
  const [wt, setWt] = useState<WatchTarget | null>(null);
  // 房間關掉後的整場紀錄（410＋紀錄）：只畫總積分榜
  const [finalRecord, setFinalRecord] = useState<MjWatchRecord | null>(null);
  // 通行票（方案 B 卡 M3）：0＝還沒有票（或被收回、房間已關），拿到票、換新票重開頻道就 +1；聊天紀錄的觀戰頻道跟著重開
  const [rtGen, setRtGen] = useState(0);
  const [view, setView] = useState<SpectateView | null>(null);
  // 觀戰者畫面也要看到別家補花亮正面（老闆 2026-11-07：和玩家自己、別家視角一致）：記每家已經看過的花牌 id，
  // mj_draw 多出來的就是這次補到的，key 一樣用遞增序號（不用跟玩家那邊共用 flowerTrackerRef，觀戰是獨立的畫面）
  const [flowerFx, setFlowerFx] = useState<{ key: number; seat: number; tiles: Tile[]; delay: number; holdMs: number }[]>([]);
  const flowerSeenRef = useRef(new Map<number, Set<number>>());
  const flowerFxKeyRef = useRef(0);
  // 最後一把的結算（老闆 2026-11-08）：整場打完伺服器會刪房，下一次 pull() 一定會拿到 404／410。
  // 這個 ref 記下「已經拿到最後一把的結算（gameOver＋winner）」，404／410 到達時如果是這個情況，
  // 就不要清掉畫面、不要跳錯誤頁，讓結算（誰胡、胡什麼、台數、輸贏）留在畫面上，觀戰者自己按「離開觀戰」才離開；
  // 不是最後一把時房間還在，不會有這個 ref，404／410 仍然照舊視為房間關閉、自動退出
  const finalSettlementRef = useRef(false);
  // 眼牌那家摸牌「慢慢摸」（老闆 2026-11-08）：mj_draw 只靠 soonAfter 晚一點排下一次 pull()，
  // 但 :266 的定時輪詢、visibilitychange／online 都各自呼叫 pull()，原本沒有一個共同的關卡擋住它們，
  // 延遲期間還是可能先拉到摸牌後的最新狀態，讓觀戰者比本人更早看到。這個 ref 是唯一的關卡：
  // pull() 一開始就檢查，是真的擋住「所有」會呼叫 pull() 的入口，不是只擋 mj_draw 自己排的那次
  const holdRef = useRef<{ on: boolean; until: number }>({ on: false, until: 0 });
  // 只在「正在看的那家」自己摸牌時才播放翻牌動畫（跟玩家自己畫面的 SlowDrawTile 共用同一個視覺元件）；
  // 蓋掉 slowDraw={null} 那段舊寫法
  const [slowDraw, setSlowDraw] = useState<{ tileId: number; win: boolean } | null>(null);
  // 別家摸到的那張空一格（決策 320，見 watchDrawnSeat）
  const [drawn, setDrawn] = useState<WatchDrawn | null>(null);
  // 決策 322：最近一次打出（B2 中間大牌）、吃碰槓閃字（B4）、節奏提示（B5）、被看那家自己補花的「補花」字（B7）
  const discardEvtRef = useRef<WatchDiscard | null>(null);
  const [notice, setNotice] = useState<{ seat: number; type: string; key: number } | null>(null);
  const noticeSeqRef = useRef(0);
  const [pace, setPace] = useState<WatchPace | null>(null);
  const paceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** 顯示節奏提示 ms 毫秒（新的蓋掉舊的，同 useMahjong showPace） */
  const showPace = useCallback((note: WatchPace, ms: number) => {
    clearTimeout(paceTimerRef.current);
    setPace(note);
    paceTimerRef.current = setTimeout(() => setPace(null), ms);
  }, []);
  useEffect(() => () => clearTimeout(paceTimerRef.current), []);
  const [flowerLabel, setFlowerLabel] = useState(false);
  const flowerGenRef = useRef(0); // 補花重演的序號：抓到新資料、換視角、離開、又有新的摸牌就作廢舊的計時器
  // 開局動畫（決策 334）：被看那家的 myDeal＋paceUntil 接上（realDeal openingFromState），和本人同一份動畫；播完計時器清掉
  const [opening, setOpening] = useState<MjOpening | null>(null);
  const openingRef = useRef<MjOpening | null>(null);
  const openingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openingSeqRef = useRef(0);
  const gameStartAtRef = useRef<number | null>(null); // 收到 mj_game_start 的時間（performance.now）：在場看開局時當動畫起點，和本人一樣
  const clearOpening = () => { clearTimeout(openingTimerRef.current); openingRef.current = null; setOpening(null); };
  // 換三張（決策 334 第二批）：被看那一家的換牌畫面，每次拉到狀態照伺服器接上（watchSwapOf）
  const [wsw, setWsw] = useState<WatchSwap>(NO_WATCH_SWAP);
  const wswRef = useRef<WatchSwap>(NO_WATCH_SWAP);
  const putWsw = (x: WatchSwap) => { if (x !== wswRef.current) { wswRef.current = x; setWsw(x); } };
  useEffect(() => () => clearTimeout(openingTimerRef.current), []);
  /** 換視角、離開觀戰：上面這幾樣都歸零 */
  const resetTableFx = () => {
    clearOpening(); gameStartAtRef.current = null; putWsw(NO_WATCH_SWAP);
    discardEvtRef.current = null; setNotice(null); clearTimeout(paceTimerRef.current); setPace(null); setFlowerLabel(false); flowerGenRef.current++;
  };
  // t=0 先拉已處理完的狀態、1800ms 才換成最終畫面（stagedEyeReveal，審伯必修②）：每次排一輪新的重播
  // 就加 1，1800ms 那次 setView 之前先比對，序號對不上（同一輪裡又有更新的摸牌、或換視角／離開觀戰）
  // 就不套用，避免舊的重播蓋掉新的狀態
  const revealGenRef = useRef(0);
  // 四家切換的風位排序：換視角時畫面先清空（view＝null），沿用上一份視角的開門／莊家，按鈕順序才不會跳動
  const [lastSeats, setLastSeats] = useState<{ doorSeat?: number; dealerSeat: number } | null>(null);
  if (view && (lastSeats?.doorSeat !== view.doorSeat || lastSeats?.dealerSeat !== view.dealerSeat)) setLastSeats({ doorSeat: view.doorSeat, dealerSeat: view.dealerSeat });
  const [revokedBy, setRevokedBy] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  // 胡牌演出：和打牌頁同一份排程（hooks/useWinShow.tsx）——大牌段 → 浮層或隕石 → 結算，播法、順序、跳過都一樣
  const ws = useWinShow({ winner: view?.winner, status: view?.status ?? "", roundInfo: view?.roundInfo, roomId: room?.roomId ?? "", roomOk: !!view, lastHand: !!view?.gameOver });
  // 大牌、隕石、浮層的聲音：手機要在使用者點擊時建立／叫醒音訊（同打牌頁 hooks/useTableSounds.ts；iPhone 只認 touchend、click、按鍵）
  useEffect(() => {
    const unlock = () => { unlockAudio(); void preloadFx().then(unlockAudio); };
    const evs = ["pointerdown", "touchend", "click", "keydown"] as const;
    evs.forEach((e) => document.addEventListener(e, unlock, true));
    return () => evs.forEach((e) => document.removeEventListener(e, unlock, true));
  }, []);
  useGameAudioSession(!!room); // iPhone：觀戰中也用 ambient 模式，跟背景音樂混音、靜音開關打開時沒聲音（同打牌頁，lib/gameAudioSession.ts）
  // 牌桌配音：觀戰者也聽得到打牌的牌名和吃、碰、槓、胡、自摸（老闆 2026-11-26；同打牌頁）
  useTableVoice({ roomId: room?.roomId ?? "", hand: ws.handKey, snap: voiceSnapshotOf(view) });
  // 出牌聲（決策 322 B3；hooks/useTableSounds.ts 註解：觀戰者也聽得到）：中間大牌換一張就「啪」一聲。
  // 換視角時畫面先清空：房間鍵帶上視角，換人看第一眼的那張只記不響；觀戰不會輪到自己，所以沒有提醒聲
  useTableSounds({
    roomId: view && room ? `${room.roomId}#${view.mySeat}` : "",
    hand: ws.handKey,
    focusDiscard: view?.status === "playing" ? view.focusDiscard : null,
    needsDiscard: false,
    status: view?.status ?? "",
  });
  // 背景音樂（lib/bgm.ts mahjongBgm，同打牌頁）：還沒開始看、等人播大廳 A；牌局 B，最後一局或有人眼牌 C；整場總結算 D 一次
  useBgm(!view || view.status === "waiting" ? "lobby"
    : mahjongBgm({ over: view.status === "finished" && !!view.gameOver, holdResult: ws.winShowHoldResult, eyeSeats: view.eyeSeats,
      totalRounds: view.roomSettings?.totalRounds, roundInfo: view.roundInfo }));
  // 時差只在拿到新的查房資料時算一次；每次重畫都重算的話會抵消經過的時間，查房失敗時倒數就停住、過期也不失效（審伯 THW-R1）
  // 只跟查房給的 serverNow 走（審伯 F2-R1）：觀戰區廣播只換 viewers、serverNow 不變，不能拿舊的伺服器時間重算、把倒數往回拉
  const serverNow = room?.serverNow;
  const skew = useMemo(() => clockSkew(serverNow), [serverNow]);
  // 本場聊天、互動：開始觀戰才讀歷史、訂閱觀戰頻道；離開觀戰清空
  const account = auth.status === "in" ? auth.user?.id ?? "" : "";
  const chatRoomId = viewSeat != null && room ? room.roomId : "";
  const chatRetry = useMjChatFeed({ account, roomId: chatRoomId, roomCode: room?.code ?? "", me: null, spectator: true, rtGen });
  const targets = room?.players ?? [];
  useTick(!!room);

  const flash = useCallback((text: string, assertive?: boolean) => {
    setToast({ text, assertive });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 2500);
  }, []);

  // 房間畫面（決策 283 F3）收到新的查房資料都走這裡：等人中→開打、已被同意就直接進牌桌看那一家（watchRef：watch 在下面定義）
  const statusRef = useRef<SpectateRoom["status"]>(undefined);
  const watchRef = useRef<(seat: number, r: SpectateRoom) => void>(() => {});
  const takeRoom = useCallback((d: SpectateRoom) => {
    const was = statusRef.current;
    statusRef.current = d.status;
    setRoom(d);
    const seat = autoWatchSeat(was, d);
    if (seat != null) watchRef.current(seat, d);
  }, []);
  const lookup = useCallback(async (c: string) => {
    setBusy(true);
    const r = await lookupRoom(c);
    setBusy(false);
    if (r.ok) { takeRoom(r.data); setError(null); } else { setError(r.error); }
  }, [takeRoom]);

  // 從大廳輸入房號、房間已開局時會帶 ?code= 進來：確認登入後直接查房，跳到選玩家（大廳沒有觀戰按鈕，直接開這頁仍可手動輸入）
  // 這個分頁剛才在看（重新整理、重新進頁）：同一場、房間還在、10 分鐘內還在看，就直接回到那一家（M1；房間不在了的接回是 M2）
  const autoCode = useRef<string | null>(null);
  const autoFromUrl = useRef(false);
  useEffect(() => {
    const u = new URLSearchParams(window.location.search).get("code");
    autoFromUrl.current = !!u;
    const c = u ?? loadWatch(store(), MJ_WATCH_KEY)?.code ?? null;
    if (c && /^\d{4}$/.test(c)) { autoCode.current = c; setCode(c); }
  }, []);
  useEffect(() => {
    const c = autoCode.current;
    if (!c || auth.status !== "in") return;
    autoCode.current = null;
    if (!lineIn) { setError("not_line"); return; }
    const saved = loadWatch(store(), MJ_WATCH_KEY);
    if (!saved || saved.code !== c) { void lookup(c); return; }
    void (async () => {
      setBusy(true);
      const r = await lookupRoom(c);
      setBusy(false);
      const plan = mjResumePlan(saved, c, r, Date.now());
      if (plan.kind === "watch") { if (r.ok) setRoom(r.data); setError(null); setWt(plan.target); setViewSeat(plan.target.seat); return; }
      const drop = plan.drop;
      if (drop) clearWatch(store(), MJ_WATCH_KEY);
      if (drop && !autoFromUrl.current) { setCode(""); return; } // 房號是存的、不是使用者給的：作廢就停在空白入口
      if (r.ok) { takeRoom(r.data); setError(null); } else setError(r.error);
    })();
  }, [auth.status, lineIn, lookup, takeRoom]);

  // 房間畫面：定時向伺服器更新四位的狀態（倒數、同意、拒絕都以伺服器為準；等人中 5 秒、開打中 2 秒）；分頁回前景時馬上更新
  const listCode = room?.code;
  const listStatus = room?.status;
  // 等人中有申請在等回應：1.5 秒重查一次（還沒被同意拿不到票、聽不到頻道），同意、拒絕、過期 3 秒內看得到；開打中照舊 2 秒
  const listPending = listStatus === "waiting" && !!room?.players.some((p) => p.status === "pending");
  const refreshRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!listCode || viewSeat != null) return;
    const refresh = async () => { const r = await lookupRoom(listCode); if (r.ok) takeRoom(r.data); };
    refreshRef.current = () => void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, listPending ? PENDING_POLL_MS : roomPollMs(listStatus)); // 分頁在背景時不拿（省量 2026-11-01）
    const onVis = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { refreshRef.current = () => {}; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [listCode, listStatus, listPending, viewSeat, takeRoom]);
  // 觀戰人數廣播（有人申請、同意、拒絕、收回時伺服器都會發）：換觀戰區，也重查一次名單，收回 3 秒內看得到（不用等 5 秒輪詢）
  useSpectateRoomFeed("mahjong", viewSeat == null ? room : null, (v) => { setRoom((r) => (r ? { ...r, viewers: v } : r)); refreshRef.current(); }, () => refreshRef.current());

  // 觀戰中（老柯對接格式第 0 節）：只訂閱房間公開頻道 mj-{房號}，收到任何事件就重拿一次視角（150ms 內合併）。
  // 省量 2026-11-01：保險輪詢從每 3 秒改成「即時連線正常時 20 秒沒拿過才拿」，連線斷了照舊 5 秒；分頁在背景不拿，
  // 回前景、網路恢復、斷線重連後再訂閱上都馬上拿一次
  // 伺服器每次都重新驗權：被收回、沒同意＝403 not_approved → 先清掉手牌，再顯示提示（規格 5.9，順序不可相反）；房間結束＝404／410
  const focusRef = useRef<SpectateView["focusDiscard"]>(null);
  const viewRef = useRef<SpectateView | null>(null); // 目前畫面上顯示的那份（不是剛拿到還沒套用的），算節奏延遲用
  // 宣告眼牌的特效（老闆 2026-10-31：觀戰者也要看到，和玩家本人畫面一樣；做法照 hooks/useMahjong.ts 的 playDeclareFx）：
  //   收到公開事件 mj_eye_declared 就播；漏接的保險＝拿到的視角裡 eyeSeats 多了新座位就補播（剛進來的第一次不播舊的）；同一局每個座位只播一次
  const [declareFx, setDeclareFx] = useState<{ seat: number; both: boolean }[]>([]);
  const declareRef = useRef({ played: new Set<number>(), init: false, timers: new Map<number, ReturnType<typeof setTimeout>>() });
  const playDeclareFx = useCallback((seat: number, both: boolean) => {
    const d = declareRef.current;
    if (d.played.has(seat)) return;
    d.played.add(seat);
    setDeclareFx((prev) => [...prev.filter((f) => f.seat !== seat), { seat, both }]);
    // MIGI 1.9 秒、一般眼牌 1.3 秒播完（同本人畫面）
    clearTimeout(d.timers.get(seat));
    d.timers.set(seat, setTimeout(() => { d.timers.delete(seat); setDeclareFx((prev) => prev.filter((f) => f.seat !== seat)); }, both ? 1900 : 1300));
  }, []);
  const syncDeclareFx = useCallback((eyeSeats: number[], tingSeats: number[]) => {
    const d = declareRef.current;
    if (eyeSeats.length === 0) d.played.clear(); // 新的一局
    if (!d.init) { d.init = true; eyeSeats.forEach((seat) => d.played.add(seat)); return; }
    eyeSeats.forEach((seat) => playDeclareFx(seat, tingSeats.includes(seat)));
  }, [playDeclareFx]);
  useEffect(() => { const d = declareRef.current; return () => d.timers.forEach(clearTimeout); }, []);
  useEffect(() => {
    if (viewSeat == null || !wt) return;
    let target = wt;
    seatRef.current = viewSeat;
    let alive = true, timer: ReturnType<typeof setTimeout> | null = null, inFlight = false, again = false, backoffUntil = 0, subscribedOnce = false, endedRetries = 0;
    const sync = new SyncPolicy(20_000);
    const slowT = setTimeout(() => { if (alive) setSlow(true); }, 300); // 切換超過 300ms 才出現「載入中」
    const pull = async () => {
      if (!alive) return; // 已經改看總積分榜（M2）：保險輪詢、回前景、網路恢復都不再讀
      // 眼牌那家正在「慢慢摸」：不管是誰呼叫 pull()（定時輪詢、soonAfter 排的那次、visibilitychange、online），
      // 在這段時間內一律不拉資料，摸到的牌、補花、輸贏都不能比本人畫面更早出現（老闆 2026-11-08）
      if (isHeldForSlowDraw(holdRef.current, Date.now())) return;
      if (holdRef.current.on) holdRef.current.on = false;
      if (Date.now() < backoffUntil) return; // 429 等待中：保險輪詢也不另外打（等待結束時 timer 會補拿一次）
      if (inFlight) { again = true; return; }
      inFlight = true;
      sync.markSent(Date.now());
      const r = await fetchView(target.roomId, target.playerId);
      inFlight = false;
      if (!alive) return;
      // 審伯複審必修②：這次請求送出「之後」可能有 mj_draw 進來、開始慢摸並同步設了 hold——這份回應已經
      // 過時（有可能是已經處理完的最終狀態，會比本人早出現），一律丟棄，等慢摸自己的時間軸去拿
      if (isHeldForSlowDraw(holdRef.current, Date.now())) return;
      if (r.ok) {
        const v = withDiscardFocus(toSpectateView(r.data, focusRef.current), discardEvtRef.current);
        // 等人時就進來看（座位是等人時的）：開局重新排座後照伺服器這一家現在的座位改過來，名單也重抓一次；不重訂頻道、不換票
        if (v.mySeat >= 0 && v.mySeat !== seatRef.current) {
          seatRef.current = v.mySeat; target = { ...target, seat: v.mySeat }; setViewSeat(v.mySeat);
          void lookupRoom(target.code).then((rr) => { if (alive && rr.ok) setRoom(rr.data); });
        }
        // 正在看這一家：存進這個分頁，重新整理接回用（每次拿到新畫面就更新時間）
        saveWatch(store(), MJ_WATCH_KEY, target, Date.now());
        focusRef.current = v.focusDiscard;
        // 抓到的是權威資料：還沒演完的補花重演（B7）作廢，「補花」字收掉
        flowerGenRef.current++; setFlowerLabel(false);
        // 開局動畫（決策 334）：狀態有被看那家的 myDeal（還沒人打牌）、伺服器期限還沒到 → 從該播到的那一格接著播，
        // 播的時候不拉新資料（期限一到補拉一次）；接上了就不顯示「等待中…」
        const op = watchOpeningOf(r.data.gameState, v, openingRef.current, gameStartAtRef.current, -(++openingSeqRef.current));
        if (op && op !== openingRef.current) {
          gameStartAtRef.current = null;
          const ms = Math.max(0, op.until - performance.now());
          openingRef.current = op; setOpening(op);
          clearTimeout(openingTimerRef.current);
          openingTimerRef.current = setTimeout(() => { if (openingRef.current === op) { openingRef.current = null; setOpening(null); } }, ms);
          holdRef.current = { on: true, until: Date.now() + ms };
          soonAfter(ms + 50);
        }
        // 伺服器說特效還沒播完（剛進來、重新整理接回）：顯示「等待中…」（B5，同 useMahjong fetchState）
        if (!op) { const left = serverPaceLeft(r.data.gameState); if (left > 0) showPace({ seat: v.currentTurn, kind: "wait" }, left); }
        putWsw(watchSwapOf(r.data.gameState, wswRef.current, !!op, performance.now(), viewRef.current?.myHand));
        const prevDrawnTileId = viewRef.current?.drawnTileId ?? null;
        viewRef.current = v;
        // 整場打完的最後一把：記下來，等一下房間被刪、拿到 404／410 時不要把結算清掉（老闆 2026-11-08）
        if (v.status === "finished" && v.winner && v.gameOver) finalSettlementRef.current = true;
        // 第一次拿到這個視角：先記下現在各家的花牌 id 當基準，不要當成剛補到的（不然一進來就亮一輪）
        for (const p of v.players) if (!flowerSeenRef.current.has(p.seat)) flowerSeenRef.current.set(p.seat, new Set(p.flowers.map((t) => t.id)));
        syncDeclareFx(v.eyeSeats, v.tingSeats);
        // 剛結束慢慢摸牌、拿到新的一張：補翻牌動畫，跟玩家自己畫面的 SlowDrawTile 共用（播完自己清掉，跟
        // hooks/useMahjong.ts 的 SLOW_DRAW_MS 一樣長；只有正在看的這家自己摸牌才播，不是這家的事件不會走到這裡）
        if (shouldShowSlowDrawFlip(v, prevDrawnTileId) && v.drawnTileId != null) {
          const tileId = v.drawnTileId;
          const win = v.status === "finished" && v.winner?.seat === v.mySeat;
          setSlowDraw({ tileId, win });
          setTimeout(() => setSlowDraw((cur) => (cur?.tileId === tileId ? null : cur)), WATCH_FLIP_MS);
        }
        setView(v); setSlow(false); clearTimeout(slowT);
      } else if (r.status === 403 || r.status === 404 || r.status === 410) {
        // 被收回、房間已關：不再換票、頻道退掉（關房後伺服器不收聊天和互動，也沒有事件要聽；最後一局不用像十三支那樣先補換票）
        stopRt();
        // 審伯複審必修①：這裡是「不退出」的分支（最後一局已經看過結算），不能跟著把 alive 設成 false——
        // alive=false 會連帶讓 stagedEyeReveal 排的 1800ms 延後結算的 setView 也被擋下來，結算永遠不會出現。
        // 這個分支只代表「房間已刪、但畫面要留著」，effect 本身沒有要卸載，alive 維持 true
        const o = roomGoneOutcome(r.status, r.body, finalSettlementRef.current, endedRetries);
        if (o.kind === "keep") return;
        if (o.kind === "final") { alive = false; setFinalRecord(o.record); return; } // 不再抓、不再聽（房號之後會被別場重用）
        if (o.kind === "retry") {
          endedRetries++;
          backoffUntil = Date.now() + o.ms;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => { timer = null; void pull(); }, o.ms);
          return;
        }
        alive = false;
        setView(null);
        setViewSeat(null);
        setWt(null);
        if (r.status === 403) { setRevokedBy(target.seat); clearWatch(store(), MJ_WATCH_KEY); }
        else setError(r.status === 410 ? "ended" : "not_found");
        const rr = await lookupRoom(target.code);
        setRoom(rr.ok ? rr.data : null);
        return;
      } else if (r.status === 429) {
        // 拿太頻繁（老柯：每秒超過 10 次回 429）：畫面照舊、不報錯，等一下再拿（伺服器有給 retryAfterMs 就照它，0.3～5 秒）
        const ms = Math.min(5000, Math.max(300, Number(r.body.retryAfterMs) || 1000));
        backoffUntil = Date.now() + ms;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { timer = null; void pull(); }, ms);
        return;
      }
      if (again) { again = false; void pull(); }
    };
    const soon = () => { if (timer) return; timer = setTimeout(() => { timer = null; void pull(); }, 150); };
    // 慢慢摸牌的節奏（老闆 2026-11-07：觀戰者看被觀戰的人摸牌，節奏要跟那位玩家自己畫面上的一樣，不能比較快）：
    // 延後拿最新狀態的時間，而不是另外做一套動畫；拿到的還是同一個 pull()，只是晚一點拿，畫面停留的時間自然就對上了
    const soonAfter = (ms: number) => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; void pull(); }, ms); };
    // 審伯複審必修②：觀戰的翻牌要跟本人同一條時間軸——t=0（收到 mj_draw，進這個函式的當下、還沒 await
    // 之前）就要同步建立這次重播的世代（revealGenRef）、同步擋住所有一般的拉取（holdRef），不能等
    // fetchView 回來才設，不然「拉取中」那段空檔，輪詢／visibilitychange／online／已經在途中的 pull()
    // 都可能先把已經處理完的狀態秀出來。拿到資料後先比對世代還是不是同一輪，不是（例如第二次 mj_draw
    // 插進來、或換視角離開觀戰）就整個丟棄，不套用也不再往下排。800ms 翻完、停住；1800ms（都從 t=0 算，
    // 扣掉拉取花的時間）才換成真正的最終畫面（打出後，或自摸結算）。
    // 找不到剛摸到的牌（槓後補牌、連續吃碰）、拉取失敗、或還沒有基線：退回原本整段延遲、不翻牌的做法
    const stagedEyeReveal = async (seat: number, ms: number) => {
      const gen = ++revealGenRef.current;
      holdRef.current = { on: true, until: Date.now() + ms };
      const startedAt = Date.now();
      const remaining = () => Math.max(0, ms - (Date.now() - startedAt));
      // 還是同一輪才補排 soonAfter（找不到剛摸到的牌／拉取失敗／沒有基線時的退路）：已經被新一輪蓋過
      // 就不用再排，新一輪自己會處理
      const fallback = () => { if (revealGenRef.current === gen) soonAfter(remaining()); };
      const oldView = viewRef.current;
      if (!oldView) { fallback(); return; }
      const r = await fetchView(target.roomId, target.playerId);
      if (!alive || revealGenRef.current !== gen) return; // 舊的或被第二次 mj_draw 蓋過的一律丟棄
      if (!r.ok) { fallback(); return; }
      const newView = toSpectateView(r.data, focusRef.current);
      const tile = findJustDrawnTile(newView, seat);
      if (!tile) {
        viewRef.current = newView;
        if (newView.status === "finished" && newView.winner && newView.gameOver) finalSettlementRef.current = true;
        fallback();
        return;
      }
      const mid = seat === oldView.mySeat ? buildMidDrawView(oldView, tile) : buildMidOppDrawView(oldView, newView, seat, tile);
      viewRef.current = mid;
      setView(mid);
      if (seat === oldView.mySeat) setSlowDraw({ tileId: tile.id, win: newView.status === "finished" && newView.winner?.seat === seat });
      // 審伯首審必修①的同一條規則：真的是整場最後一局（gameOver===true）就立刻同步設旗標，不等 1800ms
      if (newView.status === "finished" && newView.winner && newView.gameOver) finalSettlementRef.current = true;
      setTimeout(() => setSlowDraw((cur) => (cur?.tileId === tile.id ? null : cur)), Math.max(0, WATCH_FLIP_MS - (Date.now() - startedAt))); // 翻完，停住
      setTimeout(() => { // t=0 起算 1800ms：換成真正的最終畫面（打出後的狀態，或自摸結算）
        if (!alive || revealGenRef.current !== gen) return;
        if (holdRef.current.on) holdRef.current.on = false;
        viewRef.current = newView;
        focusRef.current = newView.focusDiscard;
        setView(newView);
      }, remaining());
    };
    // 被看那家自己補花（決策 322 B7，同 hooks/useMahjong.ts mj_draw_tile）：t=0 同步擋住所有拉取，先抓補完的最終畫面；
    // 補完停在他的回合、手上有剛摸進的那張（一般情況）就用最終畫面當底——上一家打出、輪到他這些都對——只把剛摸進的那張換回花，
    // 每張花先在摸牌格、半途冒「補花」字，全部演完（和伺服器節奏同長）才換成最終畫面。
    // 他是眼牌（伺服器已經自動打出／自摸）、抓不到：退回用舊畫面重演花，時間到再照常拉取（原本慢摸的做法）
    const stagedFlowerReveal = async (oldView: SpectateView, flowers: Tile[], ms: number) => {
      const gen = ++revealGenRef.current;
      const fg = flowerGenRef.current;
      holdRef.current = { on: true, until: Date.now() + ms };
      const startedAt = Date.now();
      const elapsed = () => Date.now() - startedAt;
      const had = new Set(oldView.players.find((p) => p.seat === oldView.mySeat)?.flowers.map((t) => t.id) ?? []);
      const added = flowers.filter((t) => !had.has(t.id));
      const r = await fetchView(target.roomId, target.playerId);
      if (!alive || revealGenRef.current !== gen) return;
      const fin = r.ok ? withDiscardFocus(toSpectateView(r.data, focusRef.current), discardEvtRef.current) : null;
      const { view: baseView, hand: baseHand, useFinal: useFin } = flowerRevealBase(oldView, fin);
      for (const st of flowerSteps(baseHand, added)) {
        setTimeout(() => {
          if (!alive || revealGenRef.current !== gen || flowerGenRef.current !== fg) return;
          const v2 = { ...baseView, myHand: st.hand, drawnTileId: st.drawnTileId, hasDrawn: true };
          viewRef.current = v2; setView(v2); setFlowerLabel(st.label);
        }, Math.max(0, st.at - elapsed()));
      }
      setTimeout(() => {
        if (!alive || revealGenRef.current !== gen) return;
        if (holdRef.current.on) holdRef.current.on = false;
        setFlowerLabel(false);
        if (useFin && fin) { viewRef.current = fin; focusRef.current = fin.focusDiscard; setView(fin); } else void pull();
      }, Math.max(0, ms - elapsed()));
    };
    void pull();
    const poll = setInterval(() => { if (sync.due(Date.now(), document.hidden)) void pull(); }, POLL_TICK_MS);
    const onBack = () => { if (!document.hidden) void pull(); };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("online", onBack);
    // 先拿觀戰者的通行票（公開頻道＋自己的觀戰頻道，3 分鐘），拿到才訂閱私人頻道；拿不到就靠保險輪詢（斷線時每 5 秒）
    const rt = getRealtimeClient();
    let ch: ReturnType<typeof rt.channel> | null = null;
    const close = () => { const c = ch; ch = null; sync.setChannel("room", false); if (c) rt.removeChannel(c); };
    let rtStopped = false;
    function stopRt() { if (rtStopped) return; rtStopped = true; close(); rt.leaveRoom(); setRtGen(0); }
    const open = () => {
    const c = rt.channel(`mj-${target.code}`);
    ch = c;
    c.on("broadcast", { event: "*" }, (msg) => {
      if (msg.event === "mj_draw") {
        // 和玩家自己畫面上同一條公式（hooks/useMahjong.ts 的 mj_draw 處理）：那家正在眼牌、或剛好補到花，
        // 就晚一點才去拿最新狀態，觀戰者才不會比本人還早看到摸牌結果
        const { seat, flowers, tileCount } = (msg.payload ?? {}) as { seat?: number; flowers?: Tile[]; tileCount?: number };
        const cur = viewRef.current;
        if (cur && typeof seat === "number" && typeof tileCount === "number") setDrawn({ seat, tileCount, hand: watchHandKey(cur) });
        const prevN = cur?.players.find((p) => p.seat === seat)?.flowers.length ?? 0;
        const newFlowerN = typeof seat === "number" ? Math.max(0, (flowers?.length ?? 0) - prevN) : 0;
        const ms = typeof seat === "number" ? computeEyeDrawDelayMs(seat, cur?.eyeSeats ?? [], newFlowerN) : 0;
        flowerGenRef.current++; setFlowerLabel(false); // 新的摸牌：上一段補花重演作廢
        const pn = typeof seat === "number" ? drawPaceNote(seat, seatRef.current, cur?.eyeSeats ?? [], newFlowerN) : null;
        if (pn) showPace(pn.note, pn.ms);
        // 審伯首審必修②：正在看的這家自己摸牌（沒疊補花，單純眼牌延遲）才用「t=0 先拉已處理完的狀態、
        // 照本人時間軸重播」；決策 314：別家眼牌者摸牌、正在看的這家也眼牌（看得到他的手牌）也一樣，不然要等
        // 那家自動打出後才拉，摸到的牌永遠看不到。其他情況維持原本整段延遲、不翻牌的做法
        if (typeof seat === "number" && shouldStageEyeReveal(cur, seat, seatRef.current, ms, newFlowerN)) {
          void stagedEyeReveal(seat, ms);
        } else {
          if (cur && typeof seat === "number" && typeof tileCount === "number") {
            const next = applyDrawCount(cur, seat, tileCount);
            if (next !== cur) { viewRef.current = next; setView(next); }
          }
          // 正在看的那家自己補到花（B7）：照本人畫面的時間軸重演補花，演完才換成補完的畫面
          if (cur && seat === seatRef.current && newFlowerN > 0 && flowers) void stagedFlowerReveal(cur, flowers, ms);
          else {
            // 擋住這段時間內「所有」會拉資料的入口（見上面 pull() 開頭的關卡），不是只延後這一次排的 pull()
            if (ms > 0) holdRef.current = { on: true, until: Date.now() + ms };
            if (ms > 0) soonAfter(ms); else soon();
          }
        }
        // 被觀戰的那家不用額外亮正面（本人畫面已經在手牌最右邊顯示）；別家補花的那格亮正面跟玩家自己畫面一樣（老闆 2026-11-07）
        if (typeof seat === "number" && seat !== seatRef.current && flowers) {
          const seen = flowerSeenRef.current.get(seat) ?? new Set<number>();
          flowerSeenRef.current.set(seat, new Set(flowers.map((t) => t.id)));
          const added = flowers.filter((t) => !seen.has(t.id));
          if (added.length > 0) {
            const key = ++flowerFxKeyRef.current;
            const holdMs = FLOWER_FX_MS + FLOWER_STAGGER_MS * Math.max(0, added.length - 1);
            setFlowerFx((prev) => [...prev.filter((f) => f.seat !== seat), { key, seat, tiles: added, delay: 0, holdMs }]);
            setTimeout(() => setFlowerFx((prev) => prev.filter((f) => f.key !== key)), holdMs);
          }
        }
      } else soon();
      // 新的一局開始：記下收到的時間，接著拉到的 myDeal 用它當動畫起點（和本人畫面同一個起點）
      if (msg.event === "mj_game_start") { gameStartAtRef.current = performance.now(); if (openingRef.current) clearOpening(); }
      // 打出（B2）：記下最近一次打出，抓到的資料裡「最後打出」已被清掉時拿來補中間大牌
      if (msg.event === "mj_discard") {
        const { seat, tile } = (msg.payload ?? {}) as { seat?: number; tile?: Tile };
        if (typeof seat === "number" && tile && viewRef.current) discardEvtRef.current = { tile, from: seat, hand: watchHandKey(viewRef.current) };
      }
      // 吃、碰、槓、加槓（B4）：名牌旁閃大字 0.75 秒（同 useMahjong mj_action／mj_add_kong 的 CLAIM_FX_MS）
      if (msg.event === "mj_action" || msg.event === "mj_add_kong") {
        const { seat, type } = (msg.payload ?? {}) as { seat?: number; type?: string };
        if (typeof seat === "number") {
          const key = ++noticeSeqRef.current;
          setNotice({ seat, type: msg.event === "mj_add_kong" ? "add_kong" : type ?? "", key });
          setTimeout(() => setNotice((n) => (n?.key === key ? null : n)), CLAIM_FX_MS);
        }
      }
      if (msg.event === "mj_game_over") {
        // 審伯首審必修①：眼牌自摸結束時，這一批事件是「mj_draw（設 hold）→ mj_game_over（gameOver=true）→
        // 房間刪除後的 404／410」。viewRef／finalSettlementRef 要「立刻」同步更新（不等慢摸那段時間），
        // 之後不管是哪個 pull() 先拿到 404／410，都讀得到正確的 finalSettlementRef，不會因為 alive=false
        // 把結算丟掉；只有「畫面」（setView）才延後到慢摸時間過了才套用，對齊本人的節奏
        const p = (msg.payload ?? {}) as GameOverPayload;
        const next = applyGameOverEvent(viewRef.current, p);
        if (next) {
          viewRef.current = next;
          if (p.gameOver === true) finalSettlementRef.current = true;
          const wait = holdRef.current.on ? Math.max(0, holdRef.current.until - Date.now()) : 0;
          // 審伯首審必修③：延後套用的「畫面」要綁定這一局（用這次事件自己的 roundInfo），套用前確認
          // viewRef.current 還是同一局——這段等待期間如果已經有更新的快照／新局蓋過 viewRef（例如 hold
          // 提早解除、pull() 先拿到更新的資料），就不要用這份舊結算蓋回去；alive 則擋住換視角／離開觀戰
          const scheduledRoundInfo = p.roundInfo;
          if (wait > 0) {
            setTimeout(() => {
              if (!shouldApplyDelayedSettlement(alive, viewRef.current?.roundInfo, scheduledRoundInfo)) return;
              setView(next);
            }, wait);
          } else {
            setView(next);
          }
        }
      }
      if (msg.event === "mj_eye_declared") {
        const { seat, ting } = (msg.payload ?? {}) as { seat?: number; ting?: boolean };
        if (typeof seat === "number") playDeclareFx(seat, ting === true);
      }
      // 有人同意、拒絕、收回：抽屜裡四位的狀態也更新
      if (msg.event === "mj_spectators") void lookupRoom(target.code).then((rr) => { if (alive && rr.ok) setRoom(rr.data); });
    });
    c.subscribe((status) => {
      if (c !== ch) return; // 已經換掉、退掉的舊頻道
      sync.setChannel("room", status === "SUBSCRIBED");
      if (status !== "SUBSCRIBED") return;
      if (subscribedOnce) void pull(); // 斷線重連後再訂閱上：中間的事件收不到，補拿一次（第一次訂閱上時已經拿過）
      subscribedOnce = true;
    });
    };
    rt.joinRoom({ game: "mahjong", roomId: target.roomId, as: "spectator", target: target.playerId }, {
      // 換票被拒（403／410）：頻道已退訂，讀一次視角交給原本的判斷（403＝被收回；還看得到就留在畫面上、只靠輪詢）
      onRevoked: () => { if (!alive) return; close(); setRtGen(0); void pull(); },
      // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開（觀戰頻道跟著 rtGen 重開）
      onResubscribe: () => { if (!alive || rtStopped) return; close(); open(); setRtGen((n) => n + 1); },
    }).then(() => { if (alive && !rtStopped) { open(); setRtGen((n) => n + 1); } }, (err) => console.warn("[mj] realtime ticket failed:", err));
    return () => {
      alive = false; clearInterval(poll); clearTimeout(slowT); if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onBack); window.removeEventListener("online", onBack);
      stopRt();
    };
    // 換視角才重訂（wt 只在開始看、換人看時換新，和 viewSeat 一起設；開局換座位只改 viewSeat，不重訂）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wt]);

  const apply = async (t: SpectateTarget) => {
    if (!room) return;
    const r = await requestSpectate(room.roomId, t.playerId);
    if (r.ok) flash("已送出觀戰申請");
    else if (r.error === "cooldown") flash("同一位玩家 30 秒內只能申請一次");
    else if (r.error === "already_pending") flash("已經在等對方回應");
    else if (r.error === "already_approved") flash("對方已經同意了");
    else if (r.error === "spectate_full") flash("觀戰已滿");
    else flash("申請失敗，請再試一次");
    const rr = await lookupRoom(room.code);
    if (rr.ok) takeRoom(rr.data);
  };
  /** 切換視角：先把畫面上的手牌清掉、標籤換成新玩家，等新視角的資料到了才顯示（不顯示上一位的手牌） */
  const watch = (seat: number, r = room) => {
    const p = r?.players.find((x) => x.seat === seat);
    if (!r || !p) return;
    setWt({ roomId: r.roomId, code: r.code, playerId: p.playerId, seat, name: p.name }); setFinalRecord(null);
    setView(null); focusRef.current = null; setSlow(false); setRevokedBy(null); setViewSeat(seat); flowerSeenRef.current = new Map(); setFlowerFx([]); finalSettlementRef.current = false; holdRef.current = { on: false, until: 0 }; setSlowDraw(null); revealGenRef.current++; resetTableFx(); };
  useEffect(() => { watchRef.current = watch; });
  /** 離開觀戰：前端停止拿視角、回玩家清單；不撤銷其他玩家給的同意（對接格式 3.4、規格 5.6） */
  const leave = async () => { clearWatch(store(), MJ_WATCH_KEY); setView(null); setViewSeat(null); setWt(null); setFinalRecord(null); finalSettlementRef.current = false; holdRef.current = { on: false, until: 0 }; setSlowDraw(null); revealGenRef.current++; resetTableFx(); if (room) { const r = await lookupRoom(room.code); if (r.ok) setRoom(r.data); } };

  const nameOf = (seat: number | null) => targets.find((t) => t.seat === seat)?.name ?? "";
  const approved = targets.filter((t) => t.status === "approved");

  // ---------- 觀戰中 ----------
  if (viewSeat != null) {
    const v = view;
    // 手機視角選單往左最多到手牌左緣（安全區內）
    const handLeft = () => document.querySelector("[data-mj-myhand]")?.getBoundingClientRect().left ?? 0;
    // 四家視角切換：還沒同意的人停用並寫原因。手機（老闆 2026-11-14）：不佔底部一整條、不寫「觀戰中」，
    // 收成一顆「視角・○○」放在被看那家名牌列的聊天鈕旁邊，按下去四家在同一列展開；桌機照舊四家平鋪在牌桌下方
    const seatSwitch = (collapsible: boolean) => (
      <MjSeatSwitch
        mode="觀戰中"
        compact={collapsible}
        collapsible={collapsible}
        boundLeft={collapsible ? handLeft : undefined}
        current={viewSeat}
        doorSeat={v?.doorSeat ?? lastSeats?.doorSeat}
        dealerSeat={v?.dealerSeat ?? lastSeats?.dealerSeat}
        options={targets.map((t) => ({
          seat: t.seat, name: t.name,
          disabledReason: t.seat === viewSeat || t.status === "approved" ? undefined : t.status === "pending" ? "等待回應" : "未同意",
        }))}
        onSelect={watch}
      />
    );
    const props = v ? {
      roomSettings: v.roomSettings, // 聽牌提示看嚦咕嚦咕開關（決策 334）
      players: v.players, mySeat: v.mySeat, myHand: v.myHand, currentTurn: v.currentTurn, dealerSeat: v.dealerSeat, lastDiscard: v.lastDiscard,
      // 決策 322：節奏提示（B5）、加槓中／七搶一（B6）跟打牌畫面一樣交給牌桌；robKong／robFlower 是本人的按鈕，觀戰維持 false
      focusDiscard: v.focusDiscard, paceNote: pace, availableActions: [], pendingAddKong: v.pendingAddKong, robKong: false, pendingFlowerRob: v.pendingFlowerRob, robFlower: false,
      tingSeats: v.tingSeats, eyeSeats: v.eyeSeats, eyeOptions: [], eyeWithTing: false, chiForbidden: [], opponentHands: v.opponentHands, declareFx,
      wallRemaining: v.wallRemaining, hasDrawn: v.hasDrawn, needsDraw: false, needsDiscard: false, isMyTurn: false, playerName: nameOf(viewSeat),
      drawnTileId: v.drawnTileId, drawnSeat: watchDrawnSeat(drawn, v), slowDraw, actionNotice: notice, flowerLabel, onDraw: noop, onDiscard: noop, onAction: noop,
      dice: v.dice, doorSeat: v.doorSeat, playerScores: v.playerScores, dealerConsecutive: v.roundInfo?.dealerConsecutive,
      chatButton: mobile ? <>{seatSwitch(true)}<MjChatButton canSend={false} desk={false} /></> : <MjChatButton canSend={false} desk />,
      // 點名牌換視角（決策 313）：和上面視角鈕同一個 watch、同一條停用規則（只有已同意、不是正在看的那家）；
      // 整場最後一局結束（房間即將關閉）、已經改看總積分榜時不給
      pick: { seats: finalRecord || (v.status === "finished" && v.gameOver) ? [] : approved.filter((t) => t.seat !== viewSeat).map((t) => t.seat), onPick: watch },
      // 觀戰者看被觀戰的人（老闆 2026-11-08 定案）：暗槓要跟本人看到的一樣，最左邊一張翻開；
      // mySeat 就是被觀戰的那家，自然走同一條 MjBoard／MjBoardMobile 的「自己」渲染邏輯，不用特別標記
    } : null;
    const roundLabel = v?.roundInfo ? `${WIND[(v.roundInfo.currentRound - 1) % 4]}風圈 第${v.roundInfo.currentGame}局` : undefined;
    return (
      <div className="spx spx-watch flex flex-col flex-1 h-dvh max-h-dvh overflow-hidden bg-[#0f2a1a] relative" data-mt-stage data-spectating={viewSeat}>
        <MjPrefsPanel />
        {/* 互動特效、名牌旁的聊天泡泡：只播、只看，不能丟、不能說 */}
        {v && <MjFx players={v.players} mySeat={v.mySeat} suspended={v.status === "finished"} desk={!mobile} viewOnly roomId=""
          hand={`${v.roundInfo?.currentRound}-${v.roundInfo?.currentGame}-${v.roundInfo?.dealerConsecutive}`} />}
        <MjChat mySeat={viewSeat} myId="*spectator" roomId={chatRoomId} roomCode={room?.code ?? ""} account={account} canSend={false} claiming={false} desk={!mobile} />
        <div className="flex flex-1 min-h-0">
        {/* 牌桌區：上方不再放「觀戰中・○○視角」大提示條（老闆 2026-11-13：擋到對家），桌機在牌桌下方的四家切換旁顯示「觀戰中」，手機連這一條都不放（老闆 2026-11-14），視角鈕在名牌列。
            transform 讓手機牌桌（.mjm-app 是 fixed; inset: 0）只填滿這一塊，不蓋到下方的切換列 */}
        <div className="spx-stage" style={{ minWidth: 0 }}>
        {props && (mobile ? (
          <MjOpeningStage opening={v!.status === "playing" ? opening : null} mySeat={v!.mySeat}
            dk={v!.status === "playing" ? openingDiceKind(v!.dice, !!v!.roomSettings?.diceRule) : "none"} art={!!v!.roomSettings?.diceRule}
            board={(st) => {
              const table = (sw: SwapBoard | null) => (
                <MjBoardMobile {...props} {...(st ? { players: props.players.map((p) => ({ ...p, flowers: st.plateFlowers[p.seat] ?? [] })), wallRemaining: st.wall } : {})}
                  // 換三張中：手牌、各家張數、輪到誰拿、摸牌格照換牌畫面（同打牌頁）
                  {...(sw ? { myHand: sw.hands[v!.mySeat], players: props.players.map((p) => ({ ...p, tileCount: sw.counts[p.seat] ?? p.tileCount })), currentTurn: sw.currentTurn, drawnTileId: sw.drawnTileId } : {})}
                  roomCode={room?.code ?? code} roundLabel={roundLabel} basePoints={v?.roomSettings?.basePoints} fanPoints={v?.roomSettings?.fanPoints} onLeave={leave} leaveLabel="離開觀戰" />
              );
              // 美國麻將房才掛換三張（只看不能操作）；沒開的房牌桌完全不變
              return v!.roomSettings?.americanMahjong ? (
                <MjSwapLive watch swap={wsw.swap} mine={wsw.mine} readyAt={wsw.readyAt} mySeat={v!.mySeat} dealer={v!.dealerSeat}
                  names={[0, 1, 2, 3].map((s) => v!.players.find((p) => p.seat === s)?.name ?? "")} myHand={v!.myHand} drawnTileId={v!.drawnTileId}
                  onPick={swapNoop} onTake={swapNoop} onDecide={swapNoop} renderBoard={table} />
              ) : table(null);
            }} />
        ) : (
          <>
            {/* 桌機：左上 ☰（設定、房號、離開觀戰），和打牌時同一個選單 */}
            <div className="flex items-center px-4 py-2 h-14 border-b border-white/10">
              <div className="relative w-10 h-10">
                <MjTableMenu desk roomCode={room?.code ?? ""} roundLabel={roundLabel} basePoints={v?.roomSettings?.basePoints} fanPoints={v?.roomSettings?.fanPoints} ruleTags={mjRuleTags(v?.roomSettings)} onLeave={leave} leaveLabel="離開觀戰" />
              </div>
            </div>
            <MjBoard {...props} />
          </>
        ))}
        {!props && slow && !finalRecord && <div className="spx-skel" role="status">正在載入{nameOf(viewSeat)}的視角…</div>}
        </div>
        {/* 聊天室：手機在左下輸入面板的位置（fixed，放在 spx-stage 外面才不會被它的 transform 框住）、桌機牌桌右邊 */}
        <MjChatLogBox variant={mobile ? "dock" : "side"} mySeat={viewSeat} canSend={false} spectator onRetry={chatRetry} />
        </div>
        {/* 四家快速切換（小宜〈觀戰與回放-視角切換設計規格〉）：桌機四家常駐在牌桌下方；手機收成名牌列上的「視角」鈕（見 props.chatButton） */}
        {!mobile && seatSwitch(false)}
        {/* 手機橫拿過再轉直拿：手機牌桌留著，蓋轉向提示（點不到底下的牌桌）；一開始就直拿進來的照舊看電腦牌桌、不蓋 */}
        {mobile && !phoneLandscape && <PortraitHint label="離開觀戰" onClick={() => void leave()} />}
        {/* 別家補花：觀戰畫面照玩家本人視角一樣用補花膠囊（老闆 2026-11-07 第三次更正：拿掉上一輪的摸牌格亮正面） */}
        <MjFlowerFx fx={flowerFx} mySeat={viewSeat ?? -1} desk={!mobile} />
        {/* 胡牌演出（一般胡的浮層、大牌段、隕石）：和玩家本人看到的一樣 */}
        {v && <WinShowLayer ws={ws} winner={v.winner} settlement={v.settlement} mySeat={v.mySeat} mobile={mobile} />}
        {/* 結算：演出播完才出；觀戰者不能按下一局，伺服器開下一局後畫面自己接續 */}
        {v && v.status === "finished" && v.winner && !ws.winShowHoldResult && (
          <MjResultMobile
            spectator
            desktop={!mobile}
            tingSeats={v.tingSeats}
            eyeSeats={v.eyeSeats}
            dice={v.dice}
            doorSeat={v.doorSeat}
            dealerSeat={v.dealerSeat}
            dealerConsecutive={v.roundInfo?.dealerConsecutive}
            roomLine={v.roomSettings ? [`${v.roomSettings.totalRounds} 圈`, `底 ${v.roomSettings.basePoints} 台 ${v.roomSettings.fanPoints}`, ...mjRuleTags(v.roomSettings)].join("・") : undefined}
            winner={v.winner}
            winners={v.winners}
            players={v.players}
            mySeat={v.mySeat}
            myId=""
            fromName={(v.winner.from ?? v.lastDiscard?.from) != null ? v.players.find((p) => p.seat === (v.winner!.from ?? v.lastDiscard?.from))?.name : undefined}
            isZimo={ws.isZimoWin}
            settlement={v.settlement}
            playerScores={v.playerScores}
            hasRounds={!!v.roomSettings}
            gameOver={v.gameOver}
            handStats={v.handStats}
            remainingWall={v.remainingWall}
            nextGameReady={v.nextGameReady}
            onNextGame={async () => null}
            onLeave={leave}
          />
        )}
        {/* 房間關掉後（410＋紀錄）：只有總積分榜；「離開觀戰」回麻將大廳（房間不在了，回不了玩家清單） */}
        {finalRecord && <MjWatchFinal record={finalRecord} onLeave={() => { clearWatch(store(), MJ_WATCH_KEY); window.location.href = "/mahjong"; }} />}
        <SpxToast text={toast?.text ?? null} assertive={toast?.assertive} />
      </div>
    );
  }

  // ---------- 入口／選玩家 ----------
  const replacement = revokedBy != null ? approved.find((t) => t.seat !== revokedBy) : undefined;
  return (
    <SpectatePicker
      game="mahjong" code={code} setCode={setCode} room={room} skew={skew} error={error} setError={setError} busy={busy} lineIn={lineIn}
      lede="對方同意後，你會即時看到他的手牌" watchLabel="觀看視角" onLookup={lookup} onLogin={() => auth.signIn(null)} onHome={() => { clearWatch(store(), MJ_WATCH_KEY); window.location.href = "/mahjong"; }}
      onApply={apply} onWatch={watch} toast={toast}
      prefs={<MjPrefsPanel />}
      revoked={revokedBy != null ? {
        seat: revokedBy, name: nameOf(revokedBy), note: "已經停止顯示他的手牌",
        cta: replacement ? `切換到${replacement.name}視角` : "回到玩家清單",
        onCta: replacement ? () => watch(replacement.seat) : () => setRevokedBy(null),
      } : null}
    />
  );
}

// 電腦版固定比例（決策 80）：電腦上整頁用手機橫拿版面再整塊放大；手機、平板照舊
export default function MahjongWatchPage() {
  return <MjFixedRatio><MahjongWatchPageInner /></MjFixedRatio>;
}
