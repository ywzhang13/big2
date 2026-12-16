"use client";
// 大老二觀戰者的資料同步（阿妍規劃 B10；做法同 components/pickred/usePickredWatch，只讀）。作弊防線在伺服器，這裡只走觀戰者能用的管道：
//   ・GET /api/game/spectate/view：每次都重新檢查有沒有被同意；只有同意那一家的手牌，其他三家只有張數（lib/big2/spectateView.ts）
//   ・房間公開頻道 big2-<房號>：收到任何事件就重抓一次（大老二牌桌沒有要逐步播的動畫，直接照新的 view 畫）；不訂閱任何玩家的座位頻道、不帶 playerId 讀狀態
//   ・觀戰者通行票（公開頻道＋自己的觀戰頻道，3 分鐘）；拿不到就靠保險輪詢
//   ・公開頻道的 game_over（四家剩牌、最後一手，最後一局還帶總結算）交給牌桌：最後一局打完伺服器馬上關房，觀戰畫面只剩 410，結算要靠它（B11）
//   ・自己的觀戰頻道：只負責訂閱，聊天、互動的監聽由 ThSocial 掛（同撿紅點 usePickredWatch）
// 被收回＝403；整場打完、中途解散＝410 附紀錄；沒有紀錄的關房＝404
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Card } from "@/lib/big2/constants";
import { compareCardsDisplay } from "@/lib/big2/card";
import type { Player } from "@/lib/big2/gameState";
import type { Big2TableState } from "./Big2Table";
import { big2ClosedOfResponse, type Big2Closed } from "./room";
import { getRealtimeClient } from "@/lib/realtime/client";
import { mjFetch } from "@/lib/account/clientAuth";
import { POLL_TICK_MS, SyncPolicy } from "@/lib/realtime/syncPolicy";
import type { WatchTarget } from "@/components/spectate/watchResume";
import type { Big2Final } from "@/lib/big2/match";

/** 整場打完（410）後公開頻道再聽多久：最後一手、game_over 可能比 410 晚到（同撿紅點） */
const TAIL_MS = 3000;
/** 關房後觀戰頻道再聽多久：最後一局關房後還收 3 秒聊天、互動，再留 2 秒給網路（同撿紅點） */
const SOCIAL_TAIL_MS = 5000;

/** 公開頻道 game_over 的內容（app/api/game/play/route.ts）：這局打完時四家剩牌、贏家最後一手；最後一局還有總結算。
 *  handNo＝確定是第幾局的才有（事件本身沒帶局號，見 useBig2Watch 的 hand）；不確定＝null，牌桌不拿它和快照合併（審伯 B11 R1） */
export interface Big2Over { sv: number; handNo: number | null; hands: Record<string, Card[]>; lastPlay: { cards: Card[]; comboType: string; playerName: string } | null; final: Big2Final | null }

/** 觀戰畫面 API 的回應（lib/spectate/routes.ts view＋lib/big2/spectateView.ts）：targetHand＝被看那一家的手牌，其他三家只有張數 */
export interface Big2WatchView {
  roomId: string;
  code: string;
  status: "playing" | "finished";
  sv: number;
  target: { playerId: string; name: string; seat: number };
  spectatorCounts: Record<string, number>;
  channels: { public: string; spectator: string };
  currentTurn: number;
  lastPlay: Big2TableState["lastPlay"];
  passCount: number;
  roundStarter: number;
  scores: Record<string, number>;
  baseScore: number;
  totalHands: number | null;
  handNo: number | null;
  readyPlayers: string[];
  players: Pick<Player, "id" | "name" | "avatarUrl" | "seat" | "cardCount" | "isFinished">[];
  targetHand: Card[];
  finishedHands?: Record<string, Card[]>;
}

/** 牌桌要的格式：被看的那一家當「自己」（坐下方、手牌朝上）；手牌照玩家畫面的排法（hooks/useGame） */
export function watchTableState(v: Big2WatchView): Big2TableState {
  return {
    players: v.players.map((p) => ({ ...p, finishOrder: undefined })),
    mySeat: v.target.seat, myId: v.target.playerId, myHand: [...v.targetHand].sort(compareCardsDisplay),
    currentTurn: v.currentTurn, lastPlay: v.lastPlay, scores: v.scores,
  };
}

