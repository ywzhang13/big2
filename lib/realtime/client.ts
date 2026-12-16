// 頻道專用的 Realtime 連線＋通行票（Supabase 方案 B，卡 M1）：
//   ・跟登入用的 getSupabase() 分開一個連線：登入換 token 時不會把通行票蓋掉。
//   ・joinRoom(req) 打 /api/realtime/ticket 拿票 → realtime.setAuth(token) → 回傳這張票能收的 topics。
//   ・到效期 80% 自動換票；回到前景、網路恢復時，票剩不到 1 分鐘就先換。
//   ・換票回 403／410：退訂所有頻道，呼叫 onRevoked()，不再重試。
//   ・K0 實測：票過期時頻道變 CLOSED、連線不斷，realtime-js 不會自己重新加入；
//     而且關掉的頻道物件不能再 subscribe 一次。所以收到「Token has expired」或頻道意外 CLOSED 時，
//     這裡重新拿票，再呼叫 onResubscribe()，由呼叫端重建自己的頻道（只有呼叫端知道要掛哪些 .on）。
//   ・一次只持有一間房的票：新票一定要包含所有還在訂閱的頻道，少了的頻道會被伺服器立刻關掉。
// 用法：頻道一律用 channel(topic) 開、用 removeChannel(ch) 關（不要直接 ch.unsubscribe()，不然會被當成意外 CLOSED）。
import { createClient, REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/supabase-js";
import { mjFetch } from "@/lib/mahjong/clientAuth";

/** 票請求（老柯〈Realtime通行票API說明〉）：都靠登入 token（getRealtimeClient 的 mjFetch 會帶）；大老二的舊座位（LINE 登入上線前入座）另外帶入座憑證。大老二以外的 roomId 是 uuid */
export type TicketRequest =
  | { game: "big2"; roomId: string; playerId: string; seatKey?: string }
  | { game: "mahjong" | "thirteen" | "pickred"; roomId: string; playerId: string }
  | { game: "mahjong" | "thirteen" | "pickred" | "big2"; roomId: string; as: "spectator"; target: string };

/** 同一間房再呼叫 joinRoom 時，後傳的 options 會蓋掉前面的 */
export type JoinOptions = {
  /** 換票被拒（403／410）：頻道都已退訂，畫面照「被收回」處理 */
  onRevoked?: () => void;
  /** 票過期或頻道意外關掉後已重新拿到票：請重建頻道（舊頻道物件不能再 subscribe） */
  onResubscribe?: () => void;
};

type Ticket = { token: string; topics: string[]; expiresAt: number };

/** 拿票失敗；status 是 HTTP 狀態（網路錯誤是 0） */
export class TicketError extends Error {
  constructor(public status: number, public code: string) {
    super(`realtime ticket ${status} ${code}`);
  }
}

/** 只用到的 RealtimeClient 介面（測試用假的） */
export type RealtimeLike = {
  setAuth(token: string): Promise<void> | void;
  channel(topic: string, opts: { config: { private: true } }): RealtimeChannel;
  removeChannel(ch: RealtimeChannel): unknown;
};

export type RealtimeDeps = {
  realtime: RealtimeLike;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  /** 回到前景、網路恢復時呼叫 cb；回傳取消函式 */
  onWake: (cb: () => void) => () => void;
};

/** 效期過了多少比例就換票 */
export const RENEW_AT = 0.8;
/** 回到前景／網路恢復時，票剩不到這麼多毫秒就先換 */
export const WAKE_RENEW_MS = 60_000;
/** 換票遇到網路錯誤或 5xx：隔多久再試 */
export const RETRY_MS = 10_000;
/** joinRoom 等剛關掉的頻道退訂完最多等多久（等不到也照開，不卡住進房） */
export const RELEASE_WAIT_MS = 3_000;

const isRevoked = (status: number) => status === 403 || status === 410;
const isExpiredMsg = (p: unknown) =>
  typeof p === "object" && p !== null && /token has expired/i.test(String((p as { message?: unknown }).message ?? ""));

export function createRealtimeTicketClient(deps: RealtimeDeps) {
  let key: string | null = null; // 目前房間的請求（JSON）
  let req: TicketRequest | null = null;
  let opts: JoinOptions = {};
  let ticket: Ticket | null = null;
  let inflight: Promise<Ticket> | null = null;
  let timer: unknown = null;
  let gen = 0; // 換房或離開就 +1，舊房的回應一律丟掉
  let offWake: (() => void) | null = null;
  const channels = new Set<RealtimeChannel>();
  let needResub = false; // 目前房間有頻道掉了、還沒通知呼叫端重建（換房、離房就清掉）
  let okAt: number | null = null; // 上次拿到票的時間
  // 正在退訂的頻道：退訂回覆回來前，realtime-js 的 channel(同名) 會拿回這個關到一半的舊物件，訂閱什麼都不會發生
  //   （觀戰換人看：關掉公開頻道後馬上開同名的新頻道，2026-12-16 正式站換人後收不到事件、只剩 5 秒輪詢）
  const releasing = new Set<Promise<unknown>>();

  const clearTimer = () => {
    if (timer !== null) deps.clearTimeout(timer);
    timer = null;
  };

  async function fetchTicket(r: TicketRequest): Promise<Ticket> {
    let res: Response;
    try {
      res = await deps.fetch("/api/realtime/ticket", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(r),
        cache: "no-store",
      });
    } catch {
      throw new TicketError(0, "network");
    }
    const body = (await res.json().catch(() => null)) as Partial<Ticket> & { error?: string } | null;
    if (!res.ok || !body || typeof body.token !== "string" || !Array.isArray(body.topics) || typeof body.expiresAt !== "number") {
      throw new TicketError(res.status, body?.error ?? "bad_response");
    }
    return { token: body.token, topics: body.topics, expiresAt: body.expiresAt };
  }

  /** 拿票並 setAuth；同時多次呼叫共用同一個請求。不管是誰觸發的，成功後有待重建的頻道就通知一次 */
  function renew(): Promise<Ticket> {
    if (inflight) return inflight;
    const r = req;
    if (!r) return Promise.reject(new TicketError(0, "not_joined"));
    const myGen = gen;
    const p = (async () => {
      let t: Ticket;
      try {
        t = await fetchTicket(r);
        if (myGen !== gen) throw new TicketError(0, "stale");
        await deps.realtime.setAuth(t.token);
        if (myGen !== gen) throw new TicketError(0, "stale");
        ticket = t;
        okAt = deps.now();
        schedule(t);
      } finally {
        if (myGen === gen) inflight = null; // 換過房的話 inflight 已經是新房的
      }
      // inflight 清掉之後才通知：重建出的頻道馬上又掉時，lost() 才會再排一次換票
      if (needResub) {
        needResub = false;
        opts.onResubscribe?.();
      }
      return t;
    })();
    inflight = p;
    return p;
  }

  function schedule(t: Ticket) {
    clearTimer();
    const left = t.expiresAt - deps.now();
    later(Math.max(0, left * RENEW_AT));
  }

  /** 計時器只有一個：ms 後背景換票 */
  function later(ms: number) {
    clearTimer();
    timer = deps.setTimeout(() => {
      timer = null;
      void renewInBackground();
    }, ms);
  }

  /** 背景換票（計時到、回前景、頻道掉了、重試）：403／410 收回，其他失敗 RETRY_MS 後再試 */
  async function renewInBackground() {
    const myGen = gen;
    try {
      await renew();
    } catch (e) {
      if (myGen !== gen) return;
      const status = e instanceof TicketError ? e.status : 0;
      if (isRevoked(status)) {
        revoke();
        return;
      }
      later(RETRY_MS);
    }
  }

  function revoke() {
    const cb = opts.onRevoked;
    for (const ch of [...channels]) removeChannel(ch);
    leaveRoom();
    cb?.();
  }

  function onWake() {
    if (!ticket || inflight) return;
    if (ticket.expiresAt - deps.now() < WAKE_RENEW_MS) void renewInBackground();
  }

  /** 剛關掉的頻道都退訂完（最多等 RELEASE_WAIT_MS）：之後再開同名頻道才會是新的物件 */
  function released(): Promise<void> {
    if (releasing.size === 0) return Promise.resolve();
    return new Promise((done) => {
      const t = deps.setTimeout(done, RELEASE_WAIT_MS);
      void Promise.all([...releasing]).then(() => { deps.clearTimeout(t); done(); });
    });
  }

  /** 進房（或同一間房再呼叫一次）：回傳這張票能收的 topics。同一間房再呼叫時，票剩不到 minLeftMs 就先換（例如十三支觀戰最後一局要撐到比牌播完）。
   *  呼叫端在這之後才開頻道，所以這裡也等剛關掉的頻道退訂完（換人看會關掉再開同名的頻道） */
  async function joinRoom(r: TicketRequest, o: JoinOptions = {}, minLeftMs = WAKE_RENEW_MS): Promise<string[]> {
    const k = JSON.stringify(r);
    opts = o;
    if (k !== key) {
      // 換房：舊房的計時器、請求、頻道都作廢（新票不含舊頻道，留著也會被伺服器關掉）
      gen++;
      clearTimer();
      inflight = null;
      ticket = null;
      okAt = null;
      needResub = false;
      for (const ch of [...channels]) removeChannel(ch);
      key = k;
      req = r;
      if (!offWake) offWake = deps.onWake(onWake);
    }
    if (ticket && ticket.expiresAt - deps.now() > minLeftMs) {
      const topics = ticket.topics;
      await released();
      return topics;
    }
    const [t] = await Promise.all([renew(), released()]);
    return t.topics;
  }

  /** 離開房間：清掉計時器、不再換票（頻道請先用 removeChannel 關） */
  function leaveRoom() {
    gen++;
    clearTimer();
    inflight = null;
    ticket = null;
    key = null; // 下次 joinRoom 一定當成換房，okAt、needResub 在那裡重設
    req = null;
    opts = {};
    offWake?.();
    offWake = null;
  }

  /** 開私人頻道（config.private: true）；票過期或意外關掉時會重新拿票並呼叫 onResubscribe */
  function channel(topic: string): RealtimeChannel {
    const ch = deps.realtime.channel(topic, { config: { private: true } });
    channels.add(ch);
    ch.on("system", {}, (p: unknown) => {
      if (isExpiredMsg(p)) lost(ch);
    });
    const subscribe = ch.subscribe.bind(ch);
    ch.subscribe = (cb, timeout) =>
      subscribe((status, err) => {
        cb?.(status, err);
        if (status === REALTIME_SUBSCRIBE_STATES.CLOSED) lost(ch);
      }, timeout);
    return ch;
  }

  /** 頻道票過期或意外 CLOSED（呼叫端用 removeChannel 關的不算）：記下待重建，換票成功後通知一次
   *  （system 訊息跟 CLOSED 會一起來、多個頻道會一起掉：都併進同一次換票；剛拿到票又掉就等 RETRY_MS，免得一直打票 API） */
  function lost(ch: RealtimeChannel) {
    if (!req || !channels.delete(ch)) return;
    needResub = true;
    if (okAt !== null && deps.now() - okAt < RETRY_MS) later(RETRY_MS);
    else void renewInBackground();
  }

  function removeChannel(ch: RealtimeChannel) {
    channels.delete(ch);
    const p: Promise<unknown> = Promise.resolve(deps.realtime.removeChannel(ch)).catch(() => {}).finally(() => releasing.delete(p));
    releasing.add(p);
  }

  /** 目前開著的頻道（ThSocial、useDraftSync 照頻道名找物件、多掛監聽用；票過期掉了的不算） */
  const getChannels = (): RealtimeChannel[] => [...channels];

  return { joinRoom, leaveRoom, channel, removeChannel, getChannels };
}

