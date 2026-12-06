"use client";
// 十三支觀戰理牌看牌（2026-12-06，阿妍〈十三支觀戰理牌看牌〉⑦-1）：玩家端把「頭中尾各放了哪幾張」送給同意看自己的觀戰者。
//   ・只在有人在看（自己的已同意人數 > 0）時送；人數 0 一筆都不送
//   ・排列一變就送，最多每 300ms 一筆（後面的變化合併成最新的那一筆）
//   ・人數從 0 變成 1 以上、或座位頻道收到 th_draft_sync（觀戰者剛進來、重連）：馬上送一次目前排列；同一秒內多個 sync 只回一次
//   ・送出、時間到、伺服器回 409（已送出、換局、不在理牌）之後就不再送
//   ・同一時間只有一筆在送（審伯 R2）：送的途中又有變化（拖牌、sync、人數）就合併成最新的一筆，等這筆回來、隔滿 300ms 再送，
//     伺服器收到的先後＝排列的先後，舊排列不會蓋掉新排列
//   ・同步器跟著理牌畫面走（審伯 R1）：送出失敗、理牌畫面重建（arrangeKey 換了）就換一個新的同步器，目前和之後的排列照常送
// 伺服器 POST /api/thirteen/draft 只轉給「已同意看這位玩家」的觀戰者（lib/thirteen/API.md）；這裡只決定送不送、多久送一次
import { useCallback, useEffect, useRef } from "react";
import { getRealtimeClient } from "@/lib/realtime/client";
import type { Rows } from "./arrangeState";
import { apiJson, type ThJoin } from "./useThirteenRoom";

/** 兩筆排列之間最少隔多久（伺服器限流每秒 5 筆） */
export const DRAFT_GAP_MS = 300;
/** th_draft_sync 同一段時間內只回一次 */
export const DRAFT_SYNC_GAP_MS = 1000;
/** 沒送到時最多連續自動補送幾次 */
export const DRAFT_RETRY = 3;

const keyOf = (r: Rows) => `${r.front.join(",")}|${r.middle.join(",")}|${r.back.join(",")}`;

/** 送排列的節流（純邏輯，測試直接用：tests/_thirteen-draft-sync.ts D10）。post 回傳 HTTP 狀態碼 */
export class DraftSender {
  private latest: Rows | null = null;
  private lastAt = -Infinity;
  private lastKey = "";
  private lastSync = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** 有一筆正在送 */
  private inFlight = false;
  /** 送的途中有新的要送（回來後補送最新的一筆） */
  private pending = false;
  /** 連續沒送到幾次（網路、伺服器錯誤、429）：最多自動補送 DRAFT_RETRY 次，之後等下一次變化或 sync */
  private failures = 0;
  private watching = false;
  private stopped = false;
  constructor(
    private post: (rows: Rows) => Promise<number>,
    private now: () => number = () => Date.now(),
    private setT: (f: () => void, ms: number) => ReturnType<typeof setTimeout> = (f, ms) => setTimeout(f, ms),
    private clearT: (t: ReturnType<typeof setTimeout>) => void = (t) => clearTimeout(t),
  ) {}
  /** 排列改變（ThArrange 的 onRowsChange） */
  rows(r: Rows) {
    this.latest = r;
    if (!this.watching || this.stopped || this.timer || keyOf(r) === this.lastKey) return;
    this.schedule();
  }
  /** 自己的已同意觀戰人數 */
  count(n: number) {
    const was = this.watching;
    this.watching = n > 0;
    if (!this.watching) this.cancel();
    else if (!was) this.sendNow();
  }
  /** 座位頻道收到 th_draft_sync：有人剛開始看（人數可能還沒更新），不管人數都送一次 */
  syncRequest() {
    const t = this.now();
    if (t - this.lastSync < DRAFT_SYNC_GAP_MS) return;
    this.lastSync = t;
    this.sendNow();
  }
  stop() { this.stopped = true; this.pending = false; this.cancel(); }
  private cancel() { if (this.timer) { this.clearT(this.timer); this.timer = null; } }
  /** 隔滿 300ms 就送（在送的途中只記著，回來再送） */
  private schedule() {
    if (this.inFlight) { this.pending = true; return; }
    if (this.timer) return;
    const wait = this.lastAt + DRAFT_GAP_MS - this.now();
    if (wait <= 0) this.flush(); else this.timer = this.setT(() => { this.timer = null; this.flush(); }, wait);
  }
  /** sync、人數 0→n：不用等節流；但在送的途中照樣排在後面（不同時送兩筆） */
  private sendNow() {
    if (this.inFlight) { this.pending = true; return; }
    this.cancel(); this.flush();
  }
  private flush() {
    const r = this.latest;
    if (this.stopped || !r) return;
    this.lastAt = this.now();
    this.lastKey = keyOf(r);
    this.inFlight = true;
    const done = (status: number) => {
      this.inFlight = false;
      if (status === 409) { this.stop(); return; } // 已送出、換局、不在理牌：這一手不用再送
      if (status === 200) this.failures = 0;
      else { // 沒送到（網路、伺服器錯誤、太快）：隔一下補送最新的；連續失敗太多次就等下一次變化、sync
        this.lastKey = "";
        if (++this.failures <= DRAFT_RETRY) this.pending = true;
      }
      if (this.pending && !this.stopped) { this.pending = false; this.schedule(); }
    };
    void this.post(r).then(done, () => done(0));
  }
}