type ViewRes = { ok: true; data: Big2WatchView } | { ok: false; status: number; body: Record<string, unknown> };
async function fetchBig2View(roomId: string, playerId: string): Promise<ViewRes> {
  try {
    const r = await mjFetch(`/api/game/spectate/view?roomId=${encodeURIComponent(roomId)}&target=${encodeURIComponent(playerId)}`, { method: "GET" });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return r.ok ? { ok: true, data: j as unknown as Big2WatchView } : { ok: false, status: r.status, body: j };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}

/** view 失敗時怎麼辦（同撿紅點 prWatchOutcome）：revoked＝同意被收回（403）；ended＝有紀錄的關房（410）；gone＝沒有紀錄的關房（404）；
 *  wait＝太頻繁（429）或整場剛打完、房間正在關（410 還沒有紀錄），等一下再抓；ignore＝網路、5xx、409（剛好在發牌），等保險輪詢 */
export function big2WatchOutcome(status: number, body: Record<string, unknown>): { kind: "revoked" | "gone" | "ignore" } | { kind: "ended"; closed: Big2Closed } | { kind: "wait"; ms: number } {
  if (status === 403) return { kind: "revoked" };
  if (status === 404) return { kind: "gone" };
  if (status === 410) return body.record ? { kind: "ended", closed: big2ClosedOfResponse(body) } : { kind: "wait", ms: 1000 };
  if (status === 429) return { kind: "wait", ms: Math.min(5000, Math.max(300, Number(body.retryAfterMs) || 1000)) };
  return { kind: "ignore" };
}

export function useBig2Watch(target: WatchTarget | null, onExit: (why: "revoked" | "gone") => void): { view: Big2WatchView | null; closed: Big2Closed | null; over: Big2Over | null } {
  const [view, setView] = useState<Big2WatchView | null>(null);
  const [closed, setClosed] = useState<Big2Closed | null>(null);
  const [over, setOver] = useState<Big2Over | null>(null);
  // 通行票：0＝還沒有票（或被收回），拿到票、換新票重開頻道就 +1，自己的觀戰頻道跟著重開
  const [rtGen, setRtGen] = useState(0);
  const onExitRef = useRef(onExit);
  useEffect(() => { onExitRef.current = onExit; }, [onExit]);

  useEffect(() => {
    if (!target) return;
    let alive = true, inFlight = false, again = false, timer: ReturnType<typeof setTimeout> | null = null, backoffUntil = 0;
    let tail: ReturnType<typeof setTimeout> | null = null;
    const sync = new SyncPolicy();
    // 現在是第幾局、從哪一版起確定（審伯 B11 R1）：game_over 沒帶局號，只有公開頻道沒斷、從確定的那一版一路聽下來，才知道它是哪一局。
    //   來源：頻道沒斷時送出的快照（局號＋版本）、game_start（局號＋版本），取版本大的。頻道每次訂閱好（第一次、重連）、關掉都歸零，等下一份快照
    let hand: { no: number; sv: number } | null = null;
    let live = 0; // 頻道訂閱好的第幾輪；0＝沒訂閱
    let liveSeq = 0;
    const learn = (no: unknown, sv: unknown) => {
      if (typeof no === "number" && typeof sv === "number" && (!hand || sv >= hand.sv)) hand = { no, sv };
    };
    const rt = getRealtimeClient();
    const later = (ms: number) => { if (!timer) timer = setTimeout(() => { timer = null; void pull(); }, ms); };
    const pull = async () => {
      if (Date.now() < backoffUntil) return; // 等待中：timer 會補抓
      if (inFlight) { again = true; return; }
      inFlight = true;
      sync.markSent(Date.now());
      const sentLive = live;
      const r = await fetchBig2View(target.roomId, target.playerId);
      inFlight = false;
      if (!alive) return;
      if (r.ok) {
        const verdict = sync.checkState(r.data.sv);
        if (sentLive && sentLive === live) learn(r.data.handNo, r.data.sv); // 送出時頻道已經訂閱好、中間沒斷，這份快照之後的事件都收得到
        if (verdict === "apply") { sync.noteVersion(r.data.sv, { fromState: true }); setView(r.data); }
        else if (verdict === "refetch") again = true;
      } else {
        const o = big2WatchOutcome(r.status, r.body);
        // 房號之後會被別場重用：不再抓、不再聽
        if (o.kind === "ended") { stop(TAIL_MS); setClosed(o.closed); return; }
        if (o.kind === "revoked" || o.kind === "gone") { stop(); setView(null); onExitRef.current(o.kind); return; }
        if (o.kind === "wait") {
          backoffUntil = Date.now() + o.ms;
          if (timer) { clearTimeout(timer); timer = null; }
          later(o.ms);
          return;
        }
      }
      if (again) { again = false; void pull(); }
    };
    let ch: RealtimeChannel | null = null;
    const open = () => {
      const c = rt.channel(`big2-${target.code}`);
      c.on("broadcast", { event: "*" }, (msg) => {
        const p = (msg.payload ?? {}) as Record<string, unknown>;
        if (msg.event === "game_start") learn(p.handNo, p.sv);
        if (msg.event === "game_over" && typeof p.sv === "number" && p.hands) {
          const sv = p.sv;
          const handNo = live && hand && sv >= hand.sv ? hand.no : null;
          // 較舊的結算事件晚到，不蓋掉已經收到的較新那份
          const next: Big2Over = { sv, handNo, hands: p.hands as Record<string, Card[]>, lastPlay: (p.lastPlay as Big2Over["lastPlay"]) ?? null, final: (p.final as Big2Final | undefined) ?? null };
          setOver((o) => (o && o.sv > sv ? o : next));
        }
        if (alive) later(150); // 連發只補抓一次
      });
      ch = c;
      c.subscribe((status) => {
        if (c !== ch) return; // 已經換掉、退掉的舊頻道
        sync.setChannel("room", status === "SUBSCRIBED");
        hand = null; // 訂閱好之前（或斷線中）可能漏了 game_start：重新確定
        live = status === "SUBSCRIBED" ? ++liveSeq : 0;
        // 第一次訂閱好、斷線重連都補抓一次：第一次讀畫面到訂閱好之間（或斷線中）的事件收不到（審伯 B10 R1）。走 pull，照樣合併請求、遵守 429 等待
        if (status === "SUBSCRIBED") void pull();
      });
    };
    const close = () => {
      const c = ch;
      ch = null;
      hand = null; live = 0;
      sync.setChannel("room", false);
      if (c) rt.removeChannel(c);
    };
    const rtOpts = {
      // 換票被拒（例如被收回同意）：讀一次觀戰畫面，403 就照「被收回」離開
      onRevoked: () => { if (!alive) return; close(); setRtGen(0); void pull(); },
      // 票過期或頻道被關掉、已換好新票：舊頻道物件不能再訂閱，重開
      onResubscribe: () => { if (!alive) return; close(); open(); setRtGen((n) => n + 1); },
    };
    rt.joinRoom({ game: "big2", roomId: target.roomId, as: "spectator", target: target.playerId }, rtOpts)
      .then(() => { if (alive) { open(); setRtGen((n) => n + 1); } }, (err) => console.warn("[big2] realtime ticket failed:", err));
    void pull();
    const poll = setInterval(() => { if (sync.due(Date.now(), document.hidden)) void pull(); }, POLL_TICK_MS);
    const back = () => { if (!document.hidden) void pull(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    window.addEventListener("online", back);
    /** keepMs＞0：公開頻道再留一下才關（整場打完）；觀戰頻道不在這裡關（見下面） */
    function stop(keepMs = 0) {
      if (!alive) return;
      alive = false;
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
      window.removeEventListener("online", back);
      if (keepMs > 0) tail = setTimeout(() => { tail = null; close(); }, keepMs); else close();
      rt.leaveRoom();
    }
    return () => { // 離開、換人看：不留上一次的牌桌、不再收事件
      stop();
      if (tail) { clearTimeout(tail); tail = null; close(); }
      setRtGen(0); setView(null); setClosed(null); setOver(null);
    };
  }, [target]);

  // 自己的觀戰頻道（mj_chat、mj_effect 送這裡）：只訂閱，監聽由 ThSocial 掛。關房後再聽 5 秒（最後一局寬限內的聊天、互動）
  const spectator = view?.channels.spectator ?? null;
  const [overAt, setOverAt] = useState<Big2Closed | null>(null);
  useEffect(() => {
    if (!closed) return;
    const t = setTimeout(() => setOverAt(closed), SOCIAL_TAIL_MS);
    return () => clearTimeout(t);
  }, [closed]);
  const done = !!closed && overAt === closed;
  useEffect(() => {
    if (!spectator || done || rtGen === 0) return;
    const rt = getRealtimeClient();
    const ch = rt.channel(spectator);
    ch.subscribe();
    return () => { rt.removeChannel(ch); };
  }, [spectator, done, rtGen]);

  return { view, closed, over };
}