export type RealtimeTicketClient = ReturnType<typeof createRealtimeTicketClient>;

let shared: RealtimeTicketClient | null = null;

/** 瀏覽器端共用的一個頻道連線 */
export function getRealtimeClient(): RealtimeTicketClient {
  if (shared) return shared;
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "sb-realtime-ticket" },
  });
  shared = createRealtimeTicketClient({
    realtime: {
      setAuth: (token) => sb.realtime.setAuth(token),
      channel: (topic, o) => sb.realtime.channel(topic, o),
      // 不用 sb.realtime.removeChannel：最後一個頻道退訂完它會順手斷線，觀戰換人看時新頻道剛加入就被一起斷掉、也不會重連（2026-12-16）。
      // 只退訂這個頻道（退訂回覆回來 realtime-js 自己會把它從清單拿掉），連線留著給下一個頻道用；已經關掉的不再送退訂
      removeChannel: async (ch) => {
        if (ch.state === "closed") { ch.teardown(); return; }
        if ((await ch.unsubscribe()) === "ok") ch.teardown();
      },
    },
    fetch: (url, init) => mjFetch(url, init), // 帶登入 token（四款的票都要）
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    onWake: (cb) => {
      const onVis = () => {
        if (document.visibilityState === "visible") cb();
      };
      document.addEventListener("visibilitychange", onVis);
      window.addEventListener("online", cb);
      return () => {
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("online", cb);
      };
    },
  });
  return shared;
}