// 座位頻道由 useThirteenRoom 建立、訂閱；這裡只在同一個頻道物件上多掛 th_draft_sync（同 ThSocial 掛聊天的做法）。
// 頻道監聽拿不掉：掛一次、呼叫目前的處理函式（同一個分頁同時只會有一個理牌畫面）
type Ch = ReturnType<ReturnType<typeof getRealtimeClient>["channel"]>;
const hooked = new WeakSet<Ch>();
let onSync: ((handNo: unknown) => void) | null = null;

/** 玩家理牌時用：回傳交給 ThArrange onRowsChange 的函式，和送出時呼叫的 stop。
 *  session＝這個理牌畫面（ThArrange 的 key：局數＋重建次數），換了就換新的同步器；null＝沒在理牌（送出成功、換局前、離開） */
export function useDraftSync(join: ThJoin | null, session: string | null, handNo: number | null, watchers: number) {
  const active = session !== null;
  const sender = useRef<DraftSender | null>(null);
  const latest = useRef<Rows | null>(null);
  const watchersRef = useRef(watchers);
  const roomId = join?.roomId ?? "", playerId = join?.playerId ?? "", channel = join?.channel ?? "";
  useEffect(() => {
    if (session === null || !roomId || handNo === null) return;
    const s = new DraftSender((rows) => apiJson("/api/thirteen/draft", { method: "POST", body: JSON.stringify({ roomId, playerId, handNo, rows }) }).then((r) => r.status, () => 0));
    sender.current = s;
    if (latest.current) s.rows(latest.current); // ThArrange 的 effect 比這裡早跑：第一次的排列先記著
    s.count(watchersRef.current);
    onSync = (h) => { if (h === handNo) s.syncRequest(); };
    return () => { s.stop(); if (sender.current === s) sender.current = null; onSync = null; latest.current = null; };
  }, [session, roomId, playerId, handNo]);
  useEffect(() => { watchersRef.current = watchers; sender.current?.count(watchers); }, [watchers]);
  useEffect(() => {
    if (!active || !channel) return;
    const sb = getRealtimeClient(); // 頻道在頻道專用連線上（方案 B 卡 M2），不在登入連線
    const hook = () => {
      const ch = sb.getChannels().find((c) => c.topic === `realtime:${channel}`);
      if (!ch || hooked.has(ch)) return;
      hooked.add(ch);
      ch.on("broadcast", { event: "th_draft_sync" }, ({ payload }) => onSync?.((payload as { handNo?: unknown } | null)?.handNo));
    };
    hook();
    const t = setInterval(hook, 1000); // 頻道還沒建立（子元件先跑）就等下一輪
    return () => clearInterval(t);
  }, [active, channel]);
  const onRowsChange = useCallback((rows: Rows) => { latest.current = rows; sender.current?.rows(rows); }, []);
  const stop = useCallback(() => { sender.current?.stop(); }, []);
  return { onRowsChange, stop };
}
